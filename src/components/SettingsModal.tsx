import { useEffect, useMemo, useRef, useState } from 'react';
import {
  Check,
  CheckCircle2,
  ChevronDown,
  Cloud,
  Cpu,
  Download,
  Eye,
  EyeOff,
  FolderOpen,
  HardDrive,
  KeyRound,
  Loader2,
  Mic,
  ShieldCheck,
  Trash2,
  X,
} from 'lucide-react';
import {
  AiProvider,
  AppSettings,
  ExportFormat,
  GroqModel,
  SummaryLanguage,
  SummaryStyle,
} from '../types/meeting';
import {
  checkLlamaServer,
  checkWhisperCli,
  deleteApiKey,
  deleteLocalModel,
  deleteLocalWhisperModel,
  DeviceSpecs,
  downloadLocalModel,
  downloadLocalWhisperModel,
  getApiKey,
  getDeviceSpecs,
  isTauriRuntime,
  listLocalModels,
  listLocalWhisperModels,
  listenLocalModelDownloadProgress,
  listenLocalWhisperDownloadProgress,
  LlamaEngineStatus,
  LocalModelDownloadProgress,
  LocalModelStatus,
  LocalWhisperDownloadProgress,
  LocalWhisperModelStatus,
  saveApiKey,
  WhisperEngineStatus,
} from '../services/desktopBridge';

interface DropdownOption<T extends string> {
  value: T;
  label: string;
  badge?: string;
}

interface SettingsSelectProps<T extends string> {
  id: string;
  label: string;
  value: T;
  options: DropdownOption<T>[];
  onChange: (value: T) => void;
  placeholder?: string;
  disabled?: boolean;
}

function SettingsSelect<T extends string>({
  id,
  label,
  value,
  options,
  onChange,
  placeholder,
  disabled,
}: SettingsSelectProps<T>) {
  const [open, setOpen] = useState(false);
  const containerRef = useRef<HTMLDivElement | null>(null);
  const selected = options.find((opt) => opt.value === value);

  useEffect(() => {
    if (!open) return;
    const handleOutside = (e: MouseEvent) => {
      if (containerRef.current && !containerRef.current.contains(e.target as Node)) {
        setOpen(false);
      }
    };
    const handleKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpen(false);
    };
    document.addEventListener('mousedown', handleOutside);
    document.addEventListener('keydown', handleKey);
    return () => {
      document.removeEventListener('mousedown', handleOutside);
      document.removeEventListener('keydown', handleKey);
    };
  }, [open]);

  return (
    <div ref={containerRef} className="relative">
      <button
        id={id}
        type="button"
        disabled={disabled || options.length === 0}
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-label={label}
        onClick={() => setOpen((v) => !v)}
        className={`flex h-9.5 w-full items-center justify-between gap-2 rounded-xl border bg-[#F6F6F9] px-3 text-left text-[12.5px] font-medium text-[#111114] transition-colors outline-none disabled:cursor-not-allowed disabled:opacity-60 ${
          open
            ? 'border-[#2563EB] bg-white ring-2 ring-[#2563EB]/12'
            : 'border-[#E7E7EE] hover:border-[#D0D0DC] hover:bg-white'
        }`}
      >
        <span className={`truncate ${selected ? 'text-[#111114]' : 'text-[#8A8A96]'}`}>
          {selected?.label ?? placeholder ?? 'Pilih opsi...'}
        </span>
        <ChevronDown
          className={`h-3.5 w-3.5 shrink-0 text-[#7A7A86] transition-transform duration-150 ${
            open ? 'rotate-180 text-[#2563EB]' : ''
          }`}
        />
      </button>

      {open && options.length > 0 && (
        <div
          role="listbox"
          aria-label={label}
          className="animate-modal-in absolute right-0 left-0 z-50 mt-1.5 max-h-56 min-w-[180px] overflow-y-auto rounded-2xl border border-[#E5E5EE] bg-white py-1.5 shadow-xl shadow-[#111114]/12"
        >
          {options.map((opt) => {
            const active = opt.value === value;
            return (
              <button
                key={opt.value}
                type="button"
                role="option"
                aria-selected={active}
                onClick={() => {
                  onChange(opt.value);
                  setOpen(false);
                }}
                className={`flex w-full items-center justify-between gap-2 px-3.5 py-2 text-left text-[12.5px] transition-colors ${
                  active
                    ? 'bg-[#EFF6FF] font-semibold text-[#111114]'
                    : 'font-medium text-[#2B2B33] hover:bg-[#F4F4F8]'
                }`}
              >
                <span className="flex min-w-0 items-center gap-2">
                  <Check
                    className={`h-3.5 w-3.5 shrink-0 ${
                      active ? 'text-[#2563EB]' : 'opacity-0'
                    }`}
                  />
                  <span className="truncate">{opt.label}</span>
                </span>
                {opt.badge && (
                  <span
                    className={`shrink-0 rounded-full px-1.5 py-0.5 text-[10.5px] font-medium ${
                      active ? 'bg-white text-[#1D4ED8]' : 'bg-[#F1F1F5] text-[#6A6A76]'
                    }`}
                  >
                    {opt.badge}
                  </span>
                )}
              </button>
            );
          })}
        </div>
      )}
    </div>
  );
}

const LANGUAGE_OPTIONS: DropdownOption<SummaryLanguage>[] = [
  { value: 'id', label: 'Bahasa Indonesia', badge: 'ID' },
  { value: 'en', label: 'English', badge: 'EN' },
];

const EXPORT_OPTIONS: DropdownOption<ExportFormat>[] = [
  { value: 'markdown', label: 'Markdown', badge: '.md' },
  { value: 'doc', label: 'Microsoft Word', badge: '.doc' },
  { value: 'txt', label: 'Teks Polos', badge: '.txt' },
  { value: 'srt', label: 'Subtitle SRT', badge: '.srt' },
];

const GROQ_MODEL_OPTIONS: DropdownOption<GroqModel>[] = [
  { value: 'openai/gpt-oss-20b', label: 'openai/gpt-oss-20b (Cepat)', badge: 'Default' },
  { value: 'openai/gpt-oss-120b', label: 'openai/gpt-oss-120b', badge: 'Akurat' },
  { value: 'qwen/qwen3.8-27b', label: 'qwen/qwen3.8-27b', badge: 'Multilingual' },
];

