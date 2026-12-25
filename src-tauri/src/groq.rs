use crate::credentials;
use crate::db::{self, ActionItem, DbState, KeyPoint, MeetingRecord, TranscriptSegment};
use crate::recorder;
use reqwest::header::{AUTHORIZATION, RETRY_AFTER};
use reqwest::multipart::{Form, Part};
use reqwest::{Client, StatusCode};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::path::{Path, PathBuf};
use std::time::{Duration, SystemTime, UNIX_EPOCH};
use tauri::{AppHandle, Emitter, State};

const GROQ_API_BASE: &str = "https://api.groq.com/openai/v1";
const WHISPER_MODEL: &str = "whisper-large-v3-turbo";
const DEFAULT_LLM_MODEL: &str = "openai/gpt-oss-20b";
const ALLOWED_LLM_MODELS: &[&str] = &[
    "openai/gpt-oss-20b",
    "openai/gpt-oss-120b",
    "qwen/qwen3.8-27b",
];
const MAX_RATE_LIMIT_RETRIES: usize = 2;

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ProcessingStageEvent {
    pub meeting_id: String,
    pub stage: String,
    pub step: u8,
    pub total_steps: u8,
    pub message: String,
}

#[derive(Debug, Clone, Deserialize)]
struct WhisperSegment {
    #[serde(default)]
    start: f64,
    #[serde(default)]
    end: f64,
    #[serde(default)]
    text: String,
}

#[derive(Debug, Clone, Deserialize)]
struct WhisperVerboseResponse {
    #[serde(default)]
    language: Option<String>,
    #[serde(default)]
    duration: Option<f64>,
    #[serde(default)]
    text: String,
    #[serde(default)]
    segments: Vec<WhisperSegment>,
}

#[derive(Debug, Clone)]
pub(crate) struct MergedTranscriptLine {
    pub(crate) start_sec: f64,
    pub(crate) end_sec: f64,
    pub(crate) timestamp_label: String,
    pub(crate) speaker: String,
    pub(crate) content: String,
}

#[derive(Debug, Deserialize)]
pub(crate) struct GroqKeyPoint {
    pub(crate) title: String,
    pub(crate) description: String,
    pub(crate) start_sec: f64,
    #[allow(dead_code)]
    pub(crate) timestamp_label: String,
}

#[derive(Debug, Deserialize)]
pub(crate) struct GroqActionItem {
    pub(crate) text: String,
    pub(crate) assignee: String,
    pub(crate) deadline: String,
    pub(crate) start_sec: f64,
    #[allow(dead_code)]
    pub(crate) timestamp_label: String,
}

#[derive(Debug, Deserialize)]
pub(crate) struct GroqSummaryResult {
    pub(crate) detected_language: String,
    pub(crate) suggested_title: String,
    pub(crate) executive_summary: String,
    #[serde(default)]
    pub(crate) key_points: Vec<GroqKeyPoint>,
    #[serde(default)]
    pub(crate) action_items: Vec<GroqActionItem>,
}

fn emit_stage(app: &AppHandle, meeting_id: &str, stage: &str, step: u8, message: &str) {
    let _ = app.emit(
        "processing-stage",
        ProcessingStageEvent {
            meeting_id: meeting_id.to_string(),
            stage: stage.to_string(),
            step,
            total_steps: 5,
            message: message.to_string(),
        },
    );
}

pub(crate) fn format_hhmmss(seconds: f64) -> String {
    let safe = if seconds.is_finite() && seconds > 0.0 {
        seconds.floor() as u64
    } else {
        0
    };
    let hh = safe / 3600;
    let mm = (safe % 3600) / 60;
    let ss = safe % 60;
    format!("{hh:02}:{mm:02}:{ss:02}")
}

fn now_epoch_millis() -> u128 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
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

fn resolve_llm_model(model_pref: Option<&str>) -> &'static str {
    if let Some(raw) = model_pref.map(|s| s.trim()) {
        for allowed in ALLOWED_LLM_MODELS {
            if raw.eq_ignore_ascii_case(allowed) {
                return allowed;
            }
        }
    }
    DEFAULT_LLM_MODEL
}

