mod credentials;
mod db;
mod groq;
mod local_llm;
mod local_whisper;
mod recorder;

use db::DbState;
use recorder::RecorderState;
use std::sync::Mutex;

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    let conn = db::init_db().expect("Gagal menginisialisasi database SQLite MeetingRecap");

    tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_shell::init())
        .manage(DbState(Mutex::new(conn)))
        .manage(RecorderState::default())
        .invoke_handler(tauri::generate_handler![
            credentials::save_api_key,
            credentials::get_api_key,
            credentials::delete_api_key,
            db::list_meetings,
            db::get_meeting_detail,
            db::save_meeting,
            db::delete_meeting,
            db::toggle_action_item,
            recorder::list_capturable_windows,
            recorder::start_recording,
            recorder::stop_recording,
            recorder::import_local_media,
            groq::process_meeting_with_groq,
            groq::ask_meeting_question,
            local_llm::get_device_specs,
            local_llm::check_llama_server,
            local_llm::list_local_models,
            local_llm::download_local_model,
            local_llm::delete_local_model,
            local_whisper::check_whisper_cli,
            local_whisper::list_local_whisper_models,
            local_whisper::download_local_whisper_model,
            local_whisper::delete_local_whisper_model,
        ])
        .run(tauri::generate_context!())
        .expect("Gagal menjalankan aplikasi desktop MeetingRecap");
}
