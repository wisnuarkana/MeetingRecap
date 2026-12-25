import { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  Check,
  ChevronDown,
  Copy,
  Download,
  Loader2,
  Pencil,
  RefreshCw,
  Upload,
  Video,
} from 'lucide-react';
import { Sidebar } from './components/Sidebar';
import { VideoPlayerPane } from './components/VideoPlayerPane';
import { DetailRightPanel, DetailTab } from './components/DetailRightPanel';
import {
  CompletedDesktopRecordPayload,
  CompletedNativeImportPayload,
  CompletedSimPayload,
  CompletedUploadPayload,
  NewRecordingModal,
  RecordingModalTab,
} from './components/NewRecordingModal';
import { SettingsModal } from './components/SettingsModal';
import { shouldShowTutorialOnStart, TutorialModal } from './components/TutorialModal';
import { WelcomeAction, WelcomeScreen } from './components/WelcomeScreen';
import { ProcessingProgressCard } from './components/ProcessingProgressCard';
import { AppSettings, ExportFormat, Meeting } from './types/meeting';
import {
  deleteMeeting as bridgeDeleteMeeting,
  getMeetingDetail as bridgeGetMeetingDetail,
  isTauriRuntime,
  listenProcessingStage,
  listMeetings as bridgeListMeetings,
  processMeetingWithGroq,
  ProcessingStageEvent,
  resolveVideoSrc,
  saveMeeting as bridgeSaveMeeting,
  toggleActionItem as bridgeToggleActionItem,
} from './services/desktopBridge';
import {
  buildLocalPath,
  buildMeetingExport,
  downloadTextFile,
  formatIndonesianDate,
  formatTimestamp,
  sanitizeFileName,
} from './utils/formatters';
import {
  deleteMediaBlob,
  getMediaBlob,
  loadSettings,
  saveMediaBlob,
  saveOnboardingDone,
  saveSettings,
} from './utils/storage';

interface ToastMessage {
  id: number;
  text: string;
  tone: 'info' | 'success' | 'error';
}

