import { convertFileSrc, invoke } from '@tauri-apps/api/core';
import { listen, type UnlistenFn } from '@tauri-apps/api/event';
import { getCurrentWindow } from '@tauri-apps/api/window';
import { open } from '@tauri-apps/plugin-dialog';
import { Meeting } from '../types/meeting';
import { loadMeetings, saveMeetings } from '../utils/storage';

const BROWSER_API_KEY_STORAGE = 'meetingrecap_api_key_fallback';

export interface CapturableWindow {
  hwnd: string;
  title: string;
  processName: string;
  isZoom: boolean;
}

export interface StartRecordingResult {
  folderPath: string;
  rawMkvPath: string;
  audioEnabled: boolean;
  warnings: string[];
}

export interface StopRecordingResult {
  folder_path: string;
  video_path: string;
  audio_path: string;
  duration_sec: number;
  warnings?: string[];
}

export interface ImportLocalMediaResult {
  meeting_id: string;
  folder_path: string;
  video_path: string;
  audio_path: string;
  duration_sec: number;
}

export type ProcessingStageName =
  | 'transcribing'
  | 'analyzing'
  | 'cleaning_up'
  | 'saving'
  | 'completed'
  | 'error';

export interface ProcessingStageEvent {
  meetingId: string;
  stage: ProcessingStageName;
  step: number;
  totalSteps: number;
  message: string;
}

export interface QaMessage {
  role: 'user' | 'assistant';
  content: string;
}

export interface DeviceSpecs {
  total_ram_gb: number;
  recommended_tier: '4gb' | '8gb' | '16gb' | '32gb';
}

export interface LlamaEngineStatus {
  available: boolean;
  path: string | null;
}

export interface LocalModelStatus {
  id: string;
  name: string;
  tier: '4gb' | '8gb' | '16gb' | '32gb';
  size_label: string;
  file_name: string;
  downloaded: boolean;
  file_size_bytes: number;
  file_path: string;
}

export interface LocalModelDownloadProgress {
  model_id: string;
  downloaded_bytes: number;
  total_bytes: number;
  percent: number;
}

/**
 * Baca spesifikasi RAM perangkat untuk rekomendasi tier model GGUF lokal.
 */
export async function getDeviceSpecs(): Promise<DeviceSpecs> {
  if (!isTauriRuntime()) {
    const approxGb =
      typeof navigator !== 'undefined' && 'deviceMemory' in navigator
        ? Number((navigator as Navigator & { deviceMemory?: number }).deviceMemory) || 8
        : 8;
    const tier: DeviceSpecs['recommended_tier'] =
      approxGb <= 6 ? '4gb' : approxGb <= 12 ? '8gb' : approxGb <= 24 ? '16gb' : '32gb';
    return { total_ram_gb: approxGb, recommended_tier: tier };
  }
  return invoke<DeviceSpecs>('get_device_specs');
}

/**
 * Periksa ketersediaan engine bawaan `llama-server.exe`.
 */
export async function checkLlamaServer(): Promise<LlamaEngineStatus> {
  if (!isTauriRuntime()) {
    return { available: false, path: null };
  }
  return invoke<LlamaEngineStatus>('check_llama_server');
}

/**
 * Ambil daftar katalog model GGUF lokal beserta status unduhan di Documents/MeetingRecap/models/.
 */
export async function listLocalModels(): Promise<LocalModelStatus[]> {
  if (!isTauriRuntime()) {
    return [];
  }
  return invoke<LocalModelStatus[]>('list_local_models');
}

/**
 * Unduh file model .gguf ke Documents/MeetingRecap/models/ (streaming ke .part lalu rename).
 */
export async function downloadLocalModel(modelId: string): Promise<string> {
  if (!isTauriRuntime()) {
    throw new Error('Pengunduhan model AI lokal hanya tersedia di aplikasi desktop Tauri.');
  }
  return invoke<string>('download_local_model', { modelId });
}

/**
 * Hapus file model .gguf lokal untuk mengosongkan ruang penyimpanan.
 */
export async function deleteLocalModel(modelId: string): Promise<void> {
  if (!isTauriRuntime()) {
    return;
  }
  await invoke<void>('delete_local_model', { modelId });
}

/**
 * Dengarkan event progress unduhan model GGUF `local-model-download-progress`.
 */
