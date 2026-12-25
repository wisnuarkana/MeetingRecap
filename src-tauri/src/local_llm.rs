use crate::groq::{build_meeting_recap_schema, GroqSummaryResult};
use futures_util::StreamExt;
use reqwest::Client;
use serde::Serialize;
use serde_json::{json, Value};
use std::collections::VecDeque;
use std::fs;
use std::io::{BufRead, BufReader};
use std::net::TcpListener;
use std::path::{Path, PathBuf};
use std::process::{Child, Command, Stdio};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};
use sysinfo::System;
use tauri::{AppHandle, Emitter, Manager};
use tokio::io::AsyncWriteExt;

#[derive(Debug, Clone, Serialize)]
pub struct DeviceSpecs {
    pub total_ram_gb: f64,
    pub recommended_tier: String,
}

#[derive(Debug, Clone, Serialize)]
pub struct LlamaEngineStatus {
    pub available: bool,
    pub path: Option<String>,
}

#[derive(Debug, Clone)]
struct LocalModelDef {
    id: &'static str,
    name: &'static str,
    tier: &'static str,
    size_label: &'static str,
    file_name: &'static str,
    url: &'static str,
}

#[derive(Debug, Clone, Serialize)]
pub struct LocalModelStatus {
    pub id: String,
    pub name: String,
    pub tier: String,
    pub size_label: String,
    pub file_name: String,
    pub downloaded: bool,
    pub file_size_bytes: u64,
    pub file_path: String,
}

#[derive(Debug, Clone, Serialize)]
pub struct LocalModelDownloadProgress {
    pub model_id: String,
    pub downloaded_bytes: u64,
    pub total_bytes: u64,
    pub percent: u8,
}

const MODEL_CATALOG: &[LocalModelDef] = &[
    LocalModelDef {
        id: "qwen2.5-0.5b",
        name: "Qwen2.5 0.5B Instruct",
        tier: "4gb",
        size_label: "~490 MB",
        file_name: "qwen2.5-0.5b-instruct-q4_k_m.gguf",
        url: "https://huggingface.co/Qwen/Qwen2.5-0.5B-Instruct-GGUF/resolve/main/qwen2.5-0.5b-instruct-q4_k_m.gguf",
    },
    LocalModelDef {
        id: "qwen2.5-1.5b",
        name: "Qwen2.5 1.5B Instruct",
        tier: "4gb",
        size_label: "~1.12 GB",
        file_name: "qwen2.5-1.5b-instruct-q4_k_m.gguf",
        url: "https://huggingface.co/Qwen/Qwen2.5-1.5B-Instruct-GGUF/resolve/main/qwen2.5-1.5b-instruct-q4_k_m.gguf",
    },
    LocalModelDef {
        id: "qwen2.5-3b",
        name: "Qwen2.5 3B Instruct",
        tier: "8gb",
        size_label: "~2.1 GB",
        file_name: "qwen2.5-3b-instruct-q4_k_m.gguf",
        url: "https://huggingface.co/Qwen/Qwen2.5-3B-Instruct-GGUF/resolve/main/qwen2.5-3b-instruct-q4_k_m.gguf",
    },
    LocalModelDef {
        id: "qwen2.5-7b",
        name: "Qwen2.5 7B Instruct",
        tier: "16gb",
        size_label: "~4.7 GB",
        file_name: "qwen2.5-7b-instruct-q4_k_m.gguf",
        url: "https://huggingface.co/Qwen/Qwen2.5-7B-Instruct-GGUF/resolve/main/qwen2.5-7b-instruct-q4_k_m.gguf",
    },
    LocalModelDef {
        id: "qwen2.5-14b",
        name: "Qwen2.5 14B Instruct",
        tier: "32gb",
        size_label: "~9.0 GB",
        file_name: "qwen2.5-14b-instruct-q4_k_m.gguf",
        url: "https://huggingface.co/Qwen/Qwen2.5-14B-Instruct-GGUF/resolve/main/qwen2.5-14b-instruct-q4_k_m.gguf",
    },
];

fn find_model_def(model_id: &str) -> Result<&'static LocalModelDef, String> {
    let trimmed = model_id.trim();
    MODEL_CATALOG
        .iter()
        .find(|m| m.id.eq_ignore_ascii_case(trimmed))
        .ok_or_else(|| format!("Model lokal '{trimmed}' tidak ditemukan dalam katalog."))
}

fn models_dir() -> Result<PathBuf, String> {
    let documents = dirs::document_dir()
        .ok_or_else(|| "Folder Documents pengguna tidak ditemukan.".to_string())?;
    Ok(documents.join("MeetingRecap").join("models"))
}

fn model_file_path(def: &LocalModelDef) -> Result<PathBuf, String> {
    Ok(models_dir()?.join(def.file_name))
}

