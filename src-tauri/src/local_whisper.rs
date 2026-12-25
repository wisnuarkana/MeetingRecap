use crate::groq::{format_hhmmss, MergedTranscriptLine};
use futures_util::StreamExt;
use reqwest::Client;
use serde::{Deserialize, Serialize};
use std::fs::{self, OpenOptions};
use std::io::Write;
use std::path::{Path, PathBuf};
use std::process::{Command, Stdio};
use std::time::{Duration, Instant};
use tauri::{AppHandle, Emitter, Manager};
use tauri_plugin_shell::ShellExt;
use tokio::io::AsyncWriteExt;

#[derive(Debug, Clone, Serialize)]
pub struct WhisperEngineStatus {
    pub available: bool,
    pub path: Option<String>,
}

#[derive(Debug, Clone)]
struct LocalWhisperModelDef {
    id: &'static str,
    name: &'static str,
    tier: &'static str,
    tier_label: &'static str,
    size_label: &'static str,
    file_name: &'static str,
    url: &'static str,
}

#[derive(Debug, Clone, Serialize)]
pub struct LocalWhisperModelStatus {
    pub id: String,
    pub name: String,
    pub tier: String,
    pub tier_label: String,
    pub size_label: String,
    pub file_name: String,
    pub downloaded: bool,
    pub file_size_bytes: u64,
    pub file_path: String,
}

#[derive(Debug, Clone, Serialize)]
pub struct LocalWhisperDownloadProgress {
    pub model_id: String,
    pub downloaded_bytes: u64,
    pub total_bytes: u64,
    pub percent: u8,
}

const WHISPER_MODEL_CATALOG: &[LocalWhisperModelDef] = &[
    LocalWhisperModelDef {
        id: "whisper-tiny",
        name: "Whisper Tiny",
        tier: "4gb",
        tier_label: "RAM 4 GB — Cepat",
        size_label: "~75 MB",
        file_name: "ggml-tiny.bin",
        url: "https://huggingface.co/ggerganov/whisper.cpp/resolve/main/ggml-tiny.bin",
    },
    LocalWhisperModelDef {
        id: "whisper-base",
        name: "Whisper Base",
        tier: "8gb",
        tier_label: "RAM 8 GB — Seimbang",
        size_label: "~142 MB",
        file_name: "ggml-base.bin",
        url: "https://huggingface.co/ggerganov/whisper.cpp/resolve/main/ggml-base.bin",
    },
    LocalWhisperModelDef {
        id: "whisper-small",
        name: "Whisper Small",
        tier: "16gb",
        tier_label: "RAM 16 GB+ — Akurat",
        size_label: "~466 MB",
        file_name: "ggml-small.bin",
        url: "https://huggingface.co/ggerganov/whisper.cpp/resolve/main/ggml-small.bin",
    },
];

fn find_whisper_def(model_id: &str) -> Result<&'static LocalWhisperModelDef, String> {
    let trimmed = model_id.trim();
    WHISPER_MODEL_CATALOG
        .iter()
        .find(|m| m.id.eq_ignore_ascii_case(trimmed))
        .ok_or_else(|| format!("Model Whisper lokal '{trimmed}' tidak ditemukan dalam katalog."))
}

fn meetingrecap_base_dir() -> Result<PathBuf, String> {
    let documents = dirs::document_dir()
        .ok_or_else(|| "Folder Documents pengguna tidak ditemukan.".to_string())?;
    Ok(documents.join("MeetingRecap"))
}

fn whisper_models_dir() -> Result<PathBuf, String> {
    Ok(meetingrecap_base_dir()?.join("models").join("whisper"))
}

fn whisper_log_path() -> Result<PathBuf, String> {
    let base = meetingrecap_base_dir()?;
    fs::create_dir_all(&base)
        .map_err(|e| format!("Gagal membuat folder log {}: {e}", base.display()))?;
    Ok(base.join("whisper_local.log"))
}

pub fn resolve_whisper_cli_path(app: &AppHandle) -> Result<PathBuf, String> {
    let mut candidates: Vec<PathBuf> = Vec::new();

    if let Ok(res_dir) = app.path().resource_dir() {
        candidates.push(res_dir.join("resources").join("whisper").join("whisper-cli.exe"));
        candidates.push(res_dir.join("whisper").join("whisper-cli.exe"));
    }

    if let Ok(exe_path) = std::env::current_exe() {
        if let Some(exe_dir) = exe_path.parent() {
            candidates.push(exe_dir.join("resources").join("whisper").join("whisper-cli.exe"));
            candidates.push(exe_dir.join("whisper").join("whisper-cli.exe"));
        }
    }

    candidates.push(
        PathBuf::from("src-tauri")
            .join("resources")
            .join("whisper")
            .join("whisper-cli.exe"),
    );
    candidates.push(
        PathBuf::from("resources")
            .join("whisper")
            .join("whisper-cli.exe"),
    );

    for path in candidates {
        if path.exists() && path.is_file() {
            return Ok(path);
        }
    }

    Err(
        "Engine bawaan whisper-cli.exe tidak ditemukan di folder resources/whisper/. Pastikan aplikasi dibundel bersama folder resources/whisper."
            .to_string(),
    )
}

