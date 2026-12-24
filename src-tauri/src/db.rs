use rusqlite::{params, Connection, OptionalExtension};
use serde::{Deserialize, Serialize};
use std::fs;
use std::path::PathBuf;
use std::sync::Mutex;
use std::time::{SystemTime, UNIX_EPOCH};
use tauri::State;

pub struct DbState(pub Mutex<Connection>);

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct KeyPoint {
    pub id: String,
    pub title: String,
    pub description: String,
    pub timestamp_sec: f64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ActionItem {
    pub id: String,
    pub text: String,
    pub assignee: String,
    pub deadline: String,
    pub timestamp_sec: f64,
    pub completed: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TranscriptSegment {
    pub id: String,
    pub start_sec: f64,
    pub end_sec: f64,
    pub speaker: String,
    pub text: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct MeetingRecord {
    pub id: String,
    pub title: String,
    pub created_at: String,
    pub duration_sec: f64,
    pub status: String,
    pub source_type: String,
    pub local_path: String,
    pub folder_path: Option<String>,
    pub audio_path: Option<String>,
    pub file_name: String,
    pub mime_type: String,
    pub has_local_blob: bool,
    pub poster_url: Option<String>,
    pub executive_summary: String,
    #[serde(default)]
    pub key_points: Vec<KeyPoint>,
    #[serde(default)]
    pub action_items: Vec<ActionItem>,
    #[serde(default)]
    pub transcript: Vec<TranscriptSegment>,
    pub last_analyzed_style: Option<String>,
    pub last_analyzed_language: Option<String>,
    pub last_analyzed_at: Option<String>,
    pub error_message: Option<String>,
    #[serde(default)]
    pub participants: Vec<String>,
    pub window_title: Option<String>,
    pub quality: Option<String>,
}

fn db_path() -> Result<PathBuf, String> {
    let documents = dirs::document_dir()
        .ok_or_else(|| "Folder Documents pengguna tidak ditemukan.".to_string())?;
    let app_dir = documents.join("MeetingRecap");
    fs::create_dir_all(&app_dir)
        .map_err(|e| format!("Gagal membuat folder {}: {e}", app_dir.display()))?;
    Ok(app_dir.join("meetingrecap.db"))
}

fn now_epoch_string() -> String {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_secs().to_string())
        .unwrap_or_else(|_| "0".to_string())
}

pub fn init_db() -> Result<Connection, String> {
    let path = db_path()?;
    let conn = Connection::open(&path)
        .map_err(|e| format!("Gagal membuka database {}: {e}", path.display()))?;

    conn.execute_batch(
        "
        PRAGMA journal_mode = WAL;
        PRAGMA foreign_keys = ON;

        CREATE TABLE IF NOT EXISTS meetings (
            id TEXT PRIMARY KEY,
            title TEXT NOT NULL,
            created_at TEXT NOT NULL,
            duration_sec REAL NOT NULL DEFAULT 0,
            status TEXT NOT NULL DEFAULT 'selesai',
            source_type TEXT NOT NULL DEFAULT 'upload',
            local_path TEXT NOT NULL DEFAULT '',
            folder_path TEXT,
            audio_path TEXT,
            file_name TEXT NOT NULL DEFAULT '',
            mime_type TEXT NOT NULL DEFAULT 'video/mp4',
            has_local_blob INTEGER NOT NULL DEFAULT 0,
            poster_url TEXT,
            executive_summary TEXT NOT NULL DEFAULT '',
            key_points_json TEXT NOT NULL DEFAULT '[]',
            last_analyzed_style TEXT,
            last_analyzed_language TEXT,
            last_analyzed_at TEXT,
            error_message TEXT,
            participants_json TEXT NOT NULL DEFAULT '[]',
            window_title TEXT,
            quality TEXT,
            updated_at TEXT NOT NULL
        );

        CREATE TABLE IF NOT EXISTS transcript_segments (
            id TEXT PRIMARY KEY,
            meeting_id TEXT NOT NULL,
            segment_order INTEGER NOT NULL DEFAULT 0,
            start_sec REAL NOT NULL DEFAULT 0,
            end_sec REAL NOT NULL DEFAULT 0,
            speaker TEXT NOT NULL DEFAULT '',
            text TEXT NOT NULL DEFAULT '',
            FOREIGN KEY (meeting_id) REFERENCES meetings(id) ON DELETE CASCADE
        );

        CREATE TABLE IF NOT EXISTS action_items (
            id TEXT PRIMARY KEY,
            meeting_id TEXT NOT NULL,
            item_order INTEGER NOT NULL DEFAULT 0,
            text TEXT NOT NULL,
            assignee TEXT NOT NULL DEFAULT 'Belum ditugaskan',
            deadline TEXT NOT NULL DEFAULT 'Menyesuaikan',
            timestamp_sec REAL NOT NULL DEFAULT 0,
            completed INTEGER NOT NULL DEFAULT 0,
            FOREIGN KEY (meeting_id) REFERENCES meetings(id) ON DELETE CASCADE
        );

        CREATE INDEX IF NOT EXISTS idx_meetings_created_at
            ON meetings(created_at DESC);
        CREATE INDEX IF NOT EXISTS idx_transcript_meeting_id
            ON transcript_segments(meeting_id, segment_order);
        CREATE INDEX IF NOT EXISTS idx_action_items_meeting_id
            ON action_items(meeting_id, item_order);
        ",
    )
    .map_err(|e| format!("Gagal menginisialisasi skema SQLite: {e}"))?;

    // Migrasi aman untuk database Tahap 1 yang belum memiliki folder_path / audio_path
    let _ = conn.execute("ALTER TABLE meetings ADD COLUMN folder_path TEXT", []);
    let _ = conn.execute("ALTER TABLE meetings ADD COLUMN audio_path TEXT", []);

    Ok(conn)
}

fn load_transcript(conn: &Connection, meeting_id: &str) -> Result<Vec<TranscriptSegment>, String> {
    let mut stmt = conn
        .prepare(
            "SELECT id, start_sec, end_sec, speaker, text
             FROM transcript_segments
             WHERE meeting_id = ?1
             ORDER BY segment_order ASC, start_sec ASC",
        )
        .map_err(|e| format!("Gagal menyiapkan kueri transkrip: {e}"))?;

    let rows = stmt
        .query_map(params![meeting_id], |row| {
            Ok(TranscriptSegment {
                id: row.get(0)?,
                start_sec: row.get(1)?,
                end_sec: row.get(2)?,
                speaker: row.get(3)?,
                text: row.get(4)?,
            })
        })
        .map_err(|e| format!("Gagal membaca transkrip: {e}"))?;

    rows.collect::<Result<Vec<_>, _>>()
        .map_err(|e| format!("Gagal memetakan baris transkrip: {e}"))
}

fn load_action_items(conn: &Connection, meeting_id: &str) -> Result<Vec<ActionItem>, String> {
    let mut stmt = conn
        .prepare(
            "SELECT id, text, assignee, deadline, timestamp_sec, completed
             FROM action_items
             WHERE meeting_id = ?1
             ORDER BY item_order ASC, timestamp_sec ASC",
        )
        .map_err(|e| format!("Gagal menyiapkan kueri action items: {e}"))?;

    let rows = stmt
        .query_map(params![meeting_id], |row| {
            let completed_int: i64 = row.get(5)?;
            Ok(ActionItem {
                id: row.get(0)?,
                text: row.get(1)?,
                assignee: row.get(2)?,
                deadline: row.get(3)?,
                timestamp_sec: row.get(4)?,
                completed: completed_int != 0,
            })
        })
        .map_err(|e| format!("Gagal membaca action items: {e}"))?;

    rows.collect::<Result<Vec<_>, _>>()
        .map_err(|e| format!("Gagal memetakan baris action items: {e}"))
}

fn map_meeting_row(conn: &Connection, row: &rusqlite::Row<'_>) -> Result<MeetingRecord, String> {
    let id: String = row.get(0).map_err(|e| e.to_string())?;
    let title: String = row.get(1).map_err(|e| e.to_string())?;
    let created_at: String = row.get(2).map_err(|e| e.to_string())?;
    let duration_sec: f64 = row.get(3).map_err(|e| e.to_string())?;
    let status: String = row.get(4).map_err(|e| e.to_string())?;
    let source_type: String = row.get(5).map_err(|e| e.to_string())?;
    let local_path: String = row.get(6).map_err(|e| e.to_string())?;
    let file_name: String = row.get(7).map_err(|e| e.to_string())?;
    let mime_type: String = row.get(8).map_err(|e| e.to_string())?;
    let has_local_blob_int: i64 = row.get(9).map_err(|e| e.to_string())?;
    let poster_url: Option<String> = row.get(10).map_err(|e| e.to_string())?;
    let executive_summary: String = row.get(11).map_err(|e| e.to_string())?;
    let key_points_json: String = row.get(12).map_err(|e| e.to_string())?;
    let last_analyzed_style: Option<String> = row.get(13).map_err(|e| e.to_string())?;
    let last_analyzed_language: Option<String> = row.get(14).map_err(|e| e.to_string())?;
    let last_analyzed_at: Option<String> = row.get(15).map_err(|e| e.to_string())?;
    let error_message: Option<String> = row.get(16).map_err(|e| e.to_string())?;
    let participants_json: String = row.get(17).map_err(|e| e.to_string())?;
    let window_title: Option<String> = row.get(18).map_err(|e| e.to_string())?;
    let quality: Option<String> = row.get(19).map_err(|e| e.to_string())?;
    let folder_path: Option<String> = row.get(20).map_err(|e| e.to_string())?;
    let audio_path: Option<String> = row.get(21).map_err(|e| e.to_string())?;

    let key_points: Vec<KeyPoint> = serde_json::from_str(&key_points_json).unwrap_or_default();
    let participants: Vec<String> = serde_json::from_str(&participants_json).unwrap_or_default();
    let transcript = load_transcript(conn, &id)?;
    let action_items = load_action_items(conn, &id)?;

    Ok(MeetingRecord {
        id,
        title,
        created_at,
        duration_sec,
        status,
        source_type,
        local_path,
        folder_path,
        audio_path,
        file_name,
        mime_type,
        has_local_blob: has_local_blob_int != 0,
        poster_url,
        executive_summary,
        key_points,
        action_items,
        transcript,
        last_analyzed_style,
        last_analyzed_language,
        last_analyzed_at,
        error_message,
        participants,
        window_title,
        quality,
    })
}

const MEETING_SELECT_COLUMNS: &str = "
    id, title, created_at, duration_sec, status, source_type,
    local_path, file_name, mime_type, has_local_blob, poster_url,
    executive_summary, key_points_json, last_analyzed_style,
    last_analyzed_language, last_analyzed_at, error_message,
    participants_json, window_title, quality, folder_path, audio_path
";

#[tauri::command]
pub fn list_meetings(state: State<'_, DbState>) -> Result<Vec<MeetingRecord>, String> {
    let conn = state
        .0
        .lock()
        .map_err(|_| "Kunci koneksi database mengalami gangguan.".to_string())?;

    let query = format!(
        "SELECT {MEETING_SELECT_COLUMNS} FROM meetings ORDER BY created_at DESC"
    );
    let mut stmt = conn
        .prepare(&query)
        .map_err(|e| format!("Gagal menyiapkan daftar rapat: {e}"))?;

    let mut rows = stmt
        .query([])
        .map_err(|e| format!("Gagal mengambil daftar rapat: {e}"))?;

    let mut meetings = Vec::new();
    while let Some(row) = rows
        .next()
        .map_err(|e| format!("Gagal membaca baris rapat: {e}"))?
    {
        meetings.push(map_meeting_row(&conn, row)?);
    }

    Ok(meetings)
}

pub fn get_meeting_conn(
    conn: &Connection,
    meeting_id: &str,
) -> Result<Option<MeetingRecord>, String> {
    let query = format!("SELECT {MEETING_SELECT_COLUMNS} FROM meetings WHERE id = ?1");
    let mut stmt = conn
        .prepare(&query)
        .map_err(|e| format!("Gagal menyiapkan detail rapat: {e}"))?;

    let mut rows = stmt
        .query(params![meeting_id])
        .map_err(|e| format!("Gagal mengambil detail rapat: {e}"))?;

    match rows
        .next()
        .map_err(|e| format!("Gagal membaca detail rapat: {e}"))?
    {
        Some(row) => Ok(Some(map_meeting_row(conn, row)?)),
        None => Ok(None),
    }
}

#[tauri::command]
pub fn get_meeting_detail(
    state: State<'_, DbState>,
    meeting_id: String,
) -> Result<Option<MeetingRecord>, String> {
    let conn = state
        .0
        .lock()
        .map_err(|_| "Kunci koneksi database mengalami gangguan.".to_string())?;

    get_meeting_conn(&conn, &meeting_id)
}

pub fn save_meeting_conn(conn: &mut Connection, meeting: &MeetingRecord) -> Result<(), String> {
    let key_points_json = serde_json::to_string(&meeting.key_points)
        .map_err(|e| format!("Gagal serialisasi key_points: {e}"))?;
    let participants_json = serde_json::to_string(&meeting.participants)
        .map_err(|e| format!("Gagal serialisasi participants: {e}"))?;
    let updated_at = now_epoch_string();

    let tx = conn
        .transaction()
        .map_err(|e| format!("Gagal memulai transaksi SQLite: {e}"))?;

    tx.execute(
        "INSERT INTO meetings (
            id, title, created_at, duration_sec, status, source_type,
            local_path, file_name, mime_type, has_local_blob, poster_url,
            executive_summary, key_points_json, last_analyzed_style,
            last_analyzed_language, last_analyzed_at, error_message,
            participants_json, window_title, quality, folder_path, audio_path, updated_at
        ) VALUES (
            ?1, ?2, ?3, ?4, ?5, ?6,
            ?7, ?8, ?9, ?10, ?11,
            ?12, ?13, ?14,
            ?15, ?16, ?17,
            ?18, ?19, ?20, ?21, ?22, ?23
        )
        ON CONFLICT(id) DO UPDATE SET
            title = excluded.title,
            created_at = excluded.created_at,
            duration_sec = excluded.duration_sec,
            status = excluded.status,
            source_type = excluded.source_type,
            local_path = excluded.local_path,
            file_name = excluded.file_name,
            mime_type = excluded.mime_type,
            has_local_blob = excluded.has_local_blob,
            poster_url = excluded.poster_url,
            executive_summary = excluded.executive_summary,
            key_points_json = excluded.key_points_json,
            last_analyzed_style = excluded.last_analyzed_style,
            last_analyzed_language = excluded.last_analyzed_language,
            last_analyzed_at = excluded.last_analyzed_at,
            error_message = excluded.error_message,
            participants_json = excluded.participants_json,
            window_title = excluded.window_title,
            quality = excluded.quality,
            folder_path = excluded.folder_path,
            audio_path = excluded.audio_path,
            updated_at = excluded.updated_at",
        params![
            meeting.id,
            meeting.title,
            meeting.created_at,
            meeting.duration_sec,
            meeting.status,
            meeting.source_type,
            meeting.local_path,
            meeting.file_name,
            meeting.mime_type,
            if meeting.has_local_blob { 1_i64 } else { 0_i64 },
            meeting.poster_url,
            meeting.executive_summary,
            key_points_json,
            meeting.last_analyzed_style,
            meeting.last_analyzed_language,
            meeting.last_analyzed_at,
            meeting.error_message,
            participants_json,
            meeting.window_title,
            meeting.quality,
            meeting.folder_path,
            meeting.audio_path,
            updated_at,
        ],
    )
    .map_err(|e| format!("Gagal menyimpan data rapat: {e}"))?;

    tx.execute(
        "DELETE FROM transcript_segments WHERE meeting_id = ?1",
        params![meeting.id],
    )
    .map_err(|e| format!("Gagal memperbarui segmen transkrip lama: {e}"))?;

    for (idx, seg) in meeting.transcript.iter().enumerate() {
        tx.execute(
            "INSERT INTO transcript_segments (
                id, meeting_id, segment_order, start_sec, end_sec, speaker, text
            ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7)",
            params![
                seg.id,
                meeting.id,
                idx as i64,
                seg.start_sec,
                seg.end_sec,
                seg.speaker,
                seg.text,
            ],
        )
        .map_err(|e| format!("Gagal menyimpan segmen transkrip {}: {e}", seg.id))?;
    }

    tx.execute(
        "DELETE FROM action_items WHERE meeting_id = ?1",
        params![meeting.id],
    )
    .map_err(|e| format!("Gagal memperbarui action items lama: {e}"))?;

    for (idx, item) in meeting.action_items.iter().enumerate() {
        tx.execute(
            "INSERT INTO action_items (
                id, meeting_id, item_order, text, assignee, deadline, timestamp_sec, completed
            ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8)",
            params![
                item.id,
                meeting.id,
                idx as i64,
                item.text,
                item.assignee,
                item.deadline,
                item.timestamp_sec,
                if item.completed { 1_i64 } else { 0_i64 },
            ],
        )
        .map_err(|e| format!("Gagal menyimpan action item {}: {e}", item.id))?;
    }

    tx.commit()
        .map_err(|e| format!("Gagal commit transaksi penyimpanan rapat: {e}"))?;

    Ok(())
}