export async function listenLocalModelDownloadProgress(
  handler: (event: LocalModelDownloadProgress) => void
): Promise<UnlistenFn> {
  if (!isTauriRuntime()) {
    return () => {};
  }
  return listen<LocalModelDownloadProgress>('local-model-download-progress', (ev) => {
    handler(ev.payload);
  });
}

/**
 * Tanya ke Groq Cloud atau AI Lokal (llama-server) berdasarkan transkrip rapat aktif.
 */
export async function askMeetingQuestion(
  meetingId: string,
  question: string,
  history: QaMessage[],
  modelPref?: string,
  aiProvider?: 'groq' | 'local',
  localModelId?: string
): Promise<string> {
  if (!isTauriRuntime()) {
    throw new Error('Fitur Tanya Jawab AI hanya tersedia di aplikasi desktop Tauri.');
  }
  return invoke<string>('ask_meeting_question', {
    meetingId,
    question,
    history,
    modelPref: modelPref ?? null,
    aiProvider: aiProvider ?? null,
    localModelId: localModelId ?? null,
  });
}

/**
 * Deteksi apakah frontend sedang berjalan di dalam runtime desktop Tauri v2.
 */
export function isTauriRuntime(): boolean {
  return typeof window !== 'undefined' && '__TAURI_INTERNALS__' in window;
}

export interface WhisperEngineStatus {
  available: boolean;
  path: string | null;
}

export interface LocalWhisperModelStatus {
  id: string;
  name: string;
  tier: string;
  tier_label: string;
  size_label: string;
  file_name: string;
  downloaded: boolean;
  file_size_bytes: number;
  file_path: string;
}

export interface LocalWhisperDownloadProgress {
  model_id: string;
  downloaded_bytes: number;
  total_bytes: number;
  percent: number;
}

/**
 * Periksa ketersediaan engine bawaan `whisper-cli.exe`.
 */
export async function checkWhisperCli(): Promise<WhisperEngineStatus> {
  if (!isTauriRuntime()) {
    return { available: false, path: null };
  }
  return invoke<WhisperEngineStatus>('check_whisper_cli');
}

/**
 * Ambil katalog model Whisper lokal beserta status unduhan di Documents/MeetingRecap/models/whisper/.
 */
export async function listLocalWhisperModels(): Promise<LocalWhisperModelStatus[]> {
  if (!isTauriRuntime()) {
    return [];
  }
  return invoke<LocalWhisperModelStatus[]>('list_local_whisper_models');
}

/**
 * Unduh file model Whisper (.bin) secara streaming.
 */
export async function downloadLocalWhisperModel(modelId: string): Promise<string> {
  if (!isTauriRuntime()) {
    throw new Error('Pengunduhan model Whisper lokal hanya tersedia di aplikasi desktop Tauri.');
  }
  return invoke<string>('download_local_whisper_model', { modelId });
}

/**
 * Hapus file model Whisper lokal untuk mengosongkan ruang disk.
 */
export async function deleteLocalWhisperModel(modelId: string): Promise<void> {
  if (!isTauriRuntime()) {
    return;
  }
  await invoke<void>('delete_local_whisper_model', { modelId });
}

/**
 * Dengarkan event progress unduhan model Whisper `local-whisper-download-progress`.
 */
export async function listenLocalWhisperDownloadProgress(
  handler: (event: LocalWhisperDownloadProgress) => void
): Promise<UnlistenFn> {
  if (!isTauriRuntime()) {
    return () => {};
  }
  return listen<LocalWhisperDownloadProgress>('local-whisper-download-progress', (ev) => {
    handler(ev.payload);
  });
}

/**
 * Hapus Groq API key dari Windows Credential Manager (atau sessionStorage fallback).
 */
export async function deleteApiKey(): Promise<void> {
  if (isTauriRuntime()) {
    await invoke<void>('delete_api_key');
    return;
  }
  try {
    window.sessionStorage.removeItem(BROWSER_API_KEY_STORAGE);
  } catch {
    // Abaikan error storage
  }
}

/**
 * Simpan Groq API key (gsk_...) ke Windows Credential Manager (via Tauri keyring)
 * atau sessionStorage sebagai fallback saat berjalan di browser.
 */