fn parse_retry_after_secs(headers: &reqwest::header::HeaderMap, fallback_attempt: usize) -> u64 {
    if let Some(val) = headers.get(RETRY_AFTER).and_then(|v| v.to_str().ok()) {
        if let Ok(secs) = val.trim().parse::<f64>() {
            return secs.ceil().clamp(1.0, 60.0) as u64;
        }
    }
    (2 * (fallback_attempt as u64 + 1)).min(30)
}

pub(crate) fn build_meeting_recap_json_schema() -> Value {
    json!({
        "type": "object",
        "additionalProperties": false,
        "required": [
            "detected_language",
            "suggested_title",
            "executive_summary",
            "key_points",
            "action_items"
        ],
        "properties": {
            "detected_language": {
                "type": "string",
                "description": "Kode bahasa dominan rapat: 'id', 'en', atau 'mixed'."
            },
            "suggested_title": {
                "type": "string",
                "description": "Judul rapat singkat dan jelas (maksimal 6-8 kata)."
            },
            "executive_summary": {
                "type": "string",
                "description": "Ringkasan eksekutif rapat yang jelas, fokus pada keputusan utama dan tindak lanjut."
            },
            "key_points": {
                "type": "array",
                "items": {
                    "type": "object",
                    "additionalProperties": false,
                    "required": ["title", "description", "start_sec", "timestamp_label"],
                    "properties": {
                        "title": { "type": "string" },
                        "description": { "type": "string" },
                        "start_sec": { "type": "number" },
                        "timestamp_label": { "type": "string" }
                    }
                }
            },
            "action_items": {
                "type": "array",
                "items": {
                    "type": "object",
                    "additionalProperties": false,
                    "required": ["text", "assignee", "deadline", "start_sec", "timestamp_label"],
                    "properties": {
                        "text": { "type": "string" },
                        "assignee": { "type": "string" },
                        "deadline": { "type": "string" },
                        "start_sec": { "type": "number" },
                        "timestamp_label": { "type": "string" }
                    }
                }
            }
        }
    })
}

pub(crate) fn build_meeting_recap_schema() -> Value {
    json!({
        "type": "json_schema",
        "json_schema": {
            "name": "meeting_recap",
            "strict": true,
            "schema": build_meeting_recap_json_schema()
        }
    })
}

async fn transcribe_chunk_with_groq(
    app: &AppHandle,
    meeting_id: &str,
    client: &Client,
    api_key: &str,
    chunk_path: &Path,
    language_pref: &str,
    chunk_idx: usize,
    total_chunks: usize,
) -> Result<WhisperVerboseResponse, String> {
    let bytes = tokio::fs::read(chunk_path)
        .await
        .map_err(|e| format!("Gagal membaca file audio '{}': {e}", chunk_path.display()))?;
    let file_name = chunk_path
        .file_name()
        .and_then(|n| n.to_str())
        .unwrap_or("temp_audio.mp3")
        .to_string();

    let url = format!("{GROQ_API_BASE}/audio/transcriptions");
    let auth_header = format!("Bearer {api_key}");
    let lang_lower = language_pref.trim().to_ascii_lowercase();
    let explicit_lang = match lang_lower.as_str() {
        "id" | "en" => Some(lang_lower),
        _ => None,
    };

    for attempt in 0..=MAX_RATE_LIMIT_RETRIES {
        let file_part = Part::bytes(bytes.clone())
            .file_name(file_name.clone())
            .mime_str("audio/mpeg")
            .map_err(|e| format!("Gagal menyiapkan MIME multipart audio: {e}"))?;

        let mut form = Form::new()
            .part("file", file_part)
            .text("model", WHISPER_MODEL)
            .text("response_format", "verbose_json")
            .text("timestamp_granularities[]", "segment");

        if let Some(ref lang) = explicit_lang {
            form = form.text("language", lang.clone());
        }

        let resp = client
            .post(&url)
            .header(AUTHORIZATION, &auth_header)
            .timeout(Duration::from_secs(180))
            .multipart(form)
            .send()
            .await
            .map_err(|e| format!("Gagal menghubungi Groq Whisper API: {e}"))?;

        if resp.status() == StatusCode::TOO_MANY_REQUESTS && attempt < MAX_RATE_LIMIT_RETRIES {
            let wait_secs = parse_retry_after_secs(resp.headers(), attempt);
            emit_stage(
                app,
                meeting_id,
                "transcribing",
                1,
                &format!(
                    "Rate limit Groq (429) pada bagian {}/{}. Menunggu {wait_secs} detik lalu mencoba ulang...",
                    chunk_idx + 1,
                    total_chunks
                ),
            );
            tokio::time::sleep(Duration::from_secs(wait_secs)).await;
            continue;
        }

        if !resp.status().is_success() {
            let status = resp.status();
            let body = resp.text().await.unwrap_or_default();
            return Err(format!(
                "Transkripsi Groq Whisper gagal (HTTP {status}): {body}"
            ));
        }

        let parsed: WhisperVerboseResponse = resp
            .json()
            .await
            .map_err(|e| format!("Gagal memparse respons JSON Whisper dari Groq: {e}"))?;
        return Ok(parsed);
    }

    Err("Transkripsi Groq gagal setelah batas percobaan ulang rate limit (HTTP 429).".to_string())
}

