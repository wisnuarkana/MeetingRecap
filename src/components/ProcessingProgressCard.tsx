import { AlertCircle, CheckCircle2, Circle, Loader2, X } from 'lucide-react';
import { ProcessingStageEvent } from '../services/desktopBridge';

interface ProcessingProgressCardProps {
  event: ProcessingStageEvent;
  aiProvider?: 'groq' | 'local';
  onDismiss?: () => void;
  onOpenSettings?: () => void;
}

export function ProcessingProgressCard({
  event,
  aiProvider = 'groq',
  onDismiss,
  onOpenSettings,
}: ProcessingProgressCardProps) {
  const isLocal = aiProvider === 'local';
  const engineLabel = isLocal ? 'AI Lokal' : 'Groq';
  const steps = [
    { step: 1, key: 'transcribing', label: 'Transkripsi Whisper' },
    { step: 2, key: 'analyzing', label: `Analisis Ringkasan ${engineLabel}` },
    { step: 3, key: 'cleaning_up', label: 'Hapus Audio Sementara' },
    { step: 4, key: 'saving', label: 'Simpan ke SQLite' },
    { step: 5, key: 'completed', label: 'Selesai' },
  ] as const;

  const isError = event.stage === 'error';
  const isCompleted = event.stage === 'completed';
  const needsApiKey = isError && event.message.includes('API_KEY_MISSING');

  return (
    <div
      className={`rounded-[22px] px-5 py-4 transition-colors ${
        isError
          ? 'border border-rose-300 bg-[#1B1114] text-white shadow-lg shadow-rose-950/15'
          : 'card-obsidian text-white'
      }`}
      role="status"
      aria-live="polite"
    >
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <div className="flex items-center gap-2">
            <span
              className={`h-2 w-2 shrink-0 rounded-full ${
                isError
                  ? 'bg-rose-500'
                  : isCompleted
                    ? 'bg-[#7DD3FC]'
                    : 'bg-[#E0F2FE] animate-pulse'
              }`}
              aria-hidden="true"
            />
            <p className="text-[13.5px] font-bold tracking-tight text-white">
              {isError
                ? `Pemrosesan ${engineLabel} Gagal`
                : isCompleted
                  ? `Pemrosesan ${engineLabel} Selesai`
                  : `Memproses Rekaman dengan Whisper + ${engineLabel}...`}
            </p>
          </div>
          <p className={`mt-1 pl-4 text-[12px] ${isError ? 'text-rose-200' : 'text-[#DBEAFE]'}`}>
            {event.message.replace(/^API_KEY_MISSING:\s*/, '')}
          </p>
        </div>
        <div className="flex shrink-0 items-center gap-2">
          {needsApiKey && onOpenSettings && (
            <button
              type="button"
              onClick={onOpenSettings}
              className="rounded-full bg-[#E0F2FE] px-3 py-1.5 text-[11.5px] font-bold text-[#0B2459] transition-colors hover:bg-[#BAE6FD]"
            >
              Buka Pengaturan
            </button>
          )}
          {(isError || isCompleted) && onDismiss && (
            <button
              type="button"
              onClick={onDismiss}
              aria-label="Tutup indikator progres"
              className="flex h-7 w-7 items-center justify-center rounded-full border border-white/25 bg-white/10 text-white/85 transition-colors hover:bg-white/20 hover:text-white"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          )}
        </div>
      </div>

      {/* Indikator 5 langkah real-time */}
      <div className="mt-3.5 grid grid-cols-2 gap-2 sm:grid-cols-5">
        {steps.map((s) => {
          const done = isCompleted ? true : !isError && event.step > s.step;
          const active = !isError && !isCompleted && event.step === s.step;
          const failed = isError && event.step === s.step;

          return (
            <div
              key={s.key}
              className={`flex items-center gap-2 rounded-full border px-3 py-1.5 text-[11px] font-semibold transition-colors ${
                failed
                  ? 'border-rose-500/50 bg-rose-500/15 text-rose-200'
                  : done
                    ? 'border-[#BAE6FD]/60 bg-[#E0F2FE] text-[#0B2459]'
                    : active
                      ? 'border-white/70 bg-white text-[#1D4ED8]'
                      : 'border-white/20 bg-white/10 text-white/70'
              }`}
            >
              {failed ? (
                <AlertCircle className="h-3.5 w-3.5 shrink-0 text-rose-400" />
              ) : done ? (
                <CheckCircle2 className="h-3.5 w-3.5 shrink-0 text-[#0B2459]" />
              ) : active ? (
                <Loader2 className="h-3.5 w-3.5 shrink-0 animate-spin text-[#1D4ED8]" />
              ) : (
                <Circle className="h-3.5 w-3.5 shrink-0 text-white/45" />
              )}
              <span className="truncate">{s.label}</span>
            </div>
          );
        })}
      </div>
    </div>
  );
}