#[tauri::command]
pub fn get_device_specs() -> DeviceSpecs {
    let total_bytes = match System::new() {
        Ok(mut sys) => {
            sys.refresh_memory();
            sys.total_memory() as f64
        }
        Err(_) => 0.0,
    };
    let gib = total_bytes / (1024.0 * 1024.0 * 1024.0);
    let total_ram_gb = (gib * 10.0).round() / 10.0;

    let recommended_tier = if total_ram_gb <= 6.0 {
        "4gb"
    } else if total_ram_gb <= 12.0 {
        "8gb"
    } else if total_ram_gb <= 24.0 {
        "16gb"
    } else {
        "32gb"
    }
    .to_string();

    DeviceSpecs {
        total_ram_gb,
        recommended_tier,
    }
}

pub fn resolve_llama_server_path(app: &AppHandle) -> Result<PathBuf, String> {
    let mut candidates: Vec<PathBuf> = Vec::new();

    if let Ok(res_dir) = app.path().resource_dir() {
        candidates.push(res_dir.join("resources").join("llama").join("llama-server.exe"));
        candidates.push(res_dir.join("llama").join("llama-server.exe"));
    }

    if let Ok(exe_path) = std::env::current_exe() {
        if let Some(exe_dir) = exe_path.parent() {
            candidates.push(exe_dir.join("resources").join("llama").join("llama-server.exe"));
            candidates.push(exe_dir.join("llama").join("llama-server.exe"));
        }
    }

    candidates.push(
        PathBuf::from("src-tauri")
            .join("resources")
            .join("llama")
            .join("llama-server.exe"),
    );
    candidates.push(
        PathBuf::from("resources")
            .join("llama")
            .join("llama-server.exe"),
    );

    for path in candidates {
        if path.exists() && path.is_file() {
            return Ok(path);
        }
    }

    Err(
        "Engine bawaan llama-server.exe tidak ditemukan di folder resources/llama/. Pastikan aplikasi dibundel bersama folder resources/llama."
            .to_string(),
    )
}

#[tauri::command]
pub fn check_llama_server(app: AppHandle) -> LlamaEngineStatus {
    match resolve_llama_server_path(&app) {
        Ok(path) => LlamaEngineStatus {
            available: true,
            path: Some(path.to_string_lossy().to_string()),
        },
        Err(_) => LlamaEngineStatus {
            available: false,
            path: None,
        },
    }
}

#[tauri::command]
pub fn list_local_models() -> Result<Vec<LocalModelStatus>, String> {
    let dir = models_dir()?;
    let mut list = Vec::with_capacity(MODEL_CATALOG.len());

    for def in MODEL_CATALOG {
        let path = dir.join(def.file_name);
        let (downloaded, file_size_bytes) = match fs::metadata(&path) {
            Ok(meta) if meta.is_file() && meta.len() > 0 => (true, meta.len()),
            _ => (false, 0),
        };
        list.push(LocalModelStatus {
            id: def.id.to_string(),
            name: def.name.to_string(),
            tier: def.tier.to_string(),
            size_label: def.size_label.to_string(),
            file_name: def.file_name.to_string(),
            downloaded,
            file_size_bytes,
            file_path: path.to_string_lossy().to_string(),
        });
    }

    Ok(list)
}

fn emit_download_progress(
    app: &AppHandle,
    model_id: &str,
    downloaded_bytes: u64,
    total_bytes: u64,
    percent: u8,
) {
    let _ = app.emit(
        "local-model-download-progress",
        LocalModelDownloadProgress {
            model_id: model_id.to_string(),
            downloaded_bytes,
            total_bytes,
            percent: percent.min(100),
        },
    );
}

#[tauri::command]
pub async fn download_local_model(app: AppHandle, model_id: String) -> Result<String, String> {
    let def = find_model_def(&model_id)?;
    let dir = models_dir()?;
    fs::create_dir_all(&dir)
        .map_err(|e| format!("Gagal membuat folder model {}: {e}", dir.display()))?;

    let final_path = dir.join(def.file_name);
    let part_path = dir.join(format!("{}.part", def.file_name));

    // Bersihkan file .part lama jika masih ada
    if part_path.exists() {
        let _ = fs::remove_file(&part_path);
    }

    let client = Client::builder()
        .connect_timeout(Duration::from_secs(20))
        .build()
        .map_err(|e| format!("Gagal membuat HTTP client: {e}"))?;

    emit_download_progress(&app, def.id, 0, 0, 0);

    let resp = client
        .get(def.url)
        .send()
        .await
        .map_err(|e| format!("Gagal memulai unduhan model {}: {e}", def.name))?;

    if !resp.status().is_success() {
        return Err(format!(
            "Unduhan model {} gagal (HTTP {}).",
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
                .map_err(|e| format!("Koneksi unduhan model {} terputus: {e}", def.name))?;
            file.write_all(&chunk)
                .await
                .map_err(|e| format!("Gagal menulis file model ke disk: {e}"))?;
            downloaded_bytes += chunk.len() as u64;

            let percent = if total_bytes > 0 {
                ((downloaded_bytes as f64 / total_bytes as f64) * 100.0)
                    .round()
                    .clamp(0.0, 99.0) as u8
            } else {
                0
            };

            if percent != last_percent || last_emit.elapsed() >= Duration::from_millis(180) {
                last_percent = percent;
                last_emit = Instant::now();
                emit_download_progress(&app, def.id, downloaded_bytes, total_bytes, percent);
            }
        }

        file.flush()
            .await
            .map_err(|e| format!("Gagal memfinalisasi penulisan file model: {e}"))?;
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
        format!("Gagal memindahkan file model ke {}: {e}", final_path.display())
    })?;

    let final_total = if total_bytes > 0 {
        total_bytes
    } else {
        downloaded_bytes
    };
    emit_download_progress(&app, def.id, downloaded_bytes, final_total, 100);

    Ok(final_path.to_string_lossy().to_string())
}

