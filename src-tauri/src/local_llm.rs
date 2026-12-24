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

fn parse_summary_json(raw_content: &str) -> Result<GroqSummaryResult, String> {
    let trimmed = raw_content
        .trim()
        .trim_start_matches("```json")
        .trim_start_matches("```")
        .trim_end_matches("```")
        .trim();

    if let Ok(parsed) = serde_json::from_str::<GroqSummaryResult>(trimmed) {
        return Ok(parsed);
    }

    if let (Some(start), Some(end)) = (trimmed.find('{'), trimmed.rfind('}')) {
        if start < end {
            return serde_json::from_str::<GroqSummaryResult>(&trimmed[start..=end]).map_err(|e| {
                format!("Gagal memparse JSON terstruktur dari AI Lokal (fallback): {e}")
            });
        }
    }

    Err("Respons AI Lokal tidak mengandung objek JSON yang valid.".to_string())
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

    let system_prompt = "Anda adalah notulis rapat profesional yang teliti. \
Analisis transkrip bertimestamp berikut dan hasilkan ringkasan eksekutif, poin diskusi utama (key_points), dan tindak lanjut (action_items) dalam format JSON sesuai skema. \
Jangan pernah mengarang fakta, angka, nama pembicara, atau keputusan yang tidak tertulis di transkrip. \
Untuk setiap key_point dan action_item, isi start_sec (dalam detik) dan timestamp_label (HH:MM:SS) yang merujuk langsung ke timestamp pada transkrip. \
Jika penanggung jawab atau tenggat tidak disebutkan di transkrip, isi dengan 'Belum ditugaskan' atau 'Menyesuaikan'.";

    let user_prompt = format!(
        "Bahasa terdeteksi Whisper: {}.\n{}\n\nTRANSKRIP BERTIMESTAMP:\n{}",
        detected_whisper_lang.unwrap_or("tidak diketahui"),
        lang_directive,
        transcript_text
    );

    let chat_url = format!("http://127.0.0.1:{active_port}/v1/chat/completions");
    let body = json!({
        "model": def.id,
        "temperature": 0.1,
        "response_format": build_meeting_recap_schema(),
        "messages": [
            { "role": "system", "content": system_prompt },
            { "role": "user", "content": user_prompt }
        ]
    });

    let result: Result<GroqSummaryResult, String> = async {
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
            .ok_or_else(|| "Respons llama-server tidak berisi choices[0].message.content.".to_string())?;

        parse_summary_json(content)
    }
    .await;

    // Pastikan proses llama-server.exe segera dihentikan untuk membebaskan RAM
    if let Some(mut child) = active_guard.0.take() {
        let _ = child.kill();
        let _ = child.wait();
    }

    result
}
