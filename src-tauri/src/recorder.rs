use serde::{Deserialize, Serialize};
use std::collections::VecDeque;
use std::fs;
use std::io::Write;
use std::path::{Path, PathBuf};
use std::process::{Child, Command, Stdio};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{mpsc, Arc, Condvar, Mutex};
use std::thread::JoinHandle;
use std::time::{Duration, Instant};
use tauri::{AppHandle, Emitter, State};
use tauri_plugin_shell::process::{CommandChild, CommandEvent};
use tauri_plugin_shell::ShellExt;

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CapturableWindow {
    pub hwnd: String,
    pub title: String,
    pub process_name: String,
    pub is_zoom: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct StartRecordingResult {
    pub folder_path: String,
    pub raw_mkv_path: String,
    pub audio_enabled: bool,
    pub warnings: Vec<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct StopRecordingResult {
    pub folder_path: String,
    pub video_path: String,
    pub audio_path: String,
    pub duration_sec: f64,
    pub warnings: Vec<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ImportLocalMediaResult {
    pub meeting_id: String,
    pub folder_path: String,
    pub video_path: String,
    pub audio_path: String,
    pub duration_sec: f64,
}

const TARGET_FPS: u64 = 15;
const FRAME_INTERVAL: Duration = Duration::from_nanos(1_000_000_000 / TARGET_FPS);

struct WasapiCaptureHandle {
    stop_flag: Arc<AtomicBool>,
    join_handle: JoinHandle<Result<u64, String>>,
    wav_path: PathBuf,
    label: &'static str,
}

#[cfg(target_os = "windows")]
struct SharedLatestFrame {
    width: u32,
    height: u32,
    /// Buffer BGRA tepat berukuran width * height * 4 agar selalu cocok dengan -video_size WxH FFmpeg
    bgra: Vec<u8>,
}

#[cfg(target_os = "windows")]
struct WgcFrameHandler {
    stop_flag: Arc<AtomicBool>,
    target_size: Arc<Mutex<Option<(u32, u32)>>>,
    latest_frame: Arc<Mutex<Option<SharedLatestFrame>>>,
    first_frame_tx: Option<mpsc::SyncSender<Result<(u32, u32), String>>>,
    app: AppHandle,
    closed_warned: bool,
}

#[cfg(target_os = "windows")]
fn copy_or_fit_bgra_frame(
    src_raw: &[u8],
    src_w: u32,
    src_h: u32,
    row_pitch: usize,
    dst: &mut [u8],
    dst_w: u32,
    dst_h: u32,
) {
    let dst_w_us = dst_w as usize;
    let dst_h_us = dst_h as usize;
    let dst_stride = dst_w_us * 4;
    if dst.len() != dst_stride * dst_h_us || src_w == 0 || src_h == 0 {
        return;
    }

    // Fast path: ukuran sama persis, salin per baris tanpa alokasi tambahan
    if src_w == dst_w && src_h == dst_h {
        for y in 0..dst_h_us {
            let src_start = y * row_pitch;
            let src_end = src_start + dst_stride;
            let dst_start = y * dst_stride;
            if src_end <= src_raw.len() {
                dst[dst_start..dst_start + dst_stride].copy_from_slice(&src_raw[src_start..src_end]);
            }
        }
        return;
    }

    // Jika jendela Zoom di-resize, lakukan scale proporsional (aspect-fit) + letterbox hitam
    // agar seluruh isi tetap terlihat dan ukuran buffer selalu persis dst_w x dst_h.
    dst.fill(0);
    let src_w_f = src_w as f64;
    let src_h_f = src_h as f64;
    let dst_w_f = dst_w as f64;
    let dst_h_f = dst_h as f64;
    let scale = (dst_w_f / src_w_f).min(dst_h_f / src_h_f);
    let fit_w = ((src_w_f * scale).round() as usize).clamp(1, dst_w_us);
    let fit_h = ((src_h_f * scale).round() as usize).clamp(1, dst_h_us);
    let offset_x = (dst_w_us - fit_w) / 2;
    let offset_y = (dst_h_us - fit_h) / 2;

    let x_map: Vec<usize> = (0..fit_w)
        .map(|x| ((x as u64 * src_w as u64) / fit_w as u64).min(src_w as u64 - 1) as usize * 4)
        .collect();

    for y in 0..fit_h {
        let src_y = ((y as u64 * src_h as u64) / fit_h as u64).min(src_h as u64 - 1) as usize;
        let src_row_start = src_y * row_pitch;
        let src_row_end = src_row_start + (src_w as usize * 4);
        if src_row_end > src_raw.len() {
            break;
        }
        let src_row = &src_raw[src_row_start..src_row_end];
        let dst_row_start = (offset_y + y) * dst_stride + offset_x * 4;
        for (dx, &sx) in x_map.iter().enumerate() {
            let di = dst_row_start + dx * 4;
            dst[di..di + 4].copy_from_slice(&src_row[sx..sx + 4]);
        }
    }
}

#[cfg(target_os = "windows")]
impl windows_capture::capture::GraphicsCaptureApiHandler for WgcFrameHandler {
    type Flags = (
        Arc<AtomicBool>,
        Arc<Mutex<Option<(u32, u32)>>>,
        Arc<Mutex<Option<SharedLatestFrame>>>,
        mpsc::SyncSender<Result<(u32, u32), String>>,
        AppHandle,
    );
    type Error = String;

    fn new(ctx: windows_capture::capture::Context<Self::Flags>) -> Result<Self, Self::Error> {
        let (stop_flag, target_size, latest_frame, first_frame_tx, app) = ctx.flags;
        Ok(Self {
            stop_flag,
            target_size,
            latest_frame,
            first_frame_tx: Some(first_frame_tx),
            app,
            closed_warned: false,
        })
    }

    fn on_frame_arrived(
        &mut self,
        frame: &mut windows_capture::frame::Frame,
        capture_control: windows_capture::graphics_capture_api::InternalCaptureControl,
    ) -> Result<(), Self::Error> {
        if self.stop_flag.load(Ordering::Relaxed) {
            capture_control.stop();
            return Ok(());
        }

        let fw = frame.width();
        let fh = frame.height();
        if fw == 0 || fh == 0 {
            return Ok(());
        }

        let mut frame_buf = frame
            .buffer()
            .map_err(|e| format!("Gagal membaca buffer frame WGC: {e}"))?;
        let row_pitch = frame_buf.row_pitch() as usize;
        let raw_bytes = frame_buf.as_raw_buffer();

        // Tentukan dimensi target tetap (genap) dari frame pertama agar selaras dengan libx264 (yuv420p)
        let (target_w, target_h) = {
            let mut size_guard = self
                .target_size
                .lock()
                .map_err(|_| "Kunci ukuran target WGC terganggu.".to_string())?;
            if let Some(sz) = *size_guard {
                sz
            } else {
                let even_w = (fw & !1).max(64);
                let even_h = (fh & !1).max(64);
                *size_guard = Some((even_w, even_h));
                (even_w, even_h)
            }
        };

        let expected_len = (target_w as usize) * (target_h as usize) * 4;
        if let Ok(mut latest_guard) = self.latest_frame.lock() {
            let frame_slot = latest_guard.get_or_insert_with(|| SharedLatestFrame {
                width: target_w,
                height: target_h,
                bgra: vec![0u8; expected_len],
            });
            if frame_slot.bgra.len() != expected_len {
                frame_slot.width = target_w;
                frame_slot.height = target_h;
                frame_slot.bgra.resize(expected_len, 0);
            }
            copy_or_fit_bgra_frame(
                raw_bytes,
                fw,
                fh,
                row_pitch,
                &mut frame_slot.bgra,
                target_w,
                target_h,
            );
        }

        if let Some(tx) = self.first_frame_tx.take() {
            let _ = tx.send(Ok((target_w, target_h)));
        }

        Ok(())
    }

    fn on_closed(&mut self) -> Result<(), Self::Error> {
        if let Some(tx) = self.first_frame_tx.take() {
            let _ = tx.send(Err(
                "Jendela target ditutup sebelum perekaman WGC dimulai.".to_string(),
            ));
        } else if !self.closed_warned && !self.stop_flag.load(Ordering::Relaxed) {
            self.closed_warned = true;
            let _ = self.app.emit(
                "recording-warning",
                "Jendela Zoom ditutup saat rekaman berlangsung — frame terakhir ditahan hingga rekaman dihentikan."
                    .to_string(),
            );
        }
        Ok(())
    }
}

enum VideoCaptureBackend {
    DesktopFfmpeg {
        child: CommandChild,
        done_notify: Arc<(Mutex<Option<Option<i32>>>, Condvar)>,
        stderr_tail: Arc<Mutex<VecDeque<String>>>,
    },
    #[cfg(target_os = "windows")]
    WgcPipe {
        capture_control: Option<
            windows_capture::capture::CaptureControl<WgcFrameHandler, String>,
        >,
        stop_flag: Arc<AtomicBool>,
        ticker_handle: Option<JoinHandle<()>>,
        ffmpeg_child: Child,
        stderr_tail: Arc<Mutex<VecDeque<String>>>,
    },
}

pub struct RecordingSession {
    backend: VideoCaptureBackend,
    folder_path: PathBuf,
    raw_mkv_path: PathBuf,
    system_wav_path: PathBuf,
    mic_wav_path: PathBuf,
    video_mp4_path: PathBuf,
    temp_audio_path: PathBuf,
    system_capture: Option<WasapiCaptureHandle>,
    mic_capture: Option<WasapiCaptureHandle>,
    started_at: Instant,
    warnings: Vec<String>,
}

pub struct RecorderState(pub Mutex<Option<RecordingSession>>);

impl Default for RecorderState {
    fn default() -> Self {
        Self(Mutex::new(None))
    }
}

fn slugify_title(raw: &str) -> String {
    let mut slug = String::new();
    let mut last_dash = false;

    for ch in raw.trim().to_lowercase().chars() {
        if ch.is_ascii_alphanumeric() {
            slug.push(ch);
            last_dash = false;
        } else if (ch.is_whitespace() || ch == '-' || ch == '_') && !last_dash && !slug.is_empty() {
            slug.push('-');
            last_dash = true;
        }
        if slug.len() >= 48 {
            break;
        }
    }

    let trimmed = slug.trim_matches('-').to_string();
    if trimmed.is_empty() {
        "rapat".to_string()
    } else {
        trimmed
    }
}

#[cfg(target_os = "windows")]
fn local_timestamp_prefix() -> String {
    use windows::Win32::System::SystemInformation::GetLocalTime;
    let st = unsafe { GetLocalTime() };
    format!(
        "{:04}-{:02}-{:02}_{:02}{:02}",
        st.wYear, st.wMonth, st.wDay, st.wHour, st.wMinute
    )
}

#[cfg(not(target_os = "windows"))]
fn local_timestamp_prefix() -> String {
    "2026-01-01_0000".to_string()
}

fn create_recording_folder(meeting_title: &str) -> Result<PathBuf, String> {
    let documents = dirs::document_dir()
        .ok_or_else(|| "Folder Documents pengguna tidak ditemukan.".to_string())?;
    let base_dir = documents.join("MeetingRecap");
    let slug = slugify_title(meeting_title);
    let prefix = local_timestamp_prefix();
    let mut candidate = base_dir.join(format!("{prefix}_{slug}"));

    if candidate.exists() {
        let mut idx = 2_u32;
        while candidate.exists() && idx < 100 {
            candidate = base_dir.join(format!("{prefix}_{slug}-{idx}"));
            idx += 1;
        }
    }

    fs::create_dir_all(&candidate)
        .map_err(|e| format!("Gagal membuat folder rekaman {}: {e}", candidate.display()))?;
    Ok(candidate)
}

#[cfg(target_os = "windows")]
fn get_process_name(pid: u32) -> String {
    use windows::core::PWSTR;
    use windows::Win32::Foundation::CloseHandle;
    use windows::Win32::System::Threading::{
        OpenProcess, QueryFullProcessImageNameW, PROCESS_NAME_WIN32,
        PROCESS_QUERY_LIMITED_INFORMATION,
    };

    if pid == 0 {
        return String::new();
    }

    let handle = unsafe { OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, false, pid) };
    let Ok(handle) = handle else {
        return String::new();
    };

    let mut buffer = vec![0u16; 1024];
    let mut size = buffer.len() as u32;
    let res = unsafe {
        QueryFullProcessImageNameW(
            handle,
            PROCESS_NAME_WIN32,
            PWSTR(buffer.as_mut_ptr()),
            &mut size,
        )
    };
    let _ = unsafe { CloseHandle(handle) };

    if res.is_err() || size == 0 {
        return String::new();
    }

    let full_path = String::from_utf16_lossy(&buffer[..size as usize]);
    Path::new(&full_path)
        .file_name()
        .map(|n| n.to_string_lossy().to_string())
        .unwrap_or(full_path)
}

const DESKTOP_CAPTURE_HWND: &str = "desktop";
const DESKTOP_CAPTURE_TITLE: &str = "Seluruh Layar (Monitor Utama)";

#[cfg(target_os = "windows")]
unsafe extern "system" fn enum_windows_proc(
    hwnd: windows::Win32::Foundation::HWND,
    lparam: windows::Win32::Foundation::LPARAM,
) -> windows::core::BOOL {
    use windows::Win32::Foundation::RECT;
    use windows::Win32::UI::WindowsAndMessaging::{
        GetClassNameW, GetWindowRect, GetWindowTextLengthW, GetWindowTextW,
        GetWindowThreadProcessId, IsWindowVisible,
    };

    if !IsWindowVisible(hwnd).as_bool() {
        return true.into();
    }

    let mut pid: u32 = 0;
    GetWindowThreadProcessId(hwnd, Some(&mut pid));
    let process_name = get_process_name(pid);

    // Hanya tampilkan jendela milik proses Zoom.exe asli (bukan browser atau app lain)
    if !process_name.eq_ignore_ascii_case("Zoom.exe") {
        return true.into();
    }

    // Sembunyikan jendela internal toolbar/helper milik Zoom
    let mut class_buf = [0u16; 256];
    let class_len = GetClassNameW(hwnd, &mut class_buf);
    if class_len > 0 {
        let class_name = String::from_utf16_lossy(&class_buf[..class_len as usize]);
        if class_name.eq_ignore_ascii_case("ZPToolBarParentWnd")
            || class_name.to_lowercase().contains("toolbar")
        {
            return true.into();
        }
    }

    // Sembunyikan jendela berukuran terlalu kecil (< 200x200 px)
    let mut rect = RECT::default();
    if GetWindowRect(hwnd, &mut rect).is_ok() {
        let width = rect.right - rect.left;
        let height = rect.bottom - rect.top;
        if width < 200 || height < 200 {
            return true.into();
        }
    }

    let text_len = GetWindowTextLengthW(hwnd);
    if text_len <= 0 {
        return true.into();
    }

    let mut buf = vec![0u16; (text_len + 1) as usize];
    let copied = GetWindowTextW(hwnd, &mut buf);
    if copied <= 0 {
        return true.into();
    }

    let title = String::from_utf16_lossy(&buf[..copied as usize])
        .trim()
        .to_string();
    if title.is_empty() || title.eq_ignore_ascii_case("ZPToolBarParentWnd") {
        return true.into();
    }

    let windows = &mut *(lparam.0 as *mut Vec<CapturableWindow>);
    windows.push(CapturableWindow {
        hwnd: format!("0x{:X}", hwnd.0 as usize),
        title,
        process_name,
        is_zoom: true,
    });

    true.into()
}

#[tauri::command]
pub fn list_capturable_windows() -> Result<Vec<CapturableWindow>, String> {
    let mut list: Vec<CapturableWindow> = vec![CapturableWindow {
        hwnd: DESKTOP_CAPTURE_HWND.to_string(),
        title: DESKTOP_CAPTURE_TITLE.to_string(),
        process_name: "Monitor Utama".to_string(),
        is_zoom: false,
    }];

    #[cfg(target_os = "windows")]
    {
        use windows::Win32::Foundation::LPARAM;
        use windows::Win32::UI::WindowsAndMessaging::EnumWindows;

        let mut zoom_windows: Vec<CapturableWindow> = Vec::new();
        let ptr = &mut zoom_windows as *mut Vec<CapturableWindow> as isize;
        unsafe {
            EnumWindows(Some(enum_windows_proc), LPARAM(ptr))
                .map_err(|e| format!("Gagal memindai jendela Zoom Windows: {e}"))?;
        }

        // Prioritaskan jendela "Zoom Meeting" di atas jendela Zoom lainnya
        zoom_windows.sort_by(|a, b| {
            let a_meeting = a.title.to_lowercase().contains("zoom meeting");
            let b_meeting = b.title.to_lowercase().contains("zoom meeting");
            b_meeting
                .cmp(&a_meeting)
                .then_with(|| a.title.to_lowercase().cmp(&b.title.to_lowercase()))
        });

        list.extend(zoom_windows);
    }

    Ok(list)
}

#[cfg(target_os = "windows")]
fn parse_hwnd_value(raw: &str) -> Option<windows::Win32::Foundation::HWND> {
    let trimmed = raw.trim();
    let val = if let Some(hex) = trimmed.strip_prefix("0x").or_else(|| trimmed.strip_prefix("0X")) {
        usize::from_str_radix(hex, 16).ok()?
    } else {
        trimmed.parse::<usize>().ok()?
    };
    if val == 0 {
        return None;
    }
    Some(windows::Win32::Foundation::HWND(val as *mut std::ffi::c_void))
}

#[cfg(target_os = "windows")]
fn restore_window_if_minimized(hwnd_str: &str) -> Result<windows::Win32::Foundation::HWND, String> {
    use windows::Win32::UI::WindowsAndMessaging::{IsIconic, IsWindow, ShowWindow, SW_RESTORE};

    let hwnd = parse_hwnd_value(hwnd_str)
        .ok_or_else(|| "Handle jendela target tidak valid.".to_string())?;

    if !unsafe { IsWindow(Some(hwnd)).as_bool() } {
        return Err(
            "Jendela Zoom yang dipilih sudah ditutup. Klik Refresh lalu pilih ulang.".to_string(),
        );
    }

    // Jika Zoom sedang diminimize, pulihkan agar WGC dapat membaca frame pertamanya.
    // Jika tidak minimized (termasuk saat tertutup jendela lain), biarkan posisinya apa adanya.
    if unsafe { IsIconic(hwnd).as_bool() } {
        unsafe {
            let _ = ShowWindow(hwnd, SW_RESTORE);
        }
        std::thread::sleep(Duration::from_millis(180));
    }

    Ok(hwnd)
}

#[cfg(target_os = "windows")]
fn resolve_ffmpeg_sidecar_path() -> Result<PathBuf, String> {
    let exe_path = std::env::current_exe()
        .map_err(|e| format!("Gagal menentukan path executable aplikasi: {e}"))?;
    let exe_dir = exe_path
        .parent()
        .ok_or_else(|| "Direktori executable aplikasi tidak ditemukan.".to_string())?;

    let mut candidates = vec![exe_dir.join("ffmpeg.exe")];
    if exe_dir.ends_with("deps") {
        if let Some(parent) = exe_dir.parent() {
            candidates.push(parent.join("ffmpeg.exe"));
        }
    }
    candidates.push(
        PathBuf::from("src-tauri")
            .join("binaries")
            .join("ffmpeg-x86_64-pc-windows-msvc.exe"),
    );
    candidates.push(
        PathBuf::from("binaries").join("ffmpeg-x86_64-pc-windows-msvc.exe"),
    );

    for path in candidates {
        if path.exists() {
            return Ok(path);
        }
    }

    Err("Sidecar ffmpeg.exe tidak ditemukan di direktori aplikasi.".to_string())
}

#[cfg(target_os = "windows")]
fn start_wgc_pipe_capture(
    app: &AppHandle,
    hwnd_str: &str,
    raw_mkv_path: &Path,
) -> Result<VideoCaptureBackend, String> {
    use std::io::{BufRead, BufReader};
    use std::os::windows::process::CommandExt;
    use windows_capture::capture::GraphicsCaptureApiHandler;
    use windows_capture::graphics_capture_api::GraphicsCaptureApi;
    use windows_capture::settings::{
        ColorFormat, CursorCaptureSettings, DirtyRegionSettings, DrawBorderSettings,
        MinimumUpdateIntervalSettings, SecondaryWindowSettings, Settings,
    };
    use windows_capture::window::Window;

    const CREATE_NO_WINDOW: u32 = 0x0800_0000;

    if !GraphicsCaptureApi::is_supported().unwrap_or(false) {
        return Err("Windows Graphics Capture API tidak didukung pada versi Windows ini.".to_string());
    }

    let hwnd = restore_window_if_minimized(hwnd_str)?;
    let window = Window::from_raw_hwnd(hwnd.0);

    let cursor_setting = if GraphicsCaptureApi::is_cursor_settings_supported().unwrap_or(false) {
        CursorCaptureSettings::WithCursor
    } else {
        CursorCaptureSettings::Default
    };
    let border_setting = if GraphicsCaptureApi::is_border_settings_supported().unwrap_or(false) {
        DrawBorderSettings::WithoutBorder
    } else {
        DrawBorderSettings::Default
    };

    let stop_flag = Arc::new(AtomicBool::new(false));
    let target_size: Arc<Mutex<Option<(u32, u32)>>> = Arc::new(Mutex::new(None));
    let latest_frame: Arc<Mutex<Option<SharedLatestFrame>>> = Arc::new(Mutex::new(None));
    let (first_frame_tx, first_frame_rx) = mpsc::sync_channel::<Result<(u32, u32), String>>(1);

    let settings = Settings::new(
        window,
        cursor_setting,
        border_setting,
        SecondaryWindowSettings::Default,
        MinimumUpdateIntervalSettings::Default,
        DirtyRegionSettings::Default,
        ColorFormat::Bgra8,
        (
            Arc::clone(&stop_flag),
            Arc::clone(&target_size),
            Arc::clone(&latest_frame),
            first_frame_tx,
            app.clone(),
        ),
    );

    let capture_control = WgcFrameHandler::start_free_threaded(settings)
        .map_err(|e| format!("Gagal memulai Windows Graphics Capture: {e}"))?;

    // Tunggu frame pertama asli agar dimensi W x H pasti tepat sebelum membuka pipa FFmpeg
    let (width, height) = match first_frame_rx.recv_timeout(Duration::from_millis(2000)) {
        Ok(Ok(size)) => size,
        Ok(Err(err)) => {
            stop_flag.store(true, Ordering::Relaxed);
            let _ = capture_control.stop();
            return Err(err);
        }
        Err(_) => {
            stop_flag.store(true, Ordering::Relaxed);
            let _ = capture_control.stop();
            return Err("Timeout menunggu frame pertama dari Windows Graphics Capture.".to_string());
        }
    };

    let ffmpeg_path = match resolve_ffmpeg_sidecar_path() {
        Ok(p) => p,
        Err(err) => {
            stop_flag.store(true, Ordering::Relaxed);
            let _ = capture_control.stop();
            return Err(err);
        }
    };

    let args = vec![
        "-y".to_string(),
        "-hide_banner".to_string(),
        "-f".to_string(),
        "rawvideo".to_string(),
        "-pix_fmt".to_string(),
        "bgra".to_string(),
        "-video_size".to_string(),
        format!("{width}x{height}"),
        "-framerate".to_string(),
        TARGET_FPS.to_string(),
        "-i".to_string(),
        "pipe:0".to_string(),
        "-an".to_string(),
        "-vf".to_string(),
        "scale='min(1280,iw)':-2".to_string(),
        "-c:v".to_string(),
        "libx264".to_string(),
        "-preset".to_string(),
        "veryfast".to_string(),
        "-pix_fmt".to_string(),
        "yuv420p".to_string(),
        raw_mkv_path.to_string_lossy().to_string(),
    ];

    let mut ffmpeg_child = match Command::new(&ffmpeg_path)
        .args(&args)
        .stdin(Stdio::piped())
        .stdout(Stdio::null())
        .stderr(Stdio::piped())
        .creation_flags(CREATE_NO_WINDOW)
        .spawn()
    {
        Ok(c) => c,
        Err(e) => {
            stop_flag.store(true, Ordering::Relaxed);
            let _ = capture_control.stop();
            return Err(format!("Gagal menjalankan FFmpeg rawvideo pipe: {e}"));
        }
    };

    let stderr_tail: Arc<Mutex<VecDeque<String>>> = Arc::new(Mutex::new(VecDeque::new()));
    if let Some(stderr) = ffmpeg_child.stderr.take() {
        let tail_clone = Arc::clone(&stderr_tail);
        let _ = std::thread::Builder::new()
            .name("wgc-ffmpeg-stderr".to_string())
            .spawn(move || {
                let reader = BufReader::new(stderr);
                for line in reader.lines().map_while(Result::ok) {
                    let trimmed = line.trim().to_string();
                    if !trimmed.is_empty() {
                        if let Ok(mut q) = tail_clone.lock() {
                            q.push_back(trimmed);
                            while q.len() > 8 {
                                q.pop_front();
                            }
                        }
                    }
                }
            });
    }

    let mut stdin = match ffmpeg_child.stdin.take() {
        Some(s) => s,
        None => {
            stop_flag.store(true, Ordering::Relaxed);
            let _ = capture_control.stop();
            let _ = ffmpeg_child.kill();
            let _ = ffmpeg_child.wait();
            return Err("Pipa stdin FFmpeg tidak tersedia untuk mode WGC.".to_string());
        }
    };

    // Beri sedikit waktu untuk memastikan FFmpeg tidak langsung gagal saat startup
    std::thread::sleep(Duration::from_millis(120));
    if let Ok(Some(status)) = ffmpeg_child.try_wait() {
        drop(stdin);
        stop_flag.store(true, Ordering::Relaxed);
        let _ = capture_control.stop();
        let tail = format_tail_errors(&stderr_tail);
        return Err(format!(
            "FFmpeg rawvideo keluar lebih awal (kode {:?}). Detail: {tail}",
            status.code()
        ));
    }

    // Thread pacer konstan 15 FPS: menjaga durasi video 100% sinkron dengan audio WASAPI
    let ticker_stop = Arc::clone(&stop_flag);
    let ticker_latest = Arc::clone(&latest_frame);
    let frame_byte_len = (width as usize) * (height as usize) * 4;
    let ticker_handle = match std::thread::Builder::new()
        .name("wgc-fps-pacer".to_string())
        .spawn(move || {
            let mut local_buf = vec![0u8; frame_byte_len];
            let mut next_tick = Instant::now();

            while !ticker_stop.load(Ordering::Relaxed) {
                if let Ok(guard) = ticker_latest.lock() {
                    if let Some(frame) = guard.as_ref() {
                        if frame.bgra.len() == frame_byte_len {
                            local_buf.copy_from_slice(&frame.bgra);
                        }
                    }
                }

                if stdin.write_all(&local_buf).is_err() {
                    break;
                }

                next_tick += FRAME_INTERVAL;
                let now = Instant::now();
                if let Some(sleep_dur) = next_tick.checked_duration_since(now) {
                    std::thread::sleep(sleep_dur);
                } else if now.duration_since(next_tick) > FRAME_INTERVAL * 2 {
                    next_tick = now;
                }
            }

            // Tutup pipa stdin secara eksplisit agar FFmpeg merampungkan raw_recording.mkv dengan bersih
            let _ = stdin.flush();
            drop(stdin);
        }) {
        Ok(handle) => handle,
        Err(e) => {
            stop_flag.store(true, Ordering::Relaxed);
            let _ = capture_control.stop();
            let _ = ffmpeg_child.kill();
            let _ = ffmpeg_child.wait();
            return Err(format!("Gagal membuat thread pacer 15 FPS WGC: {e}"));
        }
    };

    Ok(VideoCaptureBackend::WgcPipe {
        capture_control: Some(capture_control),
        stop_flag,
        ticker_handle: Some(ticker_handle),
        ffmpeg_child,
        stderr_tail,
    })
}

#[cfg(target_os = "windows")]
fn prepare_and_get_window_region(hwnd_str: &str) -> Result<(i32, i32, i32, i32), String> {
    use windows::Win32::Foundation::RECT;
    use windows::Win32::UI::WindowsAndMessaging::{
        GetSystemMetrics, GetWindowRect, IsIconic, IsWindow, SetForegroundWindow, ShowWindow,
        SM_CXVIRTUALSCREEN, SM_CYVIRTUALSCREEN, SM_XVIRTUALSCREEN, SM_YVIRTUALSCREEN, SW_RESTORE,
    };

    let hwnd = parse_hwnd_value(hwnd_str)
        .ok_or_else(|| "Handle jendela target tidak valid.".to_string())?;

    if !unsafe { IsWindow(Some(hwnd)).as_bool() } {
        return Err("Jendela Zoom yang dipilih sudah ditutup. Klik Refresh lalu pilih ulang.".to_string());
    }

    // Pulihkan bila minimized dan bawa ke depan agar compositor Windows merender isinya
    unsafe {
        if IsIconic(hwnd).as_bool() {
            let _ = ShowWindow(hwnd, SW_RESTORE);
        }
        let _ = SetForegroundWindow(hwnd);
    }
    std::thread::sleep(Duration::from_millis(160));

    let mut rect = RECT::default();
    unsafe { GetWindowRect(hwnd, &mut rect) }
        .map_err(|e| format!("Gagal membaca ukuran jendela target: {e}"))?;

    let vx = unsafe { GetSystemMetrics(SM_XVIRTUALSCREEN) };
    let vy = unsafe { GetSystemMetrics(SM_YVIRTUALSCREEN) };
    let vw = unsafe { GetSystemMetrics(SM_CXVIRTUALSCREEN) }.max(2);
    let vh = unsafe { GetSystemMetrics(SM_CYVIRTUALSCREEN) }.max(2);

    let left = rect.left.max(vx);
    let top = rect.top.max(vy);
    let right = rect.right.min(vx + vw);
    let bottom = rect.bottom.min(vy + vh);

    let mut width = (right - left).max(0);
    let mut height = (bottom - top).max(0);
    // Pastikan dimensi genap untuk encoder libx264 (yuv420p)
    width &= !1;
    height &= !1;

    if width < 64 || height < 64 {
        return Err("Ukuran jendela terlalu kecil atau berada di luar area layar.".to_string());
    }

    Ok((left, top, width, height))
}

fn spawn_ffmpeg_capture(
    app: &AppHandle,
    args: &[String],
) -> Result<(
    CommandChild,
    Arc<(Mutex<Option<Option<i32>>>, Condvar)>,
    Arc<Mutex<VecDeque<String>>>,
    Option<Option<i32>>,
), String> {
    let cmd = app
        .shell()
        .sidecar("ffmpeg")
        .map_err(|e| format!("Sidecar FFmpeg tidak ditemukan: {e}"))?
        .args(args);

    let (mut rx, child) = cmd
        .spawn()
        .map_err(|e| format!("Gagal menjalankan proses perekaman FFmpeg: {e}"))?;

    let done_notify: Arc<(Mutex<Option<Option<i32>>>, Condvar)> =
        Arc::new((Mutex::new(None), Condvar::new()));
    let stderr_tail: Arc<Mutex<VecDeque<String>>> = Arc::new(Mutex::new(VecDeque::new()));

    let done_clone = Arc::clone(&done_notify);
    let tail_clone = Arc::clone(&stderr_tail);

    tauri::async_runtime::spawn(async move {
        while let Some(event) = rx.recv().await {
            match event {
                CommandEvent::Stderr(bytes) => {
                    let text = String::from_utf8_lossy(&bytes).trim().to_string();
                    if !text.is_empty() {
                        if let Ok(mut q) = tail_clone.lock() {
                            q.push_back(text);
                            while q.len() > 8 {
                                q.pop_front();
                            }
                        }
                    }
                }
                CommandEvent::Error(err_msg) => {
                    if let Ok(mut q) = tail_clone.lock() {
                        q.push_back(err_msg);
                        while q.len() > 8 {
                            q.pop_front();
                        }
                    }
                }
                CommandEvent::Terminated(payload) => {
                    let (lock, cvar) = &*done_clone;
                    if let Ok(mut done) = lock.lock() {
                        *done = Some(payload.code);
                        cvar.notify_all();
                    }
                    break;
                }
                _ => {}
            }
        }
    });

    let early_exit = {
        let (lock, cvar) = &*done_notify;
        let guard = lock
            .lock()
            .map_err(|_| "Gagal menunggu status awal FFmpeg.".to_string())?;
        let (result, _) = cvar
            .wait_timeout_while(guard, Duration::from_millis(750), |done| done.is_none())
            .map_err(|_| "Gagal memeriksa startup FFmpeg.".to_string())?;
        *result
    };

    Ok((child, done_notify, stderr_tail, early_exit))
}

fn build_ddagrab_desktop_args(raw_mkv_path: &Path) -> Vec<String> {
    vec![
        "-y".to_string(),
        "-hide_banner".to_string(),
        "-filter_complex".to_string(),
        "ddagrab=output_idx=0:framerate=15:draw_mouse=1:allow_fallback=1,hwdownload,format=bgra,scale='min(1280,iw)':'min(720,ih)':force_original_aspect_ratio=decrease,scale=trunc(iw/2)*2:trunc(ih/2)*2"
            .to_string(),
        "-an".to_string(),
        "-c:v".to_string(),
        "libx264".to_string(),
        "-preset".to_string(),
        "veryfast".to_string(),
        "-pix_fmt".to_string(),
        "yuv420p".to_string(),
        "-r".to_string(),
        "15".to_string(),
        raw_mkv_path.to_string_lossy().to_string(),
    ]
}

fn build_gdigrab_desktop_args(
    raw_mkv_path: &Path,
    region: Option<(i32, i32, i32, i32)>,
) -> Vec<String> {
    let mut args = vec![
        "-y".to_string(),
        "-hide_banner".to_string(),
        "-f".to_string(),
        "gdigrab".to_string(),
        "-framerate".to_string(),
        "15".to_string(),
        "-draw_mouse".to_string(),
        "1".to_string(),
    ];

    if let Some((offset_x, offset_y, width, height)) = region {
        args.extend([
            "-offset_x".to_string(),
            offset_x.to_string(),
            "-offset_y".to_string(),
            offset_y.to_string(),
            "-video_size".to_string(),
            format!("{width}x{height}"),
        ]);
    }

    args.extend([
        "-i".to_string(),
        "desktop".to_string(),
        "-an".to_string(),
        "-vf".to_string(),
        "scale='min(1280,iw)':'min(720,ih)':force_original_aspect_ratio=decrease,scale=trunc(iw/2)*2:trunc(ih/2)*2"
            .to_string(),
        "-c:v".to_string(),
        "libx264".to_string(),
        "-preset".to_string(),
        "veryfast".to_string(),
        "-pix_fmt".to_string(),
        "yuv420p".to_string(),
        "-r".to_string(),
        "15".to_string(),
        raw_mkv_path.to_string_lossy().to_string(),
    ]);
    args
}

#[cfg(target_os = "windows")]
fn run_wasapi_capture(
    output_path: PathBuf,
    is_loopback: bool,
    stop_flag: Arc<AtomicBool>,
    ready_tx: mpsc::SyncSender<Result<(), String>>,
) -> Result<u64, String> {
    use std::ptr;
    use windows::core::GUID;
    use windows::Win32::Media::Audio::{
        eCapture, eConsole, eRender, IAudioCaptureClient, IAudioClient, IMMDeviceEnumerator,
        MMDeviceEnumerator, AUDCLNT_BUFFERFLAGS_SILENT, AUDCLNT_SHAREMODE_SHARED,
        AUDCLNT_STREAMFLAGS_LOOPBACK, WAVEFORMATEX, WAVEFORMATEXTENSIBLE,
    };
    use windows::Win32::System::Com::{
        CoCreateInstance, CoInitializeEx, CoTaskMemFree, CoUninitialize, CLSCTX_ALL,
        COINIT_MULTITHREADED,
    };

    const WAVE_FORMAT_PCM: u16 = 1;
    const WAVE_FORMAT_IEEE_FLOAT: u16 = 3;
    const WAVE_FORMAT_EXTENSIBLE: u16 = 0xFFFE;
    const KSDATAFORMAT_SUBTYPE_PCM: GUID =
        GUID::from_u128(0x00000001_0000_0010_8000_00aa00389b71);
    const KSDATAFORMAT_SUBTYPE_IEEE_FLOAT: GUID =
        GUID::from_u128(0x00000003_0000_0010_8000_00aa00389b71);

    let com_hr = unsafe { CoInitializeEx(None, COINIT_MULTITHREADED) };
    let need_uninit = com_hr.is_ok();

    struct ComGuard(bool);
    impl Drop for ComGuard {
        fn drop(&mut self) {
            if self.0 {
                unsafe { CoUninitialize() };
            }
        }
    }
    let _com_guard = ComGuard(need_uninit);

    let init_result: Result<_, String> = (|| {
        let enumerator: IMMDeviceEnumerator =
            unsafe { CoCreateInstance(&MMDeviceEnumerator, None, CLSCTX_ALL) }
                .map_err(|e| format!("Gagal membuat IMMDeviceEnumerator: {e}"))?;

        let data_flow = if is_loopback { eRender } else { eCapture };
        let device = unsafe { enumerator.GetDefaultAudioEndpoint(data_flow, eConsole) }
            .map_err(|e| format!("Perangkat audio default tidak ditemukan: {e}"))?;

        let audio_client: IAudioClient = unsafe { device.Activate(CLSCTX_ALL, None) }
            .map_err(|e| format!("Gagal mengaktifkan IAudioClient: {e}"))?;

        let pwfx: *mut WAVEFORMATEX = unsafe { audio_client.GetMixFormat() }
            .map_err(|e| format!("Gagal membaca mix format WASAPI: {e}"))?;

        if pwfx.is_null() {
            return Err("Mix format WASAPI bernilai null.".to_string());
        }

        struct FormatGuard(*mut WAVEFORMATEX);
        impl Drop for FormatGuard {
            fn drop(&mut self) {
                unsafe { CoTaskMemFree(Some(self.0.cast())) };
            }
        }
        let _fmt_guard = FormatGuard(pwfx);

        let wfx = unsafe { ptr::read_unaligned(pwfx) };
        let channels = wfx.nChannels;
        let sample_rate = wfx.nSamplesPerSec;
        let bits_per_sample = wfx.wBitsPerSample;
        let block_align = wfx.nBlockAlign as usize;

        let is_float = match wfx.wFormatTag {
            WAVE_FORMAT_IEEE_FLOAT => true,
            WAVE_FORMAT_PCM => false,
            WAVE_FORMAT_EXTENSIBLE => {
                let ext = unsafe { ptr::read_unaligned(pwfx.cast::<WAVEFORMATEXTENSIBLE>()) };
                let sub = ext.SubFormat;
                if sub == KSDATAFORMAT_SUBTYPE_IEEE_FLOAT {
                    true
                } else if sub == KSDATAFORMAT_SUBTYPE_PCM {
                    false
                } else {
                    return Err("Subformat audio WASAPI tidak didukung.".to_string());
                }
            }
            other => return Err(format!("Format tag audio WASAPI tidak didukung: {other}")),
        };

        if !is_float && bits_per_sample != 16 && bits_per_sample != 24 && bits_per_sample != 32 {
            return Err(format!("Kedalaman bit PCM tidak didukung: {bits_per_sample}"));
        }

        if channels == 0 || sample_rate == 0 || block_align == 0 {
            return Err("Parameter format audio WASAPI tidak valid.".to_string());
        }

        let stream_flags = if is_loopback {
            AUDCLNT_STREAMFLAGS_LOOPBACK
        } else {
            0
        };

        // Buffer 100ms (dalam satuan 100ns)
        let buffer_duration_hns: i64 = 1_000_000;
        unsafe {
            audio_client.Initialize(
                AUDCLNT_SHAREMODE_SHARED,
                stream_flags,
                buffer_duration_hns,
                0,
                pwfx,
                None,
            )
        }
        .map_err(|e| format!("Gagal menginisialisasi stream WASAPI: {e}"))?;

        let capture_client: IAudioCaptureClient = unsafe { audio_client.GetService() }
            .map_err(|e| format!("Gagal mendapatkan IAudioCaptureClient: {e}"))?;

        let wav_spec = hound::WavSpec {
            channels,
            sample_rate,
            bits_per_sample: if is_float { 32 } else { bits_per_sample.min(32) },
            sample_format: if is_float {
                hound::SampleFormat::Float
            } else {
                hound::SampleFormat::Int
            },
        };

        let writer = hound::WavWriter::create(&output_path, wav_spec)
            .map_err(|e| format!("Gagal membuat file WAV {}: {e}", output_path.display()))?;

        unsafe { audio_client.Start() }
            .map_err(|e| format!("Gagal memulai perekaman WASAPI: {e}"))?;

        Ok((
            audio_client,
            capture_client,
            writer,
            channels as usize,
            block_align,
            bits_per_sample,
            is_float,
        ))
    })();

    let (audio_client, capture_client, mut writer, channels, block_align, bits_per_sample, is_float) =
        match init_result {
            Ok(tuple) => {
                let _ = ready_tx.send(Ok(()));
                tuple
            }
            Err(err) => {
                let _ = ready_tx.send(Err(err.clone()));
                return Err(err);
            }
        };

    let mut total_frames: u64 = 0;

    while !stop_flag.load(Ordering::Relaxed) {
        let mut packet_length = match unsafe { capture_client.GetNextPacketSize() } {
            Ok(len) => len,
            Err(_) => break,
        };

        if packet_length == 0 {
            std::thread::sleep(Duration::from_millis(10));
            continue;
        }

        while packet_length > 0 && !stop_flag.load(Ordering::Relaxed) {
            let mut data_ptr: *mut u8 = ptr::null_mut();
            let mut num_frames: u32 = 0;
            let mut flags: u32 = 0;

            let got = unsafe {
                capture_client.GetBuffer(&mut data_ptr, &mut num_frames, &mut flags, None, None)
            };
            if got.is_err() {
                break;
            }

            let frames = num_frames as usize;
            let is_silent = (flags & (AUDCLNT_BUFFERFLAGS_SILENT.0 as u32)) != 0 || data_ptr.is_null();

            if is_silent {
                let sample_count = frames * channels;
                if is_float {
                    for _ in 0..sample_count {
                        let _ = writer.write_sample(0.0_f32);
                    }
                } else {
                    for _ in 0..sample_count {
                        let _ = writer.write_sample(0_i32);
                    }
                }
            } else {
                let byte_len = frames * block_align;
                let bytes = unsafe { std::slice::from_raw_parts(data_ptr, byte_len) };

                if is_float {
                    for chunk in bytes.chunks_exact(4) {
                        let val = f32::from_le_bytes([chunk[0], chunk[1], chunk[2], chunk[3]]);
                        let _ = writer.write_sample(val);
                    }
                } else if bits_per_sample == 16 {
                    for chunk in bytes.chunks_exact(2) {
                        let val = i16::from_le_bytes([chunk[0], chunk[1]]);
                        let _ = writer.write_sample(val);
                    }
                } else if bits_per_sample == 24 {
                    for chunk in bytes.chunks_exact(3) {
                        let mut b = [chunk[0], chunk[1], chunk[2], 0];
                        if b[2] & 0x80 != 0 {
                            b[3] = 0xFF;
                        }
                        let val = i32::from_le_bytes(b);
                        let _ = writer.write_sample(val);
                    }
                } else {
                    for chunk in bytes.chunks_exact(4) {
                        let val = i32::from_le_bytes([chunk[0], chunk[1], chunk[2], chunk[3]]);
                        let _ = writer.write_sample(val);
                    }
                }
            }

            total_frames += num_frames as u64;
            let _ = unsafe { capture_client.ReleaseBuffer(num_frames) };

            packet_length = match unsafe { capture_client.GetNextPacketSize() } {
                Ok(len) => len,
                Err(_) => 0,
            };
        }
    }

    let _ = unsafe { audio_client.Stop() };
    writer
        .finalize()
        .map_err(|e| format!("Gagal memfinalisasi header WAV {}: {e}", output_path.display()))?;

    Ok(total_frames)
}

#[cfg(target_os = "windows")]
fn spawn_wasapi_thread(
    output_path: PathBuf,
    is_loopback: bool,
    label: &'static str,
) -> Result<WasapiCaptureHandle, String> {
    let stop_flag = Arc::new(AtomicBool::new(false));
    let stop_clone = Arc::clone(&stop_flag);
    let path_clone = output_path.clone();
    let (ready_tx, ready_rx) = mpsc::sync_channel::<Result<(), String>>(1);

    let join_handle = std::thread::Builder::new()
        .name(if is_loopback {
            "wasapi-loopback".to_string()
        } else {
            "wasapi-mic".to_string()
        })
        .spawn(move || run_wasapi_capture(path_clone, is_loopback, stop_clone, ready_tx))
        .map_err(|e| format!("Gagal membuat thread {label}: {e}"))?;

    match ready_rx.recv_timeout(Duration::from_secs(5)) {
        Ok(Ok(())) => Ok(WasapiCaptureHandle {
            stop_flag,
            join_handle,
            wav_path: output_path,
            label,
        }),
        Ok(Err(err)) => {
            stop_flag.store(true, Ordering::Relaxed);
            let _ = join_handle.join();
            Err(err)
        }
        Err(_) => {
            stop_flag.store(true, Ordering::Relaxed);
            let _ = join_handle.join();
            Err(format!("Inisialisasi {label} melewati batas waktu."))
        }
    }
}

#[cfg(not(target_os = "windows"))]
fn spawn_wasapi_thread(
    _output_path: PathBuf,
    _is_loopback: bool,
    label: &'static str,
) -> Result<WasapiCaptureHandle, String> {
    Err(format!("{label} hanya didukung di Windows."))
}

fn finalize_wasapi_handle(handle: Option<WasapiCaptureHandle>, warnings: &mut Vec<String>) -> Option<PathBuf> {
    let h = handle?;
    h.stop_flag.store(true, Ordering::Relaxed);

    match h.join_handle.join() {
        Ok(Ok(frames)) => {
            if frames > 0 && h.wav_path.exists() {
                if let Ok(meta) = fs::metadata(&h.wav_path) {
                    if meta.len() > 44 {
                        return Some(h.wav_path);
                    }
                }
            }
            warnings.push(format!(
                "{} tidak menangkap sampel audio (file kosong/hening).",
                h.label
            ));
            None
        }
        Ok(Err(err)) => {
            warnings.push(format!("{} berhenti dengan peringatan: {err}", h.label));
            None
        }
        Err(_) => {
            warnings.push(format!("Thread {} berhenti tidak normal.", h.label));
            None
        }
    }
}

fn format_tail_errors(tail: &Arc<Mutex<VecDeque<String>>>) -> String {
    tail.lock()
        .map(|q| q.iter().cloned().collect::<Vec<_>>().join(" | "))
        .unwrap_or_default()
}

fn emit_warning(app: &AppHandle, warnings: &mut Vec<String>, message: String) {
    warnings.push(message.clone());
    let _ = app.emit("recording-warning", message);
}

#[tauri::command]
pub async fn start_recording(
    app: AppHandle,
    state: State<'_, RecorderState>,
    window_title: String,
    include_mic: bool,
    meeting_title: String,
    window_hwnd: Option<String>,
) -> Result<StartRecordingResult, String> {
    {
        let guard = state
            .0
            .lock()
            .map_err(|_| "Kunci state perekaman mengalami gangguan.".to_string())?;
        if guard.is_some() {
            return Err("Sesi perekaman masih aktif. Hentikan rekaman saat ini terlebih dahulu.".to_string());
        }
    }

    let trimmed_window = window_title.trim();
    let trimmed_hwnd = window_hwnd.as_deref().map(str::trim).unwrap_or("");
    let is_desktop_mode = trimmed_hwnd.is_empty()
        || trimmed_hwnd.eq_ignore_ascii_case(DESKTOP_CAPTURE_HWND)
        || trimmed_window.eq_ignore_ascii_case(DESKTOP_CAPTURE_TITLE);

    let resolved_title = if meeting_title.trim().is_empty() {
        if is_desktop_mode {
            "Rekaman Rapat Zoom".to_string()
        } else {
            trimmed_window.to_string()
        }
    } else {
        meeting_title.trim().to_string()
    };

    // Validasi awal jendela Zoom jika mode jendela spesifik dipilih
    #[cfg(target_os = "windows")]
    if !is_desktop_mode {
        let _ = restore_window_if_minimized(trimmed_hwnd)?;
    }

    let folder_path = create_recording_folder(&resolved_title)?;
    let raw_mkv_path = folder_path.join("raw_recording.mkv");
    let system_wav_path = folder_path.join("system_audio.wav");
    let mic_wav_path = folder_path.join("mic_audio.wav");
    let video_mp4_path = folder_path.join("video.mp4");
    let temp_audio_path = folder_path.join("temp_audio.mp3");

    let mut warnings: Vec<String> = Vec::new();

    // Thread Rust 1: WASAPI Loopback (audio output sistem / suara peserta Zoom)
    let system_capture = match spawn_wasapi_thread(
        system_wav_path.clone(),
        true,
        "Audio sistem (WASAPI Loopback)",
    ) {
        Ok(h) => Some(h),
        Err(err) => {
            emit_warning(
                &app,
                &mut warnings,
                format!("Audio sistem (WASAPI Loopback) gagal dimulai: {err}. Rekaman video tetap dilanjutkan."),
            );
            None
        }
    };

    // Thread Rust 2: WASAPI Capture mikrofon aktif (bila include_mic == true)
    let mic_capture = if include_mic {
        match spawn_wasapi_thread(
            mic_wav_path.clone(),
            false,
            "Mikrofon (WASAPI Capture)",
        ) {
            Ok(h) => Some(h),
            Err(err) => {
                emit_warning(
                    &app,
                    &mut warnings,
                    format!("Mikrofon (WASAPI Capture) gagal dimulai: {err}. Rekaman dilanjutkan tanpa mikrofon."),
                );
                None
            }
        }
    } else {
        None
    };

    let audio_enabled = system_capture.is_some() || mic_capture.is_some();
    if !audio_enabled {
        emit_warning(
            &app,
            &mut warnings,
            "Tidak ada sumber audio WASAPI yang berhasil dimulai. Rekaman berjalan tanpa suara."
                .to_string(),
        );
    }

    // Pisahkan mesin rekam menjadi 2 jalur:
    // 1. Mode "Seluruh Layar (Monitor Utama)": tetap pakai FFmpeg desktop (ddagrab -> fallback gdigrab desktop)
    // 2. Mode Jendela Spesifik (Zoom.exe HWND): pakai Windows Graphics Capture API native + pacer 15 FPS
    //    agar jendela lain di atas Zoom tidak ikut terekam (fallback aman ke gdigrab desktop bila WGC gagal)
    let backend: VideoCaptureBackend = if is_desktop_mode {
        let dda_args = build_ddagrab_desktop_args(&raw_mkv_path);
        match spawn_ffmpeg_capture(&app, &dda_args) {
            Ok((c, dn, st, None)) => VideoCaptureBackend::DesktopFfmpeg {
                child: c,
                done_notify: dn,
                stderr_tail: st,
            },
            Ok((_c, _dn, st, Some(code))) => {
                let dda_err = format_tail_errors(&st);
                emit_warning(
                    &app,
                    &mut warnings,
                    format!("Mode ddagrab tidak tersedia (kode {code:?}), beralih otomatis ke gdigrab desktop."),
                );
                let _ = dda_err;
                let gdi_args = build_gdigrab_desktop_args(&raw_mkv_path, None);
                match spawn_ffmpeg_capture(&app, &gdi_args) {
                    Ok((c2, dn2, st2, None)) => VideoCaptureBackend::DesktopFfmpeg {
                        child: c2,
                        done_notify: dn2,
                        stderr_tail: st2,
                    },
                    Ok((_c2, _dn2, st2, Some(code2))) => {
                        let mut ignore_w = Vec::new();
                        finalize_wasapi_handle(system_capture, &mut ignore_w);
                        finalize_wasapi_handle(mic_capture, &mut ignore_w);
                        let tail = format_tail_errors(&st2);
                        return Err(format!(
                            "FFmpeg gagal merekam desktop (kode {code2:?}). Detail: {tail}"
                        ));
                    }
                    Err(err2) => {
                        let mut ignore_w = Vec::new();
                        finalize_wasapi_handle(system_capture, &mut ignore_w);
                        finalize_wasapi_handle(mic_capture, &mut ignore_w);
                        return Err(err2);
                    }
                }
            }
            Err(_) => {
                let gdi_args = build_gdigrab_desktop_args(&raw_mkv_path, None);
                match spawn_ffmpeg_capture(&app, &gdi_args) {
                    Ok((c2, dn2, st2, None)) => VideoCaptureBackend::DesktopFfmpeg {
                        child: c2,
                        done_notify: dn2,
                        stderr_tail: st2,
                    },
                    Ok((_c2, _dn2, st2, Some(code2))) => {
                        let mut ignore_w = Vec::new();
                        finalize_wasapi_handle(system_capture, &mut ignore_w);
                        finalize_wasapi_handle(mic_capture, &mut ignore_w);
                        let tail = format_tail_errors(&st2);
                        return Err(format!(
                            "FFmpeg gagal merekam desktop (kode {code2:?}). Detail: {tail}"
                        ));
                    }
                    Err(err2) => {
                        let mut ignore_w = Vec::new();
                        finalize_wasapi_handle(system_capture, &mut ignore_w);
                        finalize_wasapi_handle(mic_capture, &mut ignore_w);
                        return Err(err2);
                    }
                }
            }
        }
    } else {
        #[cfg(target_os = "windows")]
        let wgc_attempt = start_wgc_pipe_capture(&app, trimmed_hwnd, &raw_mkv_path);
        #[cfg(not(target_os = "windows"))]
        let wgc_attempt: Result<VideoCaptureBackend, String> =
            Err("Windows Graphics Capture hanya didukung di Windows.".to_string());

        match wgc_attempt {
            Ok(wgc_backend) => wgc_backend,
            Err(wgc_err) => {
                emit_warning(
                    &app,
                    &mut warnings,
                    format!(
                        "Windows Graphics Capture gagal dimulai ({wgc_err}). Beralih otomatis ke metode desktop."
                    ),
                );
                #[cfg(target_os = "windows")]
                let fallback_region = match prepare_and_get_window_region(trimmed_hwnd) {
                    Ok(reg) => Some(reg),
                    Err(reg_err) => {
                        let mut ignore_w = Vec::new();
                        finalize_wasapi_handle(system_capture, &mut ignore_w);
                        finalize_wasapi_handle(mic_capture, &mut ignore_w);
                        return Err(reg_err);
                    }
                };
                #[cfg(not(target_os = "windows"))]
                let fallback_region: Option<(i32, i32, i32, i32)> = None;

                let gdi_args = build_gdigrab_desktop_args(&raw_mkv_path, fallback_region);
                match spawn_ffmpeg_capture(&app, &gdi_args) {
                    Ok((c, dn, st, None)) => VideoCaptureBackend::DesktopFfmpeg {
                        child: c,
                        done_notify: dn,
                        stderr_tail: st,
                    },
                    Ok((_c, _dn, st, Some(code))) => {
                        let mut ignore_w = Vec::new();
                        finalize_wasapi_handle(system_capture, &mut ignore_w);
                        finalize_wasapi_handle(mic_capture, &mut ignore_w);
                        let tail = format_tail_errors(&st);
                        return Err(format!(
                            "FFmpeg gagal merekam area jendela Zoom '{trimmed_window}' (kode {code:?}). Detail: {tail}"
                        ));
                    }
                    Err(err) => {
                        let mut ignore_w = Vec::new();
                        finalize_wasapi_handle(system_capture, &mut ignore_w);
                        finalize_wasapi_handle(mic_capture, &mut ignore_w);
                        return Err(err);
                    }
                }
            }
        }
    };

    let result = StartRecordingResult {
        folder_path: folder_path.to_string_lossy().to_string(),
        raw_mkv_path: raw_mkv_path.to_string_lossy().to_string(),
        audio_enabled,
        warnings: warnings.clone(),
    };

    let session = RecordingSession {
        backend,
        folder_path,
        raw_mkv_path,
        system_wav_path,
        mic_wav_path,
        video_mp4_path,
        temp_audio_path,
        system_capture,
        mic_capture,
        started_at: Instant::now(),
        warnings,
    };

    let mut guard = state
        .0
        .lock()
        .map_err(|_| "Kunci state perekaman mengalami gangguan.".to_string())?;
    *guard = Some(session);

    Ok(result)
}

#[tauri::command]
pub async fn stop_recording(
    app: AppHandle,
    state: State<'_, RecorderState>,
) -> Result<StopRecordingResult, String> {
    let mut session = {
        let mut guard = state
            .0
            .lock()
            .map_err(|_| "Kunci state perekaman mengalami gangguan.".to_string())?;
        guard
            .take()
            .ok_or_else(|| "Tidak ada sesi perekaman aktif yang dapat dihentikan.".to_string())?
    };

    let duration_sec = session.started_at.elapsed().as_secs_f64();
    let mut warnings = session.warnings.clone();

    // 1. Beri sinyal stop serentak ke WASAPI dan video capture (bila mode WGC) agar durasi sinkron
    if let Some(h) = session.system_capture.as_ref() {
        h.stop_flag.store(true, Ordering::Relaxed);
    }
    if let Some(h) = session.mic_capture.as_ref() {
        h.stop_flag.store(true, Ordering::Relaxed);
    }
    #[cfg(target_os = "windows")]
    if let VideoCaptureBackend::WgcPipe { stop_flag, .. } = &session.backend {
        stop_flag.store(true, Ordering::Relaxed);
    }

    // 2. Finalisasi kedua thread WASAPI agar header WAV valid & hentikan backend video dengan bersih
    let sys_wav = finalize_wasapi_handle(session.system_capture.take(), &mut warnings);
    let mic_wav = finalize_wasapi_handle(session.mic_capture.take(), &mut warnings);

    let backend_stderr_tail = match session.backend {
        VideoCaptureBackend::DesktopFfmpeg {
            mut child,
            done_notify,
            stderr_tail,
        } => {
            let _ = child.write(b"q\n");

            let exited_gracefully = {
                let (lock, cvar) = &*done_notify;
                let guard = lock
                    .lock()
                    .map_err(|_| "Gagal menunggu proses FFmpeg selesai.".to_string())?;
                let (result, timeout) = cvar
                    .wait_timeout_while(guard, Duration::from_secs(10), |done| done.is_none())
                    .map_err(|_| "Gagal menunggu FFmpeg menutup file MKV.".to_string())?;
                !timeout.timed_out() && result.is_some()
            };

            if !exited_gracefully {
                let _ = child.kill();
                warnings.push(
                    "FFmpeg dihentikan paksa setelah melewati batas waktu 10 detik.".to_string(),
                );
            }
            stderr_tail
        }
        #[cfg(target_os = "windows")]
        VideoCaptureBackend::WgcPipe {
            mut capture_control,
            stop_flag,
            mut ticker_handle,
            mut ffmpeg_child,
            stderr_tail,
        } => {
            stop_flag.store(true, Ordering::Relaxed);

            // Tunggu thread ticker selesai agar pipa stdin FFmpeg tertutup (drop) dengan rapi
            if let Some(th) = ticker_handle.take() {
                let _ = th.join();
            }

            // Hentikan sesi Windows Graphics Capture API
            if let Some(cc) = capture_control.take() {
                if let Err(err) = cc.stop() {
                    warnings.push(format!("Peringatan saat menghentikan WGC: {err}"));
                }
            }

            // Tunggu FFmpeg menyelesaikan penulisan raw_recording.mkv setelah stdin ditutup
            let wait_deadline = Instant::now() + Duration::from_secs(10);
            let mut exited_gracefully = false;
            while Instant::now() < wait_deadline {
                match ffmpeg_child.try_wait() {
                    Ok(Some(_)) => {
                        exited_gracefully = true;
                        break;
                    }
                    Ok(None) => std::thread::sleep(Duration::from_millis(50)),
                    Err(_) => break,
                }
            }

            if !exited_gracefully {
                let _ = ffmpeg_child.kill();
                let _ = ffmpeg_child.wait();
                warnings.push(
                    "FFmpeg (mode WGC) dihentikan paksa setelah melewati batas waktu 10 detik."
                        .to_string(),
                );
            }
            stderr_tail
        }
    };

    if !session.raw_mkv_path.exists() {
        let tail = format_tail_errors(&backend_stderr_tail);
        return Err(format!(
            "File rekaman sementara raw_recording.mkv tidak ditemukan. Detail FFmpeg: {tail}"
        ));
    }

    let raw_mkv_str = session.raw_mkv_path.to_string_lossy().to_string();
    let video_mp4_str = session.video_mp4_path.to_string_lossy().to_string();
    let temp_audio_str = session.temp_audio_path.to_string_lossy().to_string();

    // 3. Mux raw_recording.mkv + WAV WASAPI -> video.mp4
    let mut mux_args: Vec<String> = vec![
        "-y".to_string(),
        "-hide_banner".to_string(),
        "-i".to_string(),
        raw_mkv_str,
    ];

    let has_any_audio = sys_wav.is_some() || mic_wav.is_some();

    match (&sys_wav, &mic_wav) {
        (Some(sys_p), Some(mic_p)) => {
            mux_args.extend([
                "-i".to_string(),
                sys_p.to_string_lossy().to_string(),
                "-i".to_string(),
                mic_p.to_string_lossy().to_string(),
                "-filter_complex".to_string(),
                "[1:a][2:a]amix=inputs=2:duration=longest:normalize=0[aout]".to_string(),
                "-map".to_string(),
                "0:v".to_string(),
                "-map".to_string(),
                "[aout]".to_string(),
                "-c:v".to_string(),
                "copy".to_string(),
                "-c:a".to_string(),
                "aac".to_string(),
                "-b:a".to_string(),
                "128k".to_string(),
                "-movflags".to_string(),
                "+faststart".to_string(),
                video_mp4_str.clone(),
            ]);
        }
        (Some(single_p), None) | (None, Some(single_p)) => {
            mux_args.extend([
                "-i".to_string(),
                single_p.to_string_lossy().to_string(),
                "-map".to_string(),
                "0:v".to_string(),
                "-map".to_string(),
                "1:a".to_string(),
                "-c:v".to_string(),
                "copy".to_string(),
                "-c:a".to_string(),
                "aac".to_string(),
                "-b:a".to_string(),
                "128k".to_string(),
                "-movflags".to_string(),
                "+faststart".to_string(),
                video_mp4_str.clone(),
            ]);
        }
        (None, None) => {
            mux_args.extend([
                "-c:v".to_string(),
                "copy".to_string(),
                "-an".to_string(),
                "-movflags".to_string(),
                "+faststart".to_string(),
                video_mp4_str.clone(),
            ]);
        }
    }

    let mux_out = app
        .shell()
        .sidecar("ffmpeg")
        .map_err(|e| format!("Sidecar FFmpeg tidak ditemukan saat muxing: {e}"))?
        .args(&mux_args)
        .output()
        .await
        .map_err(|e| format!("Gagal menjalankan muxing FFmpeg ke MP4: {e}"))?;

    if !mux_out.status.success() {
        let err = String::from_utf8_lossy(&mux_out.stderr);
        return Err(format!("Muxing ke video.mp4 gagal: {err}"));
    }

    // 4. Ekstrak audio gabungan dari video.mp4 ke temp_audio.mp3 (mono, 24kHz, 64kbps)
    let mut final_audio_path = String::new();
    if has_any_audio {
        match extract_temp_audio_from_video(&app, &session.video_mp4_path, &session.temp_audio_path)
            .await
        {
            Ok(()) => {
                final_audio_path = temp_audio_str;
            }
            Err(err) => {
                emit_warning(
                    &app,
                    &mut warnings,
                    format!("Ekstraksi temp_audio.mp3 gagal ({err}). Video tetap tersimpan aman."),
                );
            }
        }
    }

    // 5. Hapus file mentah sementara (raw_recording.mkv, system_audio.wav, mic_audio.wav)
    if session.video_mp4_path.exists() {
        for temp in [
            &session.raw_mkv_path,
            &session.system_wav_path,
            &session.mic_wav_path,
        ] {
            if temp.exists() {
                let _ = fs::remove_file(temp);
            }
        }
    }

    Ok(StopRecordingResult {
        folder_path: session.folder_path.to_string_lossy().to_string(),
        video_path: video_mp4_str,
        audio_path: final_audio_path,
        duration_sec: (duration_sec * 100.0).round() / 100.0,
        warnings,
    })
}

/// Batas ukuran file audio aman untuk unggahan Groq Free Tier (24 MB; batas keras 25 MB).
pub const MAX_GROQ_AUDIO_BYTES: u64 = 24 * 1024 * 1024;
/// Durasi tiap potongan saat audio > 24 MB (25 menit = 1500 detik).
pub const AUDIO_CHUNK_SECONDS: u64 = 1500;

/// Ekstrak ulang audio terkompresi (mono, 16000 Hz, 48k MP3) dari file video.mp4
/// agar rapat hingga ~65 menit tetap berada di bawah batas 25 MB Groq Free Tier.
pub async fn extract_temp_audio_from_video(
    app: &AppHandle,
    video_path: &Path,
    audio_out_path: &Path,
) -> Result<(), String> {
    let audio_out = app
        .shell()
        .sidecar("ffmpeg")
        .map_err(|e| format!("Sidecar FFmpeg tidak ditemukan saat ekstraksi audio: {e}"))?
        .args([
            "-y",
            "-hide_banner",
            "-i",
            &video_path.to_string_lossy(),
            "-vn",
            "-ac",
            "1",
            "-ar",
            "16000",
            "-b:a",
            "48k",
            &audio_out_path.to_string_lossy(),
        ])
        .output()
        .await
        .map_err(|e| format!("Gagal menjalankan FFmpeg untuk temp_audio.mp3: {e}"))?;

    if !audio_out.status.success() {
        let err = String::from_utf8_lossy(&audio_out.stderr);
        return Err(format!("FFmpeg gagal mengekstrak audio: {err}"));
    }

    let meta = fs::metadata(audio_out_path)
        .map_err(|e| format!("File hasil ekstraksi audio tidak ditemukan: {e}"))?;
    if meta.len() == 0 {
        return Err("File hasil ekstraksi temp_audio.mp3 kosong (video mungkin tidak memiliki audio).".to_string());
    }

    Ok(())
}

/// Pecah file audio menjadi chunk_000.mp3, chunk_001.mp3, dst. (per 25 menit) bila > 24 MB.
/// Mengembalikan `(daftar_file_untuk_dikirim, apakah_hasil_split)`.
pub async fn prepare_audio_chunks(
    app: &AppHandle,
    audio_path: &Path,
) -> Result<(Vec<PathBuf>, bool), String> {
    let meta = fs::metadata(audio_path)
        .map_err(|e| format!("Gagal membaca ukuran file audio '{}': {e}", audio_path.display()))?;

    if meta.len() <= MAX_GROQ_AUDIO_BYTES {
        return Ok((vec![audio_path.to_path_buf()], false));
    }

    let parent = audio_path
        .parent()
        .ok_or_else(|| "Folder induk file audio tidak ditemukan.".to_string())?;

    // Bersihkan sisa chunk lama bila ada
    if let Ok(entries) = fs::read_dir(parent) {
        for entry in entries.flatten() {
            let name = entry.file_name().to_string_lossy().to_string();
            if name.starts_with("chunk_") && name.ends_with(".mp3") {
                let _ = fs::remove_file(entry.path());
            }
        }
    }

    let pattern = parent.join("chunk_%03d.mp3");
    let seg_out = app
        .shell()
        .sidecar("ffmpeg")
        .map_err(|e| format!("Sidecar FFmpeg tidak ditemukan saat memecah audio: {e}"))?
        .args([
            "-y",
            "-hide_banner",
            "-i",
            &audio_path.to_string_lossy(),
            "-f",
            "segment",
            "-segment_time",
            &AUDIO_CHUNK_SECONDS.to_string(),
            "-c",
            "copy",
            &pattern.to_string_lossy(),
        ])
        .output()
        .await
        .map_err(|e| format!("Gagal memecah audio dengan FFmpeg segment: {e}"))?;

    if !seg_out.status.success() {
        let err = String::from_utf8_lossy(&seg_out.stderr);
        return Err(format!("Pemecahan audio ke chunk MP3 gagal: {err}"));
    }

    let mut chunks: Vec<PathBuf> = Vec::new();
    let entries = fs::read_dir(parent)
        .map_err(|e| format!("Gagal membaca folder chunk audio: {e}"))?;
    for entry in entries.flatten() {
        let p = entry.path();
        if let Some(name) = p.file_name().and_then(|n| n.to_str()) {
            if name.starts_with("chunk_") && name.ends_with(".mp3") {
                chunks.push(p);
            }
        }
    }
    chunks.sort();

    if chunks.is_empty() {
        return Err("FFmpeg segment tidak menghasilkan file chunk_*.mp3.".to_string());
    }

    Ok((chunks, true))
}

fn now_epoch_millis() -> u128 {
    std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_millis())
        .unwrap_or(0)
}

#[cfg(target_os = "windows")]
fn now_iso_utc() -> String {
    use windows::Win32::System::SystemInformation::GetSystemTime;
    let st = unsafe { GetSystemTime() };
    format!(
        "{:04}-{:02}-{:02}T{:02}:{:02}:{:02}Z",
        st.wYear, st.wMonth, st.wDay, st.wHour, st.wMinute, st.wSecond
    )
}

#[cfg(not(target_os = "windows"))]
fn now_iso_utc() -> String {
    format!("{}", now_epoch_millis() / 1000)
}

fn parse_ffmpeg_duration_secs(stderr_text: &str) -> f64 {
    for line in stderr_text.lines() {
        let Some(pos) = line.find("Duration:") else {
            continue;
        };
        let rest = line[pos + "Duration:".len()..].trim();
        let token = rest.split(',').next().unwrap_or("").trim();
        let mut parts = token.split(':');
        let (Some(h), Some(m), Some(s)) = (parts.next(), parts.next(), parts.next()) else {
            continue;
        };
        if let (Ok(hh), Ok(mm), Ok(ss)) = (
            h.trim().parse::<f64>(),
            m.trim().parse::<f64>(),
            s.trim().parse::<f64>(),
        ) {
            let total = hh * 3600.0 + mm * 60.0 + ss;
            if total.is_finite() && total > 0.0 {
                return (total * 100.0).round() / 100.0;
            }
        }
    }
    0.0
}

async fn probe_media_duration_secs(app: &AppHandle, media_path: &Path) -> f64 {
    let Ok(cmd) = app.shell().sidecar("ffmpeg") else {
        return 0.0;
    };
    let Ok(output) = cmd
        .args(["-hide_banner", "-i", &media_path.to_string_lossy()])
        .output()
        .await
    else {
        return 0.0;
    };
    let stderr = String::from_utf8_lossy(&output.stderr);
    parse_ffmpeg_duration_secs(&stderr)
}

fn is_audio_extension(ext: &str) -> bool {
    matches!(ext, "mp3" | "wav" | "m4a" | "ogg" | "aac" | "flac")
}

fn is_video_extension(ext: &str) -> bool {
    matches!(ext, "mp4" | "mkv" | "mov" | "webm" | "avi")
}

#[tauri::command]
pub async fn import_local_media(
    app: AppHandle,
    db_state: State<'_, crate::db::DbState>,
    file_path: String,
    title: Option<String>,
) -> Result<ImportLocalMediaResult, String> {
    let trimmed_path = file_path.trim();
    if trimmed_path.is_empty() {
        return Err("Path file media lokal tidak boleh kosong.".to_string());
    }

    let source_path = PathBuf::from(trimmed_path);
    if !source_path.exists() || !source_path.is_file() {
        return Err(format!("File media tidak ditemukan: {trimmed_path}"));
    }

    let ext = source_path
        .extension()
        .and_then(|e| e.to_str())
        .map(|s| s.to_ascii_lowercase())
        .unwrap_or_default();

    if !is_video_extension(&ext) && !is_audio_extension(&ext) {
        return Err(format!(
            "Format file '.{ext}' belum didukung. Pilih .mp4, .mkv, .mov, .webm, .mp3, .wav, atau .m4a."
        ));
    }

    let fallback_title = source_path
        .file_stem()
        .and_then(|s| s.to_str())
        .map(|s| s.replace(['_', '-'], " ").trim().to_string())
        .filter(|s| !s.is_empty())
        .unwrap_or_else(|| "Rapat Impor Lokal".to_string());

    let meeting_title = title
        .map(|t| t.trim().to_string())
        .filter(|t| !t.is_empty())
        .unwrap_or(fallback_title);

    let folder_path = create_recording_folder(&meeting_title)?;
    let temp_audio_path = folder_path.join("temp_audio.mp3");

    let (saved_media_path, saved_file_name, saved_mime_type) = if is_video_extension(&ext) {
        let target_mp4 = folder_path.join("video.mp4");
        if ext == "mp4" {
            fs::copy(&source_path, &target_mp4)
                .map_err(|e| format!("Gagal menyalin file video ke folder rapat: {e}"))?;
            (target_mp4, "video.mp4".to_string(), "video/mp4".to_string())
        } else {
            // Coba remux cepat ke video.mp4; jika codec tidak kompatibel MP4, salin ekstensi asli
            let remux_ok = match app.shell().sidecar("ffmpeg") {
                Ok(cmd) => cmd
                    .args([
                        "-y",
                        "-hide_banner",
                        "-i",
                        &source_path.to_string_lossy(),
                        "-c",
                        "copy",
                        "-movflags",
                        "+faststart",
                        &target_mp4.to_string_lossy(),
                    ])
                    .output()
                    .await
                    .map(|o| o.status.success() && target_mp4.exists())
                    .unwrap_or(false),
                Err(_) => false,
            };

            if remux_ok {
                (target_mp4, "video.mp4".to_string(), "video/mp4".to_string())
            } else {
                let fallback_name = format!("video.{ext}");
                let fallback_target = folder_path.join(&fallback_name);
                fs::copy(&source_path, &fallback_target)
                    .map_err(|e| format!("Gagal menyalin file video ke folder rapat: {e}"))?;
                let mime = match ext.as_str() {
                    "webm" => "video/webm",
                    "mov" => "video/quicktime",
                    "mkv" => "video/x-matroska",
                    _ => "video/mp4",
                };
                (fallback_target, fallback_name, mime.to_string())
            }
        }
    } else {
        // Audio: simpan salinan asli untuk pemutaran lokal setelah temp_audio.mp3 dibersihkan
        let saved_name = format!("audio.{ext}");
        let saved_target = folder_path.join(&saved_name);
        fs::copy(&source_path, &saved_target)
            .map_err(|e| format!("Gagal menyalin file audio ke folder rapat: {e}"))?;
        let mime = match ext.as_str() {
            "wav" => "audio/wav",
            "m4a" => "audio/mp4",
            "ogg" => "audio/ogg",
            "aac" => "audio/aac",
            "flac" => "audio/flac",
            _ => "audio/mp3",
        };
        (saved_target, saved_name, mime.to_string())
    };

    // Ekstrak / konversi ke temp_audio.mp3 (mono, 16000 Hz, 48k) memakai sidecar FFmpeg
    extract_temp_audio_from_video(&app, &saved_media_path, &temp_audio_path).await?;

    let mut duration_sec = probe_media_duration_secs(&app, &saved_media_path).await;
    if duration_sec <= 0.0 {
        duration_sec = probe_media_duration_secs(&app, &temp_audio_path).await;
    }

    let meeting_id = format!("imp-{}", now_epoch_millis());
    let created_at = now_iso_utc();
    let folder_str = folder_path.to_string_lossy().to_string();
    let video_str = saved_media_path.to_string_lossy().to_string();
    let audio_str = temp_audio_path.to_string_lossy().to_string();

    let record = crate::db::MeetingRecord {
        id: meeting_id.clone(),
        title: meeting_title,
        created_at,
        duration_sec,
        status: "processing".to_string(),
        source_type: "upload".to_string(),
        local_path: video_str.clone(),
        folder_path: Some(folder_str.clone()),
        audio_path: Some(audio_str.clone()),
        file_name: saved_file_name,
        mime_type: saved_mime_type,
        has_local_blob: false,
        poster_url: None,
        executive_summary: String::new(),
        key_points: Vec::new(),
        action_items: Vec::new(),
        transcript: Vec::new(),
        last_analyzed_style: None,
        last_analyzed_language: None,
        last_analyzed_at: None,
        error_message: None,
        participants: Vec::new(),
        window_title: None,
        quality: None,
    };

    {
        let mut conn = db_state
            .0
            .lock()
            .map_err(|_| "Kunci koneksi database mengalami gangguan.".to_string())?;
        crate::db::save_meeting_conn(&mut conn, &record)?;
    }

    Ok(ImportLocalMediaResult {
        meeting_id,
        folder_path: folder_str,
        video_path: video_str,
        audio_path: audio_str,
        duration_sec,
    })
}