export async function saveApiKey(apiKey: string): Promise<void> {
  if (isTauriRuntime()) {
    await invoke<void>('save_api_key', { apiKey });
    return;
  }

  try {
    const trimmed = apiKey.trim();
    if (!trimmed) {
      window.sessionStorage.removeItem(BROWSER_API_KEY_STORAGE);
    } else {
      window.sessionStorage.setItem(BROWSER_API_KEY_STORAGE, trimmed);
    }
  } catch (err) {
    console.warn('Fallback browser gagal menyimpan API key:', err);
  }
}

/**
 * Ambil Groq API key (gsk_...) dari Windows Credential Manager (via Tauri keyring)
 * atau sessionStorage sebagai fallback saat berjalan di browser.
 */
export async function getApiKey(): Promise<string | null> {
  if (isTauriRuntime()) {
    return invoke<string | null>('get_api_key');
  }

  try {
    return window.sessionStorage.getItem(BROWSER_API_KEY_STORAGE);
  } catch {
    return null;
  }
}

/**
 * Ambil daftar rapat dari SQLite lokal (Tauri) atau localStorage (browser fallback).
 */
export async function listMeetings(): Promise<Meeting[]> {
  if (isTauriRuntime()) {
    return invoke<Meeting[]>('list_meetings');
  }
  return loadMeetings();
}

/**
 * Ambil detail lengkap satu rapat berdasarkan ID.
 */
export async function getMeetingDetail(meetingId: string): Promise<Meeting | null> {
  if (isTauriRuntime()) {
    return invoke<Meeting | null>('get_meeting_detail', { meetingId });
  }
  return loadMeetings().find((m) => m.id === meetingId) ?? null;
}

/**
 * Simpan atau perbarui satu rapat (beserta segmen transkrip dan action items).
 */
export async function saveMeeting(meeting: Meeting): Promise<void> {
  if (isTauriRuntime()) {
    await invoke<void>('save_meeting', { meeting });
    return;
  }

  const current = loadMeetings();
  const existingIdx = current.findIndex((m) => m.id === meeting.id);
  const next =
    existingIdx >= 0
      ? current.map((m, i) => (i === existingIdx ? meeting : m))
      : [meeting, ...current];
  saveMeetings(next);
}

/**
 * Hapus satu rapat dari SQLite lokal (Tauri) atau localStorage (browser fallback).
 */
export async function deleteMeeting(meetingId: string): Promise<void> {
  if (isTauriRuntime()) {
    await invoke<void>('delete_meeting', { meetingId });
    return;
  }

  const next = loadMeetings().filter((m) => m.id !== meetingId);
  saveMeetings(next);
}

/**
 * Ubah status selesai pada sebuah action item.
 * Mengembalikan status `completed` terbaru.
 */
export async function toggleActionItem(itemId: string, completed?: boolean): Promise<boolean> {
  if (isTauriRuntime()) {
    return invoke<boolean>('toggle_action_item', {
      itemId,
      completed: completed ?? null,
    });
  }

  let nextState = completed ?? false;
  let found = false;
  const current = loadMeetings();
  const updated = current.map((meeting) => ({
    ...meeting,
    actionItems: meeting.actionItems.map((item) => {
      if (item.id !== itemId) return item;
      found = true;
      nextState = completed ?? !item.completed;
      return { ...item, completed: nextState };
    }),
  }));

  if (found) {
    saveMeetings(updated);
  }
  return nextState;
}

/**
 * Ambil daftar jendela Windows aktif yang dapat direkam via Win32 EnumWindows.
 */
export async function listCapturableWindows(): Promise<CapturableWindow[]> {
  if (!isTauriRuntime()) {
    return [];
  }
  return invoke<CapturableWindow[]>('list_capturable_windows');
}

/**
 * Mulai perekaman jendela target atau desktop penuh menggunakan sidecar FFmpeg
 * (Desktop Compositor ddagrab/gdigrab + audio WASAPI loopback/mikrofon).
 */
export async function startRecording(
  windowTitle: string,
  includeMic: boolean,
  meetingTitle: string,
  windowHwnd?: string
): Promise<StartRecordingResult> {
  if (!isTauriRuntime()) {
    throw new Error('Perekaman jendela native hanya tersedia di aplikasi desktop Tauri.');
  }
  return invoke<StartRecordingResult>('start_recording', {
    windowTitle,
    includeMic,
    meetingTitle,
    windowHwnd: windowHwnd ?? null,
  });
}

/**
 * Minimize jendela utama MeetingRecap ke taskbar agar tidak menutupi jendela Zoom.
 */