export default function App() {
  const inTauri = isTauriRuntime();
  const [meetings, setMeetings] = useState<Meeting[]>([]);
  const [settings, setSettings] = useState<AppSettings>(() => loadSettings());
  const [showWelcome, setShowWelcome] = useState<boolean>(true);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [searchQuery, setSearchQuery] = useState('');
  const [sidebarCollapsed, setSidebarCollapsed] = useState(false);

  // Header & Panel State
  const [activeTab, setActiveTab] = useState<DetailTab>('ringkasan');
  const [editingTitle, setEditingTitle] = useState(false);
  const [titleDraft, setTitleDraft] = useState('');
  const [exportMenuOpen, setExportMenuOpen] = useState(false);

  // Player Sync State
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const [mediaUrl, setMediaUrl] = useState<string | null>(null);
  const [currentTimeSec, setCurrentTimeSec] = useState(0);
  const [mediaDurationSec, setMediaDurationSec] = useState(0);
  const [isPlaying, setIsPlaying] = useState(false);
  const [playbackRate, setPlaybackRate] = useState(1);

  // Modals & Async Status
  const [recordModalOpen, setRecordModalOpen] = useState(false);
  const [recordModalTab, setRecordModalTab] = useState<RecordingModalTab>('desktop');
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [tutorialOpen, setTutorialOpen] = useState<boolean>(() => shouldShowTutorialOnStart());
  const [, setIsRecordingLive] = useState(false);
  const [isAnalyzingUpload, setIsAnalyzingUpload] = useState(false);
  const [analyzeStageText, setAnalyzeStageText] = useState('');
  const [analyzeError, setAnalyzeError] = useState<string | null>(null);
  const [reanalyzingId, setReanalyzingId] = useState<string | null>(null);
  const [processingEvent, setProcessingEvent] = useState<ProcessingStageEvent | null>(null);
  const [toast, setToast] = useState<ToastMessage | null>(null);

  const exportRef = useRef<HTMLDivElement | null>(null);

  const showToast = (text: string, tone: ToastMessage['tone'] = 'info') => {
    const id = Date.now();
    setToast({ id, text, tone });
    window.setTimeout(() => {
      setToast((prev) => (prev?.id === id ? null : prev));
    }, 3200);
  };

  // Muat daftar rapat dari desktopBridge (SQLite di Tauri / localStorage di browser)
  useEffect(() => {
    let cancelled = false;
    bridgeListMeetings()
      .then((loaded) => {
        if (cancelled) return;
        setMeetings(loaded);
        setSelectedId((prev) => prev ?? loaded[0]?.id ?? null);
      })
      .catch((err) => {
        if (cancelled) return;
        showToast(
          err instanceof Error ? `Gagal memuat riwayat rapat: ${err.message}` : 'Gagal memuat riwayat rapat.',
          'error'
        );
      });

    let unlistenStage: (() => void) | undefined;
    listenProcessingStage((ev) => {
      if (!cancelled) {
        setProcessingEvent(ev);
      }
    }).then((fn) => {
      if (cancelled) {
        fn();
      } else {
        unlistenStage = fn;
      }
    });

    return () => {
      cancelled = true;
      if (unlistenStage) unlistenStage();
    };
  }, [inTauri]);

  useEffect(() => {
    saveSettings(settings);
  }, [settings]);

  const persistMeeting = (meeting: Meeting) => {
    bridgeSaveMeeting(meeting).catch((err) => {
      showToast(
        err instanceof Error ? `Gagal menyimpan rapat: ${err.message}` : 'Gagal menyimpan rapat.',
        'error'
      );
    });
  };

  // Tutup dropdown ekspor saat klik di luar
  useEffect(() => {
    if (!exportMenuOpen) return;
    const onDocClick = (ev: MouseEvent) => {
      if (exportRef.current && !exportRef.current.contains(ev.target as Node)) {
        setExportMenuOpen(false);
      }
    };
    document.addEventListener('mousedown', onDocClick);
    return () => document.removeEventListener('mousedown', onDocClick);
  }, [exportMenuOpen]);

  const filteredMeetings = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) return meetings;
    return meetings.filter(
      (m) =>
        m.title.toLowerCase().includes(q) ||
        m.executiveSummary.toLowerCase().includes(q) ||
        m.fileName.toLowerCase().includes(q)
    );
  }, [meetings, searchQuery]);

  const selectedMeeting = useMemo(
    () => meetings.find((m) => m.id === selectedId) ?? meetings[0] ?? null,
    [meetings, selectedId]
  );

  // Muat URL media lokal via resolveVideoSrc (Tauri assetProtocol) atau blob IndexedDB
  useEffect(() => {
    let activeUrl: string | null = null;
    let cancelled = false;

    setCurrentTimeSec(0);
    setMediaDurationSec(selectedMeeting?.durationSec ?? 0);
    setIsPlaying(false);
    setEditingTitle(false);
    setExportMenuOpen(false);

    if (!selectedMeeting) {
      setMediaUrl(null);
      return;
    }

    // Rekaman desktop asli atau impor media lokal Tauri diputar via convertFileSrc()
    if (
      (selectedMeeting.sourceType === 'desktop_record' ||
        (inTauri && selectedMeeting.sourceType === 'upload' && !selectedMeeting.hasLocalBlob)) &&
      selectedMeeting.localPath
    ) {
      const resolved = resolveVideoSrc(selectedMeeting.localPath);
      setMediaUrl(resolved);
      return;
    }

    if (!selectedMeeting.hasLocalBlob) {
      setMediaUrl(null);
      return;
    }

    getMediaBlob(selectedMeeting.id).then((blob) => {
      if (cancelled) return;
      if (blob) {
        activeUrl = URL.createObjectURL(blob);
        setMediaUrl(activeUrl);
      } else {
        setMediaUrl(null);
      }
    });

    return () => {
      cancelled = true;
      if (activeUrl) {
        URL.revokeObjectURL(activeUrl);
      }
    };
  }, [selectedMeeting?.id, selectedMeeting?.hasLocalBlob, selectedMeeting?.sourceType, selectedMeeting?.localPath]);

  // Timer simulasi pemutaran untuk 3 rapat contoh (tanpa blob biner)
  useEffect(() => {
    if (!isPlaying || mediaUrl || !selectedMeeting) return;
    if (selectedMeeting.status === 'menunggu_media') return;

    const maxDur = Math.max(mediaDurationSec, selectedMeeting.durationSec, 1);
    const interval = window.setInterval(() => {
      setCurrentTimeSec((prev) => {
        const next = prev + 0.25 * playbackRate;
        if (next >= maxDur) {
          setIsPlaying(false);
          return maxDur;
        }
        return next;
      });
    }, 250);

    return () => window.clearInterval(interval);
  }, [isPlaying, mediaUrl, playbackRate, mediaDurationSec, selectedMeeting]);

  const activeSegment = useMemo(() => {
    if (!selectedMeeting || selectedMeeting.transcript.length === 0) return null;
    const found = selectedMeeting.transcript.find(
      (seg) => currentTimeSec >= seg.startSec && currentTimeSec < seg.endSec
    );
    if (found) return found;
    if (currentTimeSec >= selectedMeeting.transcript[selectedMeeting.transcript.length - 1].endSec) {
      return selectedMeeting.transcript[selectedMeeting.transcript.length - 1];
    }
    return selectedMeeting.transcript[0];
  }, [selectedMeeting, currentTimeSec]);

  const getActiveMediaElement = (): HTMLMediaElement | null => {
    if (!selectedMeeting || !mediaUrl) return null;
    return selectedMeeting.mimeType.startsWith('audio/') ? audioRef.current : videoRef.current;
  };

  const handleSeek = (targetSec: number) => {
    const maxDur = Math.max(mediaDurationSec, selectedMeeting?.durationSec ?? 0, 1);
    const clamped = Math.max(0, Math.min(maxDur, targetSec));
    setCurrentTimeSec(clamped);
    const mediaEl = getActiveMediaElement();
    if (mediaEl) {
      mediaEl.currentTime = clamped;
    }
  };

  const handleJump = (deltaSec: number) => {
    handleSeek(currentTimeSec + deltaSec);
  };

  const handleSpeedChange = (speed: number) => {
    setPlaybackRate(speed);
    const mediaEl = getActiveMediaElement();
    if (mediaEl) {
      mediaEl.playbackRate = speed;
    }
  };

  const handleTogglePlay = () => {
    const mediaEl = getActiveMediaElement();
    if (mediaEl) {
      if (mediaEl.paused) {
        mediaEl.play().catch(() => {});
      } else {
        mediaEl.pause();
      }
      return;
    }
    if (selectedMeeting && currentTimeSec >= selectedMeeting.durationSec) {
      setCurrentTimeSec(0);
    }
    setIsPlaying((prev) => !prev);
  };

  const handleSaveTitle = () => {
    if (!selectedMeeting) return;
    const cleaned = titleDraft.trim();
    if (cleaned && cleaned !== selectedMeeting.title) {
      const updatedMeeting = { ...selectedMeeting, title: cleaned };
      setMeetings((prev) =>
        prev.map((m) => (m.id === selectedMeeting.id ? updatedMeeting : m))
      );
      persistMeeting(updatedMeeting);
      showToast('Judul rapat diperbarui.', 'success');
    }
    setEditingTitle(false);
  };

  const handleToggleActionItem = async (itemId: string) => {
    if (!selectedMeeting) return;
    const target = selectedMeeting.actionItems.find((it) => it.id === itemId);
    const optimistic = !(target?.completed ?? false);
    setMeetings((prev) =>
      prev.map((m) =>
        m.id !== selectedMeeting.id
          ? m
          : {
              ...m,
              actionItems: m.actionItems.map((it) =>
                it.id === itemId ? { ...it, completed: optimistic } : it
              ),
            }
      )
    );
    try {
      const persistedState = await bridgeToggleActionItem(itemId);
      setMeetings((prev) =>
        prev.map((m) =>
          m.id !== selectedMeeting.id
            ? m
            : {
                ...m,
                actionItems: m.actionItems.map((it) =>
                  it.id === itemId ? { ...it, completed: persistedState } : it
                ),
              }
        )
      );
    } catch (err) {
      // Kembalikan state bila gagal menyimpan ke SQLite
      setMeetings((prev) =>
        prev.map((m) =>
          m.id !== selectedMeeting.id
            ? m
            : {
                ...m,
                actionItems: m.actionItems.map((it) =>
                  it.id === itemId ? { ...it, completed: !optimistic } : it
                ),
              }
        )
      );
      showToast(
        err instanceof Error ? `Gagal memperbarui tugas: ${err.message}` : 'Gagal memperbarui tugas.',
        'error'
      );
    }
  };

  const handleAddActionItem = (text: string, assignee: string, deadline: string) => {
    if (!selectedMeeting) return;
    const newItem = {
      id: `ai-${Date.now()}`,
      text,
      assignee,
      deadline,
      timestampSec: Math.floor(currentTimeSec),
      completed: false,
    };
    const updatedMeeting = {
      ...selectedMeeting,
      actionItems: [...selectedMeeting.actionItems, newItem],
    };
    setMeetings((prev) =>
      prev.map((m) => (m.id === selectedMeeting.id ? updatedMeeting : m))
    );
    persistMeeting(updatedMeeting);
    showToast('Action item ditambahkan.', 'success');
  };

  const handleExport = async (format: ExportFormat, mode: 'copy' | 'download') => {
    if (!selectedMeeting) return;
    const { content, extension, mimeType, plainFallback } = buildMeetingExport(selectedMeeting, format);
    setExportMenuOpen(false);

    if (mode === 'copy') {
      try {
        await navigator.clipboard.writeText(plainFallback ?? content);
        showToast(
          `Ringkasan (${format === 'doc' ? 'Teks siap tempel Word' : format.toUpperCase()}) disalin ke clipboard.`,
          'success'
        );
      } catch {
        showToast('Tidak dapat mengakses clipboard browser.', 'error');
      }
      return;
    }

    downloadTextFile(content, `${sanitizeFileName(selectedMeeting.title)}.${extension}`, mimeType);
    showToast(`File .${extension} berhasil diunduh.`, 'success');
  };

  const handleDeleteMeeting = async (id: string) => {
    try {
      await bridgeDeleteMeeting(id);
      await deleteMediaBlob(id);
      setMeetings((prev) => {
        const next = prev.filter((m) => m.id !== id);
        if (selectedId === id) {
          setSelectedId(next[0]?.id ?? null);
        }
        return next;
      });
      showToast('Rapat dihapus dari riwayat lokal.', 'info');
    } catch (err) {
      showToast(
        err instanceof Error ? `Gagal menghapus rapat: ${err.message}` : 'Gagal menghapus rapat.',
        'error'
      );
    }
  };

  const runNativeGroqAnalysis = async (meetingId: string, audioPath: string) => {
    const activeProvider = settings.aiProvider ?? 'groq';
    const providerLabel = activeProvider === 'local' ? 'AI Lokal' : 'Groq';
    setReanalyzingId(meetingId);
    setProcessingEvent({
      meetingId,
      stage: 'transcribing',
      step: 1,
      totalSteps: 5,
      message: `Memulai transkripsi Whisper & analisis ${providerLabel}...`,
    });

    try {
      const updated = await processMeetingWithGroq(
        meetingId,
        audioPath,
        settings.summaryLanguage,
        settings.groqModel ?? 'openai/gpt-oss-20b',
        activeProvider,
        settings.localModelId ?? '',
        settings.localWhisperModelId ?? ''
      );
      setMeetings((prev) => {
        const exists = prev.some((m) => m.id === updated.id);
        return exists
          ? prev.map((m) => (m.id === updated.id ? updated : m))
          : [updated, ...prev];
      });
      setSelectedId(updated.id);
      setActiveTab('ringkasan');
      showToast(`Analisis ${providerLabel} selesai & tersimpan di SQLite.`, 'success');
    } catch (err) {
      const msg = err instanceof Error ? err.message : `Analisis ${providerLabel} gagal diproses.`;
      setProcessingEvent((prev) =>
        prev && prev.meetingId === meetingId && prev.stage === 'error'
          ? prev
          : {
              meetingId,
              stage: 'error',
              step: prev?.meetingId === meetingId ? prev.step : 1,
              totalSteps: 5,
              message: msg,
            }
      );
      setMeetings((prev) =>
        prev.map((m) =>
          m.id === meetingId
            ? { ...m, errorMessage: msg.replace(/^API_KEY_MISSING:\s*/, '') }
            : m
        )
      );
      if (msg.includes('API_KEY_MISSING')) {
        showToast('Groq API Key (gsk_...) belum diatur. Mengarahkan ke menu Pengaturan...', 'error');
        setSettingsOpen(true);
      } else {
        showToast(msg, 'error');
      }
    } finally {
      setReanalyzingId(null);
    }
  };

  const handleDesktopRecordingComplete = async (payload: CompletedDesktopRecordPayload) => {
    const nowIso = new Date().toISOString();
    const id = `rec-${Date.now()}`;
    const newMeeting: Meeting = {
      id,
      title: payload.title,
      createdAt: nowIso,
      durationSec: Math.max(1, Math.round(payload.result.duration_sec)),
      status: payload.result.audio_path ? 'memproses' : 'selesai',
      sourceType: 'desktop_record',
      localPath: payload.result.video_path,
      folderPath: payload.result.folder_path,
      audioPath: payload.result.audio_path || undefined,
      fileName: 'video.mp4',
      mimeType: 'video/mp4',
      hasLocalBlob: false,
      windowTitle: payload.windowTitle,
      quality: payload.quality,
      executiveSummary: '',
      keyPoints: [],
      actionItems: [],
      transcript: [],
    };

    try {
      await bridgeSaveMeeting(newMeeting);
    } catch (err) {
      showToast(
        err instanceof Error ? `Rekaman tersimpan, namun gagal dicatat ke SQLite: ${err.message}` : 'Gagal menyimpan rapat ke SQLite.',
        'error'
      );
    }

    setMeetings((prev) => [newMeeting, ...prev.filter((m) => m.id !== id)]);
    setShowWelcome(false);
    setSelectedId(id);
    setActiveTab('ringkasan');
    setRecordModalOpen(false);
    if (payload.result.warnings && payload.result.warnings.length > 0) {
      showToast(`Rekaman tersimpan (${payload.result.warnings[0]})`, 'info');
    } else {
      showToast('Rekaman selesai & video.mp4 siap diputar.', 'success');
    }

    // Otomatis analisis audio temp_audio.mp3 via backend Rust (Groq Whisper + LLM)
    if (inTauri && payload.result.audio_path) {
      void runNativeGroqAnalysis(id, payload.result.audio_path);
    }
  };

  const handleNativeLocalImportComplete = async (payload: CompletedNativeImportPayload) => {
    const { result, title } = payload;
    try {
      const detail = await bridgeGetMeetingDetail(result.meeting_id);
      const fallbackMeeting: Meeting = {
        id: result.meeting_id,
        title,
        createdAt: new Date().toISOString(),
        durationSec: Math.max(0, Math.round(result.duration_sec)),
        status: 'processing',
        sourceType: 'upload',
        localPath: result.video_path,
        folderPath: result.folder_path,
        audioPath: result.audio_path,
        fileName: result.video_path.split(/[\\/]/).pop() || 'video.mp4',
        mimeType: result.video_path.toLowerCase().endsWith('.mp3')
          ? 'audio/mp3'
          : result.video_path.toLowerCase().endsWith('.wav')
            ? 'audio/wav'
            : result.video_path.toLowerCase().endsWith('.m4a')
              ? 'audio/mp4'
              : result.video_path.toLowerCase().endsWith('.webm')
                ? 'video/webm'
                : 'video/mp4',
        hasLocalBlob: false,
        executiveSummary: '',
        keyPoints: [],
        actionItems: [],
        transcript: [],
      };
      const imported = detail ?? fallbackMeeting;
      setMeetings((prev) => [imported, ...prev.filter((m) => m.id !== imported.id)]);
      setSelectedId(imported.id);
      setActiveTab('ringkasan');
      setRecordModalOpen(false);
      await runNativeGroqAnalysis(result.meeting_id, result.audio_path);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Gagal menjalankan analisis Groq.';
      showToast(msg, 'error');
    }
  };

  const handleSaveSimulationSession = (payload: CompletedSimPayload) => {
    const nowIso = new Date().toISOString();
    const id = `sim-${Date.now()}`;
    const newMeeting: Meeting = {
      id,
      title: payload.title,
      createdAt: nowIso,
      durationSec: payload.durationSec,
      status: 'menunggu_media',
      sourceType: 'zoom_sim',
      localPath: buildLocalPath(settings.localFolderPath, nowIso, payload.title, 'mp4'),
      fileName: `${sanitizeFileName(payload.title)}.mp4`,
      mimeType: 'video/mp4',
      hasLocalBlob: false,
      windowTitle: payload.windowTitle,
      quality: payload.quality,
      executiveSummary: '',
      keyPoints: [],
      actionItems: [],
      transcript: [],
    };
    setMeetings((prev) => [newMeeting, ...prev]);
    persistMeeting(newMeeting);
    setSelectedId(id);
    setRecordModalOpen(false);
    showToast('Sesi simulasi disimpan. Unggah file rekaman untuk analisis Groq.', 'info');
  };

  const handleSubmitMediaForAnalysis = async (payload: CompletedUploadPayload) => {
    setAnalyzeError(null);
    setIsAnalyzingUpload(true);
    setAnalyzeStageText('Menyimpan file video/audio secara lokal di IndexedDB...');

    const meetingId = `mtg-${Date.now()}`;
    const nowIso = new Date().toISOString();
    const ext = payload.fileName.split('.').pop()?.toLowerCase() || (payload.mimeType.startsWith('audio/') ? 'mp3' : 'webm');

    try {
      await saveMediaBlob(meetingId, payload.blob);

      setAnalyzeStageText('Mengirim audio sementara untuk transkripsi & ringkasan...');
      const response = await fetch('/api/meetings/analyze-media', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/octet-stream',
          'x-file-name': encodeURIComponent(payload.fileName),
          'x-mime-type': encodeURIComponent(payload.mimeType),
          'x-language': settings.summaryLanguage,
          'x-summary-style': settings.summaryStyle,
          'x-duration-sec': String(payload.durationSec || 0),
        },
        body: payload.blob,
      });

      const data = await response.json();
      if (!response.ok) {
        throw new Error(data?.error || 'Analisis gagal diproses.');
      }

      const resolvedTitle = payload.title.trim() || data.suggestedTitle || 'Rapat Baru';
      const transcript = Array.isArray(data.transcript)
        ? data.transcript.map(
            (
              seg: { startSec: number; endSec: number; speaker: string; text: string },
              idx: number
            ) => ({
              id: `tr-${meetingId}-${idx}`,
              startSec: Math.max(0, Number(seg.startSec) || 0),
              endSec: Math.max(Number(seg.startSec) || 0, Number(seg.endSec) || (Number(seg.startSec) || 0) + 5),
              speaker: seg.speaker || `Pembicara ${(idx % 2) + 1}`,
              text: seg.text || '',
            })
          )
        : [];

      const inferredDur =
        payload.durationSec > 0
          ? payload.durationSec
          : transcript.length > 0
            ? transcript[transcript.length - 1].endSec
            : 0;

      const newMeeting: Meeting = {
        id: meetingId,
        title: resolvedTitle,
        createdAt: nowIso,
        durationSec: inferredDur,
        status: 'selesai',
        sourceType: payload.sourceType,
        localPath: buildLocalPath(settings.localFolderPath, nowIso, resolvedTitle, ext),
        fileName: payload.fileName,
        mimeType: payload.mimeType,
        hasLocalBlob: true,
        executiveSummary: data.executiveSummary || '',
        keyPoints: Array.isArray(data.keyPoints)
          ? data.keyPoints.map(
              (kp: { title: string; description: string; timestampSec: number }, idx: number) => ({
                id: `kp-${meetingId}-${idx}`,
                title: kp.title,
                description: kp.description,
                timestampSec: Math.max(0, Number(kp.timestampSec) || 0),
              })
            )
          : [],
        actionItems: Array.isArray(data.actionItems)
          ? data.actionItems.map(
              (
                item: { text: string; assignee: string; deadline: string; timestampSec: number },
                idx: number
              ) => ({
                id: `ai-${meetingId}-${idx}`,
                text: item.text,
                assignee: item.assignee || 'Belum ditugaskan',
                deadline: item.deadline || 'Menyesuaikan',
                timestampSec: Math.max(0, Number(item.timestampSec) || 0),
                completed: false,
              })
            )
          : [],
        transcript,
        lastAnalyzedStyle: settings.summaryStyle,
        lastAnalyzedLanguage: settings.summaryLanguage,
        lastAnalyzedAt: nowIso,
      };

      setMeetings((prev) => [newMeeting, ...prev]);
      persistMeeting(newMeeting);
      setSelectedId(meetingId);
      setActiveTab('ringkasan');
      setRecordModalOpen(false);
      showToast('Rekaman selesai dianalisis & audio cloud telah dihapus otomatis.', 'success');
    } catch (err) {
      await deleteMediaBlob(meetingId);
      const message = err instanceof Error ? err.message : 'Terjadi kesalahan saat analisis.';
      setAnalyzeError(message);
    } finally {
      setIsAnalyzingUpload(false);
      setAnalyzeStageText('');
    }
  };

  const handleReanalyzeWithGroq = async () => {
    if (!selectedMeeting) return;
    if (
      inTauri &&
      (selectedMeeting.audioPath ||
        selectedMeeting.sourceType === 'desktop_record' ||
        (selectedMeeting.sourceType === 'upload' && !selectedMeeting.hasLocalBlob))
    ) {
      await runNativeGroqAnalysis(selectedMeeting.id, selectedMeeting.audioPath ?? '');
      return;
    }
    if (selectedMeeting.transcript.length === 0) {
      setRecordModalTab('upload');
      setAnalyzeError(null);
      setRecordModalOpen(true);
      showToast('Unggah file rekaman terlebih dahulu untuk dianalisis Groq.', 'info');
      return;
    }

    setReanalyzingId(selectedMeeting.id);
    try {
      const response = await fetch('/api/meetings/reanalyze', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          title: selectedMeeting.title,
          transcript: selectedMeeting.transcript,
          language: settings.summaryLanguage,
          summaryStyle: settings.summaryStyle,
        }),
      });

      const data = await response.json();
      if (!response.ok) {
        throw new Error(data?.error || 'Analisis ulang gagal diproses.');
      }

      const meetingId = selectedMeeting.id;
      const updatedMeeting: Meeting = {
        ...selectedMeeting,
        status: 'selesai',
        errorMessage: undefined,
        executiveSummary: data.executiveSummary || selectedMeeting.executiveSummary,
        keyPoints: Array.isArray(data.keyPoints)
          ? data.keyPoints.map(
              (
                kp: { title: string; description: string; timestampSec: number },
                idx: number
              ) => ({
                id: `kp-${meetingId}-${Date.now()}-${idx}`,
                title: kp.title,
                description: kp.description,
                timestampSec: Math.max(0, Number(kp.timestampSec) || 0),
              })
            )
          : selectedMeeting.keyPoints,
        actionItems: Array.isArray(data.actionItems)
          ? data.actionItems.map(
              (
                item: {
                  text: string;
                  assignee: string;
                  deadline: string;
                  timestampSec: number;
                },
                idx: number
              ) => ({
                id: `ai-${meetingId}-${Date.now()}-${idx}`,
                text: item.text,
                assignee: item.assignee || 'Belum ditugaskan',
                deadline: item.deadline || 'Menyesuaikan',
                timestampSec: Math.max(0, Number(item.timestampSec) || 0),
                completed: false,
              })
            )
          : selectedMeeting.actionItems,
        lastAnalyzedStyle: settings.summaryStyle,
        lastAnalyzedLanguage: settings.summaryLanguage,
        lastAnalyzedAt: new Date().toISOString(),
      };
      setMeetings((prev) =>
        prev.map((m) => (m.id === meetingId ? updatedMeeting : m))
      );
      persistMeeting(updatedMeeting);

      showToast(
        `Ringkasan diperbarui dengan gaya ${settings.summaryStyle} (${settings.summaryLanguage === 'en' ? 'English' : 'Indonesia'}).`,
        'success'
      );
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Gagal menganalisis ulang rapat.';
      setMeetings((prev) =>
        prev.map((m) => (m.id === selectedMeeting.id ? { ...m, errorMessage: msg } : m))
      );
      showToast(msg, 'error');
    } finally {
      setReanalyzingId(null);
    }
  };

  const handleWelcomeComplete = (nextSettings: AppSettings, action: WelcomeAction) => {
    setSettings(nextSettings);
    saveSettings(nextSettings);
    saveOnboardingDone(true);
    setShowWelcome(false);

    if (action === 'new_record') {
      setRecordModalTab('desktop');
      setAnalyzeError(null);
      setRecordModalOpen(true);
    } else if (action === 'upload') {
      setRecordModalTab('upload');
      setAnalyzeError(null);
      setRecordModalOpen(true);
    }

    showToast(`Konfigurasi tersimpan · Folder: ${nextSettings.localFolderPath}`, 'success');
  };

  if (showWelcome) {
    return (
      <WelcomeScreen
        settings={settings}
        onComplete={handleWelcomeComplete}
      />
    );
  }

  return (
    <div className="flex h-screen w-full gap-3 overflow-hidden bg-[#F4F4F6] p-3 text-[#111114]">
      {/* Sidebar Kiri Collapsible */}
      <Sidebar
        meetings={filteredMeetings}
        selectedMeetingId={selectedMeeting?.id ?? null}
        searchQuery={searchQuery}
        collapsed={sidebarCollapsed}
        onSelectMeeting={(id) => setSelectedId(id)}
        onSearchChange={setSearchQuery}
        onToggleCollapse={() => setSidebarCollapsed((c) => !c)}
        onOpenNewRecording={() => {
          setRecordModalTab('desktop');
          setAnalyzeError(null);
          setRecordModalOpen(true);
        }}
        onOpenTutorial={() => setTutorialOpen(true)}
        onOpenSettings={() => setSettingsOpen(true)}
        onOpenWelcome={() => setShowWelcome(true)}
        onDeleteMeeting={handleDeleteMeeting}
      />

      {/* Area Utama */}
      <main className="flex min-w-0 flex-1 flex-col gap-3 overflow-hidden">
        {!selectedMeeting ? (
          <div className="card-bento flex flex-1 flex-col items-center justify-center rounded-[24px] p-8 text-center">
            <h1 className="text-[20px] font-bold tracking-tight text-[#111114]">Belum Ada Riwayat Rapat</h1>
            <p className="mt-1.5 max-w-md text-[13.5px] text-[#64646E]">
              Mulai rekam rapat Zoom atau unggah file <span className="font-semibold text-[#111114]">.mp4</span> /{' '}
              <span className="font-semibold text-[#111114]">.mp3</span> lokal untuk membuat ringkasan otomatis.
            </p>
            <div className="mt-5 flex flex-wrap items-center justify-center gap-2.5">
              <button
                type="button"
                onClick={() => {
                  setRecordModalTab('desktop');
                  setAnalyzeError(null);
                  setRecordModalOpen(true);
                }}
                className="bg-blue-flow inline-flex h-10 items-center gap-2 rounded-full px-5 text-[13px] font-semibold text-white shadow-md shadow-[#1D4ED8]/25 transition-all hover:opacity-95 active:scale-[0.98]"
              >
                <Video className="h-4 w-4" />
                <span>Rekam Rapat Baru</span>
              </button>
              <button
                type="button"
                onClick={() => {
                  setRecordModalTab('upload');
                  setAnalyzeError(null);
                  setRecordModalOpen(true);
                }}
                className="inline-flex h-10 items-center gap-2 rounded-full border border-[#E2E2EA] bg-white px-5 text-[13px] font-semibold text-[#111114] transition-colors hover:border-[#2563EB] hover:text-[#2563EB]"
              >
                <Upload className="h-4 w-4" />
                <span>Upload Video Rekaman</span>
              </button>
            </div>
          </div>
        ) : (
          <>
            {/* Header Atas Area Detail */}
            <header className="card-bento relative z-30 flex shrink-0 flex-wrap items-center justify-between gap-4 rounded-[22px] px-5 py-3.5">
              <div className="min-w-0 flex-1">
                {editingTitle ? (
                  <div className="flex max-w-xl items-center gap-2">
                    <input
                      type="text"
                      value={titleDraft}
                      autoFocus
                      onChange={(e) => setTitleDraft(e.target.value)}
                      onBlur={handleSaveTitle}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter') handleSaveTitle();
                        if (e.key === 'Escape') setEditingTitle(false);
                      }}
                      className="h-9 w-full rounded-xl border border-[#2563EB] bg-white px-3 text-[17px] font-bold text-[#111114] outline-none ring-2 ring-[#2563EB]/15"
                    />
                  </div>
                ) : (
                  <div className="group flex min-w-0 items-center gap-2">
                    <h1
                      onClick={() => {
                        setTitleDraft(selectedMeeting.title);
                        setEditingTitle(true);
                      }}
                      className="cursor-text truncate text-[19px] font-bold tracking-tight text-[#111114]"
                      title="Klik untuk mengedit judul rapat"
                    >
                      {selectedMeeting.title}
                    </h1>
                    <button
                      type="button"
                      onClick={() => {
                        setTitleDraft(selectedMeeting.title);
                        setEditingTitle(true);
                      }}
                      aria-label="Edit judul rapat"
                      className="shrink-0 rounded-full p-1.5 text-[#7A7A86] opacity-0 transition-all hover:bg-[#F1F1F5] hover:text-[#111114] focus-visible:opacity-100 group-hover:opacity-100"
                    >
                      <Pencil className="h-3.5 w-3.5" />
                    </button>
                  </div>
                )}

                <div className="mt-1 flex flex-wrap items-center gap-2 text-[12px] text-[#6A6A76]">
                  <span>{formatIndonesianDate(selectedMeeting.createdAt)}</span>
                  <span aria-hidden="true" className="text-[#C8C8D2]">·</span>
                  <span className="rounded-full bg-[#F3F3F7] px-2 py-0.5 font-mono text-[11px] font-medium tabular-nums text-[#3F3F46]">
                    {formatTimestamp(Math.max(mediaDurationSec, selectedMeeting.durationSec))}
                  </span>
                  {selectedMeeting.windowTitle && (
                    <>
                      <span aria-hidden="true" className="text-[#C8C8D2]">·</span>
                      <span className="truncate font-medium text-[#52525E]">{selectedMeeting.windowTitle}</span>
                    </>
                  )}
                </div>
              </div>

              {/* Aksi Header: Ekspor & Analisis Ulang */}
              <div className="flex shrink-0 items-center gap-2.5">
                <div className="relative" ref={exportRef}>
                  <button
                    type="button"
                    onClick={() => setExportMenuOpen((v) => !v)}
                    className="inline-flex h-10 items-center gap-1.5 rounded-full border border-[#E2E2EA] bg-[#F7F7FA] px-4 text-[13px] font-semibold text-[#111114] transition-colors hover:border-[#D0D0DC] hover:bg-white"
                  >
                    <Download className="h-3.5 w-3.5 text-[#52525E]" />
                    <span>Ekspor</span>
                    <ChevronDown className="h-3.5 w-3.5 text-[#7A7A86]" />
                  </button>

                  {exportMenuOpen && (
                    <div className="absolute right-0 z-40 mt-2 w-56 overflow-hidden rounded-2xl border border-[#E5E5EE] bg-white py-1.5 shadow-xl shadow-[#111114]/12">
                      <button
                        type="button"
                        onClick={() => handleExport(settings.exportFormat, 'copy')}
                        className="flex w-full items-center gap-2.5 px-3.5 py-2 text-left text-[12.5px] font-medium text-[#111114] hover:bg-[#F4F4F8]"
                      >
                        <Copy className="h-3.5 w-3.5 text-[#2563EB]" />
                        <span>Salin ({settings.exportFormat.toUpperCase()})</span>
                      </button>
                      <div className="my-1 border-t border-[#F0F0F5]" />
                      <button
                        type="button"
                        onClick={() => handleExport('doc', 'download')}
                        className="flex w-full items-center justify-between px-3.5 py-2 text-left text-[12.5px] text-[#2B2B33] hover:bg-[#F4F4F8]"
                      >
                        <span>Unduh Word</span>
                        <span className="rounded-full bg-[#F1F1F5] px-1.5 py-0.5 text-[10.5px] font-medium text-[#6A6A76]">.doc</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => handleExport('markdown', 'download')}
                        className="flex w-full items-center justify-between px-3.5 py-2 text-left text-[12.5px] text-[#2B2B33] hover:bg-[#F4F4F8]"
                      >
                        <span>Unduh Markdown</span>
                        <span className="rounded-full bg-[#F1F1F5] px-1.5 py-0.5 text-[10.5px] font-medium text-[#6A6A76]">.md</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => handleExport('txt', 'download')}
                        className="flex w-full items-center justify-between px-3.5 py-2 text-left text-[12.5px] text-[#2B2B33] hover:bg-[#F4F4F8]"
                      >
                        <span>Unduh Teks Polos</span>
                        <span className="rounded-full bg-[#F1F1F5] px-1.5 py-0.5 text-[10.5px] font-medium text-[#6A6A76]">.txt</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => handleExport('srt', 'download')}
                        className="flex w-full items-center justify-between px-3.5 py-2 text-left text-[12.5px] text-[#2B2B33] hover:bg-[#F4F4F8]"
                      >
                        <span>Unduh Subtitle</span>
                        <span className="rounded-full bg-[#F1F1F5] px-1.5 py-0.5 text-[10.5px] font-medium text-[#6A6A76]">.srt</span>
                      </button>
                    </div>
                  )}
                </div>

                <button
                  type="button"
                  disabled={reanalyzingId === selectedMeeting.id}
                  onClick={handleReanalyzeWithGroq}
                  className="bg-blue-flow inline-flex h-10 items-center gap-2 whitespace-nowrap rounded-full px-4 text-[13px] font-semibold text-white shadow-md shadow-[#1D4ED8]/30 transition-all duration-150 hover:opacity-95 active:scale-[0.98] disabled:opacity-60"
                >
                  {reanalyzingId === selectedMeeting.id ? (
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  ) : (
                    <RefreshCw className="h-3.5 w-3.5" />
                  )}
                  <span>
                    {settings.aiProvider === 'local'
                      ? 'Analisis Ulang (AI Lokal)'
                      : 'Analisis Ulang (Groq)'}
                  </span>
                </button>
              </div>
            </header>

            {/* Indikator 5 langkah progres real-time dari backend Rust */}
            {processingEvent && processingEvent.meetingId === selectedMeeting.id && (
              <ProcessingProgressCard
                event={processingEvent}
                aiProvider={settings.aiProvider ?? 'groq'}
                onDismiss={() => setProcessingEvent(null)}
                onOpenSettings={() => setSettingsOpen(true)}
              />
            )}

            {/* Banner Error (jika ada kegagalan analisis terakhir) */}
            {selectedMeeting.errorMessage && (
              <div className="flex items-center justify-between gap-3 rounded-2xl border border-rose-200 bg-rose-50 px-4 py-3 text-[12.5px] font-medium text-rose-800">
                <div className="flex items-center gap-2">
                  <AlertCircle className="h-4 w-4 shrink-0" />
                  <span>{selectedMeeting.errorMessage}</span>
                </div>
                <button
                  type="button"
                  onClick={() =>
                    setMeetings((prev) =>
                      prev.map((m) =>
                        m.id === selectedMeeting.id ? { ...m, errorMessage: undefined } : m
                      )
                    )
                  }
                  className="shrink-0 rounded-full bg-white px-2.5 py-1 text-[11.5px] font-semibold text-rose-700 hover:bg-rose-100"
                >
                  Tutup
                </button>
              </div>
            )}

            {/* Layout 2 Kolom (55% Kiri Pemutar Video / 45% Kanan Panel Bertab) */}
            <div className="desk-scroll relative z-0 min-h-0 flex-1 overflow-y-auto">
              <div className="mx-auto grid h-full min-h-[540px] max-w-[1440px] grid-cols-1 gap-3.5 lg:grid-cols-[55fr_45fr]">
                <section aria-label="Pemutar rekaman rapat" className="min-w-0">
                  <VideoPlayerPane
                    meeting={selectedMeeting}
                    mediaUrl={mediaUrl}
                    groqModel={settings.groqModel}
                    aiProvider={settings.aiProvider ?? 'groq'}
                    localModelId={settings.localModelId}
                    videoRef={videoRef}
                    audioRef={audioRef}
                    currentTimeSec={currentTimeSec}
                    durationSec={mediaDurationSec}
                    isPlaying={isPlaying}
                    playbackRate={playbackRate}
                    activeSegment={activeSegment}
                    onTimeUpdate={setCurrentTimeSec}
                    onDurationChange={setMediaDurationSec}
                    onPlayStateChange={setIsPlaying}
                    onSeek={handleSeek}
                    onJump={handleJump}
                    onSpeedChange={handleSpeedChange}
                    onTogglePlay={handleTogglePlay}
                    onOpenUploadModal={() => {
                      setRecordModalTab('upload');
                      setAnalyzeError(null);
                      setRecordModalOpen(true);
                    }}
                  />
                </section>

                <section aria-label="Ringkasan dan transkrip rapat" className="min-h-0 min-w-0">
                  <DetailRightPanel
                    meeting={selectedMeeting}
                    activeTab={activeTab}
                    currentTimeSec={currentTimeSec}
                    activeSegmentId={activeSegment?.id ?? null}
                    isReanalyzing={reanalyzingId === selectedMeeting.id}
                    aiProvider={settings.aiProvider ?? 'groq'}
                    onTabChange={setActiveTab}
                    onSeek={handleSeek}
                    onToggleActionItem={handleToggleActionItem}
                    onAddActionItem={handleAddActionItem}
                  />
                </section>
              </div>
            </div>
          </>
        )}
      </main>

      {/* Modal Rekam Rapat Baru / Uji File Lokal */}
      <NewRecordingModal
        open={recordModalOpen}
        initialTab={recordModalTab}
        settings={settings}
        isAnalyzing={isAnalyzingUpload}
        analyzeStageText={analyzeStageText}
        analyzeError={analyzeError}
        onClose={() => setRecordModalOpen(false)}
        onRecordingStateChange={setIsRecordingLive}
        onSubmitMediaForAnalysis={handleSubmitMediaForAnalysis}
        onSaveSimulationSession={handleSaveSimulationSession}
        onDesktopRecordingComplete={handleDesktopRecordingComplete}
        onNativeLocalImportComplete={handleNativeLocalImportComplete}
      />

      {/* Modal Pengaturan */}
      <SettingsModal
        open={settingsOpen}
        settings={settings}
        onClose={() => setSettingsOpen(false)}
        onSave={(next) => {
          setSettings(next);
          showToast('Pengaturan berhasil disimpan.', 'success');
        }}
      />

      {/* Modal Panduan / Tutorial Penggunaan */}
      <TutorialModal
        open={tutorialOpen}
        onClose={() => setTutorialOpen(false)}
        onOpenSettings={() => setSettingsOpen(true)}
      />

      {/* Toast notifikasi ringkas */}
      {toast && (
        <div
          role="status"
          aria-live="polite"
          className={`animate-toast-in fixed right-5 bottom-5 z-50 flex items-center gap-2 rounded-full border px-4 py-2.5 text-[12.5px] font-semibold shadow-xl ${
            toast.tone === 'success'
              ? 'bg-blue-flow border-[#BAE6FD]/35 text-white'
              : toast.tone === 'error'
                ? 'border-rose-300 bg-rose-600 text-white'
                : 'border-[#E5E5EE] bg-white text-[#111114]'
          }`}
        >
          {toast.tone === 'success' ? (
            <Check className="h-4 w-4 shrink-0 text-[#7DD3FC]" />
          ) : toast.tone === 'error' ? (
            <AlertCircle className="h-4 w-4 shrink-0 text-white" />
          ) : null}
          <span>{toast.text}</span>
        </div>
      )}
    </div>
  );
}