#[tauri::command]
pub fn check_whisper_cli(app: AppHandle) -> WhisperEngineStatus {
    match resolve_whisper_cli_path(&app) {
        Ok(path) => WhisperEngineStatus {
            available: true,
            path: Some(path.to_string_lossy().to_string()),
        },
        Err(_) => WhisperEngineStatus {
            available: false,
            path: None,
        },
    }
}

#[tauri::command]
pub fn list_local_whisper_models() -> Result<Vec<LocalWhisperModelStatus>, String> {
    let dir = whisper_models_dir()?;
    let mut list = Vec::with_capacity(WHISPER_MODEL_CATALOG.len());

    for def in WHISPER_MODEL_CATALOG {
        let path = dir.join(def.file_name);
        let (downloaded, file_size_bytes) = match fs::metadata(&path) {
            Ok(meta) if meta.is_file() && meta.len() > 0 => (true, meta.len()),
            _ => (false, 0),
        };
        list.push(LocalWhisperModelStatus {
            id: def.id.to_string(),
            name: def.name.to_string(),
            tier: def.tier.to_string(),
            tier_label: def.tier_label.to_string(),
            size_label: def.size_label.to_string(),
            file_name: def.file_name.to_string(),
            downloaded,
            file_size_bytes,
            file_path: path.to_string_lossy().to_string(),
        });
    }

    Ok(list)
}

fn emit_whisper_download_progress(
    app: &AppHandle,
    model_id: &str,
    downloaded_bytes: u64,
    total_bytes: u64,
    percent: u8,
) {
    let _ = app.emit(
        "local-whisper-download-progress",
        LocalWhisperDownloadProgress {
            model_id: model_id.to_string(),
            downloaded_bytes,
            total_bytes,
            percent: percent.min(100),
        },
    );
}

#[tauri::command]
pub async fn download_local_whisper_model(
    app: AppHandle,
    model_id: String,
) -> Result<String, String> {
    let def = find_whisper_def(&model_id)?;
    let dir = whisper_models_dir()?;
    fs::create_dir_all(&dir)
        .map_err(|e| format!("Gagal membuat folder model Whisper {}: {e}", dir.display()))?;

    let final_path = dir.join(def.file_name);
    let part_path = dir.join(format!("{}.part", def.file_name));

    if part_path.exists() {
        let _ = fs::remove_file(&part_path);
    }

    let client = Client::builder()
        .connect_timeout(Duration::from_secs(20))
        .build()
        .map_err(|e| format!("Gagal membuat HTTP client: {e}"))?;

    emit_whisper_download_progress(&app, def.id, 0, 0, 0);

    let resp = client
        .get(def.url)
        .send()
        .await
        .map_err(|e| format!("Gagal memulai unduhan {}: {e}", def.name))?;

    if !resp.status().is_success() {
        return Err(format!(
            "Unduhan {} gagal (HTTP {}).",
            def.name,
            resp.status()
        ));
    }

    let total_bytes = resp.content_length().unwrap_or(0);
    let mut file = tokio::fs::File::create(&part_path)
        .await
        .map_err(|e| format!("Gagal membuat file sementara {}: {e}", part_path.display()))?;

    let mut stream = resp.bytes_stream();
    let mut downloaded_bytes: u64 = 0;
    let mut last_emit = Instant::now();
    let mut last_percent: u8 = 0;

    let download_result: Result<(), String> = async {
        while let Some(chunk_res) = stream.next().await {
            let chunk = chunk_res
                .map_err(|e| format!("Koneksi unduhan {} terputus: {e}", def.name))?;
            file.write_all(&chunk)
                .await
                .map_err(|e| format!("Gagal menulis file model Whisper: {e}"))?;
            downloaded_bytes += chunk.len() as u64;

            let percent = if total_bytes > 0 {
                ((downloaded_bytes as f64 / total_bytes as f64) * 100.0)
                    .round()
                    .clamp(0.0, 99.0) as u8
            } else {
                0
            };

            if percent != last_percent || last_emit.elapsed() >= Duration::from_millis(160) {
                last_percent = percent;
                last_emit = Instant::now();
                emit_whisper_download_progress(&app, def.id, downloaded_bytes, total_bytes, percent);
            }
        }

        file.flush()
            .await
            .map_err(|e| format!("Gagal memfinalisasi file model Whisper: {e}"))?;
        Ok(())
    }
    .await;

    drop(file);

    if let Err(err) = download_result {
        let _ = fs::remove_file(&part_path);
        return Err(err);
    }

    if final_path.exists() {
        let _ = fs::remove_file(&final_path);
    }

    fs::rename(&part_path, &final_path).map_err(|e| {
        let _ = fs::remove_file(&part_path);
        format!(
            "Gagal memindahkan model Whisper ke {}: {e}",
            final_path.display()
        )
    })?;

    let final_total = if total_bytes > 0 {
        total_bytes
    } else {
        downloaded_bytes
    };
    emit_whisper_download_progress(&app, def.id, downloaded_bytes, final_total, 100);

    Ok(final_path.to_string_lossy().to_string())
}

