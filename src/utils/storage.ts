import { AppSettings, DEFAULT_SETTINGS, Meeting } from '../types/meeting';
import { SAMPLE_MEETINGS } from '../data/sampleMeetings';

const MEETINGS_KEY = 'meetingrecap_meetings_v1';
const SETTINGS_KEY = 'meetingrecap_settings_v1';
const ONBOARDING_KEY = 'meetingrecap_onboarding_done_v1';
const OLD_DEFAULT_FOLDER = 'C:\\Users\\Pengguna\\Documents\\MeetingRecap';

const DB_NAME = 'meetingrecap_media_db';
const DB_VERSION = 1;
const STORE_NAME = 'media_blobs';

export function loadMeetings(): Meeting[] {
  try {
    const raw = window.localStorage.getItem(MEETINGS_KEY);
    if (!raw) {
      window.localStorage.setItem(MEETINGS_KEY, JSON.stringify(SAMPLE_MEETINGS));
      return SAMPLE_MEETINGS;
    }
    const parsed = JSON.parse(raw);
    if (Array.isArray(parsed)) {
      return (parsed as Meeting[]).map((m) =>
        m.sourceType === 'sample' && m.localPath.startsWith(`${OLD_DEFAULT_FOLDER}\\`)
          ? {
              ...m,
              localPath: m.localPath.replace(`${OLD_DEFAULT_FOLDER}\\`, `${DEFAULT_SETTINGS.localFolderPath}\\`),
            }
          : m
      );
    }
    return SAMPLE_MEETINGS;
  } catch {
    return SAMPLE_MEETINGS;
  }
}

export function saveMeetings(meetings: Meeting[]): void {
  try {
    window.localStorage.setItem(MEETINGS_KEY, JSON.stringify(meetings));
  } catch (err) {
    console.warn('Gagal menyimpan riwayat rapat ke localStorage:', err);
  }
}

export function loadSettings(): AppSettings {
  try {
    const raw = window.localStorage.getItem(SETTINGS_KEY);
    if (!raw) return DEFAULT_SETTINGS;
    const parsed = JSON.parse(raw) as Partial<AppSettings>;
    const merged = { ...DEFAULT_SETTINGS, ...parsed };
    if ((merged.aiProvider as string) === 'ollama') {
      merged.aiProvider = 'local';
    }
    if (merged.localFolderPath === OLD_DEFAULT_FOLDER) {
      merged.localFolderPath = DEFAULT_SETTINGS.localFolderPath;
    }
    return merged;
  } catch {
    return DEFAULT_SETTINGS;
  }
}

export function loadOnboardingDone(): boolean {
  try {
    return window.localStorage.getItem(ONBOARDING_KEY) === 'true';
  } catch {
    return false;
  }
}

export function saveOnboardingDone(done: boolean): void {
  try {
    window.localStorage.setItem(ONBOARDING_KEY, done ? 'true' : 'false');
  } catch {
    // Abaikan jika localStorage dibatasi
  }
}

export function saveSettings(settings: AppSettings): void {
  try {
    window.localStorage.setItem(SETTINGS_KEY, JSON.stringify(settings));
  } catch (err) {
    console.warn('Gagal menyimpan pengaturan ke localStorage:', err);
  }
}

function openMediaDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const request = window.indexedDB.open(DB_NAME, DB_VERSION);
    request.onupgradeneeded = () => {
      const db = request.result;
      if (!db.objectStoreNames.contains(STORE_NAME)) {
        db.createObjectStore(STORE_NAME);
      }
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

export async function saveMediaBlob(meetingId: string, blob: Blob): Promise<void> {
  const db = await openMediaDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE_NAME, 'readwrite');
    tx.objectStore(STORE_NAME).put(blob, meetingId);
    tx.oncomplete = () => {
      db.close();
      resolve();
    };
    tx.onerror = () => {
      db.close();
      reject(tx.error);
    };
  });
}

export async function getMediaBlob(meetingId: string): Promise<Blob | null> {
  try {
    const db = await openMediaDb();
    return await new Promise((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, 'readonly');
      const req = tx.objectStore(STORE_NAME).get(meetingId);
      req.onsuccess = () => {
        db.close();
        resolve((req.result as Blob | undefined) ?? null);
      };
      req.onerror = () => {
        db.close();
        reject(req.error);
      };
    });
  } catch {
    return null;
  }
}

export async function deleteMediaBlob(meetingId: string): Promise<void> {
  try {
    const db = await openMediaDb();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, 'readwrite');
      tx.objectStore(STORE_NAME).delete(meetingId);
      tx.oncomplete = () => {
        db.close();
        resolve();
      };
      tx.onerror = () => {
        db.close();
        reject(tx.error);
      };
    });
  } catch {
    // Abaikan jika IndexedDB tidak tersedia
  }
}
