export type MeetingStatus =
  | 'selesai'
  | 'done'
  | 'memproses'
  | 'processing'
  | 'merekam'
  | 'menunggu_media'
  | 'gagal';

export type MeetingSourceType =
  | 'sample'
  | 'upload'
  | 'browser_record'
  | 'zoom_sim'
  | 'desktop_record';

export type SummaryStyle = 'ringkas' | 'detail' | 'eksekutif';

export type SummaryLanguage = 'id' | 'en';

export type ExportFormat = 'markdown' | 'txt' | 'srt' | 'doc';

export type VideoQuality = '720p_15' | '1080p_30';

export type AudioSourceMode = 'zoom_mic' | 'zoom_only' | 'mic_only';

export type GroqModel = 'openai/gpt-oss-20b' | 'openai/gpt-oss-120b' | 'qwen/qwen3.8-27b';

export type AiProvider = 'groq' | 'local';

export interface KeyPoint {
  id: string;
  title: string;
  description: string;
  timestampSec: number;
}

export interface ActionItem {
  id: string;
  text: string;
  assignee: string;
  deadline: string;
  timestampSec: number;
  completed: boolean;
}

export interface TranscriptSegment {
  id: string;
  startSec: number;
  endSec: number;
  speaker: string;
  text: string;
}

export interface Meeting {
  id: string;
  title: string;
  createdAt: string; // ISO string
  durationSec: number;
  status: MeetingStatus;
  sourceType: MeetingSourceType;
  localPath: string;
  folderPath?: string;
  audioPath?: string;
  fileName: string;
  mimeType: string;
  hasLocalBlob: boolean;
  posterUrl?: string;
  executiveSummary: string;
  keyPoints: KeyPoint[];
  actionItems: ActionItem[];
  transcript: TranscriptSegment[];
  lastAnalyzedStyle?: SummaryStyle;
  lastAnalyzedLanguage?: SummaryLanguage;
  lastAnalyzedAt?: string;
  errorMessage?: string;
  participants?: string[];
  windowTitle?: string;
  quality?: VideoQuality;
}

export interface AppSettings {
  summaryStyle: SummaryStyle;
  summaryLanguage: SummaryLanguage;
  exportFormat: ExportFormat;
  localFolderPath: string;
  autoDeleteCloudAudio: boolean;
  defaultQuality: VideoQuality;
  defaultAudioSource: AudioSourceMode;
  groqModel?: GroqModel;
  aiProvider?: AiProvider;
  localModelId?: string;
  localWhisperModelId?: string;
}

export const DEFAULT_SETTINGS: AppSettings = {
  summaryStyle: 'eksekutif',
  summaryLanguage: 'id',
  exportFormat: 'markdown',
  localFolderPath: 'C:\\Users\\Pengguna\\Videos\\MeetingRecap',
  autoDeleteCloudAudio: true,
  defaultQuality: '720p_15',
  defaultAudioSource: 'zoom_mic',
  groqModel: 'openai/gpt-oss-20b',
  aiProvider: 'groq',
  localModelId: '',
  localWhisperModelId: '',
};