#[tauri::command]
pub fn delete_local_model(model_id: String) -> Result<(), String> {
    let def = find_model_def(&model_id)?;
    let dir = models_dir()?;
    let final_path = dir.join(def.file_name);
    let part_path = dir.join(format!("{}.part", def.file_name));

    if final_path.exists() {
        fs::remove_file(&final_path)
            .map_err(|e| format!("Gagal menghapus model {}: {e}", def.name))?;
    }
    if part_path.exists() {
        let _ = fs::remove_file(&part_path);
    }

    Ok(())
}

/// Guard RAII agar proses llama-server.exe selalu dihentikan dan RAM bebas kembali
/// begitu respons diterima maupun saat terjadi error/panic.
struct LlamaServerGuard(Option<Child>);

impl Drop for LlamaServerGuard {
    fn drop(&mut self) {
        if let Some(mut child) = self.0.take() {
            let _ = child.kill();
            let _ = child.wait();
        }
    }
}

fn find_free_local_port() -> Result<u16, String> {
    let listener = TcpListener::bind("127.0.0.1:0")
        .map_err(|e| format!("Gagal mencari port lokal kosong untuk llama-server: {e}"))?;
    let port = listener
        .local_addr()
        .map_err(|e| format!("Gagal membaca port lokal llama-server: {e}"))?
        .port();
    Ok(port)
}