export async function minimizeMainWindow(): Promise<void> {
  if (!isTauriRuntime()) return;
  try {
    await getCurrentWindow().minimize();
  } catch (err) {
    console.warn('Gagal meminimize jendela utama:', err);
  }
}

/**
 * Hentikan sesi perekaman aktif, remux MKV -> MP4, dan ekstrak temp_audio.mp3.
 */
export async function stopRecording(): Promise<StopRecordingResult> {
  if (!isTauriRuntime()) {
    throw new Error('Perekaman jendela native hanya tersedia di aplikasi desktop Tauri.');
  }
  return invoke<StopRecordingResult>('stop_recording');
}

/**
 * Buka dialog file native Windows (via @tauri-apps/plugin-dialog) untuk memilih
 * file video/audio lokal dan mengembalikan path absolutnya.
 */
export async function openLocalMediaDialog(): Promise<string | null> {
  if (!isTauriRuntime()) {
    return null;
  }
  const selected = await open({
    multiple: false,
    directory: false,
    filters: [
      {
        name: 'Media',
        extensions: ['mp4', 'mp3', 'wav', 'm4a', 'mkv', 'webm'],
      },
    ],
  });
  if (typeof selected === 'string' && selected.trim()) {
    return selected;
  }
  return null;
}

/**
 * Impor file video/audio lokal ke Documents/MeetingRecap/..., ekstrak temp_audio.mp3
 * (mono 16kHz 48k), simpan metadata status 'processing' ke SQLite, dan kembalikan path hasil.
 */
export async function importLocalMedia(
  filePath: string,
  title?: string
): Promise<ImportLocalMediaResult> {
  if (!isTauriRuntime()) {
    throw new Error('Impor file media lokal native hanya tersedia di aplikasi desktop Tauri.');
  }
  return invoke<ImportLocalMediaResult>('import_local_media', {
    filePath,
    title: title?.trim() ? title.trim() : null,
  });
}

/**
 * Jalankan transkripsi (Groq Whisper / Whisper lokal) + analisis ringkasan (Groq / AI Lokal) + cleanup + SQLite.
 */
export async function processMeetingWithGroq(
  meetingId: string,
  audioPath: string,
  languagePref: string,
  modelPref?: string,
  aiProvider?: 'groq' | 'local',
  localModelId?: string,
  whisperModelId?: string
): Promise<Meeting> {
  if (!isTauriRuntime()) {
    throw new Error('Pemrosesan AI Rust hanya tersedia di aplikasi desktop Tauri.');
  }
  return invoke<Meeting>('process_meeting_with_groq', {
    meetingId,
    audioPath,
    languagePref,
    modelPref: modelPref ?? null,
    aiProvider: aiProvider ?? null,
    localModelId: localModelId ?? null,
    whisperModelId: whisperModelId ?? null,
  });
}

/**
 * Dengarkan event progress real-time `processing-stage` dari backend Rust.
 * Pada mode browser fallback, mengembalikan fungsi unlisten no-op.
 */
export async function listenProcessingStage(
  handler: (event: ProcessingStageEvent) => void
): Promise<UnlistenFn> {
  if (!isTauriRuntime()) {
    return () => {};
  }
  return listen<ProcessingStageEvent>('processing-stage', (ev) => {
    handler(ev.payload);
  });
}

/**
 * Ubah path file lokal Windows menjadi URL aman untuk tag <video>/<audio>.
 * - Di Tauri: menggunakan convertFileSrc() (assetProtocol).
 * - Di browser: mempertahankan URL web/blob/data/relative apa adanya, atau mengembalikan
 *   null untuk path filesystem lokal yang tidak bisa diputar langsung di browser.
 */
export function resolveVideoSrc(localPath: string | null | undefined): string | null {
  if (!localPath) return null;

  const trimmed = localPath.trim();
  if (!trimmed) return null;

  // URL web, blob, data, atau path aset relatif web tetap dipakai langsung
  if (
    /^(https?:|blob:|data:|asset:)/i.test(trimmed) ||
    trimmed.startsWith('/')
  ) {
    return trimmed;
  }

  if (isTauriRuntime()) {
    return convertFileSrc(trimmed);
  }

  // Fallback browser tidak dapat memutar path disk lokal seperti C:\...
  if (/^[a-zA-Z]:[\\/]/.test(trimmed) || trimmed.startsWith('\\\\')) {
    return null;
  }

  return trimmed;
}
