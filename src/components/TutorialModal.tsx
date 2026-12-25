import { useEffect, useState } from 'react';
import {
  ArrowLeft,
  ArrowRight,
  Check,
  Clock,
  Download,
  FileText,
  KeyRound,
  Lock,
  Settings,
  ShieldCheck,
  Upload,
  Video,
  X,
} from 'lucide-react';

export const HIDE_TUTORIAL_STORAGE_KEY = 'meetingrecap_hide_tutorial';

export function shouldShowTutorialOnStart(): boolean {
  try {
    return window.localStorage.getItem(HIDE_TUTORIAL_STORAGE_KEY) !== 'true';
  } catch {
    return true;
  }
}

function readHideTutorialPref(): boolean {
  try {
    return window.localStorage.getItem(HIDE_TUTORIAL_STORAGE_KEY) === 'true';
  } catch {
    return false;
  }
}

function saveHideTutorialPref(hide: boolean): void {
  try {
    window.localStorage.setItem(HIDE_TUTORIAL_STORAGE_KEY, hide ? 'true' : 'false');
  } catch {
    // Abaikan jika localStorage tidak tersedia
  }
}

interface TutorialModalProps {
  open: boolean;
  onClose: () => void;
  onOpenSettings: () => void;
}

const TOTAL_STEPS = 4;