async fn analyze_transcript_with_groq(
    app: &AppHandle,
    meeting_id: &str,
    client: &Client,
    api_key: &str,
    model: &str,
    transcript_text: &str,
    detected_whisper_lang: Option<&str>,
    language_pref: &str,
) -> Result<GroqSummaryResult, String> {
    let lang_directive = match language_pref.trim().to_ascii_lowercase().as_str() {
        "en" => "Tulis executive_summary, key_points, dan action_items dalam Bahasa Inggris profesional.",
        "id" => "Tulis executive_summary, key_points, dan action_items dalam Bahasa Indonesia profesional.",
        _ => "Gunakan bahasa dominan yang dipakai dalam transkrip rapat.",
    };

    let system_prompt = "Anda adalah notulis rapat profesional yang teliti. \
Analisis transkrip bertimestamp berikut dan hasilkan ringkasan eksekutif, poin diskusi utama (key_points), dan tindak lanjut (action_items). \
Jangan pernah mengarang fakta, angka, nama pembicara, atau keputusan yang tidak tertulis di transkrip. \
Untuk setiap key_point dan action_item, isi start_sec (dalam detik) dan timestamp_label (HH:MM:SS) yang merujuk langsung ke timestamp pada transkrip. \
Jika penanggung jawab atau tenggat tidak disebutkan di transkrip, isi dengan 'Belum ditugaskan' atau 'Menyesuaikan'.";

    let user_prompt = format!(
        "Bahasa terdeteksi Whisper: {}.\n{}\n\nTRANSKRIP BERTIMESTAMP:\n{}",
        detected_whisper_lang.unwrap_or("tidak diketahui"),
        lang_directive,
        transcript_text
    );

    let url = format!("{GROQ_API_BASE}/chat/completions");
    let auth_header = format!("Bearer {api_key}");
    let body = json!({
        "model": model,
        "temperature": 0.1,
        "response_format": build_meeting_recap_schema(),
        "messages": [
            { "role": "system", "content": system_prompt },
            { "role": "user", "content": user_prompt }
        ]
    });

    for attempt in 0..=MAX_RATE_LIMIT_RETRIES {
        let resp = client
            .post(&url)
            .header(AUTHORIZATION, &auth_header)
            .timeout(Duration::from_secs(120))
            .json(&body)
            .send()
            .await
            .map_err(|e| format!("Gagal menghubungi Groq Chat Completions API: {e}"))?;

        if resp.status() == StatusCode::TOO_MANY_REQUESTS && attempt < MAX_RATE_LIMIT_RETRIES {
            let wait_secs = parse_retry_after_secs(resp.headers(), attempt);
            emit_stage(
                app,
                meeting_id,
                "analyzing",
                2,
                &format!(
                    "Rate limit Groq (429) saat analisis. Menunggu {wait_secs} detik lalu mencoba ulang..."
                ),
            );
            tokio::time::sleep(Duration::from_secs(wait_secs)).await;
            continue;
        }

        if !resp.status().is_success() {
            let status = resp.status();
            let err_body = resp.text().await.unwrap_or_default();
            return Err(format!(
                "Analisis Groq ({model}) gagal (HTTP {status}): {err_body}"
            ));
        }

        let raw: Value = resp
            .json()
            .await
            .map_err(|e| format!("Gagal membaca respons JSON Groq Chat Completions: {e}"))?;

        let content = raw
            .pointer("/choices/0/message/content")
            .and_then(|v| v.as_str())
            .ok_or_else(|| "Respons Groq tidak berisi konten JSON di choices[0].message.content.".to_string())?;

        let cleaned = content
            .trim()
            .trim_start_matches("```json")
            .trim_start_matches("```")
            .trim_end_matches("```")
            .trim();

        return serde_json::from_str::<GroqSummaryResult>(cleaned)
            .map_err(|e| format!("Gagal memparse JSON terstruktur dari Groq: {e}"));
    }

    Err("Analisis Groq gagal setelah batas percobaan ulang rate limit (HTTP 429).".to_string())
}