#[tauri::command]
pub fn save_meeting(state: State<'_, DbState>, meeting: MeetingRecord) -> Result<(), String> {
    let mut conn = state
        .0
        .lock()
        .map_err(|_| "Kunci koneksi database mengalami gangguan.".to_string())?;

    save_meeting_conn(&mut conn, &meeting)
}

#[tauri::command]
pub fn delete_meeting(state: State<'_, DbState>, meeting_id: String) -> Result<(), String> {
    let conn = state
        .0
        .lock()
        .map_err(|_| "Kunci koneksi database mengalami gangguan.".to_string())?;

    conn.execute("DELETE FROM meetings WHERE id = ?1", params![meeting_id])
        .map_err(|e| format!("Gagal menghapus rapat: {e}"))?;

    Ok(())
}

#[tauri::command]
pub fn toggle_action_item(
    state: State<'_, DbState>,
    item_id: String,
    completed: Option<bool>,
) -> Result<bool, String> {
    let conn = state
        .0
        .lock()
        .map_err(|_| "Kunci koneksi database mengalami gangguan.".to_string())?;

    let current: Option<i64> = conn
        .query_row(
            "SELECT completed FROM action_items WHERE id = ?1",
            params![item_id],
            |row| row.get(0),
        )
        .optional()
        .map_err(|e| format!("Gagal membaca status action item: {e}"))?;

    let current_val = current
        .ok_or_else(|| format!("Action item dengan id '{item_id}' tidak ditemukan."))?;

    let next_state = completed.unwrap_or(current_val == 0);

    conn.execute(
        "UPDATE action_items SET completed = ?1 WHERE id = ?2",
        params![if next_state { 1_i64 } else { 0_i64 }, item_id],
    )
    .map_err(|e| format!("Gagal memperbarui status action item: {e}"))?;

    Ok(next_state)
}