interface TierMeta {
  id: DeviceSpecs['recommended_tier'];
  label: string;
  shortLabel: string;
  note?: string;
}

const TIER_META: TierMeta[] = [
  {
    id: '4gb',
    label: 'RAM 4 GB — Ultra Ringan',
    shortLabel: 'Tier RAM 4 GB',
    note: 'Tutup Zoom sebelum analisis agar RAM lega',
  },
  {
    id: '8gb',
    label: 'RAM 8 GB — Ringan',
    shortLabel: 'Tier RAM 8 GB',
  },
  {
    id: '16gb',
    label: 'RAM 16 GB — Seimbang',
    shortLabel: 'Tier RAM 16 GB',
  },
  {
    id: '32gb',
    label: 'RAM 32 GB / GPU 8 GB+ — Maksimal',
    shortLabel: 'Tier RAM 32 GB',
  },
];

function formatMb(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 MB';
  const mb = bytes / (1024 * 1024);
  if (mb >= 1024) return `${(mb / 1024).toFixed(2)} GB`;
  return `${Math.round(mb)} MB`;
}

interface SettingsModalProps {
  open: boolean;
  settings: AppSettings;
  onClose: () => void;
  onSave: (next: AppSettings) => void;
}

export function SettingsModal({
  open,
  settings,
  onClose,
  onSave,
}: SettingsModalProps) {
  const [draft, setDraft] = useState<AppSettings>(settings);
  const [apiKeyDraft, setApiKeyDraft] = useState('');
  const [initialApiKey, setInitialApiKey] = useState('');
  const [showApiKey, setShowApiKey] = useState(false);
  const [loadingKey, setLoadingKey] = useState(false);
  const [deletingKey, setDeletingKey] = useState(false);
  const [saving, setSaving] = useState(false);
  const [apiKeyError, setApiKeyError] = useState<string | null>(null);
  const [apiKeyNotice, setApiKeyNotice] = useState<string | null>(null);

  // Local AI (whisper-cli + llama-server) state
  const [deviceSpecs, setDeviceSpecs] = useState<DeviceSpecs | null>(null);
  const [engineStatus, setEngineStatus] = useState<LlamaEngineStatus | null>(null);
  const [whisperEngineStatus, setWhisperEngineStatus] = useState<WhisperEngineStatus | null>(null);
  const [whisperModels, setWhisperModels] = useState<LocalWhisperModelStatus[]>([]);
  const [downloadingWhisperId, setDownloadingWhisperId] = useState<string | null>(null);
  const [whisperDownloadProgress, setWhisperDownloadProgress] =
    useState<LocalWhisperDownloadProgress | null>(null);
  const [deletingWhisperId, setDeletingWhisperId] = useState<string | null>(null);
  const [localModels, setLocalModels] = useState<LocalModelStatus[]>([]);
  const [loadingModels, setLoadingModels] = useState(false);
  const [downloadingModelId, setDownloadingModelId] = useState<string | null>(null);
  const [downloadProgress, setDownloadProgress] = useState<LocalModelDownloadProgress | null>(null);
  const [deletingModelId, setDeletingModelId] = useState<string | null>(null);
  const [modelError, setModelError] = useState<string | null>(null);

  const inTauri = isTauriRuntime();
  const activeProvider: AiProvider = draft.aiProvider ?? 'groq';

  const refreshLocalWhisperModels = async () => {
    if (!inTauri) return;
    try {
      const list = await listLocalWhisperModels();
      setWhisperModels(list);
      setDraft((prev) => {
        const current = (prev.localWhisperModelId ?? '').trim();
        if (current && list.some((m) => m.id === current && m.downloaded)) {
          return prev;
        }
        const firstDownloaded = list.find((m) => m.downloaded);
        return firstDownloaded ? { ...prev, localWhisperModelId: firstDownloaded.id } : prev;
      });
    } catch (err) {
      setModelError(
        err instanceof Error ? err.message : 'Gagal membaca daftar model Whisper lokal.'
      );
    }
  };

  const refreshLocalModels = async () => {
    if (!inTauri) return;
    setLoadingModels(true);
    try {
      const list = await listLocalModels();
      setLocalModels(list);
      setDraft((prev) => {
        const current = (prev.localModelId ?? '').trim();
        if (current && list.some((m) => m.id === current && m.downloaded)) {
          return prev;
        }
        const firstDownloaded = list.find((m) => m.downloaded);
        return firstDownloaded ? { ...prev, localModelId: firstDownloaded.id } : prev;
      });
    } catch (err) {
      setModelError(
        err instanceof Error ? err.message : 'Gagal membaca daftar model lokal.'
      );
    } finally {
      setLoadingModels(false);
    }
  };

  useEffect(() => {
    if (!open) return;
    let cancelled = false;
    setDraft(settings);
    setShowApiKey(false);
    setApiKeyError(null);
    setApiKeyNotice(null);
    setModelError(null);
    setLoadingKey(true);

    getApiKey()
      .then((key) => {
        if (cancelled) return;
        const val = key ?? '';
        setApiKeyDraft(val);
        setInitialApiKey(val);
      })
      .catch((err) => {
        if (cancelled) return;
        setApiKeyError(err instanceof Error ? err.message : 'Gagal membaca API key.');
      })
      .finally(() => {
        if (!cancelled) setLoadingKey(false);
      });

    getDeviceSpecs()
      .then((specs) => {
        if (!cancelled) setDeviceSpecs(specs);
      })
      .catch(() => {});

    if (inTauri) {
      checkLlamaServer()
        .then((status) => {
          if (!cancelled) setEngineStatus(status);
        })
        .catch(() => {
          if (!cancelled) setEngineStatus({ available: false, path: null });
        });
      checkWhisperCli()
        .then((status) => {
          if (!cancelled) setWhisperEngineStatus(status);
        })
        .catch(() => {
          if (!cancelled) setWhisperEngineStatus({ available: false, path: null });
        });
      void refreshLocalWhisperModels();
      void refreshLocalModels();
    }

    let unlistenDl: (() => void) | undefined;
    listenLocalModelDownloadProgress((ev) => {
      if (!cancelled) {
        setDownloadProgress(ev);
      }
    }).then((fn) => {
      if (cancelled) {
        fn();
      } else {
        unlistenDl = fn;
      }
    });

    let unlistenWhisperDl: (() => void) | undefined;
    listenLocalWhisperDownloadProgress((ev) => {
      if (!cancelled) {
        setWhisperDownloadProgress(ev);
      }
    }).then((fn) => {
      if (cancelled) {
        fn();
      } else {
        unlistenWhisperDl = fn;
      }
    });

    return () => {
      cancelled = true;
      if (unlistenDl) unlistenDl();
      if (unlistenWhisperDl) unlistenWhisperDl();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, settings]);

  const activeTierMeta = useMemo(
    () =>
      TIER_META.find((t) => t.id === deviceSpecs?.recommended_tier) ?? TIER_META[1],
    [deviceSpecs]
  );

  if (!open) return null;

  const handleDownloadWhisperModel = async (modelId: string) => {
    if (downloadingWhisperId) return;
    setDownloadingWhisperId(modelId);
    setModelError(null);
    setWhisperDownloadProgress({
      model_id: modelId,
      downloaded_bytes: 0,
      total_bytes: 0,
      percent: 0,
    });
    try {
      await downloadLocalWhisperModel(modelId);
      setWhisperDownloadProgress((prev) =>
        prev && prev.model_id === modelId ? { ...prev, percent: 100 } : prev
      );
      await refreshLocalWhisperModels();
      setDraft((prev) => ({ ...prev, localWhisperModelId: modelId }));
    } catch (err) {
      setModelError(
        err instanceof Error ? err.message : `Gagal mengunduh model Whisper ${modelId}.`
      );
    } finally {
      setDownloadingWhisperId(null);
    }
  };

  const handleDeleteWhisperModel = async (modelId: string) => {
    if (deletingWhisperId || downloadingWhisperId === modelId) return;
    setDeletingWhisperId(modelId);
    setModelError(null);
    try {
      await deleteLocalWhisperModel(modelId);
      const updated = await listLocalWhisperModels();
      setWhisperModels(updated);
      setDraft((prev) => {
        if (prev.localWhisperModelId !== modelId) return prev;
        const fallback = updated.find((m) => m.downloaded)?.id ?? '';
        return { ...prev, localWhisperModelId: fallback };
      });
    } catch (err) {
      setModelError(
        err instanceof Error ? err.message : `Gagal menghapus model Whisper ${modelId}.`
      );
    } finally {
      setDeletingWhisperId(null);
    }
  };

  const handleDeleteApiKey = async () => {
    if (deletingKey || saving) return;
    setDeletingKey(true);
    setApiKeyError(null);
    setApiKeyNotice(null);
    try {
      await deleteApiKey();
      setApiKeyDraft('');
      setInitialApiKey('');
      setApiKeyNotice('Groq API Key berhasil dihapus dari Windows Credential Manager.');
    } catch (err) {
      setApiKeyError(
        err instanceof Error ? err.message : 'Gagal menghapus Groq API Key.'
      );
    } finally {
      setDeletingKey(false);
    }
  };

  const handleDownloadModel = async (modelId: string) => {
    if (downloadingModelId) return;
    setDownloadingModelId(modelId);
    setModelError(null);
    setDownloadProgress({
      model_id: modelId,
      downloaded_bytes: 0,
      total_bytes: 0,
      percent: 0,
    });
    try {
      await downloadLocalModel(modelId);
      setDownloadProgress((prev) =>
        prev && prev.model_id === modelId ? { ...prev, percent: 100 } : prev
      );
      await refreshLocalModels();
      setDraft((prev) => ({ ...prev, localModelId: modelId }));
    } catch (err) {
      setModelError(
        err instanceof Error ? err.message : `Gagal mengunduh model ${modelId}.`
      );
    } finally {
      setDownloadingModelId(null);
    }
  };

  const handleDeleteModel = async (modelId: string) => {
    if (deletingModelId || downloadingModelId === modelId) return;
    setDeletingModelId(modelId);
    setModelError(null);
    try {
      await deleteLocalModel(modelId);
      const updated = await listLocalModels();
      setLocalModels(updated);
      setDraft((prev) => {
        if (prev.localModelId !== modelId) return prev;
        const fallback = updated.find((m) => m.downloaded)?.id ?? '';
        return { ...prev, localModelId: fallback };
      });
    } catch (err) {
      setModelError(
        err instanceof Error ? err.message : `Gagal menghapus model ${modelId}.`
      );
    } finally {
      setDeletingModelId(null);
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    setApiKeyError(null);
    try {
      if (apiKeyDraft !== initialApiKey) {
        await saveApiKey(apiKeyDraft);
      }
      onSave(draft);
      onClose();
    } catch (err) {
      setApiKeyError(err instanceof Error ? err.message : 'Gagal menyimpan API key.');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-[#0B2459]/30 p-4 backdrop-blur-sm"
      role="dialog"
      aria-modal="true"
      aria-labelledby="modal-settings-title"
    >
      <form
        onSubmit={handleSubmit}
        className="animate-modal-in card-bento flex w-full max-w-[600px] flex-col overflow-hidden rounded-[24px] p-3"
      >
        {/* Header gradasi biru bergerak */}
        <div className="bg-blue-flow flex items-start justify-between gap-4 rounded-[18px] px-5 py-4 text-white">
          <div>
            <h2 id="modal-settings-title" className="text-[16.5px] font-bold tracking-tight text-white">
              Pengaturan MeetingRecap
            </h2>
            <p className="mt-0.5 text-[12px] text-[#DBEAFE]">
              Pilih mode AI (Groq Cloud atau Lokal Bawaan Aplikasi), gaya ringkasan, dan penyimpanan lokal.
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Tutup pengaturan"
            className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full border border-white/25 bg-white/10 text-white/85 transition-colors hover:bg-white/20 hover:text-white"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="desk-scroll max-h-[66vh] space-y-5 overflow-y-auto px-3 py-5">
          {/* Pemilih Segmen Mode Analisis Ringkasan AI */}
          <div>
            <label className="block text-[12.5px] font-bold text-[#111114]">
              Mode Analisis Ringkasan AI
            </label>
            <div className="mt-2 grid grid-cols-1 gap-2.5 sm:grid-cols-2">
              <button
                type="button"
                onClick={() => setDraft((prev) => ({ ...prev, aiProvider: 'groq' }))}
                className={`flex items-start gap-3 rounded-2xl border px-3.5 py-3 text-left transition-all duration-150 ${
                  activeProvider === 'groq'
                    ? 'bg-blue-flow border-[#BAE6FD]/40 text-white shadow-md shadow-[#1D4ED8]/20'
                    : 'border-[#ECECF2] bg-[#F8F8FB] text-[#111114] hover:border-[#D4D4E0] hover:bg-white'
                }`}
              >
                <span
                  className={`mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-xl ${
                    activeProvider === 'groq'
                      ? 'bg-white/15 text-white ring-1 ring-white/25'
                      : 'bg-[#EFF6FF] text-[#2563EB]'
                  }`}
                >
                  <Cloud className="h-4 w-4" />
                </span>
                <div className="min-w-0">
                  <p className="text-[13px] font-bold">Cloud (Groq)</p>
                  <p
                    className={`mt-0.5 text-[11px] leading-snug ${
                      activeProvider === 'groq' ? 'text-[#DBEAFE]' : 'text-[#6A6A76]'
                    }`}
                  >
                    Paling cepat &amp; tanpa unduh model.
                  </p>
                </div>
              </button>

              <button
                type="button"
                onClick={() => setDraft((prev) => ({ ...prev, aiProvider: 'local' }))}
                className={`flex items-start gap-3 rounded-2xl border px-3.5 py-3 text-left transition-all duration-150 ${
                  activeProvider === 'local'
                    ? 'bg-blue-flow border-[#BAE6FD]/40 text-white shadow-md shadow-[#1D4ED8]/20'
                    : 'border-[#ECECF2] bg-[#F8F8FB] text-[#111114] hover:border-[#D4D4E0] hover:bg-white'
                }`}
              >
                <span
                  className={`mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-xl ${
                    activeProvider === 'local'
                      ? 'bg-white/15 text-white ring-1 ring-white/25'
                      : 'border border-[#BAE6FD] bg-[#E0F2FE] text-[#0369A1]'
                  }`}
                >
                  <Cpu className="h-4 w-4" />
                </span>
                <div className="min-w-0">
                  <p className="text-[13px] font-bold">Lokal (Bawaan Aplikasi)</p>
                  <p
                    className={`mt-0.5 text-[11px] leading-snug ${
                      activeProvider === 'local' ? 'text-[#DBEAFE]' : 'text-[#6A6A76]'
                    }`}
                  >
                    Tanpa Ollama, berjalan langsung di PC, bebas limit token LLM.
                  </p>
                </div>
              </button>
            </div>
          </div>

          {/* Panel Khusus Mode Lokal (Bawaan Aplikasi / llama-server) */}
          {activeProvider === 'local' && (
            <div className="space-y-4 rounded-2xl border border-[#DCE8FA] bg-[#F5F9FF] p-4">
              {/* Banner deteksi RAM & status llama-server */}
              <div className="rounded-xl border border-[#BAE6FD] bg-[#E0F2FE]/80 px-3 py-2.5 text-[#0C4A6E]">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2 text-[12px] font-bold text-[#0B2459]">
                    <HardDrive className="h-4 w-4 shrink-0 text-[#0369A1]" />
                    <span>
                      {deviceSpecs
                        ? `Terdeteksi RAM ${deviceSpecs.total_ram_gb} GB • Disarankan: ${activeTierMeta.shortLabel}`
                        : 'Mendeteksi spesifikasi RAM perangkat...'}
                    </span>
                  </div>
                  {inTauri && (engineStatus || whisperEngineStatus) && (
                    <div className="flex flex-wrap items-center gap-1.5">
                      {whisperEngineStatus && (
                        <span
                          className={`inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[10px] font-bold ${
                            whisperEngineStatus.available
                              ? 'border-emerald-200 bg-emerald-50 text-emerald-700'
                              : 'border-rose-200 bg-rose-50 text-rose-700'
                          }`}
                        >
                          {whisperEngineStatus.available ? (
                            <>
                              <CheckCircle2 className="h-3 w-3" />
                              <span>whisper-cli siap</span>
                            </>
                          ) : (
                            <span>whisper-cli hilang</span>
                          )}
                        </span>
                      )}
                      {engineStatus && (
                        <span
                          className={`inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[10px] font-bold ${
                            engineStatus.available
                              ? 'border-emerald-200 bg-emerald-50 text-emerald-700'
                              : 'border-rose-200 bg-rose-50 text-rose-700'
                          }`}
                        >
                          {engineStatus.available ? (
                            <>
                              <CheckCircle2 className="h-3 w-3" />
                              <span>llama-server siap</span>
                            </>
                          ) : (
                            <span>llama-server hilang</span>
                          )}
                        </span>
                      )}
                    </div>
                  )}
                </div>
                <p className="mt-1.5 text-[11px] font-semibold leading-relaxed text-[#0B2459]">
                  100% Offline &amp; Lokal — tidak memerlukan Groq API Key maupun koneksi internet saat memproses rapat.
                </p>
              </div>

              {modelError && (
                <p className="rounded-xl border border-rose-200 bg-rose-50 px-3 py-2 text-[11px] font-medium text-rose-700">
                  {modelError}
                </p>
              )}

              {!inTauri ? (
                <p className="rounded-xl border border-[#DCE4F0] bg-white px-3 py-3 text-center text-[11.5px] text-[#52525E]">
                  Manajemen unduhan model Whisper &amp; GGUF lokal hanya tersedia di aplikasi desktop Tauri.
                </p>
              ) : (
                <div className="space-y-4">
                  {/* Bagian 1: Model Transkripsi Suara (Whisper Lokal) */}
                  <div className="rounded-2xl border border-[#E2E8F0] bg-white p-3">
                    <div className="flex items-center justify-between gap-2">
                      <span className="inline-flex items-center gap-1.5 text-[12px] font-bold text-[#111114]">
                        <Mic className="h-3.5 w-3.5 text-[#2563EB]" />
                        <span>Model Transkripsi Suara (Whisper Lokal)</span>
                      </span>
                      <span className="text-[10.5px] font-medium text-[#6A6A76]">
                        Multibahasa (ID / EN)
                      </span>
                    </div>

                    <div className="mt-2 space-y-1.5">
                      {whisperModels.map((wm) => {
                        const isSelected = (draft.localWhisperModelId ?? '') === wm.id;
                        const isDownloading = downloadingWhisperId === wm.id;
                        const isDeleting = deletingWhisperId === wm.id;
                        const dlPct =
                          isDownloading && whisperDownloadProgress?.model_id === wm.id
                            ? whisperDownloadProgress.percent
                            : 0;
                        const dlBytes =
                          isDownloading && whisperDownloadProgress?.model_id === wm.id
                            ? whisperDownloadProgress.downloaded_bytes
                            : 0;
                        const dlTotal =
                          isDownloading && whisperDownloadProgress?.model_id === wm.id
                            ? whisperDownloadProgress.total_bytes
                            : 0;

                        return (
                          <div
                            key={wm.id}
                            className={`rounded-xl border px-3 py-2 transition-colors ${
                              isSelected && wm.downloaded
                                ? 'border-[#2563EB]/60 bg-[#EFF6FF]/65'
                                : 'border-[#ECECF2] bg-[#F8FAFD]'
                            }`}
                          >
                            <div className="flex flex-wrap items-center justify-between gap-2">
                              <div className="flex min-w-0 items-center gap-2">
                                {wm.downloaded && (
                                  <input
                                    type="radio"
                                    name="local-whisper-select"
                                    checked={isSelected}
                                    onChange={() =>
                                      setDraft((prev) => ({
                                        ...prev,
                                        localWhisperModelId: wm.id,
                                      }))
                                    }
                                    aria-label={`Pilih ${wm.name}`}
                                    className="h-3.5 w-3.5 shrink-0 accent-[#2563EB]"
                                  />
                                )}
                                <div className="flex min-w-0 flex-wrap items-center gap-1.5">
                                  <span className="truncate text-[12px] font-bold text-[#111114]">
                                    {wm.name}
                                  </span>
                                  <span className="shrink-0 rounded-full bg-[#F1F5F9] px-1.5 py-0.5 text-[9.5px] font-semibold text-[#475569]">
                                    {wm.tier_label}
                                  </span>
                                  <span className="shrink-0 rounded-full bg-[#EFF6FF] px-1.5 py-0.5 text-[10px] font-medium text-[#1D4ED8] tabular-nums">
                                    {wm.downloaded && wm.file_size_bytes > 0
                                      ? formatMb(wm.file_size_bytes)
                                      : wm.size_label}
                                  </span>
                                </div>
                              </div>

                              {wm.downloaded ? (
                                <div className="flex shrink-0 items-center gap-1.5">
                                  <span className="inline-flex items-center gap-1 rounded-full border border-emerald-200 bg-emerald-50 px-2 py-0.5 text-[10px] font-bold text-emerald-700">
                                    <Check className="h-3 w-3" />
                                    Siap Dipakai
                                  </span>
                                  <button
                                    type="button"
                                    onClick={() =>
                                      setDraft((prev) => ({
                                        ...prev,
                                        localWhisperModelId: wm.id,
                                      }))
                                    }
                                    className={`rounded-full px-2.5 py-0.5 text-[10.5px] font-semibold transition-colors ${
                                      isSelected
                                        ? 'bg-[#2563EB] text-white'
                                        : 'border border-[#DCE4F0] bg-white text-[#111114] hover:border-[#2563EB] hover:text-[#2563EB]'
                                    }`}
                                  >
                                    {isSelected ? 'Aktif' : 'Pilih'}
                                  </button>
                                  <button
                                    type="button"
                                    disabled={isDeleting || Boolean(downloadingWhisperId)}
                                    onClick={() => void handleDeleteWhisperModel(wm.id)}
                                    title={`Hapus file ${wm.name}`}
                                    aria-label={`Hapus ${wm.name}`}
                                    className="inline-flex h-6 items-center gap-1 rounded-full border border-[#E2E2EA] bg-white px-2 text-[10.5px] font-medium text-[#6A6A76] transition-colors hover:border-rose-200 hover:bg-rose-50 hover:text-rose-700 disabled:opacity-50"
                                  >
                                    {isDeleting ? (
                                      <Loader2 className="h-3 w-3 animate-spin" />
                                    ) : (
                                      <Trash2 className="h-3 w-3" />
                                    )}
                                    <span>Hapus</span>
                                  </button>
                                </div>
                              ) : (
                                <button
                                  type="button"
                                  disabled={Boolean(downloadingWhisperId)}
                                  onClick={() => void handleDownloadWhisperModel(wm.id)}
                                  className="inline-flex shrink-0 items-center gap-1 rounded-full bg-[#2563EB] px-3 py-1 text-[10.5px] font-semibold text-white transition-colors hover:bg-[#1D4ED8] disabled:cursor-not-allowed disabled:opacity-55"
                                >
                                  {isDownloading ? (
                                    <>
                                      <Loader2 className="h-3 w-3 animate-spin" />
                                      <span className="tabular-nums">{dlPct}%</span>
                                    </>
                                  ) : (
                                    <>
                                      <Download className="h-3 w-3" />
                                      <span>Unduh</span>
                                    </>
                                  )}
                                </button>
                              )}
                            </div>

                            {isDownloading && (
                              <div className="mt-2">
                                <div className="h-1.5 w-full overflow-hidden rounded-full bg-[#E2E8F0]">
                                  <div
                                    className="bg-blue-flow h-full rounded-full transition-[width] duration-200"
                                    style={{ width: `${Math.max(3, dlPct)}%` }}
                                  />
                                </div>
                                <p className="mt-1 text-[10.5px] text-[#52525E] tabular-nums">
                                  Mengunduh... {dlPct}% ({formatMb(dlBytes)}
                                  {dlTotal > 0 ? ` / ${formatMb(dlTotal)}` : ''})
                                </p>
                              </div>
                            )}
                          </div>
                        );
                      })}
                    </div>
                  </div>

                  {/* Bagian 2: Model Ringkasan (Qwen GGUF) */}
                  <div className="space-y-2.5">
                    <p className="px-0.5 text-[12px] font-bold text-[#111114]">
                      Model Ringkasan &amp; Tanya Jawab (Qwen GGUF)
                    </p>
                    {loadingModels && localModels.length === 0 ? (
                      <div className="flex items-center justify-center gap-2 py-4 text-[12px] text-[#52525E]">
                        <Loader2 className="h-4 w-4 animate-spin text-[#2563EB]" />
                        <span>Memuat katalog model lokal...</span>
                      </div>
                    ) : (
                      TIER_META.map((tier) => {
                    const tierModels = localModels.filter((m) => m.tier === tier.id);
                    if (tierModels.length === 0) return null;
                    const isRecommended = deviceSpecs?.recommended_tier === tier.id;

                    return (
                      <div
                        key={tier.id}
                        className={`rounded-2xl border p-3 transition-colors ${
                          isRecommended
                            ? 'border-[#2563EB]/50 bg-white shadow-xs'
                            : 'border-[#E2E8F0] bg-white/80'
                        }`}
                      >
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <span className="text-[12px] font-bold text-[#111114]">
                            {tier.label}
                          </span>
                          {isRecommended && (
                            <span className="rounded-full bg-[#2563EB] px-2 py-0.5 text-[10px] font-bold text-white">
                              Disarankan untuk PC Anda
                            </span>
                          )}
                        </div>
                        {tier.note && (
                          <p className="mt-1 text-[11px] font-medium text-amber-800">
                            Catatan: {tier.note}
                          </p>
                        )}

                        <div className="mt-2 space-y-1.5">
                          {tierModels.map((m) => {
                            const isSelected = (draft.localModelId ?? '') === m.id;
                            const isDownloading = downloadingModelId === m.id;
                            const isDeleting = deletingModelId === m.id;
                            const dlPct =
                              isDownloading && downloadProgress?.model_id === m.id
                                ? downloadProgress.percent
                                : 0;
                            const dlBytes =
                              isDownloading && downloadProgress?.model_id === m.id
                                ? downloadProgress.downloaded_bytes
                                : 0;
                            const dlTotal =
                              isDownloading && downloadProgress?.model_id === m.id
                                ? downloadProgress.total_bytes
                                : 0;

                            return (
                              <div
                                key={m.id}
                                className={`rounded-xl border px-3 py-2.5 transition-colors ${
                                  isSelected && m.downloaded
                                    ? 'border-[#2563EB]/60 bg-[#EFF6FF]/65'
                                    : 'border-[#ECECF2] bg-[#F8FAFD]'
                                }`}
                              >
                                <div className="flex flex-wrap items-center justify-between gap-2">
                                  <div className="flex min-w-0 items-center gap-2">
                                    {m.downloaded && (
                                      <input
                                        type="radio"
                                        name="local-model-select"
                                        checked={isSelected}
                                        onChange={() =>
                                          setDraft((prev) => ({
                                            ...prev,
                                            localModelId: m.id,
                                          }))
                                        }
                                        aria-label={`Pilih ${m.name}`}
                                        className="h-3.5 w-3.5 shrink-0 accent-[#2563EB]"
                                      />
                                    )}
                                    <div className="min-w-0">
                                      <div className="flex flex-wrap items-center gap-1.5">
                                        <span className="truncate text-[12px] font-bold text-[#111114]">
                                          {m.name}
                                        </span>
                                        <span className="shrink-0 rounded-full bg-[#EFF6FF] px-1.5 py-0.5 text-[10px] font-medium text-[#1D4ED8] tabular-nums">
                                          {m.downloaded && m.file_size_bytes > 0
                                            ? formatMb(m.file_size_bytes)
                                            : m.size_label}
                                        </span>
                                        {m.id === 'qwen2.5-3b' && (
                                          <span className="shrink-0 rounded-full border border-[#BAE6FD] bg-[#E0F2FE] px-1.5 py-0.5 text-[9.5px] font-bold text-[#0C4A6E]">
                                            Pilihan Utama
                                          </span>
                                        )}
                                        {m.id === 'qwen2.5-1.5b' && (
                                          <span className="shrink-0 rounded-full border border-[#BAE6FD] bg-[#E0F2FE] px-1.5 py-0.5 text-[9.5px] font-bold text-[#0C4A6E]">
                                            Disarankan (4 GB)
                                          </span>
                                        )}
                                        {m.id === 'qwen2.5-0.5b' && (
                                          <span className="shrink-0 rounded-full border border-amber-200 bg-amber-50 px-1.5 py-0.5 text-[9.5px] font-bold text-amber-800">
                                            Cadangan Ultra Ringan
                                          </span>
                                        )}
                                      </div>
                                      {m.id === 'qwen2.5-0.5b' && (
                                        <p className="mt-0.5 text-[10.5px] text-amber-800">
                                          Hanya untuk RAM sangat terbatas; akurasi ringkasan dasar.
                                        </p>
                                      )}
                                    </div>
                                  </div>

                                  {m.downloaded ? (
                                    <div className="flex shrink-0 items-center gap-1.5">
                                      <span className="inline-flex items-center gap-1 rounded-full border border-emerald-200 bg-emerald-50 px-2 py-0.5 text-[10px] font-bold text-emerald-700">
                                        <Check className="h-3 w-3" />
                                        Siap Dipakai
                                      </span>
                                      <button
                                        type="button"
                                        onClick={() =>
                                          setDraft((prev) => ({
                                            ...prev,
                                            localModelId: m.id,
                                          }))
                                        }
                                        className={`rounded-full px-2.5 py-0.5 text-[10.5px] font-semibold transition-colors ${
                                          isSelected
                                            ? 'bg-[#2563EB] text-white'
                                            : 'border border-[#DCE4F0] bg-white text-[#111114] hover:border-[#2563EB] hover:text-[#2563EB]'
                                        }`}
                                      >
                                        {isSelected ? 'Aktif' : 'Pilih'}
                                      </button>
                                      <button
                                        type="button"
                                        disabled={isDeleting || Boolean(downloadingModelId)}
                                        onClick={() => void handleDeleteModel(m.id)}
                                        title={`Hapus file model ${m.name}`}
                                        aria-label={`Hapus ${m.name}`}
                                        className="inline-flex h-6 items-center gap-1 rounded-full border border-[#E2E2EA] bg-white px-2 text-[10.5px] font-medium text-[#6A6A76] transition-colors hover:border-rose-200 hover:bg-rose-50 hover:text-rose-700 disabled:opacity-50"
                                      >
                                        {isDeleting ? (
                                          <Loader2 className="h-3 w-3 animate-spin" />
                                        ) : (
                                          <Trash2 className="h-3 w-3" />
                                        )}
                                        <span>Hapus</span>
                                      </button>
                                    </div>
                                  ) : (
                                    <button
                                      type="button"
                                      disabled={Boolean(downloadingModelId)}
                                      onClick={() => void handleDownloadModel(m.id)}
                                      className="inline-flex shrink-0 items-center gap-1 rounded-full bg-[#2563EB] px-3 py-1 text-[10.5px] font-semibold text-white transition-colors hover:bg-[#1D4ED8] disabled:cursor-not-allowed disabled:opacity-55"
                                    >
                                      {isDownloading ? (
                                        <>
                                          <Loader2 className="h-3 w-3 animate-spin" />
                                          <span className="tabular-nums">{dlPct}%</span>
                                        </>
                                      ) : (
                                        <>
                                          <Download className="h-3 w-3" />
                                          <span>Unduh</span>
                                        </>
                                      )}
                                    </button>
                                  )}
                                </div>

                                {isDownloading && (
                                  <div className="mt-2">
                                    <div className="h-1.5 w-full overflow-hidden rounded-full bg-[#E2E8F0]">
                                      <div
                                        className="bg-blue-flow h-full rounded-full transition-[width] duration-200"
                                        style={{ width: `${Math.max(3, dlPct)}%` }}
                                      />
                                    </div>
                                    <p className="mt-1 text-[10.5px] text-[#52525E] tabular-nums">
                                      Mengunduh... {dlPct}% ({formatMb(dlBytes)}
                                      {dlTotal > 0 ? ` / ${formatMb(dlTotal)}` : ''})
                                    </p>
                                  </div>
                                )}
                              </div>
                            );
                          })}
                        </div>
                      </div>
                    );
                  })
                    )}
                  </div>
                </div>
              )}
            </div>
          )}

          {/* Gaya Ringkasan */}
          <div>
            <label className="block text-[12.5px] font-bold text-[#111114]">
              Gaya Ringkasan
            </label>
            <p className="mt-0.5 text-[11.5px] text-[#6A6A76]">
              Digunakan saat menganalisis rekaman baru atau menekan &ldquo;Analisis Ulang&rdquo;.
            </p>
            <div className="mt-2.5 grid grid-cols-3 gap-2.5">
              {(
                [
                  { id: 'ringkas', title: 'Ringkas', desc: 'Padat, inti keputusan' },
                  { id: 'eksekutif', title: 'Eksekutif', desc: 'Fokus dampak & PIC' },
                  { id: 'detail', title: 'Detail', desc: 'Lengkap & menyeluruh' },
                ] as const
              ).map((opt) => {
                const active = draft.summaryStyle === opt.id;
                return (
                  <button
                    key={opt.id}
                    type="button"
                    onClick={() => setDraft({ ...draft, summaryStyle: opt.id as SummaryStyle })}
                    className={`rounded-2xl border px-3.5 py-3 text-left transition-all duration-150 ${
                      active
                        ? 'bg-blue-flow border-[#BAE6FD]/40 text-white shadow-md shadow-[#1D4ED8]/20'
                        : 'border-[#ECECF2] bg-[#F8F8FB] text-[#111114] hover:border-[#D4D4E0] hover:bg-white'
                    }`}
                  >
                    <p className="text-[13px] font-bold">{opt.title}</p>
                    <p className={`mt-0.5 text-[11px] ${active ? 'text-[#DBEAFE]' : 'text-[#6A6A76]'}`}>
                      {opt.desc}
                    </p>
                  </button>
                );
              })}
            </div>
          </div>

          {/* Bahasa Ringkasan & Format Ekspor */}
          <div className="grid grid-cols-1 gap-3.5 sm:grid-cols-2">
            <div>
              <label htmlFor="setting-lang" className="mb-1.5 block text-[12.5px] font-bold text-[#111114]">
                Bahasa Ringkasan
              </label>
              <SettingsSelect
                id="setting-lang"
                label="Bahasa Ringkasan"
                value={draft.summaryLanguage}
                options={LANGUAGE_OPTIONS}
                onChange={(val) => setDraft({ ...draft, summaryLanguage: val })}
              />
            </div>

            <div>
              <label htmlFor="setting-export" className="mb-1.5 block text-[12.5px] font-bold text-[#111114]">
                Format Ekspor Bawaan
              </label>
              <SettingsSelect
                id="setting-export"
                label="Format Ekspor Bawaan"
                value={draft.exportFormat}
                options={EXPORT_OPTIONS}
                onChange={(val) => setDraft({ ...draft, exportFormat: val })}
              />
            </div>
          </div>

          {/* Pengaturan Khusus Mode Cloud (Groq) */}
          {activeProvider === 'groq' && (
            <>
              <div>
                <div className="flex items-center justify-between gap-2">
                  <label htmlFor="setting-apikey" className="block text-[12.5px] font-bold text-[#111114]">
                    Groq API Key (<span className="text-[11.5px] font-semibold text-[#52525E]">gsk_...</span>)
                  </label>
                  <span className="rounded-full border border-[#BAE6FD] bg-[#E0F2FE] px-2 py-0.5 text-[10.5px] font-bold text-[#0C4A6E]">
                    {inTauri ? 'Credential Manager' : 'Session Browser'}
                  </span>
                </div>
                <div className="mt-1.5 flex items-center gap-2">
                  <div className="relative min-w-0 flex-1">
                    <KeyRound className="pointer-events-none absolute top-1/2 left-3 h-4 w-4 -translate-y-1/2 text-[#7A7A86]" />
                    <input
                      id="setting-apikey"
                      type={showApiKey ? 'text' : 'password'}
                      disabled={loadingKey || saving || deletingKey}
                      value={apiKeyDraft}
                      onChange={(e) => setApiKeyDraft(e.target.value)}
                      placeholder={loadingKey ? 'Memuat API key...' : 'gsk_...'}
                      autoComplete="off"
                      className="h-9.5 w-full rounded-xl border border-[#E7E7EE] bg-[#F6F6F9] pr-9 pl-9 text-[12.5px] text-[#111114] outline-none transition-colors focus:border-[#2563EB] focus:bg-white disabled:opacity-60"
                    />
                    <button
                      type="button"
                      onClick={() => setShowApiKey((v) => !v)}
                      aria-label={showApiKey ? 'Sembunyikan API key' : 'Tampilkan API key'}
                      className="absolute top-1/2 right-2 -translate-y-1/2 rounded-full p-1 text-[#7A7A86] transition-colors hover:bg-[#E7E7EE] hover:text-[#111114]"
                    >
                      {showApiKey ? <EyeOff className="h-3.5 w-3.5" /> : <Eye className="h-3.5 w-3.5" />}
                    </button>
                  </div>
                  <button
                    type="button"
                    disabled={loadingKey || saving || deletingKey || (!apiKeyDraft && !initialApiKey)}
                    onClick={() => void handleDeleteApiKey()}
                    className="inline-flex h-9.5 shrink-0 items-center gap-1.5 rounded-full border border-[#E2E2EA] bg-white px-3 text-[12px] font-semibold text-[#52525E] transition-colors hover:border-rose-200 hover:bg-rose-50 hover:text-rose-700 disabled:cursor-not-allowed disabled:opacity-45"
                  >
                    {deletingKey ? (
                      <Loader2 className="h-3.5 w-3.5 animate-spin" />
                    ) : (
                      <Trash2 className="h-3.5 w-3.5" />
                    )}
                    <span>Hapus Key</span>
                  </button>
                </div>
                {apiKeyError ? (
                  <p className="mt-1 text-[11px] font-medium text-rose-700">{apiKeyError}</p>
                ) : apiKeyNotice ? (
                  <p className="mt-1 text-[11px] font-medium text-emerald-700">{apiKeyNotice}</p>
                ) : (
                  <p className="mt-1 text-[11px] text-[#6A6A76]">
                    {inTauri
                      ? 'Disimpan terenkripsi di Windows Credential Manager (service: MeetingRecap), tidak ditulis ke localStorage.'
                      : 'Saat dijalankan di browser dev, kunci disimpan sementara di sessionStorage. Di desktop Tauri tersimpan aman di Windows Credential Manager.'}
                  </p>
                )}
              </div>

              <div>
                <label htmlFor="setting-groq-model" className="mb-1.5 block text-[12.5px] font-bold text-[#111114]">
                  Model Analisis Ringkasan Groq
                </label>
                <SettingsSelect
                  id="setting-groq-model"
                  label="Model Analisis Ringkasan Groq"
                  value={draft.groqModel ?? 'openai/gpt-oss-20b'}
                  options={GROQ_MODEL_OPTIONS}
                  onChange={(val) => setDraft({ ...draft, groqModel: val })}
                />
                <p className="mt-1 text-[11px] text-[#6A6A76]">
                  Transkripsi audio selalu menggunakan <span className="font-semibold text-[#111114]">whisper-large-v3-turbo</span>.
                </p>
              </div>
            </>
          )}

          {/* Konfigurasi Folder Lokal */}
          <div>
            <label htmlFor="setting-folder" className="block text-[12.5px] font-bold text-[#111114]">
              {inTauri ? 'Folder Penyimpanan Lokal (Desktop)' : 'Folder Penyimpanan Lokal (Simulasi Windows)'}
            </label>
            <div className="relative mt-1.5">
              <FolderOpen className="pointer-events-none absolute top-1/2 left-3 h-4 w-4 -translate-y-1/2 text-[#7A7A86]" />
              <input
                id="setting-folder"
                type="text"
                value={draft.localFolderPath}
                onChange={(e) => setDraft({ ...draft, localFolderPath: e.target.value })}
                className="h-9.5 w-full rounded-xl border border-[#E7E7EE] bg-[#F6F6F9] pr-3 pl-9 text-[12.5px] text-[#111114] outline-none transition-colors focus:border-[#2563EB] focus:bg-white"
              />
            </div>
            <p className="mt-1 text-[11px] text-[#6A6A76]">
              Path ini ditampilkan pada metadata setiap rekaman. Di peramban web, file media asli disimpan aman di IndexedDB perangkat Anda.
            </p>
          </div>

          {/* Toggle privasi audio cloud */}
          <div className="flex items-start justify-between gap-4 rounded-2xl border border-[#ECECF2] bg-[#F7F7FA] p-3.5">
            <div className="flex items-start gap-2.5">
              <div className="mt-0.5 flex h-7 w-7 shrink-0 items-center justify-center rounded-lg border border-[#BAE6FD] bg-[#E0F2FE] text-[#0369A1]">
                <ShieldCheck className="h-4 w-4" />
              </div>
              <div>
                <p className="text-[13px] font-bold text-[#111114]">
                  Hapus audio cloud otomatis
                </p>
                <p className="mt-0.5 text-[11.5px] leading-relaxed text-[#52525E]">
                  Setiap pemrosesan berjalan lewat backend Rust dan menghapus file audio sementara lokal (<span className="font-semibold text-[#111114]">temp_audio.mp3</span>) setelah selesai, sementara <span className="font-semibold text-[#111114]">video.mp4</span> tetap tersimpan aman.
                </p>
              </div>
            </div>
            <button
              type="button"
              role="switch"
              aria-checked={draft.autoDeleteCloudAudio}
              onClick={() =>
                setDraft({ ...draft, autoDeleteCloudAudio: !draft.autoDeleteCloudAudio })
              }
              className={`relative h-5 w-9 shrink-0 rounded-full transition-colors ${
                draft.autoDeleteCloudAudio ? 'bg-blue-flow' : 'bg-[#D0D0DC]'
              }`}
            >
              <span
                className={`absolute top-0.5 left-0.5 h-4 w-4 rounded-full transition-transform ${
                  draft.autoDeleteCloudAudio ? 'translate-x-4 bg-[#E0F2FE]' : 'translate-x-0 bg-white'
                }`}
              />
            </button>
          </div>
        </div>

        <div className="flex items-center justify-end gap-2.5 border-t border-[#ECECF2] px-3 pt-3 pb-1">
          <button
            type="button"
            onClick={onClose}
            className="h-9.5 rounded-full border border-[#E2E2EA] bg-[#F7F7FA] px-5 text-[13px] font-semibold text-[#111114] transition-colors hover:border-[#D0D0DC] hover:bg-white"
          >
            Batal
          </button>
          <button
            type="submit"
            disabled={saving}
            className="bg-blue-flow h-9.5 rounded-full px-5 text-[13px] font-semibold text-white shadow-md shadow-[#1D4ED8]/25 transition-all duration-150 hover:opacity-95 active:scale-[0.98] disabled:opacity-60"
          >
            {saving ? 'Menyimpan...' : 'Simpan Pengaturan'}
          </button>
        </div>
      </form>
    </div>
  );
}