fn safe_delete_audio_file(path: &Path) {
    // Pengaman ganda: jangan pernah menghapus file video .mp4
    let is_mp4 = path
        .extension()
        .and_then(|e| e.to_str())
        .map(|s| s.eq_ignore_ascii_case("mp4"))
        .unwrap_or(false);
    if is_mp4 {
        return;
    }

    if path.exists() {
        let _ = std::fs::remove_file(path);
    }
}

#[tauri::command]
pub async fn process_meeting_with_groq(
    app: AppHandle,
    state: State<'_, DbState>,
    meeting_id: String,
    audio_path: String,
    language_pref: String,
    model_pref: Option<String>,
    ai_provider: Option<String>,
    local_model_id: Option<String>,
    whisper_model_id: Option<String>,
) -> Result<MeetingRecord, String> {
    let use_local = ai_provider
        .as_deref()
        .map(|s| s.trim().eq_ignore_ascii_case("local"))
        .unwrap_or(false);
    let resolved_local_model = local_model_id.unwrap_or_default().trim().to_string();
    let resolved_whisper_model = whisper_model_id.unwrap_or_default().trim().to_string();

    // Mode AI Lokal 100% offline — jangan membaca atau mewajibkan Groq API Key
    let api_key = if use_local {
        if resolved_whisper_model.is_empty() {
            return Err(
                "Model Transkripsi Whisper Lokal belum dipilih. Buka Pengaturan -> Lokal (Bawaan Aplikasi) lalu unduh dan pilih model Whisper."
                    .to_string(),
            );
        }
        if resolved_local_model.is_empty() {
            return Err(
                "Model AI Lokal (Qwen GGUF) belum dipilih. Buka Pengaturan -> Lokal (Bawaan Aplikasi) lalu unduh dan pilih model."
                    .to_string(),
            );
        }
        String::new()
    } else {
        credentials::get_api_key()?
            .map(|k| k.trim().to_string())
            .filter(|k| !k.is_empty())
            .ok_or_else(|| {
                "API_KEY_MISSING: Groq API Key (gsk_...) belum disimpan. Silakan buka menu Pengaturan untuk menyimpan API Key ke Windows Credential Manager, atau beralih ke Mode Lokal (100% Offline)."
                    .to_string()
            })?
    };

    // Tentukan file audio aktif; bila temp_audio.mp3 sudah dihapus, ekstrak ulang dari video.mp4
    let existing_video_path: Option<String> = {
        let conn = state
            .0
            .lock()
            .map_err(|_| "Kunci koneksi database mengalami gangguan.".to_string())?;
        db::get_meeting_conn(&conn, &meeting_id)?.map(|m| m.local_path)
    };

    let resolved_audio_path: PathBuf = {
        let candidate = PathBuf::from(audio_path.trim());
        if !audio_path.trim().is_empty() && candidate.exists() {
            candidate
        } else if let Some(video_str) = existing_video_path.as_deref() {
            let video_path = Path::new(video_str);
            if !video_str.trim().is_empty() && video_path.exists() {
                emit_stage(
                    &app,
                    &meeting_id,
                    "transcribing",
                    1,
                    "Mengekstrak ulang temp_audio.mp3 (16kHz, 48k) dari video.mp4...",
                );
                let target_audio = video_path
                    .parent()
                    .map(|p| p.join("temp_audio.mp3"))
                    .unwrap_or_else(|| PathBuf::from("temp_audio.mp3"));

                recorder::extract_temp_audio_from_video(&app, video_path, &target_audio)
                    .await
                    .inspect_err(|err| emit_stage(&app, &meeting_id, "error", 1, err))?;

                target_audio
            } else {
                return Err(format!(
                    "File audio sementara maupun video.mp4 tidak ditemukan di disk ({video_str})."
                ));
            }
        } else {
            return Err(format!("File audio sementara tidak ditemukan: {audio_path}"));
        }
    };

    let client = Client::builder()
        .connect_timeout(Duration::from_secs(20))
        .build()
        .map_err(|e| format!("Gagal menginisialisasi HTTP client: {e}"))?;

    // Pecah chunk hanya untuk batas 25 MB Groq Cloud API
    let (chunks, is_split) = if use_local {
        (vec![resolved_audio_path.clone()], false)
    } else {
        recorder::prepare_audio_chunks(&app, &resolved_audio_path)
            .await
            .inspect_err(|err| emit_stage(&app, &meeting_id, "error", 1, err))?
    };

    let llm_model = resolve_llm_model(model_pref.as_deref());

    // Step 1 & Step 2 dalam blok agar cleanup file sementara selalu dieksekusi setelahnya
    let pipeline_result: Result<(Vec<MergedTranscriptLine>, GroqSummaryResult), String> = async {
        let (merged, detected_whisper_lang): (Vec<MergedTranscriptLine>, Option<String>) =
            if use_local {
                emit_stage(
                    &app,
                    &meeting_id,
                    "transcribing",
                    1,
                    &format!(
                        "Mentranskripsi audio secara offline dengan Whisper lokal ({resolved_whisper_model})..."
                    ),
                );
                let lines = crate::local_whisper::transcribe_audio_locally(
                    &app,
                    &resolved_audio_path,
                    &resolved_whisper_model,
                    &language_pref,
                )
                .await?;
                (lines, None)
            } else {
                let total_chunks = chunks.len();
                let mut cloud_merged: Vec<MergedTranscriptLine> = Vec::new();
                let mut offset_sec: f64 = 0.0;
                let mut cloud_lang: Option<String> = None;

                for (idx, chunk_path) in chunks.iter().enumerate() {
                    let msg = if total_chunks > 1 {
                        format!(
                            "Mentranskripsi audio bagian {}/{} dengan {WHISPER_MODEL}...",
                            idx + 1,
                            total_chunks
                        )
                    } else {
                        format!("Mentranskripsi audio dengan Groq {WHISPER_MODEL}...")
                    };
                    emit_stage(&app, &meeting_id, "transcribing", 1, &msg);

                    let resp = transcribe_chunk_with_groq(
                        &app,
                        &meeting_id,
                        &client,
                        &api_key,
                        chunk_path,
                        &language_pref,
                        idx,
                        total_chunks,
                    )
                    .await?;

                    if cloud_lang.is_none() {
                        cloud_lang = resp.language.clone();
                    }

                    let mut max_end_in_chunk: f64 = 0.0;
                    if resp.segments.is_empty() && !resp.text.trim().is_empty() {
                        let start = offset_sec.max(0.0);
                        let dur = resp
                            .duration
                            .unwrap_or(recorder::AUDIO_CHUNK_SECONDS as f64)
                            .max(1.0);
                        cloud_merged.push(MergedTranscriptLine {
                            start_sec: start,
                            end_sec: start + dur,
                            timestamp_label: format_hhmmss(start),
                            speaker: "Pembicara".to_string(),
                            content: resp.text.trim().to_string(),
                        });
                        max_end_in_chunk = dur;
                    } else {
                        for seg in resp.segments {
                            let content = seg.text.trim().to_string();
                            if content.is_empty() {
                                continue;
                            }
                            let start = (offset_sec + seg.start).max(0.0);
                            let end = (offset_sec + seg.end).max(start);
                            if seg.end > max_end_in_chunk {
                                max_end_in_chunk = seg.end;
                            }
                            cloud_merged.push(MergedTranscriptLine {
                                start_sec: start,
                                end_sec: end,
                                timestamp_label: format_hhmmss(start),
                                speaker: "Pembicara".to_string(),
                                content,
                            });
                        }
                    }

                    let chunk_step_dur = resp
                        .duration
                        .filter(|d| d.is_finite() && *d > 0.0)
                        .unwrap_or_else(|| {
                            if max_end_in_chunk > 0.0 {
                                max_end_in_chunk
                            } else {
                                recorder::AUDIO_CHUNK_SECONDS as f64
                            }
                        });
                    offset_sec += chunk_step_dur;
                }

                if cloud_merged.is_empty() {
                    return Err("Groq Whisper tidak menemukan ucapan pada file audio ini.".to_string());
                }
                (cloud_merged, cloud_lang)
            };

        let transcript_text = merged
            .iter()
            .map(|seg| format!("[{}] {}: {}", seg.timestamp_label, seg.speaker, seg.content))
            .collect::<Vec<_>>()
            .join("\n");

        let summary = if use_local {
            emit_stage(
                &app,
                &meeting_id,
                "analyzing",
                2,
                &format!(
                    "Menyusun ringkasan, poin utama, dan action items secara offline dengan {resolved_local_model}..."
                ),
            );
            crate::local_llm::analyze_transcript_with_local_llm(
                &app,
                &resolved_local_model,
                &transcript_text,
                detected_whisper_lang.as_deref(),
                &language_pref,
            )
            .await?
        } else {
            emit_stage(
                &app,
                &meeting_id,
                "analyzing",
                2,
                &format!("Menyusun ringkasan, poin utama, dan action items dengan {llm_model}..."),
            );
            analyze_transcript_with_groq(
                &app,
                &meeting_id,
                &client,
                &api_key,
                llm_model,
                &transcript_text,
                detected_whisper_lang.as_deref(),
                &language_pref,
            )
            .await?
        };

        Ok((merged, summary))
    }
    .await;

    // Step 3: Cleanup file chunk dan temp_audio.mp3 lokal (video.mp4 tetap aman)
    emit_stage(
        &app,
        &meeting_id,
        "cleaning_up",
        3,
        "Membersihkan file audio sementara lokal (video.mp4 tetap aman)...",
    );

    if is_split {
        for chunk in &chunks {
            safe_delete_audio_file(chunk);
        }
    }

    let (merged_transcript, summary) = match pipeline_result {
        Ok(data) => {
            safe_delete_audio_file(&resolved_audio_path);
            data
        }
        Err(err) => {
            emit_stage(&app, &meeting_id, "error", 3, &err);
            return Err(err);
        }
    };

    // Step 4: Simpan ke SQLite
    emit_stage(
        &app,
        &meeting_id,
        "saving",
        4,
        "Menyimpan ringkasan, action items, dan transkrip Whisper ke SQLite...",
    );

    let stamp = now_epoch_millis();
    let analyzed_at = now_iso_utc();
    let normalized_lang = {
        let lower = summary.detected_language.trim().to_ascii_lowercase();
        if lower.starts_with("en") {
            "en".to_string()
        } else {
            "id".to_string()
        }
    };

    let updated_meeting = {
        let mut conn = state
            .0
            .lock()
            .map_err(|_| "Kunci koneksi database mengalami gangguan.".to_string())?;

        let existing = db::get_meeting_conn(&conn, &meeting_id)?;
        let mut record = existing.unwrap_or_else(|| MeetingRecord {
            id: meeting_id.clone(),
            title: "Rapat Baru".to_string(),
            created_at: analyzed_at.clone(),
            duration_sec: 0.0,
            status: "done".to_string(),
            source_type: "desktop_record".to_string(),
            local_path: String::new(),
            folder_path: None,
            audio_path: None,
            file_name: "video.mp4".to_string(),
            mime_type: "video/mp4".to_string(),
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
        });

        let suggested = summary.suggested_title.trim();
        if !suggested.is_empty() {
            record.title = suggested.to_string();
        }
        record.executive_summary = summary.executive_summary.trim().to_string();
        record.key_points = summary
            .key_points
            .into_iter()
            .enumerate()
            .map(|(idx, kp)| KeyPoint {
                id: format!("kp-{meeting_id}-{stamp}-{idx}"),
                title: kp.title,
                description: kp.description,
                timestamp_sec: kp.start_sec.max(0.0),
            })
            .collect();
        record.action_items = summary
            .action_items
            .into_iter()
            .enumerate()
            .map(|(idx, item)| ActionItem {
                id: format!("ai-{meeting_id}-{stamp}-{idx}"),
                text: item.text,
                assignee: if item.assignee.trim().is_empty() {
                    "Belum ditugaskan".to_string()
                } else {
                    item.assignee
                },
                deadline: if item.deadline.trim().is_empty() {
                    "Menyesuaikan".to_string()
                } else {
                    item.deadline
                },
                timestamp_sec: item.start_sec.max(0.0),
                completed: false,
            })
            .collect();
        record.transcript = merged_transcript
            .into_iter()
            .enumerate()
            .map(|(idx, seg)| TranscriptSegment {
                id: format!("tr-{meeting_id}-{stamp}-{idx}"),
                start_sec: seg.start_sec,
                end_sec: seg.end_sec,
                speaker: seg.speaker,
                text: seg.content,
            })
            .collect();

        if record.duration_sec <= 0.0 {
            if let Some(last) = record.transcript.last() {
                record.duration_sec = last.end_sec;
            }
        }

        record.status = "done".to_string();
        record.audio_path = None;
        record.error_message = None;
        record.last_analyzed_language = Some(normalized_lang);
        record.last_analyzed_at = Some(analyzed_at);

        db::save_meeting_conn(&mut conn, &record)?;
        record
    };

    let done_msg = if use_local {
        format!(
            "Analisis AI Lokal ({resolved_local_model}) selesai! Ringkasan, action items, dan transkrip Whisper telah disimpan."
        )
    } else {
        "Analisis Groq selesai! Ringkasan, action items, dan transkrip Whisper telah disimpan."
            .to_string()
    };
    emit_stage(&app, &meeting_id, "completed", 5, &done_msg);

    Ok(updated_meeting)
}

