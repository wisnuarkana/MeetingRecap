import { useEffect, useRef, useState } from 'react';
import {
  ArrowRight,
  Check,
  CheckCircle2,
  ChevronDown,
  FolderOpen,
  Mic,
  RotateCcw,
  ShieldCheck,
  Upload,
  Video,
} from 'lucide-react';
import {
  AppSettings,
  AudioSourceMode,
  DEFAULT_SETTINGS,
  ExportFormat,
  SummaryLanguage,
  SummaryStyle,
  VideoQuality,
} from '../types/meeting';

export type WelcomeAction = 'workspace' | 'new_record' | 'upload';

interface WelcomeScreenProps {
  settings: AppSettings;
  onComplete: (nextSettings: AppSettings, action: WelcomeAction) => void;
}

interface DropdownOption<T extends string> {
  value: T;
  label: string;
  badge?: string;
}

interface BentoSelectProps<T extends string> {
  id: string;
  label: string;
  value: T;
  options: DropdownOption<T>[];
  onChange: (value: T) => void;
  leftIcon?: React.ReactNode;
}

function BentoSelect<T extends string>({
  id,
  label,
  value,
  options,
  onChange,
  leftIcon,
}: BentoSelectProps<T>) {
  const [open, setOpen] = useState(false);
  const containerRef = useRef<HTMLDivElement | null>(null);
  const selected = options.find((opt) => opt.value === value) ?? options[0];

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
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-label={label}
        onClick={() => setOpen((v) => !v)}
        className={`flex h-9.5 w-full items-center justify-between gap-2 rounded-xl border bg-[#F6F6F9] pr-2.5 text-left text-[12.5px] font-medium text-[#111114] transition-colors outline-none ${
          leftIcon ? 'pl-8' : 'pl-3'
        } ${
          open
            ? 'border-[#2563EB] bg-white ring-2 ring-[#2563EB]/12'
            : 'border-[#E7E7EE] hover:border-[#D0D0DC] hover:bg-white'
        }`}
      >
        {leftIcon && (
          <span className="pointer-events-none absolute top-1/2 left-2.5 -translate-y-1/2 text-[#7A7A86]">
            {leftIcon}
          </span>
        )}
        <span className="truncate">{selected.label}</span>
        <ChevronDown
          className={`h-3.5 w-3.5 shrink-0 text-[#7A7A86] transition-transform duration-150 ${
            open ? 'rotate-180 text-[#2563EB]' : ''
          }`}
        />
      </button>

      {open && (
        <div
          role="listbox"
          aria-label={label}
          className="animate-modal-in absolute right-0 left-0 z-50 mt-1.5 min-w-[168px] overflow-hidden rounded-2xl border border-[#E5E5EE] bg-white py-1.5 shadow-xl shadow-[#111114]/12"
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
                      active
                        ? 'bg-white text-[#1D4ED8]'
                        : 'bg-[#F1F1F5] text-[#6A6A76]'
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

const AUDIO_OPTIONS: DropdownOption<AudioSourceMode>[] = [
  { value: 'zoom_mic', label: 'Zoom + Mikrofon', badge: 'WASAPI' },
  { value: 'zoom_only', label: 'Audio Zoom saja' },
  { value: 'mic_only', label: 'Mikrofon saja' },
];

const QUALITY_OPTIONS: DropdownOption<VideoQuality>[] = [
  { value: '720p_15', label: '720p 15 FPS', badge: 'Hemat' },
  { value: '1080p_30', label: '1080p 30 FPS', badge: 'Tajam' },
];

const STYLE_OPTIONS: DropdownOption<SummaryStyle>[] = [
  { value: 'ringkas', label: 'Ringkas' },
  { value: 'eksekutif', label: 'Eksekutif' },
  { value: 'detail', label: 'Detail' },
];

const LANGUAGE_OPTIONS: DropdownOption<SummaryLanguage>[] = [
  { value: 'id', label: 'Indonesia', badge: 'ID' },
  { value: 'en', label: 'English', badge: 'EN' },
];

const EXPORT_OPTIONS: DropdownOption<ExportFormat>[] = [
  { value: 'markdown', label: 'Markdown', badge: '.md' },
  { value: 'doc', label: 'Word', badge: '.doc' },
  { value: 'txt', label: 'Teks Polos', badge: '.txt' },
  { value: 'srt', label: 'Subtitle', badge: '.srt' },
];

export function WelcomeScreen({ settings, onComplete }: WelcomeScreenProps) {
  const [draft, setDraft] = useState<AppSettings>(settings);
  const [now, setNow] = useState<Date>(() => new Date());

  useEffect(() => {
    setDraft(settings);
  }, [settings]);

  useEffect(() => {
    const timer = window.setInterval(() => setNow(new Date()), 1000);
    return () => window.clearInterval(timer);
  }, []);

  const formattedTime = new Intl.DateTimeFormat('id-ID', {
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  }).format(now);

  const formattedDate = new Intl.DateTimeFormat('id-ID', {
    weekday: 'long',
    day: 'numeric',
    month: 'long',
    year: 'numeric',
  }).format(now);

  const handleEnter = (action: WelcomeAction) => {
    const cleanFolder = draft.localFolderPath.trim() || DEFAULT_SETTINGS.localFolderPath;
    onComplete({ ...draft, localFolderPath: cleanFolder }, action);
  };

  return (
    <div className="relative flex min-h-screen w-full flex-col overflow-hidden bg-gradient-to-b from-slate-50 via-blue-50/40 to-sky-100/55 text-slate-900">
      {/* Latar animasi gelombang biru bergradasi (mulus & tanpa seam) */}
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-0 overflow-hidden"
      >
        {/* Pendaran biru lembut di sudut atas */}
        <div className="absolute -top-32 -left-24 h-96 w-96 rounded-full bg-blue-200/35 blur-3xl" />
        <div className="absolute top-12 right-0 h-80 w-80 rounded-full bg-sky-200/30 blur-3xl" />

        {/* Lapisan gelombang 1 (belakang, lambat) */}
        <div className="animate-wave-slow absolute right-0 bottom-0 left-0 h-[290px] w-[200%] lg:h-[340px]">
          <svg
            viewBox="0 0 2880 320"
            preserveAspectRatio="none"
            className="h-full w-full"
          >
            <defs>
              <linearGradient id="mrWaveBack" x1="0%" y1="0%" x2="100%" y2="0%">
                <stop offset="0%" stopColor="#93c5fd" stopOpacity="0.34" />
                <stop offset="35%" stopColor="#60a5fa" stopOpacity="0.28" />
                <stop offset="70%" stopColor="#38bdf8" stopOpacity="0.30" />
                <stop offset="100%" stopColor="#93c5fd" stopOpacity="0.34" />
              </linearGradient>
            </defs>
            <path
              fill="url(#mrWaveBack)"
              d="M0,160 C240,70 480,250 720,160 C960,70 1200,250 1440,160 C1680,70 1920,250 2160,160 C2400,70 2640,250 2880,160 L2880,320 L0,320 Z"
            />
          </svg>
        </div>

        {/* Lapisan gelombang 2 (tengah, arah berlawanan) */}
        <div className="animate-wave-mid absolute right-0 bottom-0 left-0 h-[220px] w-[200%] lg:h-[265px]">
          <svg
            viewBox="0 0 2880 320"
            preserveAspectRatio="none"
            className="h-full w-full"
          >
            <defs>
              <linearGradient id="mrWaveMid" x1="0%" y1="0%" x2="100%" y2="0%">
                <stop offset="0%" stopColor="#3b82f6" stopOpacity="0.28" />
                <stop offset="40%" stopColor="#2563eb" stopOpacity="0.22" />
                <stop offset="75%" stopColor="#0ea5e9" stopOpacity="0.26" />
                <stop offset="100%" stopColor="#3b82f6" stopOpacity="0.28" />
              </linearGradient>
            </defs>
            <path
              fill="url(#mrWaveMid)"
              d="M0,180 C240,260 480,100 720,180 C960,260 1200,100 1440,180 C1680,260 1920,100 2160,180 C2400,260 2640,100 2880,180 L2880,320 L0,320 Z"
            />
          </svg>
        </div>

        {/* Lapisan gelombang 3 (depan, lebih cepat & tajam) */}
        <div className="animate-wave-front absolute right-0 bottom-0 left-0 h-[155px] w-[200%] lg:h-[185px]">
          <svg
            viewBox="0 0 2880 320"
            preserveAspectRatio="none"
            className="h-full w-full"
          >
            <defs>
              <linearGradient id="mrWaveFront" x1="0%" y1="0%" x2="100%" y2="100%">
                <stop offset="0%" stopColor="#1d4ed8" stopOpacity="0.30" />
                <stop offset="50%" stopColor="#2563eb" stopOpacity="0.24" />
                <stop offset="100%" stopColor="#0284c7" stopOpacity="0.32" />
              </linearGradient>
            </defs>
            <path
              fill="url(#mrWaveFront)"
              d="M0,205 C180,135 540,265 720,205 C900,135 1260,265 1440,205 C1620,135 1980,265 2160,205 C2340,135 2700,265 2880,205 L2880,320 L0,320 Z"
            />
          </svg>
        </div>
      </div>

      {/* Header jendela bergaya bento bersih */}
      <header className="relative z-10 flex h-14 shrink-0 items-center justify-between border-b border-[#E7E7EE]/80 bg-white/85 px-6 backdrop-blur-lg lg:px-10">
        <div className="flex items-center gap-2.5">
          <div className="flex h-8 w-8 items-center justify-center rounded-xl bg-[#2563EB] text-white shadow-sm shadow-[#2563EB]/30">
            <Video className="h-4 w-4" />
          </div>
          <span className="text-[16px] font-bold tracking-tight text-[#111114] whitespace-nowrap">
            MeetingRecap
          </span>
        </div>
      </header>

      {/* Konten Utama 2 Kolom bergaya beranda Zoom Desktop */}
      <main className="relative z-10 flex flex-1 items-center justify-center px-6 py-10 lg:px-10">
        <div className="grid w-full max-w-[1060px] grid-cols-1 items-stretch gap-8 lg:grid-cols-[1.05fr_1fr] lg:gap-12">
          {/* Kolom Kiri: Pengenalan & 2 Tile Aksi Cepat */}
          <section className="animate-panel-in flex flex-col justify-center">
            <div>
              <h1
                className="text-[34px] font-bold tracking-tight text-slate-900 leading-[1.15]"
                style={{ textWrap: 'balance' }}
              >
                Rekam rapat Zoom, dapatkan notulensi rapi otomatis.
              </h1>
              <p className="mt-3.5 max-w-[50ch] text-[14.5px] leading-relaxed text-slate-600">
                MeetingRecap menyimpan video rapat Anda 100% lokal di komputer dan mengubah rekaman menjadi ringkasan eksekutif, daftar tugas, serta transkrip bertimestamp menggunakan Groq API.
              </p>
            </div>

            {/* 2 Tile Aksi Utama */}
            <div className="mt-8 grid max-w-[440px] grid-cols-2 gap-4">
              <button
                type="button"
                onClick={() => handleEnter('new_record')}
                className="btn-primary-blue group flex flex-col items-start rounded-[24px] p-5 text-left text-white transition-all duration-200 hover:-translate-y-0.5 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#2563EB]"
              >
                <span className="flex h-11 w-11 items-center justify-center rounded-2xl bg-white/20 text-white transition-transform duration-200 group-hover:scale-105">
                  <Video className="h-5 w-5" />
                </span>
                <span className="mt-4 text-[14.5px] font-bold">Rekam Baru</span>
                <span className="mt-0.5 text-[11.5px] text-blue-100">Deteksi Zoom atau layar</span>
              </button>

              <button
                type="button"
                onClick={() => handleEnter('upload')}
                className="card-bento group flex flex-col items-start rounded-[24px] p-5 text-left transition-all duration-200 hover:-translate-y-0.5 hover:border-[#2563EB]/40 active:scale-[0.985]"
              >
                <span className="bg-blue-flow flex h-11 w-11 items-center justify-center rounded-2xl text-white transition-transform duration-200 group-hover:scale-105">
                  <Upload className="h-5 w-5" />
                </span>
                <span className="mt-4 text-[14.5px] font-bold text-[#111114]">Uji File Lokal</span>
                <span className="mt-0.5 text-[11.5px] text-[#6A6A76]">Unggah .mp4 / .mp3</span>
              </button>
            </div>

            {/* Poin nilai utama aplikasi */}
            <ul className="mt-8 space-y-2.5 text-[13px] font-medium text-[#52525E]">
              <li className="flex items-center gap-2.5">
                <CheckCircle2 className="h-4 w-4 shrink-0 text-[#2563EB]" />
                <span>Sinkronisasi dua arah antara pemutar video dan transkrip aktif</span>
              </li>
              <li className="flex items-center gap-2.5">
                <CheckCircle2 className="h-4 w-4 shrink-0 text-[#2563EB]" />
                <span>Ekspor instan ke format Microsoft Word (.doc), Markdown, TXT, dan SRT</span>
              </li>
              <li className="flex items-center gap-2.5">
                <CheckCircle2 className="h-4 w-4 shrink-0 text-[#2563EB]" />
                <span>Video tersimpan 100% lokal di perangkat Anda untuk menjaga privasi</span>
              </li>
            </ul>
          </section>

          {/* Kolom Kanan: Kartu Jam Obsidian + Konfigurasi Awal */}
          <section className="animate-panel-in card-bento relative z-20 flex flex-col rounded-[24px] p-3">
            {/* Banner waktu gradasi biru bergerak */}
            <div className="bg-blue-flow relative overflow-hidden rounded-[18px] px-6 py-5 text-white">
              <div
                aria-hidden="true"
                className="pointer-events-none absolute -top-10 -right-10 h-32 w-32 rounded-full bg-[#7DD3FC]/25 blur-2xl"
              />
              <div className="relative">
                <p className="text-[36px] font-bold leading-none tracking-tight tabular-nums text-white">
                  {formattedTime}
                </p>
                <p className="mt-1.5 text-[12.5px] capitalize text-[#DBEAFE]">{formattedDate}</p>
              </div>
            </div>

            {/* Form konfigurasi awal */}
            <form
              onSubmit={(e) => {
                e.preventDefault();
                handleEnter('workspace');
              }}
              className="flex flex-1 flex-col gap-4 px-3 pt-5 pb-3"
            >
              <div>
                <h2 className="text-[16px] font-bold tracking-tight text-[#111114]">
                  Konfigurasi Awal
                </h2>
                <p className="mt-0.5 text-[12px] text-[#6A6A76]">
                  Tentukan lokasi folder rekaman dan preferensi ringkasan sebelum masuk. Anda dapat mengubahnya kapan saja di Pengaturan.
                </p>
              </div>

              {/* Folder penyimpanan rekaman (default Videos\MeetingRecap) */}
              <div>
                <div className="flex items-center justify-between gap-2">
                  <label
                    htmlFor="welcome-folder"
                    className="text-[12px] font-semibold text-[#111114]"
                  >
                    Folder Penyimpanan Rekaman
                  </label>
                  {draft.localFolderPath !== DEFAULT_SETTINGS.localFolderPath && (
                    <button
                      type="button"
                      onClick={() =>
                        setDraft({ ...draft, localFolderPath: DEFAULT_SETTINGS.localFolderPath })
                      }
                      className="inline-flex items-center gap-1 rounded-full bg-[#EFF6FF] px-2 py-0.5 text-[11px] font-semibold text-[#1D4ED8] hover:bg-[#DBEAFE]"
                    >
                      <RotateCcw className="h-3 w-3" />
                      <span>Default Videos</span>
                    </button>
                  )}
                </div>
                <div className="relative mt-1.5">
                  <FolderOpen className="pointer-events-none absolute top-1/2 left-3 h-4 w-4 -translate-y-1/2 text-[#7A7A86]" />
                  <input
                    id="welcome-folder"
                    type="text"
                    value={draft.localFolderPath}
                    onChange={(e) => setDraft({ ...draft, localFolderPath: e.target.value })}
                    placeholder="C:\Users\Pengguna\Videos\MeetingRecap"
                    className="h-9.5 w-full rounded-xl border border-[#E7E7EE] bg-[#F6F6F9] pr-3 pl-9 text-[12.5px] text-[#111114] outline-none transition-colors focus:border-[#2563EB] focus:bg-white"
                  />
                </div>
                <p className="mt-1 text-[11px] text-[#6A6A76]">
                  Default otomatis diarahkan ke folder <span className="font-semibold text-[#111114]">Videos\MeetingRecap</span>.
                </p>
              </div>

              {/* Sumber audio & kualitas default */}
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <div>
                  <label
                    htmlFor="welcome-audio"
                    className="mb-1.5 block text-[12px] font-semibold text-[#111114]"
                  >
                    Sumber Audio Default
                  </label>
                  <BentoSelect
                    id="welcome-audio"
                    label="Sumber Audio Default"
                    value={draft.defaultAudioSource}
                    options={AUDIO_OPTIONS}
                    leftIcon={<Mic className="h-3.5 w-3.5" />}
                    onChange={(val) => setDraft({ ...draft, defaultAudioSource: val })}
                  />
                </div>

                <div>
                  <label
                    htmlFor="welcome-quality"
                    className="mb-1.5 block text-[12px] font-semibold text-[#111114]"
                  >
                    Kualitas Video
                  </label>
                  <BentoSelect
                    id="welcome-quality"
                    label="Kualitas Video"
                    value={draft.defaultQuality}
                    options={QUALITY_OPTIONS}
                    onChange={(val) => setDraft({ ...draft, defaultQuality: val })}
                  />
                </div>
              </div>

              {/* Gaya, bahasa ringkasan, dan format ekspor */}
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
                <div>
                  <label
                    htmlFor="welcome-style"
                    className="mb-1.5 block text-[12px] font-semibold text-[#111114]"
                  >
                    Gaya Ringkasan
                  </label>
                  <BentoSelect
                    id="welcome-style"
                    label="Gaya Ringkasan"
                    value={draft.summaryStyle}
                    options={STYLE_OPTIONS}
                    onChange={(val) => setDraft({ ...draft, summaryStyle: val })}
                  />
                </div>

                <div>
                  <label
                    htmlFor="welcome-lang"
                    className="mb-1.5 block text-[12px] font-semibold text-[#111114]"
                  >
                    Bahasa Output
                  </label>
                  <BentoSelect
                    id="welcome-lang"
                    label="Bahasa Output"
                    value={draft.summaryLanguage}
                    options={LANGUAGE_OPTIONS}
                    onChange={(val) => setDraft({ ...draft, summaryLanguage: val })}
                  />
                </div>

                <div>
                  <label
                    htmlFor="welcome-export"
                    className="mb-1.5 block text-[12px] font-semibold text-[#111114]"
                  >
                    Format Ekspor
                  </label>
                  <BentoSelect
                    id="welcome-export"
                    label="Format Ekspor"
                    value={draft.exportFormat}
                    options={EXPORT_OPTIONS}
                    onChange={(val) => setDraft({ ...draft, exportFormat: val })}
                  />
                </div>
              </div>

              {/* Informasi integrasi Groq API & privasi audio */}
              <div className="rounded-2xl border border-[#ECECF2] bg-[#F7F7FA] p-3.5">
                <div className="flex items-start gap-2.5">
                  <div className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg border border-[#BAE6FD] bg-[#E0F2FE] text-[#0369A1]">
                    <ShieldCheck className="h-4 w-4" />
                  </div>
                  <div className="text-[11.5px] leading-relaxed text-[#52525E]">
                    <p className="font-bold text-[#111114]">
                      Koneksi Groq API &amp; Privasi Audio
                    </p>
                    <p className="mt-0.5">
                      Atur Groq API Key (<span className="font-semibold text-[#111114]">gsk_...</span>) di menu <span className="font-semibold text-[#111114]">Pengaturan</span>. Kunci disimpan aman di Windows Credential Manager.
                    </p>
                  </div>
                </div>

                <div className="mt-3 flex items-center justify-between border-t border-[#E6E6EE] pt-2.5">
                  <span className="text-[11.5px] font-semibold text-[#111114]">
                    Hapus audio cloud otomatis setelah analisis
                  </span>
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
                        draft.autoDeleteCloudAudio
                          ? 'translate-x-4 bg-[#E0F2FE]'
                          : 'translate-x-0 bg-white'
                      }`}
                    />
                  </button>
                </div>
              </div>

              <button
                type="submit"
                className="btn-primary-blue mt-auto inline-flex h-11 w-full items-center justify-center gap-2 rounded-full px-5 text-[13.5px] font-semibold text-white transition-all duration-150 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#2563EB]"
              >
                <span>Simpan &amp; Masuk ke MeetingRecap</span>
                <ArrowRight className="h-4 w-4" />
              </button>
            </form>
          </section>
        </div>
      </main>
    </div>
  );
}