fn spawn_llama_server(
    server_path: &Path,
    model_path: &Path,
    port: u16,
    gpu_layers: &str,
) -> Result<(LlamaServerGuard, Arc<Mutex<VecDeque<String>>>), String> {
    #[cfg(target_os = "windows")]
    use std::os::windows::process::CommandExt;

    const CREATE_NO_WINDOW: u32 = 0x0800_0000;

    let mut cmd = Command::new(server_path);
    if let Some(parent) = server_path.parent() {
        cmd.current_dir(parent);
    }

    cmd.args([
        "--model",
        &model_path.to_string_lossy(),
        "--host",
        "127.0.0.1",
        "--port",
        &port.to_string(),
        "--ctx-size",
        "4096",
        "--n-gpu-layers",
        gpu_layers,
    ])
    .stdin(Stdio::null())
    .stdout(Stdio::null())
    .stderr(Stdio::piped());

    #[cfg(target_os = "windows")]
    cmd.creation_flags(CREATE_NO_WINDOW);

    let mut child = cmd
        .spawn()
        .map_err(|e| format!("Gagal menjalankan llama-server.exe: {e}"))?;

    let stderr_tail: Arc<Mutex<VecDeque<String>>> = Arc::new(Mutex::new(VecDeque::new()));
    if let Some(stderr) = child.stderr.take() {
        let tail_clone = Arc::clone(&stderr_tail);
        let _ = std::thread::Builder::new()
            .name("llama-server-stderr".to_string())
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

    Ok((LlamaServerGuard(Some(child)), stderr_tail))
}

fn format_tail(tail: &Arc<Mutex<VecDeque<String>>>) -> String {
    tail.lock()
        .map(|q| q.iter().cloned().collect::<Vec<_>>().join(" | "))
        .unwrap_or_default()
}

async fn wait_for_llama_health(
    client: &Client,
    guard: &mut LlamaServerGuard,
    stderr_tail: &Arc<Mutex<VecDeque<String>>>,
    port: u16,
) -> Result<(), String> {
    let health_url = format!("http://127.0.0.1:{port}/health");
    let deadline = Instant::now() + Duration::from_secs(45);

    while Instant::now() < deadline {
        if let Some(child) = guard.0.as_mut() {
            if let Ok(Some(status)) = child.try_wait() {
                let detail = format_tail(stderr_tail);
                return Err(format!(
                    "llama-server.exe berhenti lebih awal (kode {:?}). Detail: {detail}",
                    status.code()
                ));
            }
        }

        if let Ok(resp) = client
            .get(&health_url)
            .timeout(Duration::from_secs(2))
            .send()
            .await
        {
            if resp.status().is_success() {
                return Ok(());
            }
        }

        tokio::time::sleep(Duration::from_millis(400)).await;
    }

    let detail = format_tail(stderr_tail);
    Err(format!(
        "Timeout 45 detik menunggu llama-server.exe siap. Detail: {detail}"
    ))
}

fn strip_json_fence(raw_content: &str) -> &str {
    let trimmed = raw_content.trim();
    let without_open = trimmed
        .strip_prefix("```json")
        .or_else(|| trimmed.strip_prefix("```JSON"))
        .or_else(|| trimmed.strip_prefix("```"))
        .unwrap_or(trimmed);
    without_open
        .trim()
        .strip_suffix("```")
        .unwrap_or(without_open)
        .trim()
}

fn close_open_json_delimiters(input: &str) -> String {
    let mut stack: Vec<char> = Vec::new();
    let mut in_string = false;
    let mut escape = false;

    for ch in input.chars() {
        if escape {
            escape = false;
            continue;
        }
        if in_string {
            match ch {
                '\\' => escape = true,
                '"' => in_string = false,
                _ => {}
            }
            continue;
        }
        match ch {
            '"' => in_string = true,
            '{' | '[' => stack.push(ch),
            '}' => {
                if stack.last() == Some(&'{') {
                    stack.pop();
                }
            }
            ']' => {
                if stack.last() == Some(&'[') {
                    stack.pop();
                }
            }
            _ => {}
        }
    }

    let mut out = input.trim_end().to_string();
    if in_string {
        if escape && out.ends_with('\\') {
            out.pop();
        }
        out.push('"');
    }

    // Buang koma/titik dua menggantung sebelum menutup kurung
    loop {
        let trimmed = out.trim_end();
        if trimmed.len() != out.len() {
            out.truncate(trimmed.len());
        }
        if out.ends_with(',') || out.ends_with(':') {
            out.pop();
        } else {
            break;
        }
    }

    for opener in stack.into_iter().rev() {
        match opener {
            '{' => out.push('}'),
            '[' => out.push(']'),
            _ => {}
        }
    }
    out
}

/// Memperbaiki JSON yang terpotong (EOF) dari model kecil dengan:
/// 1) Mengambil substring mulai dari `{` pertama.
/// 2) Memotong mundur ke objek/item lengkap terakhir sebelum koma/item yang terpotong.
/// 3) Menutup otomatis tanda kutip, `]`, dan `}` yang masih terbuka berdasarkan stack karakter.
fn repair_truncated_json(raw: &str) -> String {
    let cleaned = strip_json_fence(raw);
    let Some(start_idx) = cleaned.find('{') else {
        return cleaned.to_string();
    };
    let slice = &cleaned[start_idx..];

    let mut stack: Vec<char> = Vec::new();
    let mut in_string = false;
    let mut escape = false;
    // Posisi byte aman tepat setelah objek lengkap `}` di dalam array (stack.len() == 2)
    // atau setelah pasangan key-value lengkap di objek root (koma pada stack.len() == 1).
    let mut last_complete_boundary: Option<usize> = None;

    for (idx, ch) in slice.char_indices() {
        let end_idx = idx + ch.len_utf8();
        if escape {
            escape = false;
            continue;
        }
        if in_string {
            match ch {
                '\\' => escape = true,
                '"' => in_string = false,
                _ => {}
            }
            continue;
        }
        match ch {
            '"' => in_string = true,
            '{' | '[' => stack.push(ch),
            '}' => {
                if stack.last() == Some(&'{') {
                    stack.pop();
                    if stack.len() == 2 && stack.get(1) == Some(&'[') {
                        last_complete_boundary = Some(end_idx);
                    } else if stack.is_empty() {
                        return slice[..end_idx].to_string();
                    }
                }
            }
            ']' => {
                if stack.last() == Some(&'[') {
                    stack.pop();
                    if stack.len() == 1 {
                        last_complete_boundary = Some(end_idx);
                    }
                }
            }
            ',' => {
                if stack.len() == 1 {
                    last_complete_boundary = Some(idx);
                }
            }
            _ => {}
        }
    }

    // Jika sedang di dalam objek/array yang terpotong, potong mundur ke batas lengkap terakhir
    if let Some(boundary) = last_complete_boundary {
        let rolled_back = close_open_json_delimiters(&slice[..boundary]);
        if serde_json::from_str::<Value>(&rolled_back).is_ok() {
            return rolled_back;
        }
    }

    close_open_json_delimiters(slice)
}

fn value_as_f64(val: Option<&Value>) -> f64 {
    match val {
        Some(Value::Number(n)) => n.as_f64().unwrap_or(0.0).max(0.0),
        Some(Value::String(s)) => {
            let trimmed = s.trim();
            if let Ok(num) = trimmed.parse::<f64>() {
                return num.max(0.0);
            }
            // Dukung format HH:MM:SS atau MM:SS bila model mengisi timestamp string
            let parts: Vec<&str> = trimmed.split(':').collect();
            if parts.len() == 3 {
                if let (Ok(h), Ok(m), Ok(sec)) = (
                    parts[0].parse::<f64>(),
                    parts[1].parse::<f64>(),
                    parts[2].parse::<f64>(),
                ) {
                    return (h * 3600.0 + m * 60.0 + sec).max(0.0);
                }
            } else if parts.len() == 2 {
                if let (Ok(m), Ok(sec)) = (parts[0].parse::<f64>(), parts[1].parse::<f64>()) {
                    return (m * 60.0 + sec).max(0.0);
                }
            }
            0.0
        }
        _ => 0.0,
    }
}

fn value_as_string(val: Option<&Value>, default_val: &str) -> String {
    match val {
        Some(Value::String(s)) => {
            let trimmed = s.trim();
            if trimmed.is_empty() {
                default_val.to_string()
            } else {
                trimmed.to_string()
            }
        }
        _ => default_val.to_string(),
    }
}

fn is_only_timestamp_or_junk(text: &str) -> bool {
    let trimmed = text.trim();
    if trimmed.is_empty() {
        return true;
    }
    // Tolak teks yang hanya berisi angka/timestamp/tanda baca (mis. "[01:53]" atau "[01:49, 01:58]")
    if trimmed
        .chars()
        .all(|c| c.is_ascii_digit() || matches!(c, ':' | ',' | '-' | '[' | ']' | ' ' | '\t' | '.' | ';'))
    {
        return true;
    }
    // Tolak teks tanpa kata yang bermakna (< 3 huruf)
    trimmed.chars().filter(|c| c.is_alphabetic()).count() < 3
}

/// Membersihkan awalan `[HH:MM:SS] Pembicara:` agar model lokal kecil tidak menyalin
/// tag timestamp ke dalam teks ringkasan maupun poin diskusi.
fn strip_transcript_timestamps(transcript_text: &str) -> String {
    let mut lines: Vec<String> = Vec::new();
    for raw_line in transcript_text.lines() {
        let mut line = raw_line.trim();
        if line.is_empty() {
            continue;
        }
        // Buang awalan [HH:MM:SS] atau [MM:SS]
        while let Some(rest) = line.strip_prefix('[') {
            if let Some(close_idx) = rest.find(']') {
                let inside = rest[..close_idx].trim();
                let is_ts = !inside.is_empty()
                    && inside
                        .chars()
                        .all(|c| c.is_ascii_digit() || c == ':' || c == '.' || c == ',' || c == ' ');
                if is_ts {
                    line = rest[close_idx + 1..].trim_start();
                    continue;
                }
            }
            break;
        }
        // Buang label generik "Pembicara:" atau "Speaker:"
        if let Some(after_speaker) = line
            .strip_prefix("Pembicara:")
            .or_else(|| line.strip_prefix("Speaker:"))
            .or_else(|| line.strip_prefix("Pembicara :"))
        {
            line = after_speaker.trim();
        }
        if !line.is_empty() && !is_only_timestamp_or_junk(line) {
            lines.push(line.to_string());
        }
    }
    lines.join("\n")
}

fn value_to_summary_result(root: Value) -> Result<GroqSummaryResult, String> {
    let obj = root
        .as_object()
        .ok_or_else(|| "Respons AI Lokal bukan objek JSON.".to_string())?;

    let detected_language = value_as_string(obj.get("detected_language"), "id");
    let suggested_title = value_as_string(obj.get("suggested_title"), "");
    let raw_summary = value_as_string(obj.get("executive_summary"), "");
    let executive_summary = if is_only_timestamp_or_junk(&raw_summary) {
        String::new()
    } else {
        raw_summary
    };

    let mut seen_kp: Vec<String> = Vec::new();
    let mut key_points = Vec::new();
    if let Some(arr) = obj.get("key_points").and_then(|v| v.as_array()) {
        for item in arr {
            if key_points.len() >= 4 {
                break;
            }
            let Some(kp_obj) = item.as_object() else {
                continue;
            };
            let raw_title = value_as_string(kp_obj.get("title"), "");
            let raw_desc = value_as_string(kp_obj.get("description"), "");
            let title = if is_only_timestamp_or_junk(&raw_title) {
                String::new()
            } else {
                raw_title
            };
            let description = if is_only_timestamp_or_junk(&raw_desc) {
                String::new()
            } else {
                raw_desc
            };
            // Buang key_point bila judul & isi kosong atau hanya berupa timestamp/angka
            if description.is_empty() && title.is_empty() {
                continue;
            }
            if description.is_empty() {
                continue;
            }
            let dedup_key = format!("{}|{}", title.to_lowercase(), description.to_lowercase());
            if seen_kp.contains(&dedup_key) {
                continue;
            }
            seen_kp.push(dedup_key);
            let start_sec = value_as_f64(kp_obj.get("start_sec"));
            let timestamp_label = value_as_string(kp_obj.get("timestamp_label"), "");
            key_points.push(crate::groq::GroqKeyPoint {
                title: if title.is_empty() {
                    "Poin Diskusi".to_string()
                } else {
                    title
                },
                description,
                start_sec,
                timestamp_label,
            });
        }
    }

    let mut seen_ai: Vec<String> = Vec::new();
    let mut action_items = Vec::new();
    if let Some(arr) = obj.get("action_items").and_then(|v| v.as_array()) {
        for item in arr {
            if action_items.len() >= 5 {
                break;
            }
            let Some(ai_obj) = item.as_object() else {
                continue;
            };
            let text = value_as_string(ai_obj.get("text"), "");
            if is_only_timestamp_or_junk(&text) {
                continue;
            }
            let dedup_key = text.to_lowercase();
            if seen_ai.contains(&dedup_key) {
                continue;
            }
            seen_ai.push(dedup_key);
            let assignee = value_as_string(ai_obj.get("assignee"), "Belum ditugaskan");
            let deadline = value_as_string(ai_obj.get("deadline"), "Menyesuaikan");
            let start_sec = value_as_f64(ai_obj.get("start_sec"));
            let timestamp_label = value_as_string(ai_obj.get("timestamp_label"), "");
            action_items.push(crate::groq::GroqActionItem {
                text,
                assignee,
                deadline,
                start_sec,
                timestamp_label,
            });
        }
    }

    Ok(GroqSummaryResult {
        detected_language,
        suggested_title,
        executive_summary,
        key_points,
        action_items,
    })
}

fn parse_summary_json(raw_content: &str) -> Result<GroqSummaryResult, String> {
    let trimmed = strip_json_fence(raw_content);

    // 1. Parse langsung ke serde_json::Value (toleran terhadap field opsional yang kurang lengkap)
    if let Ok(val) = serde_json::from_str::<Value>(trimmed) {
        return value_to_summary_result(val);
    }

    // 2. Ekstrak blok `{ ... }` terluar jika ada teks pembungkus
    if let (Some(start), Some(end)) = (trimmed.find('{'), trimmed.rfind('}')) {
        if start < end {
            if let Ok(val) = serde_json::from_str::<Value>(&trimmed[start..=end]) {
                return value_to_summary_result(val);
            }
        }
    }

    // 3. Perbaiki JSON yang terpotong (EOF) karena pengulangan/limit token model kecil
    let repaired = repair_truncated_json(trimmed);
    if let Ok(val) = serde_json::from_str::<Value>(&repaired) {
        return value_to_summary_result(val);
    }

    // 4. Fallback terakhir: tutup langsung delimiter yang terbuka tanpa rollback
    let slice = trimmed.find('{').map(|i| &trimmed[i..]).unwrap_or(trimmed);
    let direct_closed = close_open_json_delimiters(slice);
    serde_json::from_str::<Value>(&direct_closed)
        .map_err(|e| format!("Gagal memparse JSON terstruktur dari AI Lokal (fallback): {e}"))
        .and_then(value_to_summary_result)
}

pub async fn analyze_transcript_with_local_llm(
    app: &AppHandle,
    model_id: &str,
    transcript_text: &str,
    detected_whisper_lang: Option<&str>,
    language_pref: &str,
) -> Result<GroqSummaryResult, String> {
    let def = find_model_def(model_id)?;
    let model_path = model_file_path(def)?;
    if !model_path.exists() {
        return Err(format!(
            "Model {} belum diunduh. Buka Pengaturan -> Lokal (Bawaan Aplikasi) lalu klik Unduh.",
            def.name
        ));
    }

    let server_path = resolve_llama_server_path(app)?;
    let client = Client::builder()
        .connect_timeout(Duration::from_secs(10))
        .build()
        .map_err(|e| format!("Gagal menginisialisasi HTTP client lokal: {e}"))?;

    // Percobaan 1: --n-gpu-layers auto (memanfaatkan GPU/Vulkan bila tersedia)
    let port_auto = find_free_local_port()?;
    let (mut active_guard, active_port) = match spawn_llama_server(&server_path, &model_path, port_auto, "auto") {
        Ok((mut guard, tail)) => match wait_for_llama_health(&client, &mut guard, &tail, port_auto).await {
            Ok(()) => (guard, port_auto),
            Err(_auto_err) => {
                // Pastikan proses percobaan pertama mati sebelum retry CPU murni
                drop(guard);
                let port_cpu = find_free_local_port()?;
                let (mut cpu_guard, cpu_tail) =
                    spawn_llama_server(&server_path, &model_path, port_cpu, "0")?;
                wait_for_llama_health(&client, &mut cpu_guard, &cpu_tail, port_cpu).await?;
                (cpu_guard, port_cpu)
            }
        },
        Err(_) => {
            let port_cpu = find_free_local_port()?;
            let (mut cpu_guard, cpu_tail) =
                spawn_llama_server(&server_path, &model_path, port_cpu, "0")?;
            wait_for_llama_health(&client, &mut cpu_guard, &cpu_tail, port_cpu).await?;
            (cpu_guard, port_cpu)
        }
    };

    let lang_directive = match language_pref.trim().to_ascii_lowercase().as_str() {
        "en" => "Tulis executive_summary, key_points, dan action_items dalam Bahasa Inggris profesional.",
        "id" => "Tulis executive_summary, key_points, dan action_items dalam Bahasa Indonesia profesional.",
        _ => "Gunakan bahasa dominan yang dipakai dalam transkrip rapat.",
    };

    // Bersihkan teks transkrip dari tag timestamp berulang agar model kecil tidak menyalin [00:12] ke isi ringkasan
    let clean_dialogue = strip_transcript_timestamps(transcript_text);
    let dialogue_for_prompt = if clean_dialogue.is_empty() {
        transcript_text
    } else {
        &clean_dialogue
    };

    let system_prompt = "Anda adalah notulis rapat profesional yang ringkas dan teliti. \
Analisis teks dialog rapat berikut dan kembalikan SATU objek JSON ringkas sesuai skema tanpa teks tambahan di luar JSON. \
Aturan wajib:\n\
- executive_summary: 1 paragraf ringkas (maksimal 3 kalimat) yang menjelaskan inti pembahasan rapat.\n\
- key_points: maksimal 4 item singkat; title dan description WAJIB berupa kalimat pembahasan nyata, DILARANG berisi timestamp atau angka saja.\n\
- action_items: maksimal 5 item konkret (kosongkan array [] jika tidak ada).\n\
- Jangan mengarang fakta atau keputusan yang tidak ada di dialog.\n\
- Jika penanggung jawab/tenggat tidak disebut, isi 'Belum ditugaskan' / 'Menyesuaikan'.\n\
Contoh item key_points yang BENAR:\n\
{\"title\": \"Jadwal Rilis Produk\", \"description\": \"Tim menyepakati uji coba internal dilakukan minggu depan sebelum peluncuran publik.\", \"start_sec\": 0, \"timestamp_label\": \"00:00:00\"}";

    let user_prompt = format!(
        "Bahasa terdeteksi Whisper: {}.\n{}\n\nTEKS DIALOG RAPAT:\n{}",
        detected_whisper_lang.unwrap_or("tidak diketahui"),
        lang_directive,
        dialogue_for_prompt
    );

    let chat_url = format!("http://127.0.0.1:{active_port}/v1/chat/completions");
    let body = json!({
        "model": def.id,
        "max_tokens": 1024,
        "temperature": 0.1,
        "repeat_penalty": 1.25,
        "frequency_penalty": 0.3,
        "response_format": build_meeting_recap_schema(),
        "messages": [
            { "role": "system", "content": system_prompt },
            { "role": "user", "content": user_prompt }
        ]
    });

    let result: Result<GroqSummaryResult, String> = async {
        let json_attempt: Result<GroqSummaryResult, String> = async {
            let resp = client
                .post(&chat_url)
                .timeout(Duration::from_secs(300))
                .json(&body)
                .send()
                .await
                .map_err(|e| format!("Gagal mengirim permintaan ke llama-server lokal: {e}"))?;

            if !resp.status().is_success() {
                let status = resp.status();
                let err_body = resp.text().await.unwrap_or_default();
                return Err(format!(
                    "Analisis AI Lokal ({}) gagal (HTTP {status}): {err_body}",
                    def.name
                ));
            }

            let raw: Value = resp
                .json()
                .await
                .map_err(|e| format!("Gagal membaca respons JSON dari llama-server: {e}"))?;

            let content = raw
                .pointer("/choices/0/message/content")
                .and_then(|v| v.as_str())
                .ok_or_else(|| {
                    "Respons llama-server tidak berisi choices[0].message.content.".to_string()
                })?;

            parse_summary_json(content)
        }
        .await;

        let mut summary = match json_attempt {
            Ok(parsed) => parsed,
            Err(_) => GroqSummaryResult {
                detected_language: if language_pref.trim().eq_ignore_ascii_case("en") {
                    "en".to_string()
                } else {
                    "id".to_string()
                },
                suggested_title: String::new(),
                executive_summary: String::new(),
                key_points: Vec::new(),
                action_items: Vec::new(),
            },
        };

        // Fallback plain-text (tanpa JSON schema) jika executive_summary kosong pada model kecil
        if summary.executive_summary.trim().is_empty() {
            let fallback_instruction = if language_pref.trim().eq_ignore_ascii_case("en") {
                "Summarize the following meeting in 1 clear English paragraph (max 4 sentences):"
            } else {
                "Ringkas isi rapat berikut dalam 1 paragraf bahasa Indonesia yang jelas:"
            };

            let fallback_body = json!({
                "model": def.id,
                "max_tokens": 320,
                "temperature": 0.2,
                "repeat_penalty": 1.2,
                "frequency_penalty": 0.25,
                "messages": [
                    {
                        "role": "system",
                        "content": "Anda adalah notulis rapat. Tulis 1 paragraf ringkasan teks biasa yang jelas tanpa format JSON, tanpa markdown, dan tanpa timestamp."
                    },
                    {
                        "role": "user",
                        "content": format!("{fallback_instruction}\n\n{dialogue_for_prompt}")
                    }
                ]
            });

            if let Ok(resp) = client
                .post(&chat_url)
                .timeout(Duration::from_secs(180))
                .json(&fallback_body)
                .send()
                .await
            {
                if resp.status().is_success() {
                    if let Ok(raw) = resp.json::<Value>().await {
                        if let Some(plain_text) = raw
                            .pointer("/choices/0/message/content")
                            .and_then(|v| v.as_str())
                        {
                            let cleaned = plain_text.trim().trim_matches('"').trim();
                            if !cleaned.is_empty() && !is_only_timestamp_or_junk(cleaned) {
                                summary.executive_summary = cleaned.to_string();
                            }
                        }
                    }
                }
            }
        }

        if summary.executive_summary.trim().is_empty()
            && summary.key_points.is_empty()
            && summary.action_items.is_empty()
        {
            return Err(format!(
                "AI Lokal ({}) gagal menghasilkan ringkasan yang valid maupun fallback teks biasa. Coba gunakan model yang lebih besar seperti Qwen2.5 1.5B atau 3B.",
                def.name
            ));
        }

        Ok(summary)
    }
    .await;

    // Pastikan proses llama-server.exe segera dihentikan untuk membebaskan RAM
    if let Some(mut child) = active_guard.0.take() {
        let _ = child.kill();
        let _ = child.wait();
    }

    result
}

pub async fn ask_question_with_local_llm(
    app: &AppHandle,
    model_id: &str,
    messages: Vec<Value>,
) -> Result<String, String> {
    let def = find_model_def(model_id)?;
    let model_path = model_file_path(def)?;
    if !model_path.exists() {
        return Err(format!(
            "Model AI Lokal ({}) belum diunduh. Buka Pengaturan -> Lokal (Bawaan Aplikasi) lalu klik Unduh.",
            def.name
        ));
    }

    let server_path = resolve_llama_server_path(app)?;
    let client = Client::builder()
        .connect_timeout(Duration::from_secs(10))
        .build()
        .map_err(|e| format!("Gagal menginisialisasi HTTP client lokal: {e}"))?;

    let port_auto = find_free_local_port()?;
    let (mut active_guard, active_port) =
        match spawn_llama_server(&server_path, &model_path, port_auto, "auto") {
            Ok((mut guard, tail)) => {
                match wait_for_llama_health(&client, &mut guard, &tail, port_auto).await {
                    Ok(()) => (guard, port_auto),
                    Err(_) => {
                        drop(guard);
                        let port_cpu = find_free_local_port()?;
                        let (mut cpu_guard, cpu_tail) =
                            spawn_llama_server(&server_path, &model_path, port_cpu, "0")?;
                        wait_for_llama_health(&client, &mut cpu_guard, &cpu_tail, port_cpu).await?;
                        (cpu_guard, port_cpu)
                    }
                }
            }
            Err(_) => {
                let port_cpu = find_free_local_port()?;
                let (mut cpu_guard, cpu_tail) =
                    spawn_llama_server(&server_path, &model_path, port_cpu, "0")?;
                wait_for_llama_health(&client, &mut cpu_guard, &cpu_tail, port_cpu).await?;
                (cpu_guard, port_cpu)
            }
        };

    let chat_url = format!("http://127.0.0.1:{active_port}/v1/chat/completions");
    let body = json!({
        "model": def.id,
        "max_tokens": 768,
        "temperature": 0.2,
        "repeat_penalty": 1.2,
        "frequency_penalty": 0.25,
        "messages": messages
    });

    let result: Result<String, String> = async {
        let resp = client
            .post(&chat_url)
            .timeout(Duration::from_secs(180))
            .json(&body)
            .send()
            .await
            .map_err(|e| format!("Gagal mengirim pertanyaan ke llama-server lokal: {e}"))?;

        if !resp.status().is_success() {
            let status = resp.status();
            let err_body = resp.text().await.unwrap_or_default();
            return Err(format!(
                "AI Lokal Q&A ({}) gagal (HTTP {status}): {err_body}",
                def.name
            ));
        }

        let raw: Value = resp
            .json()
            .await
            .map_err(|e| format!("Gagal membaca respons JSON dari llama-server: {e}"))?;

        raw.pointer("/choices/0/message/content")
            .and_then(|v| v.as_str())
            .map(|s| s.trim().to_string())
            .filter(|s| !s.is_empty())
            .ok_or_else(|| "Respons AI Lokal kosong atau tidak valid.".to_string())
    }
    .await;

    if let Some(mut child) = active_guard.0.take() {
        let _ = child.kill();
        let _ = child.wait();
    }

    result
}
