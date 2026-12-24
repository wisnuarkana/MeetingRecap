import { useEffect, useRef, useState } from 'react';
import {
  AlertCircle,
  AlertTriangle,
  CheckCircle2,
  Circle,
  FileAudio,
  Loader2,
  Mic,
  Minimize2,
  Monitor,
  RefreshCw,
  Square,
  Upload,
  Video,
  X,
} from 'lucide-react';
import {
  AppSettings,
  AudioSourceMode,
  VideoQuality,
} from '../types/meeting';
import {
  CapturableWindow,
  importLocalMedia,
  ImportLocalMediaResult,
  isTauriRuntime,
  listCapturableWindows,
  minimizeMainWindow,
  openLocalMediaDialog,
  startRecording as startNativeRecording,
  stopRecording as stopNativeRecording,
  StopRecordingResult,
} from '../services/desktopBridge';
import { formatFileSize, formatTimestamp } from '../utils/formatters';

export type RecordingModalTab = 'desktop' | 'upload';

const MAX_INLINE_BYTES = 18 * 1024 * 1024;

const SIMULATED_WINDOWS = [
  { id: 'win-weekly', title: 'Zoom Meeting - Weekly Sync', subtitle: '3 peserta · Berlangsung' },
  { id: 'win-product', title: 'Zoom Meeting - Product Review Q1', subtitle: '5 peserta · Berlangsung' },
  { id: 'win-sprint', title: 'Zoom Meeting - Sprint Planning', subtitle: '4 peserta · Siaga' },
];

export interface CompletedUploadPayload {
  title: string;
  fileName: string;
  mimeType: string;
  blob: Blob;
  durationSec: number;
  sourceType: 'upload' | 'browser_record';
}

export interface CompletedSimPayload {
  title: string;
  windowTitle: string;
  durationSec: number;
  quality: VideoQuality;
  audioSource: AudioSourceMode;
}

export interface CompletedDesktopRecordPayload {
  title: string;
  windowTitle: string;
  quality: VideoQuality;
  audioSource: AudioSourceMode;
  result: StopRecordingResult;
}

export interface CompletedNativeImportPayload {
  title: string;
  result: ImportLocalMediaResult;
}

interface NewRecordingModalProps {
  open: boolean;
  initialTab: RecordingModalTab;
  settings: AppSettings;
  isAnalyzing: boolean;
  analyzeStageText: string;
  analyzeError: string | null;
  onClose: () => void;
  onRecordingStateChange: (recording: boolean) => void;
  onSubmitMediaForAnalysis: (payload: CompletedUploadPayload) => Promise<void>;
  onSaveSimulationSession: (payload: CompletedSimPayload) => void;
  onDesktopRecordingComplete: (payload: CompletedDesktopRecordPayload) => Promise<void>;
  onNativeLocalImportComplete: (payload: CompletedNativeImportPayload) => Promise<void>;
}

async function detectMediaDuration(file: Blob): Promise<number> {
  return new Promise((resolve) => {
    const isAudio = file.type.startsWith('audio/');
    const el = document.createElement(isAudio ? 'audio' : 'video');
    const url = URL.createObjectURL(file);
    el.preload = 'metadata';
    const cleanup = () => {
      URL.revokeObjectURL(url);
    };
    el.onloadedmetadata = () => {
      const dur = Number.isFinite(el.duration) && el.duration > 0 ? Math.round(el.duration) : 0;
      cleanup();
      resolve(dur);
    };
    el.onerror = () => {
      cleanup();
      resolve(0);
    };
    el.src = url;
  });
}