#[tauri::command]
pub fn delete_local_whisper_model(model_id: String) -> Result<(), String> {
    let def = find_whisper_def(&model_id)?;
    let dir = whisper_models_dir()?;
    let final_path = dir.join(def.file_name);
    let part_path = dir.join(format!("{}.part", def.file_name));

    if final_path.exists() {
        fs::remove_file(&final_path)
            .map_err(|e| format!("Gagal menghapus {}: {e}", def.name))?;
    }
    if part_path.exists() {
        let _ = fs::remove_file(&part_path);
    }

    Ok(())
}

#[derive(Debug, Deserialize)]
struct WhisperCppOffsets {
    #[serde(default)]
    from: f64,
    #[serde(default)]
    to: f64,
}

#[derive(Debug, Deserialize)]
struct WhisperCppSegment {
    #[serde(default)]
    offsets: Option<WhisperCppOffsets>,
    #[serde(default)]
    text: String,
}

#[derive(Debug, Deserialize)]
struct WhisperCppOutput {
    #[serde(default)]
    transcription: Vec<WhisperCppSegment>,
}

fn append_whisper_log_header(log_path: &Path, message: &str) {
    if let Ok(mut f) = OpenOptions::new().create(true).append(true).open(log_path) {
        let _ = writeln!(f, "\n--- {message} ---");
    }
}

fn cleanup_temp_files(wav_path: &Path, json_path: &Path) {
    if wav_path.exists() {
        let _ = fs::remove_file(wav_path);
    }
    if json_path.exists() {
        let _ = fs::remove_file(json_path);
    }
}

