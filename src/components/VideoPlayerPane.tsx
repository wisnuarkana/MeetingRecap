import { useEffect, useState } from 'react';
import {
  Check,
  Copy,
  FileAudio,
  FolderOpen,
  Lock,
  Pause,
  Play,
  RotateCcw,
  RotateCw,
  Upload,
} from 'lucide-react';
import { Meeting, TranscriptSegment } from '../types/meeting';
import { resolveVideoSrc } from '../services/desktopBridge';
import { formatTimestamp } from '../utils/formatters';
import { MeetingQaCard } from './MeetingQaCard';

const SPEEDS = [1, 1.25, 1.5, 2] as const;

interface VideoPlayerPaneProps {
  meeting: Meeting;
  mediaUrl: string | null;
  groqModel?: string;
  aiProvider?: 'groq' | 'local';
  localModelId?: string;
  videoRef: React.RefObject<HTMLVideoElement | null>;
  audioRef: React.RefObject<HTMLAudioElement | null>;
  currentTimeSec: number;
  durationSec: number;
  isPlaying: boolean;
  playbackRate: number;
  activeSegment: TranscriptSegment | null;
  onTimeUpdate: (time: number) => void;
  onDurationChange: (dur: number) => void;
  onPlayStateChange: (playing: boolean) => void;
  onSeek: (targetSec: number) => void;
  onJump: (deltaSec: number) => void;
  onSpeedChange: (speed: number) => void;
  onTogglePlay: () => void;
  onOpenUploadModal: () => void;
}