export function TutorialModal({ open, onClose, onOpenSettings }: TutorialModalProps) {
  const [step, setStep] = useState(0);
  const [dontShowAgain, setDontShowAgain] = useState<boolean>(() => readHideTutorialPref());

  useEffect(() => {
    if (open) {
      setStep(0);
      setDontShowAgain(readHideTutorialPref());
    }
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        saveHideTutorialPref(dontShowAgain);
        onClose();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, dontShowAgain, onClose]);

  if (!open) return null;

  const handleClose = () => {
    saveHideTutorialPref(dontShowAgain);
    onClose();
  };

  const handleToggleDontShow = (checked: boolean) => {
    setDontShowAgain(checked);
    saveHideTutorialPref(checked);
  };

  const handleOpenSettingsShortcut = () => {
    saveHideTutorialPref(dontShowAgain);
    onClose();
    onOpenSettings();
  };

  const isFirst = step === 0;
  const isLast = step === TOTAL_STEPS - 1;

  const stepMeta = [
    {
      label: 'Langkah 1 dari 4',
      title: 'Siapkan Groq API Key',
      icon: KeyRound,
    },
    {
      label: 'Langkah 2 dari 4',
      title: 'Rekam Zoom atau Upload Video',
      icon: Video,
    },
    {
      label: 'Langkah 3 dari 4',
      title: 'Transkripsi & Rekap Otomatis',
      icon: FileText,
    },
    {
      label: 'Langkah 4 dari 4',
      title: 'Sinkronisasi Video & Ekspor',
      icon: Clock,
    },
  ][step];

  const StepIcon = stepMeta.icon;

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-[#0B2459]/30 p-4 backdrop-blur-sm"
      role="dialog"
      aria-modal="true"
      aria-labelledby="tutorial-modal-title"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) handleClose();
      }}
    >
      <div className="animate-modal-in card-bento flex w-full max-w-[560px] flex-col overflow-hidden rounded-[24px] p-3">
        {/* Header gradasi biru bergerak */}
        <div className="bg-blue-flow flex items-start justify-between gap-4 rounded-[18px] px-5 py-4 text-white">
          <div className="flex items-center gap-3">
            <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl border border-white/25 bg-white/15 text-white">
              <StepIcon className="h-5 w-5" aria-hidden="true" />
            </div>
            <div>
              <p className="text-[11.5px] font-semibold text-[#BAE6FD]">
                {stepMeta.label}
              </p>
              <h2
                id="tutorial-modal-title"
                className="text-[16.5px] font-bold tracking-tight text-white"
              >
                {stepMeta.title}
              </h2>
            </div>
          </div>

          <button
            type="button"
            onClick={handleClose}
            aria-label="Tutup panduan"
            className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full border border-white/25 bg-white/10 text-white/85 transition-colors hover:bg-white/20 hover:text-white"
          >
            <X className="h-4 w-4" aria-hidden="true" />
          </button>
        </div>

        {/* Konten tiap langkah */}
        <div className="min-h-[215px] px-3 py-5">
          {step === 0 && (
            <div className="space-y-4">
              <p className="text-[13.5px] leading-relaxed text-[#3F3F46]">
                MeetingRecap memakai Groq API (Whisper dan LLM) untuk membuat transkrip dan ringkasan rapat dari audio terkompresi.
              </p>

              <ol className="space-y-2.5 text-[13px] text-[#3F3F46]">
                <li className="flex items-start gap-2.5">
                  <span className="mt-0.5 flex h-5 w-5 shrink-0 items-center justify-center rounded-full border border-[#BAE6FD] bg-[#E0F2FE] text-[11px] font-bold text-[#0B2459] tabular-nums">
                    1
                  </span>
                  <span>
                    Buka{' '}
                    <span className="rounded-full bg-[#F3F3F7] px-2 py-0.5 text-[12px] font-semibold text-[#111114]">
                      console.groq.com
                    </span>{' '}
                    lalu buat API Key gratis berawalan{' '}
                    <span className="rounded-full bg-[#F3F3F7] px-2 py-0.5 text-[12px] font-semibold text-[#111114]">
                      gsk_...
                    </span>
                  </span>
                </li>
                <li className="flex items-start gap-2.5">
                  <span className="mt-0.5 flex h-5 w-5 shrink-0 items-center justify-center rounded-full border border-[#BAE6FD] bg-[#E0F2FE] text-[11px] font-bold text-[#0B2459] tabular-nums">
                    2
                  </span>
                  <span>
                    Tempelkan key tersebut di menu <strong className="text-[#111114]">Pengaturan</strong> pada kolom Groq API Key.
                  </span>
                </li>
              </ol>

              <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-[#ECECF2] bg-[#F7F7FA] p-3">
                <div className="flex items-center gap-2.5 text-[12px] text-[#52525E]">
                  <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg border border-[#BAE6FD] bg-[#E0F2FE] text-[#0369A1]">
                    <Lock className="h-3.5 w-3.5" aria-hidden="true" />
                  </span>
                  <span>Key disimpan terenkripsi di Windows Credential Manager.</span>
                </div>
                <button
                  type="button"
                  onClick={handleOpenSettingsShortcut}
                  className="inline-flex h-8 shrink-0 items-center gap-1.5 rounded-full border border-[#E2E2EA] bg-white px-3.5 text-[12px] font-semibold text-[#111114] transition-colors hover:border-[#2563EB] hover:text-[#2563EB]"
                >
                  <Settings className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>Buka Pengaturan</span>
                </button>
              </div>
            </div>
          )}

          {step === 1 && (
            <div className="space-y-4">
              <p className="text-[13.5px] leading-relaxed text-[#3F3F46]">
                Klik tombol <strong className="text-[#111114]">Rekam Rapat Baru</strong> di sidebar kiri, lalu pilih salah satu sumber:
              </p>

              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <div className="rounded-2xl border border-[#ECECF2] bg-[#F8F8FB] p-3.5">
                  <div className="flex items-center gap-2 text-[13px] font-bold text-[#111114]">
                    <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg bg-[#2563EB] text-white">
                      <Video className="h-3.5 w-3.5" aria-hidden="true" />
                    </span>
                    <span>Mode Desktop / Zoom</span>
                  </div>
                  <p className="mt-2 text-[12px] leading-relaxed text-[#52525E]">
                    Pilih jendela <span className="font-semibold text-[#111114]">Zoom.exe</span> atau Seluruh Layar (Monitor Utama). Suara peserta dan mikrofon direkam otomatis lewat WASAPI.
                  </p>
                </div>

                <div className="rounded-2xl border border-[#ECECF2] bg-[#F8F8FB] p-3.5">
                  <div className="flex items-center gap-2 text-[13px] font-bold text-[#111114]">
                    <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg border border-[#BAE6FD] bg-[#E0F2FE] text-[#0369A1]">
                      <Upload className="h-3.5 w-3.5" aria-hidden="true" />
                    </span>
                    <span>Upload Video Rekaman</span>
                  </div>
                  <p className="mt-2 text-[12px] leading-relaxed text-[#52525E]">
                    Pilih file <span className="font-semibold text-[#111114]">.mp4</span> atau{' '}
                    <span className="font-semibold text-[#111114]">.mp3</span> yang sudah ada di komputer untuk langsung diproses.
                  </p>
                </div>
              </div>

              <div className="space-y-1 rounded-2xl border border-[#BAE6FD] bg-[#E0F2FE]/65 px-3.5 py-2.5 text-[12px] leading-relaxed text-[#0C4A6E]">
                <p>
                  Opsi auto-minimize menjaga jendela MeetingRecap tidak menutupi Zoom saat rekaman berjalan.
                </p>
                <p className="font-bold text-[#0B2459]">
                  Saat merekam Zoom, pastikan jendela Zoom tidak di-minimize ke taskbar (boleh tertutup jendela lain di atasnya).
                </p>
              </div>
            </div>
          )}

          {step === 2 && (
            <div className="space-y-3.5">
              <p className="text-[13.5px] leading-relaxed text-[#3F3F46]">
                Setelah rekaman berhenti atau file diimpor, suara ditranskripsi oleh Groq Whisper lalu diringkas memakai mode AI pilihan Anda di <strong className="text-[#111114]">Pengaturan</strong>:
              </p>

              <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
                <div className="rounded-2xl border border-[#ECECF2] bg-[#F8F8FB] p-3">
                  <p className="text-[12.5px] font-bold text-[#111114]">Cloud (Groq)</p>
                  <p className="mt-1 text-[11.5px] leading-relaxed text-[#52525E]">
                    Kecepatan maksimal tanpa perlu mengunduh model tambahan. Cocok untuk semua laptop.
                  </p>
                </div>

                <div className="rounded-2xl border border-[#BAE6FD] bg-[#E0F2FE]/55 p-3">
                  <p className="text-[12.5px] font-bold text-[#0B2459]">Lokal (100% Offline)</p>
                  <p className="mt-1 text-[11.5px] leading-relaxed text-[#0C4A6E]">
                    Transkripsi Whisper Lokal + ringkasan <span className="font-semibold">llama.cpp</span> menyatu tanpa Ollama dan <strong>tanpa Groq API Key</strong>. Cukup klik <strong>Unduh</strong> model yang sesuai RAM PC.
                  </p>
                </div>
              </div>

              <ul className="space-y-1.5 text-[12px] text-[#3F3F46]">
                {[
                  'File audio sementara (temp_audio.mp3) dihapus otomatis setelah selesai',
                  'Hasil ringkasan, action items, dan transkrip disimpan ke SQLite lokal',
                  'Khusus RAM 4 GB, tutup Zoom sebelum proses ringkasan dimulai agar RAM lega',
                ].map((line, i) => (
                  <li key={i} className="flex items-center gap-2">
                    <span className="flex h-4.5 w-4.5 shrink-0 items-center justify-center rounded-full border border-[#BAE6FD] bg-[#E0F2FE] text-[#0369A1]">
                      <Check className="h-2.5 w-2.5" aria-hidden="true" />
                    </span>
                    <span>{line}</span>
                  </li>
                ))}
              </ul>

              <div className="flex items-center gap-2.5 rounded-2xl border border-[#ECECF2] bg-[#F7F7FA] p-2.5 text-[11.5px] text-[#52525E]">
                <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-lg border border-[#BAE6FD] bg-[#E0F2FE] text-[#0369A1]">
                  <ShieldCheck className="h-3.5 w-3.5" aria-hidden="true" />
                </span>
                <span>
                  File video <span className="font-semibold text-[#111114]">.mp4</span> tetap tersimpan lokal di PC dan tidak diunggah ke server.
                </span>
              </div>
            </div>
          )}

          {step === 3 && (
            <div className="space-y-4">
              <p className="text-[13.5px] leading-relaxed text-[#3F3F46]">
                Rapat yang selesai diproses langsung terbuka dalam tampilan 2 kolom:
              </p>

              <div className="space-y-2.5 text-[13px] text-[#3F3F46]">
                <div className="flex items-start gap-3 rounded-2xl border border-[#ECECF2] bg-[#F8F8FB] p-3.5">
                  <span className="mt-0.5 shrink-0 rounded-full bg-[#EFF6FF] px-2.5 py-0.5 font-mono text-[11px] font-bold tabular-nums text-[#1D4ED8]">
                    [00:14:25]
                  </span>
                  <p className="text-[12.5px] leading-relaxed text-[#52525E]">
                    Klik chip timestamp di tab Ringkasan, Action Items, atau Transkrip untuk melompat ke momen video tersebut.
                  </p>
                </div>

                <div className="flex items-start gap-3 rounded-2xl border border-[#ECECF2] bg-[#F8F8FB] p-3.5">
                  <span className="mt-0.5 inline-flex shrink-0 items-center gap-1 rounded-full border border-[#E2E2EA] bg-white px-2.5 py-0.5 text-[11px] font-semibold text-[#111114]">
                    <Download className="h-3 w-3 text-[#52525E]" aria-hidden="true" />
                    <span>Ekspor</span>
                  </span>
                  <p className="text-[12.5px] leading-relaxed text-[#52525E]">
                    Gunakan tombol Ekspor di kanan atas untuk menyalin atau mengunduh hasil dalam format{' '}
                    <span className="font-semibold text-[#111114]">.doc</span>,{' '}
                    <span className="font-semibold text-[#111114]">.md</span>,{' '}
                    <span className="font-semibold text-[#111114]">.txt</span>, atau{' '}
                    <span className="font-semibold text-[#111114]">.srt</span>.
                  </p>
                </div>
              </div>
            </div>
          )}
        </div>

        {/* Footer */}
        <div className="flex flex-col gap-3 border-t border-[#ECECF2] px-3 pt-3 pb-1">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <label className="flex cursor-pointer items-center gap-2 text-[12px] font-medium text-[#52525E] select-none">
              <input
                type="checkbox"
                checked={dontShowAgain}
                onChange={(e) => handleToggleDontShow(e.target.checked)}
                className="h-4 w-4 rounded border-[#D0D0DC] accent-[#2563EB]"
              />
              <span>Jangan tampilkan lagi saat aplikasi dibuka</span>
            </label>

            <div className="flex items-center gap-1.5" role="tablist" aria-label="Langkah tutorial">
              {Array.from({ length: TOTAL_STEPS }).map((_, idx) => {
                const active = idx === step;
                return (
                  <button
                    key={idx}
                    type="button"
                    role="tab"
                    aria-selected={active}
                    aria-label={`Ke langkah ${idx + 1}`}
                    onClick={() => setStep(idx)}
                    className={`h-2 rounded-full transition-all duration-150 ${
                      active ? 'w-6 bg-[#2563EB]' : 'w-2 bg-[#D0D0DC] hover:bg-[#9CA3AF]'
                    }`}
                  />
                );
              })}
            </div>
          </div>

          <div className="flex items-center justify-between gap-2 pt-0.5">
            <button
              type="button"
              onClick={handleClose}
              className="h-9 rounded-full px-3.5 text-[12.5px] font-semibold text-[#6A6A76] transition-colors duration-150 hover:bg-[#F3F3F7] hover:text-[#111114]"
            >
              Lewati
            </button>

            <div className="flex items-center gap-2">
              {!isFirst && (
                <button
                  type="button"
                  onClick={() => setStep((s) => Math.max(0, s - 1))}
                  className="inline-flex h-9.5 items-center gap-1.5 rounded-full border border-[#E2E2EA] bg-[#F7F7FA] px-4 text-[12.5px] font-semibold text-[#111114] transition-colors duration-150 hover:border-[#D0D0DC] hover:bg-white"
                >
                  <ArrowLeft className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>Sebelumnya</span>
                </button>
              )}

              {isLast ? (
                <button
                  type="button"
                  onClick={handleClose}
                  className="bg-blue-flow inline-flex h-9.5 items-center gap-1.5 rounded-full px-5 text-[12.5px] font-semibold text-white shadow-md shadow-[#1D4ED8]/25 transition-all duration-150 hover:opacity-95 active:scale-[0.98]"
                >
                  <span>Mulai Gunakan</span>
                  <Check className="h-3.5 w-3.5" aria-hidden="true" />
                </button>
              ) : (
                <button
                  type="button"
                  onClick={() => setStep((s) => Math.min(TOTAL_STEPS - 1, s + 1))}
                  className="bg-blue-flow inline-flex h-9.5 items-center gap-1.5 rounded-full px-5 text-[12.5px] font-semibold text-white shadow-md shadow-[#1D4ED8]/25 transition-all duration-150 hover:opacity-95 active:scale-[0.98]"
                >
                  <span>Lanjut</span>
                  <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
                </button>
              )}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