const MAX_QA_HISTORY_MESSAGES: usize = 6;
/// Batas karakter konteks transkrip (~14.000 karakter) agar aman di batas TPM Groq Free Tier.
const MAX_QA_TRANSCRIPT_CHARS: usize = 14_000;

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct QaMessage {
    pub role: String,
    pub content: String,
}

fn truncate_utf8_chars(text: &str, max_chars: usize) -> (String, bool) {
    if text.chars().count() <= max_chars {
        return (text.to_string(), false);
    }
    let truncated: String = text.chars().take(max_chars).collect();
    (truncated, true)
}

#[tauri::command]
pub async fn ask_meeting_question(
    app: AppHandle,
    state: State<'_, DbState>,
    meeting_id: String,
    question: String,
    history: Vec<QaMessage>,
    model_pref: Option<String>,
    ai_provider: Option<String>,
    local_model_id: Option<String>,
) -> Result<String, String> {
    let clean_question = question.trim();
    if clean_question.is_empty() {
        return Err("Pertanyaan tidak boleh kosong.".to_string());
    }

    let use_local = ai_provider
        .as_deref()
        .map(|s| s.trim().eq_ignore_ascii_case("local"))
        .unwrap_or(false);
    let resolved_local_model = local_model_id.unwrap_or_default().trim().to_string();

    // Mode AI Lokal tidak membaca maupun memerlukan Groq API Key
    let api_key = if use_local {
        if resolved_local_model.is_empty() {
            return Err(
                "Model AI Lokal belum dipilih. Buka Pengaturan -> Lokal (Bawaan Aplikasi) lalu unduh dan pilih model."
                    .to_string(),
            );
        }
        String::new()
    } else {
        credentials::get_api_key()?
            .map(|k| k.trim().to_string())
            .filter(|k| !k.is_empty())
            .ok_or_else(|| {
                "Groq API Key (gsk_...) belum disimpan. Silakan buka menu Pengaturan untuk menyimpan API Key ke Windows Credential Manager, atau beralih ke Mode Lokal (100% Offline)."
                    .to_string()
            })?
    };

    let meeting = {
        let conn = state
            .0
            .lock()
            .map_err(|_| "Kunci koneksi database mengalami gangguan.".to_string())?;
        db::get_meeting_conn(&conn, &meeting_id)?
            .ok_or_else(|| "Data rapat tidak ditemukan di database lokal.".to_string())?
    };

    let action_items_text = if meeting.action_items.is_empty() {
        "(Belum ada action items yang tercatat)".to_string()
    } else {
        meeting
            .action_items
            .iter()
            .enumerate()
            .map(|(i, item)| {
                let status = if item.completed { "Selesai" } else { "Belum selesai" };
                format!(
                    "{}. [{}] {} (PIC: {}, Tenggat: {}, Status: {status})",
                    i + 1,
                    format_hhmmss(item.timestamp_sec),
                    item.text,
                    item.assignee,
                    item.deadline
                )
            })
            .collect::<Vec<_>>()
            .join("\n")
    };

    let raw_transcript = if meeting.transcript.is_empty() {
        "(Transkrip belum tersedia)".to_string()
    } else {
        meeting
            .transcript
            .iter()
            .map(|seg| {
                format!(
                    "[{}] {}: {}",
                    format_hhmmss(seg.start_sec),
                    seg.speaker,
                    seg.text.trim()
                )
            })
            .collect::<Vec<_>>()
            .join("\n")
    };

    let (transcript_context, was_truncated) =
        truncate_utf8_chars(&raw_transcript, MAX_QA_TRANSCRIPT_CHARS);
    let transcript_note = if was_truncated {
        "\n...(sebagian akhir transkrip dipotong agar sesuai batas token Groq Free Tier)..."
    } else {
        ""
    };

    let summary_context = if meeting.executive_summary.trim().is_empty() {
        "(Ringkasan eksekutif belum tersedia)".to_string()
    } else {
        meeting.executive_summary.trim().to_string()
    };

    let system_prompt = format!(
        "Anda adalah asisten tanya-jawab rapat yang sangat akurat dan jujur.\n\
Aturan wajib:\n\
1. Jawab HANYA berdasarkan transkrip, ringkasan eksekutif, dan action items rapat di bawah ini.\n\
2. Jika informasi tidak disebutkan di dalam rapat, katakan terus terang bahwa hal tersebut tidak disebutkan di dalam rapat (jangan mengarang atau berspekulasi).\n\
3. Jawab ringkas, jelas, dan langsung ke inti dalam bahasa yang sama dengan pertanyaan pengguna.\n\
4. Setiap kali merujuk momen tertentu dari transkrip, sertakan timestamp persis dalam format [HH:MM:SS] agar pengguna bisa langsung melompat ke videonya.\n\n\
JUDUL RAPAT: {}\n\n\
RINGKASAN EKSEKUTIF:\n{}\n\n\
ACTION ITEMS:\n{}\n\n\
TRANSKRIP BERTIMESTAMP:\n{}{}",
        meeting.title, summary_context, action_items_text, transcript_context, transcript_note
    );

    let mut messages: Vec<Value> = vec![json!({
        "role": "system",
        "content": system_prompt
    })];

    let recent_start = history.len().saturating_sub(MAX_QA_HISTORY_MESSAGES);
    for msg in &history[recent_start..] {
        let role = msg.role.trim().to_ascii_lowercase();
        let content = msg.content.trim();
        if (role == "user" || role == "assistant") && !content.is_empty() {
            messages.push(json!({
                "role": role,
                "content": content
            }));
        }
    }

    messages.push(json!({
        "role": "user",
        "content": clean_question
    }));

    if use_local {
        return crate::local_llm::ask_question_with_local_llm(
            &app,
            &resolved_local_model,
            messages,
        )
        .await;
    }

    let llm_model = resolve_llm_model(model_pref.as_deref());
    let client = Client::builder()
        .connect_timeout(Duration::from_secs(20))
        .build()
        .map_err(|e| format!("Gagal menginisialisasi HTTP client: {e}"))?;

    let url = format!("{GROQ_API_BASE}/chat/completions");
    let body = json!({
        "model": llm_model,
        "temperature": 0.2,
        "messages": messages
    });

    let resp = client
        .post(&url)
        .header(AUTHORIZATION, format!("Bearer {api_key}"))
        .timeout(Duration::from_secs(60))
        .json(&body)
        .send()
        .await
        .map_err(|e| format!("Gagal menghubungi Groq API: {e}"))?;

    if resp.status() == StatusCode::TOO_MANY_REQUESTS {
        let wait_secs = parse_retry_after_secs(resp.headers(), 0);
        return Err(format!(
            "Batas permintaan Groq sementara tercapai (HTTP 429). Tunggu sekitar {wait_secs} detik lalu coba kirim pertanyaan lagi."
        ));
    }

    if !resp.status().is_success() {
        let status = resp.status();
        let err_body = resp.text().await.unwrap_or_default();
        return Err(format!(
            "Groq Q&A ({llm_model}) gagal (HTTP {status}): {err_body}"
        ));
    }

    let raw: Value = resp
        .json()
        .await
        .map_err(|e| format!("Gagal membaca respons JSON Groq: {e}"))?;

    let answer = raw
        .pointer("/choices/0/message/content")
        .and_then(|v| v.as_str())
        .map(|s| s.trim().to_string())
        .filter(|s| !s.is_empty())
        .ok_or_else(|| "Respons Groq kosong atau tidak valid.".to_string())?;

    Ok(answer)
}