export function VideoPlayerPane({
  meeting,
  mediaUrl,
  groqModel,
  aiProvider,
  localModelId,
  videoRef,
  audioRef,
  currentTimeSec,
  durationSec,
  isPlaying,
  playbackRate,
  activeSegment,
  onTimeUpdate,
  onDurationChange,
  onPlayStateChange,
  onSeek,
  onJump,
  onSpeedChange,
  onTogglePlay,
  onOpenUploadModal,
}: VideoPlayerPaneProps) {
  const [copiedPath, setCopiedPath] = useState(false);
  const [imgError, setImgError] = useState(false);

  useEffect(() => {
    setImgError(false);
  }, [meeting.id]);

  const isAudioOnly = meeting.mimeType.startsWith('audio/');
  const resolvedMediaUrl = resolveVideoSrc(mediaUrl);
  const safeDuration = Math.max(durationSec, meeting.durationSec, 1);
  const progressPct = Math.min(100, Math.max(0, (currentTimeSec / safeDuration) * 100));

  const handleCopyPath = async () => {
    try {
      await navigator.clipboard.writeText(meeting.localPath);
      setCopiedPath(true);
      window.setTimeout(() => setCopiedPath(false), 1800);
    } catch {
      // Abaikan error clipboard di environment terbatas
    }
  };

  return (
    <div className="animate-panel-in flex h-full min-h-0 flex-col gap-3.5">
      {/* Kontainer pemutar utama */}
      <div className="card-bento overflow-hidden rounded-[24px] p-3">
        {meeting.status === 'menunggu_media' && !resolvedMediaUrl ? (
          <div className="bg-blue-flow flex aspect-video w-full flex-col items-center justify-center rounded-[18px] px-6 text-center text-white">
            <div className="mb-3 flex h-12 w-12 items-center justify-center rounded-2xl bg-white/15 text-white shadow-lg ring-1 ring-white/25">
              <FileAudio className="h-5 w-5" />
            </div>
            <h3 className="text-[15px] font-bold text-white">
              Sesi Simulasi Tersimpan
            </h3>
            <p className="mt-1.5 max-w-md text-[13px] leading-relaxed text-[#DBEAFE]">
              Mode simulasi desktop mencatat metadata sesi tanpa merekam audio sistem. Unggah file
              <span className="font-semibold text-white"> .mp4</span> atau
              <span className="font-semibold text-white"> .mp3</span> dari rekaman Zoom asli untuk memutar video dan menjalankan analisis Groq API.
            </p>
            <button
              type="button"
              onClick={onOpenUploadModal}
              className="mt-4 inline-flex h-10 items-center gap-2 rounded-full bg-[#E0F2FE] px-5 text-[13px] font-bold text-[#0B2459] transition-colors hover:bg-[#BAE6FD]"
            >
              <Upload className="h-4 w-4" />
              Unggah File Rekaman
            </button>
          </div>
        ) : resolvedMediaUrl && !isAudioOnly ? (
          <div className="relative aspect-video w-full overflow-hidden rounded-[18px] bg-[#0B1220]">
            <video
              ref={videoRef}
              src={resolvedMediaUrl}
              controls
              playsInline
              className="h-full w-full object-contain"
              onTimeUpdate={(e) => onTimeUpdate(e.currentTarget.currentTime)}
              onLoadedMetadata={(e) => {
                if (Number.isFinite(e.currentTarget.duration) && e.currentTarget.duration > 0) {
                  onDurationChange(e.currentTarget.duration);
                }
                e.currentTarget.playbackRate = playbackRate;
              }}
              onPlay={() => onPlayStateChange(true)}
              onPause={() => onPlayStateChange(false)}
              onEnded={() => onPlayStateChange(false)}
              onRateChange={(e) => onSpeedChange(e.currentTarget.playbackRate)}
            />
          </div>
        ) : resolvedMediaUrl && isAudioOnly ? (
          <div className="bg-blue-flow flex aspect-video w-full flex-col justify-between rounded-[18px] p-6 text-white">
            <div className="flex items-center gap-3">
              <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-white/15 text-white ring-1 ring-white/25">
                <FileAudio className="h-5 w-5" />
              </div>
              <div className="min-w-0">
                <p className="truncate text-[14px] font-bold text-white">{meeting.fileName}</p>
                <p className="text-[12px] text-[#DBEAFE]">File Audio Lokal · Siap diputar & disinkronkan</p>
              </div>
            </div>

            {activeSegment && (
              <div className="my-4 rounded-2xl border border-white/20 bg-white/10 px-4 py-3 backdrop-blur-sm">
                <p className="text-[11px] font-semibold text-[#7DD3FC]">
                  {activeSegment.speaker} ·{' '}
                  <span className="font-mono tabular-nums">{formatTimestamp(activeSegment.startSec)}</span>
                </p>
                <p className="mt-1 line-clamp-3 text-[13px] leading-relaxed text-white">
                  {activeSegment.text}
                </p>
              </div>
            )}

            <audio
              ref={audioRef}
              src={resolvedMediaUrl}
              controls
              className="w-full"
              onTimeUpdate={(e) => onTimeUpdate(e.currentTarget.currentTime)}
              onLoadedMetadata={(e) => {
                if (Number.isFinite(e.currentTarget.duration) && e.currentTarget.duration > 0) {
                  onDurationChange(e.currentTarget.duration);
                }
                e.currentTarget.playbackRate = playbackRate;
              }}
              onPlay={() => onPlayStateChange(true)}
              onPause={() => onPlayStateChange(false)}
              onEnded={() => onPlayStateChange(false)}
            />
          </div>
        ) : (
          /* Mode Pratinjau Contoh Interaktif (sinkron penuh dengan transkrip & timestamp) */
          <div className="bg-blue-flow group relative aspect-video w-full overflow-hidden rounded-[18px]">
            {meeting.posterUrl && !imgError ? (
              <img
                src={meeting.posterUrl}
                alt={`Pratinjau rapat ${meeting.title}`}
                referrerPolicy="no-referrer"
                onError={() => setImgError(true)}
                className="h-full w-full object-cover"
              />
            ) : (
              <div className="bg-blue-flow flex h-full w-full flex-col items-center justify-center text-white">
                <FileAudio className="h-8 w-8 opacity-75" />
                <span className="mt-2 text-[13px] font-semibold">{meeting.title}</span>
              </div>
            )}

            {/* Scrim gradien halus agar subtitle/info terbaca kontras WCAG AA */}
            <div className="pointer-events-none absolute inset-0 bg-gradient-to-t from-[#0B2459]/85 via-[#0B2459]/15 to-[#0B2459]/35" />

            <div className="absolute top-3 left-3 right-3 flex items-center justify-between gap-2">
              <span className="rounded-full bg-[#0B2459]/75 px-3 py-1 text-[11px] font-semibold text-white backdrop-blur-sm">
                Pratinjau Interaktif Contoh
              </span>
              <span className="rounded-full bg-[#0B2459]/75 px-3 py-1 font-mono text-[11px] font-medium tabular-nums text-[#7DD3FC] backdrop-blur-sm">
                {formatTimestamp(currentTimeSec)} / {formatTimestamp(safeDuration)}
              </span>
            </div>

            <button
              type="button"
              onClick={onTogglePlay}
              aria-label={isPlaying ? 'Jeda pratinjau rapat' : 'Putar pratinjau rapat'}
              className="absolute inset-0 flex items-center justify-center focus-visible:outline-none"
            >
              <span
                className={`flex h-14 w-14 items-center justify-center rounded-full bg-[#2563EB] text-white shadow-xl shadow-[#2563EB]/40 ring-4 ring-white/25 transition-all duration-200 ${
                  isPlaying ? 'scale-95 opacity-0 group-hover:scale-100 group-hover:opacity-100' : 'opacity-100 hover:scale-105'
                }`}
              >
                {isPlaying ? <Pause className="h-5 w-5" /> : <Play className="ml-0.5 h-5 w-5" />}
              </span>
            </button>

            <div className="absolute right-4 bottom-3 left-4 space-y-2">
              {activeSegment && (
                <div className="max-w-2xl rounded-2xl bg-[#0B2459]/80 px-3.5 py-2 text-left backdrop-blur-sm">
                  <p className="text-[11px] font-semibold text-[#7DD3FC]">{activeSegment.speaker}</p>
                  <p className="mt-0.5 line-clamp-2 text-[12px] leading-snug text-white">
                    {activeSegment.text}
                  </p>
                </div>
              )}

              {/* Scrubber timeline */}
              <div className="flex items-center gap-2">
                <input
                  type="range"
                  min={0}
                  max={safeDuration}
                  step={1}
                  value={Math.min(currentTimeSec, safeDuration)}
                  onChange={(e) => onSeek(Number(e.target.value))}
                  aria-label="Geser posisi waktu video"
                  className="h-1.5 w-full cursor-pointer appearance-none rounded-full bg-white/30 accent-[#38BDF8]"
                  style={{
                    background: `linear-gradient(to right, #38BDF8 0%, #38BDF8 ${progressPct}%, rgba(255,255,255,0.3) ${progressPct}%, rgba(255,255,255,0.3) 100%)`,
                  }}
                />
              </div>
            </div>
          </div>
        )}

        {/* Toolbar kontrol pemutaran kustom (-10s, Play/Pause, +10s, Kecepatan putar) */}
        <div className="mt-3 flex flex-wrap items-center justify-between gap-3 px-1 pb-0.5">
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => onJump(-10)}
              disabled={meeting.status === 'menunggu_media' && !resolvedMediaUrl}
              className="inline-flex h-9 items-center gap-1 rounded-full border border-[#E4E4EC] bg-[#F6F6F9] px-3 text-[12px] font-semibold text-[#111114] transition-all duration-150 hover:border-[#D0D0DC] hover:bg-white active:scale-[0.97] disabled:cursor-not-allowed disabled:opacity-45"
              title="Mundur 10 detik"
            >
              <RotateCcw className="h-3.5 w-3.5 text-[#52525E]" />
              <span className="tabular-nums">-10s</span>
            </button>

            <button
              type="button"
              onClick={onTogglePlay}
              disabled={meeting.status === 'menunggu_media' && !resolvedMediaUrl}
              className="btn-primary-blue inline-flex h-9 items-center gap-1.5 rounded-full px-4 text-[12.5px] font-semibold text-white transition-all duration-150 disabled:cursor-not-allowed disabled:opacity-45"
            >
              {isPlaying ? <Pause className="h-3.5 w-3.5" /> : <Play className="h-3.5 w-3.5" />}
              <span>{isPlaying ? 'Jeda' : 'Putar'}</span>
            </button>

            <button
              type="button"
              onClick={() => onJump(10)}
              disabled={meeting.status === 'menunggu_media' && !resolvedMediaUrl}
              className="inline-flex h-9 items-center gap-1 rounded-full border border-[#E4E4EC] bg-[#F6F6F9] px-3 text-[12px] font-semibold text-[#111114] transition-all duration-150 hover:border-[#D0D0DC] hover:bg-white active:scale-[0.97] disabled:cursor-not-allowed disabled:opacity-45"
              title="Maju 10 detik"
            >
              <span className="tabular-nums">+10s</span>
              <RotateCw className="h-3.5 w-3.5 text-[#52525E]" />
            </button>

            <span className="ml-1.5 font-mono text-[12px] font-medium tabular-nums text-[#6A6A76]">
              {formatTimestamp(currentTimeSec)} / {formatTimestamp(safeDuration)}
            </span>
          </div>

          {/* Kontrol kecepatan putar */}
          <div className="flex items-center gap-1 rounded-full border border-[#E7E7EE] bg-[#F4F4F7] p-1">
            {SPEEDS.map((speed) => {
              const active = Math.abs(playbackRate - speed) < 0.01;
              return (
                <button
                  key={speed}
                  type="button"
                  onClick={() => onSpeedChange(speed)}
                  className={`rounded-full px-2.5 py-1 text-[11px] font-bold tabular-nums transition-all duration-150 ${
                    active
                      ? 'bg-blue-flow text-white shadow-xs'
                      : 'text-[#52525E] hover:text-[#111114]'
                  }`}
                >
                  {speed}x
                </button>
              );
            })}
          </div>
        </div>
      </div>

      {/* Informasi jalur file lokal & jaminan privasi */}
      <div className="card-bento flex flex-col gap-3 rounded-[22px] px-4 py-3.5 sm:flex-row sm:items-center sm:justify-between">
        <div className="flex min-w-0 items-center gap-3">
          <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-[#F3F3F7] text-[#111114]">
            <FolderOpen className="h-4 w-4" />
          </div>
          <div className="min-w-0">
            <p className="text-[11px] font-semibold text-[#6A6A76]">Lokasi File Lokal</p>
            <p
              className="truncate text-[12.5px] font-medium text-[#111114]"
              title={meeting.localPath}
            >
              {meeting.localPath}
            </p>
          </div>
          <button
            type="button"
            onClick={handleCopyPath}
            title="Salin path file"
            aria-label="Salin path file lokal"
            className="ml-1 flex h-8 w-8 shrink-0 items-center justify-center rounded-full border border-[#E7E7EE] bg-[#F7F7FA] text-[#52525E] transition-colors hover:bg-[#1D4ED8] hover:border-[#1D4ED8] hover:text-white"
          >
            {copiedPath ? <Check className="h-3.5 w-3.5 text-[#7DD3FC]" /> : <Copy className="h-3.5 w-3.5" />}
          </button>
        </div>

        <div className="inline-flex shrink-0 items-center gap-1.5 rounded-full border border-[#BAE6FD] bg-[#E0F2FE] px-3 py-1.5 text-[11px] font-bold text-[#0C4A6E]">
          <Lock className="h-3.5 w-3.5 shrink-0 text-[#0369A1]" />
          <span className="whitespace-nowrap">
            Video 100% lokal • Audio cloud dihapus
          </span>
        </div>
      </div>

      {/* Kartu Mini Q&A berdasarkan transkrip rapat aktif */}
      <MeetingQaCard
        meetingId={meeting.id}
        groqModel={groqModel}
        aiProvider={aiProvider}
        localModelId={localModelId}
        onSeek={onSeek}
      />

      {/* Peserta rapat (jika ada) */}
      {meeting.participants && meeting.participants.length > 0 && (
        <div className="flex flex-wrap items-center gap-2 px-2 text-[12px] text-[#6A6A76]">
          <span className="font-semibold text-[#111114]">Peserta:</span>
          <span>{meeting.participants.join(' · ')}</span>
          {meeting.sourceType === 'sample' && (
            <>
              <span aria-hidden="true">·</span>
              <span className="text-[#8A8A96]">
                Data contoh siap uji — klik Putar atau timestamp di panel kanan
              </span>
            </>
          )}
        </div>
      )}
    </div>
  );
}