use keyring::Entry;

const SERVICE_NAME: &str = "MeetingRecap";
const API_KEY_ACCOUNT: &str = "groq_api_key";

fn credential_entry() -> Result<Entry, String> {
    Entry::new(SERVICE_NAME, API_KEY_ACCOUNT)
        .map_err(|e| format!("Gagal mengakses Windows Credential Manager: {e}"))
}

#[tauri::command]
pub fn save_api_key(api_key: String) -> Result<(), String> {
    let trimmed = api_key.trim();
    let entry = credential_entry()?;

    if trimmed.is_empty() {
        return match entry.delete_credential() {
            Ok(()) | Err(keyring::Error::NoEntry) => Ok(()),
            Err(e) => Err(format!("Gagal menghapus Groq API key dari Credential Manager: {e}")),
        };
    }

    entry
        .set_password(trimmed)
        .map_err(|e| format!("Gagal menyimpan Groq API key ke Windows Credential Manager: {e}"))
}

#[tauri::command]
pub fn get_api_key() -> Result<Option<String>, String> {
    let entry = credential_entry()?;

    match entry.get_password() {
        Ok(secret) => Ok(Some(secret)),
        Err(keyring::Error::NoEntry) => Ok(None),
        Err(e) => Err(format!("Gagal membaca Groq API key dari Windows Credential Manager: {e}")),
    }
}

#[tauri::command]
pub fn delete_api_key() -> Result<(), String> {
    let entry = credential_entry()?;

    match entry.delete_credential() {
        Ok(()) | Err(keyring::Error::NoEntry) => Ok(()),
        Err(e) => Err(format!("Gagal menghapus Groq API key dari Windows Credential Manager: {e}")),
    }
}