pub async fn transcribe_audio_locally(
    app: &AppHandle,
    audio_path: &Path,
    whisper_model_id: &str,
    _language_pref: &str,
) -> Result<Vec<MergedTranscriptLine>, String> {
    let resolved_id = if whisper_model_id.trim().is_empty() {
        "whisper-base"
    } else {
        whisper_model_id.trim()
    };
    let def = find_whisper_def(resolved_id)?;
    let model_path = whisper_models_dir()?.join(def.file_name);

    if !model_path.exists() {
        return Err(format!(
            "Model transkripsi {} belum diunduh. Buka Pengaturan -> Lokal (Bawaan Aplikasi) lalu klik Unduh pada bagian Model Transkripsi Suara (Whisper Lokal).",
            def.name
        ));
    }

    let cli_path = resolve_whisper_cli_path(app)?;
    let work_dir = audio_path
        .parent()
        .map(Path::to_path_buf)
        .unwrap_or_else(|| PathBuf::from("."));

    let wav_path = work_dir.join("temp_whisper.wav");
    let output_prefix = work_dir.join("temp_whisper_out");
    let json_path = work_dir.join("temp_whisper_out.json");

    cleanup_temp_files(&wav_path, &json_path);

    // 1. Konversi audio input ke WAV 16 kHz mono 16-bit PCM via sidecar FFmpeg
    let conv_out = app
        .shell()
        .sidecar("ffmpeg")
        .map_err(|e| format!("Sidecar FFmpeg tidak ditemukan untuk konversi Whisper: {e}"))?
        .args([
            "-y",
            "-hide_banner",
            "-i",
            &audio_path.to_string_lossy(),
            "-ar",
            "16000",
            "-ac",
            "1",
            "-c:a",
            "pcm_s16le",
            &wav_path.to_string_lossy(),
        ])
        .output()
        .await
        .map_err(|e| format!("Gagal mengonversi audio ke WAV 16kHz PCM: {e}"))?;

    if !conv_out.status.success() || !wav_path.exists() {
        let err = String::from_utf8_lossy(&conv_out.stderr);
        cleanup_temp_files(&wav_path, &json_path);
        return Err(format!("Konversi temp_whisper.wav gagal: {err}"));
    }

    // 2. Jalankan whisper-cli.exe dengan stdout/stderr diarahkan ke Documents/MeetingRecap/whisper_local.log
    let log_path = whisper_log_path()?;
    let cpu_threads = std::thread::available_parallelism()
        .map(|n| n.get().clamp(1, 8))
        .unwrap_or(4);

    append_whisper_log_header(
        &log_path,
        &format!(
            "whisper-cli model={} threads={} wav={}",
            def.id,
            cpu_threads,
            wav_path.display()
        ),
    );

    let cli_for_task = cli_path.clone();
    let model_for_task = model_path.clone();
    let wav_for_task = wav_path.clone();
    let prefix_for_task = output_prefix.clone();
    let log_for_task = log_path.clone();

    let run_res = tokio::task::spawn_blocking(move || -> Result<(), String> {
        #[cfg(target_os = "windows")]
        use std::os::windows::process::CommandExt;

        const CREATE_NO_WINDOW: u32 = 0x0800_0000;

        let stdout_file = OpenOptions::new()
            .create(true)
            .append(true)
            .open(&log_for_task)
            .map_err(|e| format!("Gagal membuka file log Whisper: {e}"))?;
        let stderr_file = stdout_file
            .try_clone()
            .map_err(|e| format!("Gagal menyalin handle file log Whisper: {e}"))?;

        let mut cmd = Command::new(&cli_for_task);
        if let Some(parent) = cli_for_task.parent() {
            cmd.current_dir(parent);
        }

        cmd.args([
            "-m",
            &model_for_task.to_string_lossy(),
            "-f",
            &wav_for_task.to_string_lossy(),
            "-l",
            "auto",
            "-oj",
            "-of",
            &prefix_for_task.to_string_lossy(),
            "-t",
            &cpu_threads.to_string(),
        ])
        .stdin(Stdio::null())
        .stdout(Stdio::from(stdout_file))
        .stderr(Stdio::from(stderr_file));

        #[cfg(target_os = "windows")]
        cmd.creation_flags(CREATE_NO_WINDOW);

        let status = cmd
            .status()
            .map_err(|e| format!("Gagal menjalankan whisper-cli.exe: {e}"))?;

        if !status.success() {
            return Err(format!(
                "Transkripsi Whisper lokal gagal (kode {:?}). Periksa log di {}.",
                status.code(),
                log_for_task.display()
            ));
        }
        Ok(())
    })
    .await
    .map_err(|e| format!("Thread transkripsi Whisper berhenti tidak normal: {e}"))?;

    if let Err(err) = run_res {
        cleanup_temp_files(&wav_path, &json_path);
        return Err(err);
    }

    // 3. Baca hasil JSON & pastikan file sementara selalu dihapus
    let read_parse_res = (|| -> Result<Vec<MergedTranscriptLine>, String> {
        let json_raw = fs::read_to_string(&json_path).map_err(|e| {
            format!(
                "File hasil transkripsi Whisper ({}) tidak ditemukan: {e}. Cek log di {}.",
                json_path.display(),
                log_path.display()
            )
        })?;

        let parsed: WhisperCppOutput = serde_json::from_str(&json_raw)
            .map_err(|e| format!("Gagal membaca JSON hasil whisper-cli: {e}"))?;

        let mut lines: Vec<MergedTranscriptLine> = Vec::new();
        for seg in parsed.transcription {
            let content = seg.text.trim().to_string();
            if content.is_empty()
                || content.eq_ignore_ascii_case("[BLANK_AUDIO]")
                || content.eq_ignore_ascii_case("(BLANK_AUDIO)")
            {
                continue;
            }
            let (start_sec, end_sec) = match seg.offsets {
                Some(off) => {
                    let s = (off.from / 1000.0).max(0.0);
                    let e = (off.to / 1000.0).max(s);
                    (s, e)
                }
                None => (0.0, 0.0),
            };
            lines.push(MergedTranscriptLine {
                start_sec,
                end_sec,
                timestamp_label: format_hhmmss(start_sec),
                speaker: "Pembicara".to_string(),
                content,
            });
        }

        if lines.is_empty() {
            return Err("Whisper lokal tidak menemukan ucapan pada file audio ini.".to_string());
        }

        Ok(lines)
    })();

    cleanup_temp_files(&wav_path, &json_path);
    read_parse_res
}