export function NewRecordingModal({
  open,
  initialTab,
  settings,
  isAnalyzing,
  analyzeStageText,
  analyzeError,
  onClose,
  onRecordingStateChange,
  onSubmitMediaForAnalysis,
  onSaveSimulationSession,
  onDesktopRecordingComplete,
  onNativeLocalImportComplete,
}: NewRecordingModalProps) {
  const inTauri = isTauriRuntime();
  const [activeTab, setActiveTab] = useState<RecordingModalTab>(initialTab);
  const [captureMode, setCaptureMode] = useState<'native' | 'simulation' | 'browser'>(
    inTauri ? 'native' : 'simulation'
  );
  const [detectedWindows, setDetectedWindows] = useState(SIMULATED_WINDOWS);
  const [nativeWindows, setNativeWindows] = useState<CapturableWindow[]>([]);
  const [selectedWindow, setSelectedWindow] = useState(inTauri ? '' : SIMULATED_WINDOWS[0].title);
  const [selectedHwnd, setSelectedHwnd] = useState(inTauri ? 'desktop' : '');
  const [autoMinimize, setAutoMinimize] = useState(true);
  const [meetingTitleDraft, setMeetingTitleDraft] = useState('');
  const [isRefreshingWindows, setIsRefreshingWindows] = useState(false);
  const [lastRefreshedAt, setLastRefreshedAt] = useState<string>('');
  const [isCheckingDevices, setIsCheckingDevices] = useState(false);
  const [browserDeviceStatus, setBrowserDeviceStatus] = useState<{
    screenSupported: boolean;
    micCount: number;
    checkedAt: string;
    error?: string;
  } | null>(null);
  const [quality, setQuality] = useState<VideoQuality>(settings.defaultQuality);
  const [audioSource, setAudioSource] = useState<AudioSourceMode>(settings.defaultAudioSource);

  // Recording state
  const [isRecording, setIsRecording] = useState(false);
  const [isStartingNative, setIsStartingNative] = useState(false);
  const [isStoppingNative, setIsStoppingNative] = useState(false);
  const [recordWarnings, setRecordWarnings] = useState<string[]>([]);
  const [elapsedSec, setElapsedSec] = useState(0);
  const [recordError, setRecordError] = useState<string | null>(null);
  const [recordedBlob, setRecordedBlob] = useState<Blob | null>(null);
  const [recordedDuration, setRecordedDuration] = useState(0);
  const [recordTitle, setRecordTitle] = useState('');

  // Upload state
  const [isDragging, setIsDragging] = useState(false);
  const [selectedFile, setSelectedFile] = useState<File | null>(null);
  const [selectedDuration, setSelectedDuration] = useState(0);
  const [selectedNativePath, setSelectedNativePath] = useState<string | null>(null);
  const [isImportingNative, setIsImportingNative] = useState(false);
  const [uploadTitle, setUploadTitle] = useState('');
  const [fileError, setFileError] = useState<string | null>(null);

  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const timerRef = useRef<number | null>(null);
  const recorderRef = useRef<MediaRecorder | null>(null);
  const streamsRef = useRef<MediaStream[]>([]);
  const chunksRef = useRef<BlobPart[]>([]);
  const audioCtxRef = useRef<AudioContext | null>(null);
  const elapsedRef = useRef(0);

  const formatClockNow = () =>
    new Intl.DateTimeFormat('id-ID', {
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
      hour12: false,
    }).format(new Date());

  const loadNativeWindows = async (showMinSpin = false) => {
    if (!inTauri || isRecording) return;
    setIsRefreshingWindows(true);
    setRecordError(null);
    const minSpin = showMinSpin
      ? new Promise<void>((resolve) => window.setTimeout(resolve, 600))
      : Promise.resolve();
    try {
      const [wins] = await Promise.all([listCapturableWindows(), minSpin]);
      setNativeWindows(wins);
      setSelectedHwnd((prevHwnd) => {
        if (prevHwnd && wins.some((w) => w.hwnd === prevHwnd)) {
          const matched = wins.find((w) => w.hwnd === prevHwnd);
          if (matched) setSelectedWindow(matched.title);
          return prevHwnd;
        }
        const first = wins[0];
        setSelectedWindow(first?.title ?? '');
        return first?.hwnd ?? '';
      });
      setLastRefreshedAt(formatClockNow());
    } catch (err) {
      await minSpin;
      setRecordError(
        err instanceof Error ? err.message : 'Gagal membaca daftar jendela aktif Windows.'
      );
    } finally {
      setIsRefreshingWindows(false);
    }
  };

  useEffect(() => {
    if (open) {
      setActiveTab(initialTab);
      setCaptureMode(inTauri ? 'native' : 'simulation');
      setQuality(settings.defaultQuality);
      setAudioSource(settings.defaultAudioSource);
      setRecordError(null);
      setRecordWarnings([]);
      setFileError(null);
      setMeetingTitleDraft('');
      setLastRefreshedAt(formatClockNow());
      if (inTauri) {
        void loadNativeWindows();
      }
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, initialTab, settings.defaultQuality, settings.defaultAudioSource, inTauri]);

  const handleRefreshWindows = () => {
    if (isRefreshingWindows || isRecording) return;
    if (inTauri && captureMode === 'native') {
      void loadNativeWindows(true);
      return;
    }
    setIsRefreshingWindows(true);
    setRecordError(null);
    window.setTimeout(() => {
      setDetectedWindows([...SIMULATED_WINDOWS]);
      setLastRefreshedAt(formatClockNow());
      setIsRefreshingWindows(false);
    }, 450);
  };

  const handleRefreshBrowserDevices = async () => {
    if (isCheckingDevices || isRecording) return;
    setIsCheckingDevices(true);
    setRecordError(null);
    const minSpin = new Promise<void>((resolve) => window.setTimeout(resolve, 600));
    try {
      const screenSupported = Boolean(
        navigator.mediaDevices && typeof navigator.mediaDevices.getDisplayMedia === 'function'
      );
      let micCount = 0;
      if (navigator.mediaDevices && typeof navigator.mediaDevices.enumerateDevices === 'function') {
        const devices = await navigator.mediaDevices.enumerateDevices();
        micCount = devices.filter((d) => d.kind === 'audioinput').length;
      }
      await minSpin;
      setBrowserDeviceStatus({
        screenSupported,
        micCount,
        checkedAt: formatClockNow(),
      });
    } catch (err) {
      setBrowserDeviceStatus({
        screenSupported: Boolean(
          navigator.mediaDevices && typeof navigator.mediaDevices.getDisplayMedia === 'function'
        ),
        micCount: 0,
        checkedAt: formatClockNow(),
        error: err instanceof Error ? err.message : 'Gagal memeriksa perangkat audio.',
      });
    } finally {
      setIsCheckingDevices(false);
    }
  };

  const stopAllStreams = () => {
    if (timerRef.current !== null) {
      window.clearInterval(timerRef.current);
      timerRef.current = null;
    }
    streamsRef.current.forEach((stream) => {
      stream.getTracks().forEach((track) => track.stop());
    });
    streamsRef.current = [];
    if (audioCtxRef.current) {
      audioCtxRef.current.close().catch(() => {});
      audioCtxRef.current = null;
    }
    onRecordingStateChange(false);
  };

  useEffect(() => {
    return () => {
      stopAllStreams();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  if (!open) return null;

  const handleCloseSafe = () => {
    if (isAnalyzing || isStoppingNative || isStartingNative || isImportingNative) return;
    if (isRecording && captureMode === 'native') {
      setRecordError('Hentikan rekaman aktif terlebih dahulu agar file MKV dan MP4 tertutup dengan aman.');
      return;
    }
    if (isRecording && recorderRef.current && recorderRef.current.state !== 'inactive') {
      recorderRef.current.stop();
    }
    stopAllStreams();
    setIsRecording(false);
    setElapsedSec(0);
    setRecordedBlob(null);
    setRecordWarnings([]);
    setSelectedFile(null);
    setSelectedNativePath(null);
    setFileError(null);
    setRecordError(null);
    onClose();
  };

  const handleStartTimer = () => {
    elapsedRef.current = 0;
    setElapsedSec(0);
    timerRef.current = window.setInterval(() => {
      elapsedRef.current += 1;
      setElapsedSec(elapsedRef.current);
    }, 1000);
  };

  const handleStartRecording = async () => {
    setRecordError(null);
    setRecordWarnings([]);
    setRecordedBlob(null);

    if (captureMode === 'native') {
      if (!selectedWindow.trim()) {
        setRecordError('Pilih sumber rekaman terlebih dahulu.');
        return;
      }
      const isDesktop = selectedHwnd === 'desktop';
      const cleanTitle =
        meetingTitleDraft.trim() ||
        (isDesktop
          ? 'Rekaman Rapat Zoom'
          : selectedWindow.replace(/^Zoom Meeting\s*-\s*/i, '').trim() || selectedWindow);
      const includeMic = audioSource !== 'zoom_only';
      setIsStartingNative(true);
      try {
        const res = await startNativeRecording(
          selectedWindow,
          includeMic,
          cleanTitle,
          selectedHwnd || undefined
        );
        setRecordWarnings(res.warnings ?? []);
        setIsRecording(true);
        onRecordingStateChange(true);
        handleStartTimer();
        if (autoMinimize) {
          void minimizeMainWindow();
        }
      } catch (err) {
        setRecordError(
          err instanceof Error ? err.message : 'Gagal memulai perekaman dengan FFmpeg.'
        );
      } finally {
        setIsStartingNative(false);
      }
      return;
    }

    if (captureMode === 'simulation') {
      setIsRecording(true);
      onRecordingStateChange(true);
      handleStartTimer();
      return;
    }

    // Mode Rekam Layar Browser Asli (getDisplayMedia + optional mikrofon)
    if (!navigator.mediaDevices || !navigator.mediaDevices.getDisplayMedia) {
      setRecordError(
        'Browser Anda tidak mendukung tangkapan layar (getDisplayMedia). Silakan gunakan Mode Simulasi atau Tab Unggah File Lokal.'
      );
      return;
    }

    try {
      const displayStream = await navigator.mediaDevices.getDisplayMedia({
        video: {
          frameRate: quality === '1080p_30' ? 30 : 15,
          height: quality === '1080p_30' ? 1080 : 720,
        },
        audio: audioSource !== 'mic_only',
      });
      streamsRef.current.push(displayStream);

      const tracks: MediaStreamTrack[] = [...displayStream.getVideoTracks()];
      const audioTracksToMix: MediaStreamTrack[] = [];

      if (audioSource !== 'mic_only' && displayStream.getAudioTracks().length > 0) {
        audioTracksToMix.push(...displayStream.getAudioTracks());
      }

      if (audioSource !== 'zoom_only') {
        try {
          const micStream = await navigator.mediaDevices.getUserMedia({ audio: true });
          streamsRef.current.push(micStream);
          audioTracksToMix.push(...micStream.getAudioTracks());
        } catch {
          // Lanjutkan tanpa mic jika izin ditolak
        }
      }

      if (audioTracksToMix.length === 1) {
        tracks.push(audioTracksToMix[0]);
      } else if (audioTracksToMix.length > 1) {
        const audioCtx = new AudioContext();
        audioCtxRef.current = audioCtx;
        const dest = audioCtx.createMediaStreamDestination();
        audioTracksToMix.forEach((track) => {
          const src = audioCtx.createMediaStreamSource(new MediaStream([track]));
          src.connect(dest);
        });
        tracks.push(...dest.stream.getAudioTracks());
      }

      const combinedStream = new MediaStream(tracks);
      const preferredMime = MediaRecorder.isTypeSupported('video/webm;codecs=vp8,opus')
        ? 'video/webm;codecs=vp8,opus'
        : 'video/webm';

      const recorder = new MediaRecorder(combinedStream, { mimeType: preferredMime });
      recorderRef.current = recorder;
      chunksRef.current = [];

      recorder.ondataavailable = (ev) => {
        if (ev.data && ev.data.size > 0) chunksRef.current.push(ev.data);
      };

      recorder.onstop = () => {
        const blob = new Blob(chunksRef.current, { type: 'video/webm' });
        const dur = Math.max(1, elapsedRef.current);
        setRecordedBlob(blob);
        setRecordedDuration(dur);
        setRecordTitle(`Rekaman Rapat ${new Date().toLocaleDateString('id-ID')}`);
        setIsRecording(false);
        stopAllStreams();
      };

      displayStream.getVideoTracks()[0].addEventListener('ended', () => {
        if (recorder.state !== 'inactive') {
          recorder.stop();
        }
      });

      recorder.start(1000);
      setIsRecording(true);
      onRecordingStateChange(true);
      handleStartTimer();
    } catch (err) {
      stopAllStreams();
      const msg = err instanceof Error ? err.message : String(err);
      setRecordError(
        msg.toLowerCase().includes('denied') || msg.toLowerCase().includes('cancel')
          ? 'Berbagi layar dibatalkan atau izin belum diberikan.'
          : `Gagal memulai perekaman layar: ${msg}`
      );
    }
  };

  const handleStopRecording = async () => {
    if (captureMode === 'native') {
      setIsStoppingNative(true);
      setRecordError(null);
      try {
        const result = await stopNativeRecording();
        setIsRecording(false);
        stopAllStreams();
        setElapsedSec(0);
        const isDesktop = selectedHwnd === 'desktop';
        const cleanTitle =
          meetingTitleDraft.trim() ||
          (isDesktop
            ? 'Rekaman Rapat Zoom'
            : selectedWindow.replace(/^Zoom Meeting\s*-\s*/i, '').trim() || selectedWindow);
        onClose();
        await onDesktopRecordingComplete({
          title: cleanTitle,
          windowTitle: selectedWindow,
          quality,
          audioSource,
          result,
        });
      } catch (err) {
        setIsRecording(false);
        stopAllStreams();
        setRecordError(
          err instanceof Error ? err.message : 'Gagal menghentikan perekaman FFmpeg.'
        );
      } finally {
        setIsStoppingNative(false);
      }
      return;
    }

    if (captureMode === 'simulation') {
      const dur = Math.max(1, elapsedRef.current);
      setIsRecording(false);
      stopAllStreams();
      onSaveSimulationSession({
        title: selectedWindow.replace(/^Zoom Meeting\s*-\s*/i, '').trim() || selectedWindow,
        windowTitle: selectedWindow,
        durationSec: dur,
        quality,
        audioSource,
      });
      setElapsedSec(0);
      return;
    }

    if (recorderRef.current && recorderRef.current.state !== 'inactive') {
      recorderRef.current.stop();
    }
  };

  const handleAnalyzeRecordedBlob = async () => {
    if (!recordedBlob) return;
    await onSubmitMediaForAnalysis({
      title: recordTitle.trim() || `Rekaman Rapat ${new Date().toLocaleDateString('id-ID')}`,
      fileName: `rekaman-${Date.now()}.webm`,
      mimeType: 'video/webm',
      blob: recordedBlob,
      durationSec: recordedDuration,
      sourceType: 'browser_record',
    });
  };

  const validateAndAcceptFile = async (file: File | undefined) => {
    setFileError(null);
    if (!file) return;

    const ext = file.name.split('.').pop()?.toLowerCase() ?? '';
    const allowedExt = ['mp4', 'mp3', 'webm', 'wav', 'm4a', 'mov', 'ogg'];
    if (!allowedExt.includes(ext) && !file.type.startsWith('video/') && !file.type.startsWith('audio/')) {
      setFileError('Format file tidak didukung. Pilih file .mp4, .mp3, .webm, .wav, atau .m4a.');
      return;
    }

    if (file.size > MAX_INLINE_BYTES) {
      setFileError(
        `Ukuran file ${formatFileSize(file.size)} melebihi batas analisis langsung (18 MB). Ekstrak audio ke format .mp3 terlebih dahulu agar dapat dianalisis oleh Groq.`
      );
      return;
    }

    setSelectedFile(file);
    setUploadTitle(file.name.replace(/\.[^/.]+$/, '').replace(/[-_]+/g, ' '));
    const dur = await detectMediaDuration(file);
    setSelectedDuration(dur);
  };

  const handleImportNativePath = async (filePath: string) => {
    const fileName = filePath.split(/[\\/]/).pop() || filePath;
    const derivedTitle =
      uploadTitle.trim() || fileName.replace(/\.[^/.]+$/, '').replace(/[-_]+/g, ' ').trim() || 'Rapat Impor Lokal';

    setSelectedNativePath(filePath);
    setUploadTitle(derivedTitle);
    setFileError(null);
    setIsImportingNative(true);

    try {
      const result = await importLocalMedia(filePath, derivedTitle);
      setSelectedNativePath(null);
      await onNativeLocalImportComplete({
        title: derivedTitle,
        result,
      });
    } catch (err) {
      const msg =
        err instanceof Error
          ? err.message
          : typeof err === 'string'
            ? err
            : 'Gagal mengimpor file media lokal dengan FFmpeg.';
      setFileError(msg.replace(/^API_KEY_MISSING:\s*/, ''));
    } finally {
      setIsImportingNative(false);
    }
  };

  const handleOpenNativePicker = async () => {
    if (isImportingNative || isAnalyzing) return;
    setFileError(null);
    try {
      const picked = await openLocalMediaDialog();
      if (!picked) return;
      await handleImportNativePath(picked);
    } catch (err) {
      const msg =
        err instanceof Error
          ? err.message
          : typeof err === 'string'
            ? err
            : 'Gagal membuka dialog file Windows.';
      setFileError(msg);
      setIsImportingNative(false);
    }
  };

  const handleUploadSubmit = async () => {
    if (inTauri) {
      if (selectedNativePath) {
        await handleImportNativePath(selectedNativePath);
      } else {
        await handleOpenNativePicker();
      }
      return;
    }

    if (!selectedFile) return;
    const resolvedMime =
      selectedFile.type ||
      (selectedFile.name.toLowerCase().endsWith('.mp3')
        ? 'audio/mp3'
        : selectedFile.name.toLowerCase().endsWith('.wav')
          ? 'audio/wav'
          : 'video/mp4');

    try {
      await onSubmitMediaForAnalysis({
        title: uploadTitle.trim() || selectedFile.name.replace(/\.[^/.]+$/, ''),
        fileName: selectedFile.name,
        mimeType: resolvedMime,
        blob: selectedFile,
        durationSec: selectedDuration,
        sourceType: 'upload',
      });
    } catch (err) {
      setFileError(err instanceof Error ? err.message : 'Gagal menganalisis file media.');
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/40 p-4 backdrop-blur-sm"
      role="dialog"
      aria-modal="true"
      aria-labelledby="modal-rekam-title"
    >
      <div className="animate-modal-in surface-card-strong flex w-full max-w-[600px] flex-col overflow-hidden rounded-2xl border border-slate-200/80 bg-white">
        {/* Header Modal */}
        <div className="flex items-center justify-between border-b border-slate-200/80 bg-gradient-to-r from-white to-blue-50/40 px-5 py-4">
          <div>
            <h2 id="modal-rekam-title" className="text-[16px] font-semibold text-slate-900">
              Rekam Rapat Baru
            </h2>
            <p className="mt-0.5 text-[12px] text-slate-500">
              Rekam rapat Zoom secara lokal atau unggah file untuk ditranskripsi &amp; diringkas dengan Groq API.
            </p>
          </div>
          <button
            type="button"
            onClick={handleCloseSafe}
            disabled={isAnalyzing}
            aria-label="Tutup dialog"
            className="rounded-md p-1.5 text-slate-400 transition-colors hover:bg-slate-100 hover:text-slate-700 disabled:opacity-40"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Navigasi 2 Tab */}
        <div className="flex border-b border-slate-200 bg-slate-50/70 px-5 pt-2">
          <button
            type="button"
            disabled={isRecording || isAnalyzing}
            onClick={() => setActiveTab('desktop')}
            className={`flex items-center gap-2 border-b-2 px-3 py-2.5 text-[13px] font-medium transition-colors disabled:opacity-50 ${
              activeTab === 'desktop'
                ? 'border-blue-600 text-slate-900'
                : 'border-transparent text-slate-500 hover:text-slate-800'
            }`}
          >
            <Monitor className="h-4 w-4" />
            <span>Mode Desktop / Zoom</span>
          </button>
          <button
            type="button"
            disabled={isRecording || isAnalyzing}
            onClick={() => setActiveTab('upload')}
            className={`flex items-center gap-2 border-b-2 px-3 py-2.5 text-[13px] font-medium transition-colors disabled:opacity-50 ${
              activeTab === 'upload'
                ? 'border-blue-600 text-slate-900'
                : 'border-transparent text-slate-500 hover:text-slate-800'
            }`}
          >
            <Upload className="h-4 w-4" />
            <span>Upload Video Rekaman</span>
          </button>
        </div>

        {/* Body Modal */}
        <div className="desk-scroll max-h-[70vh] overflow-y-auto p-5">
          {isAnalyzing ? (
            <div className="flex flex-col items-center py-8 text-center">
              <Loader2 className="h-8 w-8 animate-spin text-blue-600" />
              <p className="mt-4 text-[14px] font-semibold text-slate-900">
                Menganalisis Rekaman dengan Groq
              </p>
              <p className="mt-1.5 text-[13px] text-slate-500">
                {analyzeStageText || 'Menyiapkan audio dan menyusun transkrip bertimestamp...'}
              </p>
              <p className="mt-4 rounded-md border border-slate-200 bg-slate-50 px-3 py-1.5 text-[11.5px] text-slate-500">
                Video asli tersimpan lokal di browser • Salinan audio sementara akan dihapus otomatis setelah selesai.
              </p>
            </div>
          ) : activeTab === 'desktop' ? (
            <div className="space-y-4">
              {/* Pilihan mode native desktop (Tauri) atau simulasi/browser */}
              {inTauri ? (
                <div className="rounded-lg border border-blue-100 bg-blue-50/50 px-3 py-2 text-[12px] text-blue-900">
                  Mode Desktop Native aktif — memilih jendela Windows asli (Win32) dan merekam ke{' '}
                  <span className="font-medium">raw_recording.mkv</span> (maks 720p, 15 FPS, libx264 veryfast) lalu remux ke{' '}
                  <span className="font-medium">video.mp4</span>.
                </div>
              ) : (
                <div className="grid grid-cols-2 gap-1 rounded-lg bg-slate-100 p-1">
                  <button
                    type="button"
                    disabled={isRecording}
                    onClick={() => {
                      setCaptureMode('simulation');
                      setRecordedBlob(null);
                      setRecordError(null);
                    }}
                    className={`rounded-md px-3 py-1.5 text-[12px] font-medium transition-colors ${
                      captureMode === 'simulation'
                        ? 'bg-white text-slate-900 shadow-xs'
                        : 'text-slate-600 hover:text-slate-900'
                    }`}
                  >
                    Simulasi Deteksi Zoom
                  </button>
                  <button
                    type="button"
                    disabled={isRecording}
                    onClick={() => {
                      setCaptureMode('browser');
                      setRecordError(null);
                      void handleRefreshBrowserDevices();
                    }}
                    className={`rounded-md px-3 py-1.5 text-[12px] font-medium transition-colors ${
                      captureMode === 'browser'
                        ? 'bg-white text-slate-900 shadow-xs'
                        : 'text-slate-600 hover:text-slate-900'
                    }`}
                  >
                    Rekam Layar Browser Asli
                  </button>
                </div>
              )}

              {captureMode === 'native' ? (
                <div className="space-y-3">
                  <div>
                    <div className="flex items-center justify-between gap-2">
                      <label className="text-[12px] font-medium text-slate-700">
                        Pilih Jendela Aktif Windows
                      </label>
                      <div className="flex items-center gap-2">
                        {lastRefreshedAt && (
                          <span className="font-mono text-[10.5px] tabular-nums text-slate-400">
                            Diperiksa {lastRefreshedAt}
                          </span>
                        )}
                        <button
                          type="button"
                          disabled={isRefreshingWindows || isRecording || isStoppingNative}
                          onClick={handleRefreshWindows}
                          title="Pindai ulang jendela aktif Windows"
                          className="inline-flex h-7 items-center gap-1.5 rounded-md border border-slate-200 bg-white px-2.5 text-[11.5px] font-medium text-slate-700 transition-colors hover:bg-slate-50 hover:text-slate-900 disabled:cursor-not-allowed disabled:opacity-55"
                        >
                          <RefreshCw
                            className={`h-3 w-3 ${isRefreshingWindows ? 'animate-spin text-blue-600' : 'text-slate-500'}`}
                          />
                          <span>{isRefreshingWindows ? 'Memindai...' : 'Refresh'}</span>
                        </button>
                      </div>
                    </div>

                    <div
                      className={`desk-scroll mt-2 max-h-48 space-y-1.5 overflow-y-auto pr-1 transition-opacity duration-200 ${
                        isRefreshingWindows ? 'opacity-55' : 'opacity-100'
                      }`}
                    >
                      {nativeWindows.length === 0 ? (
                        <div className="rounded-lg border border-dashed border-slate-200 bg-slate-50 px-3 py-4 text-center text-[12px] text-slate-500">
                          {isRefreshingWindows
                            ? 'Memindai jendela Zoom...'
                            : 'Zoom belum berjalan — buka rapat Zoom lalu klik Refresh'}
                        </div>
                      ) : (
                        <>
                          {nativeWindows.map((win) => {
                            const active = selectedHwnd === win.hwnd;
                            const isDesktop = win.hwnd === 'desktop';
                            return (
                              <button
                                key={win.hwnd}
                                type="button"
                                disabled={isRecording || isRefreshingWindows || isStoppingNative}
                                onClick={() => {
                                  setSelectedHwnd(win.hwnd);
                                  setSelectedWindow(win.title);
                                  if (!meetingTitleDraft.trim() && !isDesktop) {
                                    setMeetingTitleDraft(
                                      win.title.replace(/^Zoom Meeting\s*-\s*/i, '').trim()
                                    );
                                  }
                                }}
                                className={`flex w-full items-center justify-between gap-2 rounded-lg border px-3 py-2 text-left transition-colors disabled:opacity-65 ${
                                  active
                                    ? 'border-blue-500 bg-blue-50/50 text-slate-900'
                                    : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50'
                                }`}
                              >
                                <span className="flex min-w-0 items-center gap-2">
                                  {isDesktop ? (
                                    <Monitor className={`h-4 w-4 shrink-0 ${active ? 'text-blue-600' : 'text-slate-400'}`} />
                                  ) : (
                                    <Video className={`h-4 w-4 shrink-0 ${active ? 'text-blue-600' : 'text-slate-400'}`} />
                                  )}
                                  <span className="truncate text-[12.5px] font-medium">{win.title}</span>
                                  {isDesktop && (
                                    <span className="shrink-0 rounded bg-emerald-600 px-1.5 py-0.5 text-[10px] font-semibold text-white">
                                      Disarankan
                                    </span>
                                  )}
                                  {win.isZoom && (
                                    <span className="shrink-0 rounded bg-blue-600 px-1.5 py-0.5 text-[10px] font-semibold text-white">
                                      Zoom
                                    </span>
                                  )}
                                </span>
                                <span className="shrink-0 text-[10.5px] text-slate-400">
                                  {win.processName || 'Zoom.exe'}
                                </span>
                              </button>
                            );
                          })}
                          {!nativeWindows.some((w) => w.isZoom) && (
                            <p className="rounded-lg border border-dashed border-amber-200 bg-amber-50/60 px-3 py-2 text-[11.5px] text-amber-800">
                              Zoom belum berjalan — buka rapat Zoom lalu klik Refresh.
                            </p>
                          )}
                        </>
                      )}
                    </div>
                    {selectedHwnd &&
                      selectedHwnd !== 'desktop' &&
                      nativeWindows.some((w) => w.hwnd === selectedHwnd && w.isZoom) && (
                        <p className="mt-1.5 text-[11.5px] text-slate-500">
                          Bebas buka jendela lain di atas Zoom selama merekam (jangan minimize jendela Zoom ke taskbar).
                        </p>
                      )}
                  </div>

                  <div>
                    <label htmlFor="native-meeting-title" className="block text-[12px] font-medium text-slate-700">
                      Judul Rapat (untuk nama folder &amp; riwayat)
                    </label>
                    <input
                      id="native-meeting-title"
                      type="text"
                      disabled={isRecording || isStoppingNative}
                      value={meetingTitleDraft}
                      onChange={(e) => setMeetingTitleDraft(e.target.value)}
                      placeholder="Mis. Weekly Product Sync"
                      className="mt-1.5 h-9 w-full rounded-lg border border-slate-200 bg-white px-2.5 text-[13px] text-slate-800 outline-none focus:border-blue-500 disabled:opacity-60"
                    />
                  </div>

                  <label className="flex cursor-pointer items-center gap-2 text-[12px] text-slate-600">
                    <input
                      type="checkbox"
                      checked={autoMinimize}
                      disabled={isRecording}
                      onChange={(e) => setAutoMinimize(e.target.checked)}
                      className="h-3.5 w-3.5 rounded border-slate-300 text-blue-600 focus:ring-blue-500"
                    />
                    <span>Otomatis minimize MeetingRecap ke taskbar saat rekaman dimulai</span>
                  </label>
                </div>
              ) : captureMode === 'simulation' ? (
                <div>
                  <div className="flex items-center justify-between gap-2">
                    <label className="text-[12px] font-medium text-slate-700">
                      Pilih Jendela Zoom Terdeteksi
                    </label>
                    <div className="flex items-center gap-2">
                      {lastRefreshedAt && (
                        <span className="font-mono text-[10.5px] tabular-nums text-slate-400">
                          Diperiksa {lastRefreshedAt}
                        </span>
                      )}
                      <button
                        type="button"
                        disabled={isRefreshingWindows || isRecording}
                        onClick={handleRefreshWindows}
                        title="Muat ulang daftar jendela Zoom"
                        className="inline-flex h-7 items-center gap-1.5 rounded-md border border-slate-200 bg-white px-2.5 text-[11.5px] font-medium text-slate-700 transition-colors hover:bg-slate-50 hover:text-slate-900 disabled:cursor-not-allowed disabled:opacity-55"
                      >
                        <RefreshCw
                          className={`h-3 w-3 ${isRefreshingWindows ? 'animate-spin text-blue-600' : 'text-slate-500'}`}
                        />
                        <span>{isRefreshingWindows ? 'Memindai...' : 'Refresh'}</span>
                      </button>
                    </div>
                  </div>
                  <div className="mt-2 space-y-1.5">
                    {detectedWindows.map((win) => {
                      const active = selectedWindow === win.title;
                      return (
                        <button
                          key={win.id}
                          type="button"
                          disabled={isRecording || isRefreshingWindows}
                          onClick={() => setSelectedWindow(win.title)}
                          className={`flex w-full items-center justify-between rounded-lg border px-3 py-2.5 text-left transition-colors disabled:opacity-65 ${
                            active
                              ? 'border-blue-500 bg-blue-50/50 text-slate-900'
                              : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50'
                          }`}
                        >
                          <span className="flex min-w-0 items-center gap-2.5">
                            <Video className={`h-4 w-4 shrink-0 ${active ? 'text-blue-600' : 'text-slate-400'}`} />
                            <span className="truncate text-[13px] font-medium">{win.title}</span>
                          </span>
                          <span className="ml-2 shrink-0 text-[11px] text-slate-500">{win.subtitle}</span>
                        </button>
                      );
                    })}
                  </div>
                </div>
              ) : (
                <div className="space-y-2.5 rounded-lg border border-slate-200 bg-slate-50/70 p-3.5 text-[12.5px] leading-relaxed text-slate-600">
                  <div className="flex items-start justify-between gap-3">
                    <p>
                      Mode ini menggunakan tangkapan layar asli peramban (<span className="font-medium text-slate-800">getDisplayMedia</span>)
                      dan mikrofon untuk merekam rapat langsung sebagai file <span className="font-medium text-slate-800">.webm</span>.
                      Centang opsi <strong>&ldquo;Bagikan audio tab/sistem&rdquo;</strong> di dialog browser agar suara lawan bicara ikut terekam.
                    </p>
                    <button
                      type="button"
                      disabled={isCheckingDevices || isRecording}
                      onClick={() => void handleRefreshBrowserDevices()}
                      title="Periksa ulang perangkat layar & mikrofon"
                      className="inline-flex h-7 shrink-0 items-center gap-1.5 rounded-md border border-slate-200 bg-white px-2.5 text-[11.5px] font-medium text-slate-700 transition-colors hover:bg-slate-100 hover:text-slate-900 disabled:cursor-not-allowed disabled:opacity-55"
                    >
                      <RefreshCw
                        className={`h-3 w-3 ${isCheckingDevices ? 'animate-spin text-blue-600' : 'text-slate-500'}`}
                      />
                      <span>{isCheckingDevices ? 'Memeriksa...' : 'Refresh'}</span>
                    </button>
                  </div>
                  {browserDeviceStatus && (
                    <div className="flex flex-wrap items-center gap-x-3 gap-y-1 border-t border-slate-200/80 pt-2 text-[11.5px]">
                      <span
                        className={
                          browserDeviceStatus.screenSupported
                            ? 'font-medium text-emerald-700'
                            : 'font-medium text-rose-700'
                        }
                      >
                        {browserDeviceStatus.screenSupported
                          ? 'Tangkapan layar tersedia'
                          : 'Tangkapan layar tidak didukung'}
                      </span>
                      <span aria-hidden="true" className="text-slate-300">·</span>
                      <span className="text-slate-700 tabular-nums">
                        {browserDeviceStatus.micCount > 0
                          ? `${browserDeviceStatus.micCount} mikrofon terdeteksi`
                          : 'Mikrofon belum terdeteksi'}
                      </span>
                      <span aria-hidden="true" className="text-slate-300">·</span>
                      <span className="font-mono text-[10.5px] tabular-nums text-slate-400">
                        {browserDeviceStatus.checkedAt}
                      </span>
                    </div>
                  )}
                  {browserDeviceStatus?.error && (
                    <p className="text-[11.5px] text-rose-700">{browserDeviceStatus.error}</p>
                  )}
                </div>
              )}

              {/* Opsi kualitas & sumber audio */}
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <div>
                  <label className="block text-[12px] font-medium text-slate-700">
                    Kualitas Video
                  </label>
                  <select
                    value={quality}
                    disabled={isRecording}
                    onChange={(e) => setQuality(e.target.value as VideoQuality)}
                    className="mt-1.5 h-9 w-full rounded-lg border border-slate-200 bg-white px-2.5 text-[13px] text-slate-800 outline-none focus:border-blue-500"
                  >
                    <option value="720p_15">720p 15 FPS (Hemat ruang)</option>
                    <option value="1080p_30">1080p 30 FPS (Tajam)</option>
                  </select>
                </div>

                <div>
                  <label className="block text-[12px] font-medium text-slate-700">
                    Sumber Audio
                  </label>
                  <div className="relative mt-1.5">
                    <Mic className="pointer-events-none absolute top-1/2 left-2.5 h-3.5 w-3.5 -translate-y-1/2 text-slate-400" />
                    <select
                      value={audioSource}
                      disabled={isRecording}
                      onChange={(e) => setAudioSource(e.target.value as AudioSourceMode)}
                      className="h-9 w-full rounded-lg border border-slate-200 bg-white pr-2.5 pl-8 text-[13px] text-slate-800 outline-none focus:border-blue-500"
                    >
                      <option value="zoom_mic">Zoom + Mikrofon</option>
                      <option value="zoom_only">Audio Zoom saja</option>
                      <option value="mic_only">Mikrofon saja</option>
                    </select>
                  </div>
                </div>
              </div>

              {recordWarnings.length > 0 && (
                <div className="space-y-1 rounded-lg border border-amber-200 bg-amber-50 px-3 py-2.5 text-[12px] text-amber-900">
                  {recordWarnings.map((warn, idx) => (
                    <div key={idx} className="flex items-start gap-2">
                      <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0 text-amber-600" />
                      <span>{warn}</span>
                    </div>
                  ))}
                </div>
              )}

              {recordError && (
                <div className="flex items-start gap-2 rounded-lg border border-rose-200 bg-rose-50 px-3 py-2.5 text-[12.5px] text-rose-800">
                  <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
                  <span>{recordError}</span>
                </div>
              )}

              {/* Timer perekaman live */}
              {isRecording && (
                <div className="flex items-center justify-between rounded-lg border border-red-200 bg-red-50/70 px-4 py-3">
                  <div className="flex items-center gap-2.5">
                    <span className="h-2.5 w-2.5 rounded-full bg-red-600 animate-pulse" aria-hidden="true" />
                    <span className="text-[13px] font-medium text-red-900">
                      {isStoppingNative
                        ? 'Menyimpan video.mp4 & temp_audio.mp3...'
                        : captureMode === 'native'
                          ? 'Merekam jendela Windows ke MKV...'
                          : captureMode === 'simulation'
                            ? 'Simulasi perekaman berlangsung...'
                            : 'Merekam layar & audio browser...'}
                    </span>
                  </div>
                  <span className="font-mono text-[15px] font-semibold tabular-nums text-red-800">
                    {formatTimestamp(elapsedSec)}
                  </span>
                </div>
              )}

              {/* Hasil rekaman browser siap dianalisis */}
              {!isRecording && recordedBlob && (
                <div className="space-y-3 rounded-lg border border-emerald-200 bg-emerald-50/60 p-3.5">
                  <div className="flex items-center gap-2 text-[13px] font-medium text-emerald-900">
                    <CheckCircle2 className="h-4 w-4 text-emerald-700" />
                    <span>
                      Rekaman selesai · {formatTimestamp(recordedDuration)} · {formatFileSize(recordedBlob.size)}
                    </span>
                  </div>
                  <div>
                    <label className="block text-[11.5px] font-medium text-slate-700">
                      Judul Rapat
                    </label>
                    <input
                      type="text"
                      value={recordTitle}
                      onChange={(e) => setRecordTitle(e.target.value)}
                      className="mt-1 h-9 w-full rounded-md border border-slate-200 bg-white px-2.5 text-[13px] text-slate-900 outline-none focus:border-blue-500"
                    />
                  </div>
                  {analyzeError && (
                    <div className="flex items-start gap-2 rounded-md border border-rose-200 bg-rose-50 px-3 py-2 text-[12px] text-rose-800">
                      <AlertCircle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                      <span>{analyzeError}</span>
                    </div>
                  )}
                  <div className="flex justify-end gap-2">
                    <button
                      type="button"
                      onClick={() => setRecordedBlob(null)}
                      className="h-9 rounded-lg border border-slate-200 bg-white px-3 text-[12.5px] font-medium text-slate-700 hover:bg-slate-50"
                    >
                      Buang
                    </button>
                    <button
                      type="button"
                      onClick={handleAnalyzeRecordedBlob}
                      className="btn-primary-blue h-9 rounded-xl px-4 text-[12.5px] font-semibold text-white transition-all duration-150"
                    >
                      Simpan &amp; Analisis dengan Groq
                    </button>
                  </div>
                </div>
              )}

              {/* Tombol aksi Mulai / Berhenti Rekam */}
              {!recordedBlob && (
                <div className="flex items-center justify-between pt-2">
                  <span className="text-[11.5px] text-slate-400">
                    {captureMode === 'native'
                      ? 'Tersimpan di Documents\\MeetingRecap\\YYYY-MM-DD_HHMM_...\\'
                      : captureMode === 'simulation'
                        ? 'Simulasi membuat entri sesi lokal siap unggah media.'
                        : 'Video .webm tersimpan 100% lokal di IndexedDB.'}
                  </span>
                  {isRecording ? (
                    <div className="flex items-center gap-2">
                      {captureMode === 'native' && !isStoppingNative && (
                        <button
                          type="button"
                          onClick={() => void minimizeMainWindow()}
                          className="inline-flex h-10 items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-3 text-[12.5px] font-medium text-slate-700 transition-colors hover:bg-slate-50"
                          title="Minimize ke Taskbar"
                        >
                          <Minimize2 className="h-3.5 w-3.5" />
                          <span>Minimize ke Taskbar</span>
                        </button>
                      )}
                      <button
                        type="button"
                        disabled={isStoppingNative}
                        onClick={() => void handleStopRecording()}
                        className="inline-flex h-10 items-center gap-2 rounded-xl bg-red-600 px-4 text-[13px] font-semibold text-white shadow-sm shadow-red-600/25 transition-all duration-150 hover:bg-red-700 active:scale-[0.98] disabled:opacity-60"
                      >
                        {isStoppingNative ? (
                          <Loader2 className="h-3.5 w-3.5 animate-spin" />
                        ) : (
                          <Square className="h-3.5 w-3.5 fill-current" />
                        )}
                        <span>{isStoppingNative ? 'Memproses...' : 'Berhenti Rekam'}</span>
                      </button>
                    </div>
                  ) : (
                    <button
                      type="button"
                      disabled={isStartingNative || (captureMode === 'native' && !selectedWindow)}
                      onClick={() => void handleStartRecording()}
                      className="btn-primary-blue inline-flex h-10 items-center gap-2 rounded-xl px-4 text-[13px] font-semibold text-white transition-all duration-150 disabled:opacity-55"
                    >
                      {isStartingNative ? (
                        <Loader2 className="h-3.5 w-3.5 animate-spin" />
                      ) : (
                        <Circle className="h-3.5 w-3.5 fill-red-300 text-red-300" />
                      )}
                      <span>{isStartingNative ? 'Memulai...' : 'Mulai Rekam'}</span>
                    </button>
                  )}
                </div>
              )}
            </div>
          ) : (
            /* Tab 2: Uji Langsung dengan File Lokal (.mp4 / .mp3) */
            <div className="space-y-4">
              {inTauri ? (
                <>
                  <div>
                    <label htmlFor="native-import-title" className="block text-[12px] font-medium text-slate-700">
                      Judul Rapat (opsional, diisi otomatis dari nama file jika kosong)
                    </label>
                    <input
                      id="native-import-title"
                      type="text"
                      disabled={isImportingNative}
                      value={uploadTitle}
                      onChange={(e) => setUploadTitle(e.target.value)}
                      placeholder="Mis. Rekaman Evaluasi Klien"
                      className="mt-1.5 h-9 w-full rounded-lg border border-slate-200 bg-white px-2.5 text-[13px] text-slate-900 outline-none focus:border-blue-500 disabled:opacity-60"
                    />
                  </div>

                  <div
                    onClick={() => {
                      void handleOpenNativePicker();
                    }}
                    role="button"
                    tabIndex={0}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter' || e.key === ' ') {
                        e.preventDefault();
                        void handleOpenNativePicker();
                      }
                    }}
                    className={`group flex flex-col items-center justify-center rounded-2xl border-2 border-dashed px-6 py-8 text-center transition-all duration-150 ${
                      isImportingNative
                        ? 'cursor-wait border-blue-400 bg-blue-50/60'
                        : 'cursor-pointer border-blue-200/90 bg-gradient-to-br from-slate-50/80 via-blue-50/25 to-sky-50/40 hover:border-blue-400 hover:bg-blue-50/45'
                    }`}
                  >
                    <div className="flex h-12 w-12 items-center justify-center rounded-2xl border border-blue-100 bg-white text-blue-600 shadow-sm transition-transform duration-200 group-hover:scale-105">
                      {isImportingNative ? (
                        <Loader2 className="h-5 w-5 animate-spin" />
                      ) : (
                        <FileAudio className="h-5 w-5" />
                      )}
                    </div>
                    <p className="mt-3 text-[13.5px] font-medium text-slate-800">
                      {isImportingNative
                        ? 'Menyalin & mengekstrak audio dengan FFmpeg...'
                        : 'Klik untuk memilih file media lokal Windows'}
                    </p>
                    <p className="mt-1 text-[12px] text-slate-500">
                      Format didukung: <span className="font-medium">.mp4</span>,{' '}
                      <span className="font-medium">.mkv</span>, <span className="font-medium">.webm</span>,{' '}
                      <span className="font-medium">.mp3</span>, <span className="font-medium">.wav</span>,{' '}
                      <span className="font-medium">.m4a</span> (tanpa batas 18 MB; otomatis dipecah bila &gt; 24 MB)
                    </p>
                  </div>

                  {selectedNativePath && !isImportingNative && (
                    <div className="rounded-lg border border-slate-200 bg-slate-50/80 px-3 py-2 text-[11.5px] text-slate-600">
                      <span className="font-medium text-slate-800">File terakhir:</span>{' '}
                      <span className="break-all">{selectedNativePath}</span>
                    </div>
                  )}
                </>
              ) : (
                <div
                  onDragOver={(e) => {
                    e.preventDefault();
                    setIsDragging(true);
                  }}
                  onDragLeave={() => setIsDragging(false)}
                  onDrop={(e) => {
                    e.preventDefault();
                    setIsDragging(false);
                    void validateAndAcceptFile(e.dataTransfer.files[0]);
                  }}
                  onClick={() => fileInputRef.current?.click()}
                  role="button"
                  tabIndex={0}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' || e.key === ' ') {
                      e.preventDefault();
                      fileInputRef.current?.click();
                    }
                  }}
                  className={`group flex cursor-pointer flex-col items-center justify-center rounded-2xl border-2 border-dashed px-6 py-8 text-center transition-all duration-150 ${
                    isDragging
                      ? 'border-blue-500 bg-blue-50/80 scale-[1.01]'
                      : 'border-blue-200/90 bg-gradient-to-br from-slate-50/80 via-blue-50/25 to-sky-50/40 hover:border-blue-400 hover:bg-blue-50/45'
                  }`}
                >
                  <input
                    ref={fileInputRef}
                    type="file"
                    accept="video/mp4,video/webm,video/quicktime,audio/mpeg,audio/mp3,audio/wav,audio/mp4,audio/ogg,.mp4,.mp3,.webm,.wav,.m4a"
                    className="hidden"
                    onChange={(e) => {
                      void validateAndAcceptFile(e.target.files?.[0]);
                      e.target.value = '';
                    }}
                  />
                  <div className="flex h-12 w-12 items-center justify-center rounded-2xl border border-blue-100 bg-white text-blue-600 shadow-sm transition-transform duration-200 group-hover:scale-105">
                    <FileAudio className="h-5 w-5" />
                  </div>
                  <p className="mt-3 text-[13.5px] font-medium text-slate-800">
                    Seret &amp; lepas file rekaman rapat di sini
                  </p>
                  <p className="mt-1 text-[12px] text-slate-500">
                    atau klik untuk memilih file <span className="font-medium">.mp4</span>,{' '}
                    <span className="font-medium">.mp3</span>, <span className="font-medium">.webm</span>,{' '}
                    <span className="font-medium">.wav</span> (maks. 18 MB)
                  </p>
                </div>
              )}

              {fileError && (
                <div className="flex items-start gap-2 rounded-lg border border-rose-200 bg-rose-50 px-3 py-2.5 text-[12.5px] text-rose-800">
                  <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
                  <span>{fileError}</span>
                </div>
              )}

              {analyzeError && (
                <div className="flex items-start gap-2 rounded-lg border border-rose-200 bg-rose-50 px-3 py-2.5 text-[12.5px] text-rose-800">
                  <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
                  <span>{analyzeError}</span>
                </div>
              )}

              {selectedFile && (
                <div className="space-y-3 rounded-lg border border-slate-200 bg-slate-50/70 p-3.5">
                  <div className="flex items-center justify-between gap-3">
                    <div className="min-w-0">
                      <p className="truncate text-[13px] font-semibold text-slate-900">
                        {selectedFile.name}
                      </p>
                      <p className="mt-0.5 font-mono text-[11.5px] tabular-nums text-slate-500">
                        {formatFileSize(selectedFile.size)}
                        {selectedDuration > 0 ? ` · ${formatTimestamp(selectedDuration)}` : ''}
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={() => setSelectedFile(null)}
                      className="rounded p-1 text-slate-400 hover:bg-slate-200/70 hover:text-slate-700"
                      aria-label="Hapus file terpilih"
                    >
                      <X className="h-4 w-4" />
                    </button>
                  </div>

                  <div>
                    <label className="block text-[11.5px] font-medium text-slate-700">
                      Judul Rapat (opsional)
                    </label>
                    <input
                      type="text"
                      value={uploadTitle}
                      onChange={(e) => setUploadTitle(e.target.value)}
                      placeholder="Judul akan disarankan otomatis oleh Groq jika kosong"
                      className="mt-1 h-9 w-full rounded-md border border-slate-200 bg-white px-2.5 text-[13px] text-slate-900 outline-none focus:border-blue-500"
                    />
                  </div>
                </div>
              )}

              <div className="flex items-center justify-between pt-1">
                <p className="text-[11.5px] text-slate-500">
                  Gaya: <span className="font-medium text-slate-700 capitalize">{settings.summaryStyle}</span> ·
                  Bahasa: <span className="font-medium text-slate-700">{settings.summaryLanguage === 'en' ? 'English' : 'Indonesia'}</span>
                </p>
                <button
                  type="button"
                  disabled={inTauri ? isImportingNative : !selectedFile}
                  onClick={() => {
                    void handleUploadSubmit();
                  }}
                  className="btn-primary-blue inline-flex h-10 items-center gap-2 rounded-xl px-4 text-[13px] font-semibold text-white transition-all duration-150 disabled:cursor-not-allowed disabled:opacity-45"
                >
                  {isImportingNative ? (
                    <Loader2 className="h-4 w-4 animate-spin" />
                  ) : (
                    <Upload className="h-4 w-4" />
                  )}
                  <span>
                    {inTauri
                      ? isImportingNative
                        ? 'Mengimpor...'
                        : selectedNativePath
                          ? 'Coba Impor & Analisis Groq'
                          : 'Pilih File & Analisis Groq'
                      : 'Simpan & Analisis dengan Groq'}
                  </span>
                </button>
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
