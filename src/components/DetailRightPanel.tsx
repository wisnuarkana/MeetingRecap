import { useEffect, useMemo, useRef, useState } from 'react';
import {
  CheckSquare,
  ChevronDown,
  Clock,
  Plus,
  Search,
  Square,
  User,
  X,
} from 'lucide-react';
import { Meeting, TranscriptSegment } from '../types/meeting';
import { formatTimestamp } from '../utils/formatters';

export type DetailTab = 'ringkasan' | 'action_items' | 'transkrip';

interface DetailRightPanelProps {
  meeting: Meeting;
  activeTab: DetailTab;
  currentTimeSec: number;
  activeSegmentId: string | null;
  isReanalyzing: boolean;
  aiProvider?: 'groq' | 'local';
  onTabChange: (tab: DetailTab) => void;
  onSeek: (sec: number) => void;
  onToggleActionItem: (itemId: string) => void;
  onAddActionItem: (text: string, assignee: string, deadline: string) => void;
}

const STYLE_LABELS: Record<string, string> = {
  ringkas: 'Ringkas',
  detail: 'Detail',
  eksekutif: 'Eksekutif',
};

const LANG_LABELS: Record<string, string> = {
  id: 'Bahasa Indonesia',
  en: 'English',
};

const SPEAKER_AVATAR_STYLES = [
  'bg-[#EFF6FF] text-[#1D4ED8]',
  'bg-[#E0F2FE] text-[#0369A1]',
  'bg-blue-flow text-white',
  'bg-[#EFEFF4] text-[#2B2B33]',
  'bg-[#DBEAFE] text-[#1E3A8A]',
];

function getSpeakerTone(name: string): string {
  let hash = 0;
  for (let i = 0; i < name.length; i += 1) {
    hash = (hash * 31 + name.charCodeAt(i)) >>> 0;
  }
  return SPEAKER_AVATAR_STYLES[hash % SPEAKER_AVATAR_STYLES.length];
}

function getSpeakerInitials(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return '?';
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return (parts[0][0] + parts[1][0]).toUpperCase();
}

function HighlightText({ text, query }: { text: string; query: string }) {
  const trimmed = query.trim();
  if (!trimmed) return <>{text}</>;
  const escaped = trimmed.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const regex = new RegExp(`(${escaped})`, 'gi');
  const parts = text.split(regex);
  return (
    <>
      {parts.map((part, i) =>
        part.toLowerCase() === trimmed.toLowerCase() ? (
          <mark key={i} className="rounded-sm bg-amber-200/85 px-0.5 text-slate-900">
            {part}
          </mark>
        ) : (
          <span key={i}>{part}</span>
        )
      )}
    </>
  );
}

export function DetailRightPanel({
  meeting,
  activeTab,
  currentTimeSec,
  activeSegmentId,
  isReanalyzing,
  aiProvider = 'groq',
  onTabChange,
  onSeek,
  onToggleActionItem,
  onAddActionItem,
}: DetailRightPanelProps) {
  const [transcriptQuery, setTranscriptQuery] = useState('');
  const [newTaskText, setNewTaskText] = useState('');
  const [newTaskAssignee, setNewTaskAssignee] = useState('');
  const [newTaskDeadline, setNewTaskDeadline] = useState('');
  const [showAddTask, setShowAddTask] = useState(false);

  const segmentRefs = useRef<Record<string, HTMLButtonElement | null>>({});
  const lastAutoScrolledRef = useRef<string | null>(null);

  const completedCount = useMemo(
    () => meeting.actionItems.filter((item) => item.completed).length,
    [meeting.actionItems]
  );

  const filteredTranscript = useMemo<TranscriptSegment[]>(() => {
    const q = transcriptQuery.trim().toLowerCase();
    if (!q) return meeting.transcript;
    return meeting.transcript.filter(
      (seg) => seg.text.toLowerCase().includes(q) || seg.speaker.toLowerCase().includes(q)
    );
  }, [meeting.transcript, transcriptQuery]);

  // Reset pencarian transkrip ketika berpindah rapat
  useEffect(() => {
    setTranscriptQuery('');
    setShowAddTask(false);
    lastAutoScrolledRef.current = null;
  }, [meeting.id]);

  // Auto-scroll lembut ke segmen transkrip aktif saat video diputar
  useEffect(() => {
    if (activeTab !== 'transkrip' || !activeSegmentId || transcriptQuery.trim()) return;
    if (lastAutoScrolledRef.current === activeSegmentId) return;
    const node = segmentRefs.current[activeSegmentId];
    if (node) {
      node.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
      lastAutoScrolledRef.current = activeSegmentId;
    }
  }, [activeSegmentId, activeTab, transcriptQuery]);

  const handleCreateTask = (e: React.FormEvent) => {
    e.preventDefault();
    if (!newTaskText.trim()) return;
    onAddActionItem(
      newTaskText.trim(),
      newTaskAssignee.trim() || 'Belum ditugaskan',
      newTaskDeadline.trim() || 'Menyesuaikan'
    );
    setNewTaskText('');
    setNewTaskAssignee('');
    setNewTaskDeadline('');
    setShowAddTask(false);
  };

  const handleJumpFirstMatch = () => {
    if (filteredTranscript.length > 0) {
      onSeek(filteredTranscript[0].startSec);
    }
  };

  return (
    <div className="animate-panel-in card-bento flex h-full min-h-0 flex-col overflow-hidden rounded-[24px]">
      {/* Header 3 Tab bergaya pill */}
      <div className="shrink-0 px-4 pt-3.5 pb-2">
        <div
          role="tablist"
          aria-label="Panel detail rapat"
          className="inline-flex w-full items-center gap-1 rounded-full bg-[#F3F3F7] p-1"
        >
          {(
            [
              { id: 'ringkasan', label: 'Ringkasan', count: meeting.keyPoints.length },
              {
                id: 'action_items',
                label: 'Action Items',
                count: `${completedCount}/${meeting.actionItems.length}`,
              },
              { id: 'transkrip', label: 'Transkrip', count: meeting.transcript.length },
            ] as const
          ).map((tab) => {
            const isActive = activeTab === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                role="tab"
                aria-selected={isActive}
                onClick={() => onTabChange(tab.id)}
                className={`relative flex flex-1 items-center justify-center gap-1.5 rounded-full px-3 py-2 text-[12.5px] font-semibold whitespace-nowrap transition-all duration-150 ${
                  isActive
                    ? 'bg-[#2563EB] text-white shadow-sm shadow-[#2563EB]/30'
                    : 'text-[#52525E] hover:text-[#111114]'
                }`}
              >
                <span>{tab.label}</span>
                <span
                  className={`rounded-full px-1.5 py-0.5 text-[10.5px] font-bold leading-none tabular-nums ${
                    isActive
                      ? 'bg-[#E0F2FE] text-[#0B2459]'
                      : 'bg-white text-[#6A6A76]'
                  }`}
                >
                  {tab.count}
                </span>
              </button>
            );
          })}
        </div>
      </div>

      {/* Isi panel bertab */}
      <div className="desk-scroll min-h-0 flex-1 overflow-y-auto px-5 pt-3 pb-5">
        {isReanalyzing ? (
          <div className="space-y-4">
            <div className="bg-blue-flow rounded-2xl px-4 py-3 text-[13px] font-medium text-white">
              {aiProvider === 'local'
                ? 'AI Lokal sedang menganalisis ulang...'
                : 'Groq sedang menganalisis ulang isi rapat dan menyusun ringkasan baru...'}
            </div>
            <div className="animate-pulse space-y-3">
              <div className="h-4 w-1/3 rounded-full bg-[#ECECF2]" />
              <div className="h-3 w-full rounded-full bg-[#F2F2F6]" />
              <div className="h-3 w-11/12 rounded-full bg-[#F2F2F6]" />
              <div className="h-3 w-4/5 rounded-full bg-[#F2F2F6]" />
              <div className="pt-3 h-4 w-2/5 rounded-full bg-[#ECECF2]" />
              <div className="h-16 w-full rounded-2xl bg-[#F2F2F6]" />
              <div className="h-16 w-full rounded-2xl bg-[#F2F2F6]" />
            </div>
          </div>
        ) : activeTab === 'ringkasan' ? (
          <div key="tab-ringkasan" className="animate-panel-in space-y-5">
            <section className="rounded-2xl border border-[#ECECF2] bg-[#F7F7FA] p-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h2 className="text-[14.5px] font-bold tracking-tight text-[#111114]">
                  Ringkasan Eksekutif
                </h2>
                {meeting.lastAnalyzedStyle && (
                  <span className="rounded-full border border-[#BAE6FD] bg-[#E0F2FE] px-2.5 py-0.5 text-[10.5px] font-bold text-[#0C4A6E]">
                    {STYLE_LABELS[meeting.lastAnalyzedStyle] ?? meeting.lastAnalyzedStyle} ·{' '}
                    {LANG_LABELS[meeting.lastAnalyzedLanguage ?? 'id']}
                  </span>
                )}
              </div>
              {meeting.executiveSummary ? (
                <p className="mt-2.5 text-[14px] leading-[1.68] text-[#2B2B33]">
                  {meeting.executiveSummary}
                </p>
              ) : (
                <p className="mt-2 text-[13px] text-[#7A7A86]">
                  Ringkasan belum tersedia. Rekam rapat atau jalankan Analisis Ulang untuk membuatnya.
                </p>
              )}
            </section>

            <section>
              <h2 className="text-[14.5px] font-bold tracking-tight text-[#111114]">
                Poin Diskusi Utama
              </h2>
              {meeting.keyPoints.length === 0 ? (
                <p className="mt-2 text-[13px] text-[#7A7A86]">Belum ada poin diskusi yang dicatat.</p>
              ) : (
                <ul className="mt-3 space-y-2.5">
                  {meeting.keyPoints.map((kp) => (
                    <li
                      key={kp.id}
                      className="group rounded-2xl border border-[#ECECF2] bg-white p-3.5 transition-colors hover:border-[#D4D4E0]"
                    >
                      <div className="flex items-start justify-between gap-3">
                        <h3 className="text-[13.5px] font-bold leading-snug text-[#111114] transition-colors group-hover:text-[#2563EB]">
                          {kp.title}
                        </h3>
                        <button
                          type="button"
                          onClick={() => onSeek(kp.timestampSec)}
                          title={`Lompat ke detik ${formatTimestamp(kp.timestampSec)}`}
                          className="shrink-0 rounded-full bg-[#EFF6FF] px-2 py-0.5 font-mono text-[10.5px] font-bold tabular-nums text-[#1D4ED8] transition-all duration-150 hover:bg-[#2563EB] hover:text-white active:scale-[0.96]"
                        >
                          [{formatTimestamp(kp.timestampSec)}]
                        </button>
                      </div>
                      <p className="mt-1.5 text-[13px] leading-relaxed text-[#52525E]">
                        {kp.description}
                      </p>
                    </li>
                  ))}
                </ul>
              )}
            </section>
          </div>
        ) : activeTab === 'action_items' ? (
          <div key="tab-action-items" className="animate-panel-in space-y-4">
            <div className="flex items-center justify-between gap-3">
              <div>
                <h2 className="text-[14.5px] font-bold tracking-tight text-[#111114]">Daftar Action Items</h2>
                <p className="mt-0.5 text-[12px] font-medium text-[#6A6A76] tabular-nums">
                  {completedCount} dari {meeting.actionItems.length} tugas selesai
                </p>
              </div>
              <button
                type="button"
                onClick={() => setShowAddTask((v) => !v)}
                className="inline-flex h-8 items-center gap-1 rounded-full border border-[#E2E2EA] bg-[#F7F7FA] px-3 text-[12px] font-semibold text-[#111114] transition-colors hover:bg-[#1D4ED8] hover:border-[#1D4ED8] hover:text-white"
              >
                <Plus className="h-3.5 w-3.5" />
                <span>Tambah</span>
              </button>
            </div>

            {meeting.actionItems.length > 0 && (
              <div className="h-2.5 w-full overflow-hidden rounded-full bg-[#F1F1F5]">
                <div
                  className="h-full rounded-full bg-[#2563EB] transition-[width] duration-300 ease-out"
                  style={{
                    width: `${Math.round((completedCount / meeting.actionItems.length) * 100)}%`,
                  }}
                />
              </div>
            )}

            {showAddTask && (
              <form
                onSubmit={handleCreateTask}
                className="space-y-2.5 rounded-2xl border border-[#E7E7EE] bg-[#F7F7FA] p-3.5"
              >
                <input
                  type="text"
                  value={newTaskText}
                  onChange={(e) => setNewTaskText(e.target.value)}
                  placeholder="Tulis tugas tindak lanjut baru..."
                  required
                  className="h-9 w-full rounded-xl border border-[#E2E2EA] bg-white px-3 text-[13px] text-[#111114] outline-none focus:border-[#2563EB]"
                />
                <div className="grid grid-cols-2 gap-2">
                  <input
                    type="text"
                    value={newTaskAssignee}
                    onChange={(e) => setNewTaskAssignee(e.target.value)}
                    placeholder="Penanggung jawab"
                    className="h-9 w-full rounded-xl border border-[#E2E2EA] bg-white px-3 text-[12px] text-[#111114] outline-none focus:border-[#2563EB]"
                  />
                  <input
                    type="text"
                    value={newTaskDeadline}
                    onChange={(e) => setNewTaskDeadline(e.target.value)}
                    placeholder="Tenggat (mis. 5 Jan)"
                    className="h-9 w-full rounded-xl border border-[#E2E2EA] bg-white px-3 text-[12px] text-[#111114] outline-none focus:border-[#2563EB]"
                  />
                </div>
                <div className="flex justify-end gap-2">
                  <button
                    type="button"
                    onClick={() => setShowAddTask(false)}
                    className="h-8 rounded-full px-3 text-[12px] font-medium text-[#52525E] hover:bg-[#E7E7EE]"
                  >
                    Batal
                  </button>
                  <button
                    type="submit"
                    className="btn-primary-blue h-8 rounded-full px-4 text-[12px] font-semibold text-white transition-all duration-150"
                  >
                    Simpan Tugas
                  </button>
                </div>
              </form>
            )}

            {meeting.actionItems.length === 0 ? (
              <div className="rounded-2xl border border-dashed border-[#DFDFE8] py-10 text-center text-[13px] text-[#7A7A86]">
                Belum ada action items untuk rapat ini.
              </div>
            ) : (
              <ul className="space-y-2">
                {meeting.actionItems.map((item) => (
                  <li
                    key={item.id}
                    className={`flex items-start gap-3 rounded-2xl border p-3 transition-colors ${
                      item.completed
                        ? 'border-[#ECECF2] bg-[#F8F8FB]'
                        : 'border-[#ECECF2] bg-white hover:border-[#D4D4E0]'
                    }`}
                  >
                    <button
                      type="button"
                      onClick={() => onToggleActionItem(item.id)}
                      aria-label={item.completed ? 'Tandai belum selesai' : 'Tandai selesai'}
                      className="mt-0.5 shrink-0 text-[#8A8A96] transition-colors hover:text-[#2563EB]"
                    >
                      {item.completed ? (
                        <CheckSquare className="h-[18px] w-[18px] text-[#2563EB]" />
                      ) : (
                        <Square className="h-[18px] w-[18px]" />
                      )}
                    </button>

                    <div className="min-w-0 flex-1">
                      <p
                        className={`text-[13.5px] font-medium leading-snug ${
                          item.completed ? 'text-[#8A8A96] line-through' : 'text-[#111114]'
                        }`}
                      >
                        {item.text}
                      </p>
                      <div className="mt-2 flex flex-wrap items-center gap-x-2.5 gap-y-1 text-[11.5px] text-[#6A6A76]">
                        <span className="inline-flex items-center gap-1 rounded-full bg-[#F3F3F7] px-2 py-0.5">
                          <User className="h-3 w-3 text-[#6A6A76]" />
                          <span>{item.assignee}</span>
                        </span>
                        <span className="inline-flex items-center gap-1 rounded-full bg-[#F3F3F7] px-2 py-0.5">
                          <Clock className="h-3 w-3 text-[#6A6A76]" />
                          <span>{item.deadline}</span>
                        </span>
                        <button
                          type="button"
                          onClick={() => onSeek(item.timestampSec)}
                          title={`Lompat ke detik ${formatTimestamp(item.timestampSec)}`}
                          className="rounded-full bg-[#EFF6FF] px-2 py-0.5 font-mono text-[10.5px] font-bold tabular-nums text-[#1D4ED8] transition-colors hover:bg-[#2563EB] hover:text-white"
                        >
                          [{formatTimestamp(item.timestampSec)}]
                        </button>
                      </div>
                    </div>
                  </li>
                ))}
              </ul>
            )}
          </div>
        ) : (
          /* Tab Transkrip */
          <div key="tab-transkrip" className="animate-panel-in flex h-full min-h-0 flex-col gap-3">
            <div className="flex items-center gap-2">
              <div className="relative flex-1">
                <Search className="pointer-events-none absolute top-1/2 left-3.5 h-3.5 w-3.5 -translate-y-1/2 text-[#7A7A86]" />
                <input
                  type="text"
                  value={transcriptQuery}
                  onChange={(e) => setTranscriptQuery(e.target.value)}
                  placeholder="Cari kata di dalam transkrip..."
                  aria-label="Cari kata di dalam transkrip"
                  className="h-9 w-full rounded-full border border-[#E7E7EE] bg-[#F6F6F9] pr-8 pl-9 text-[12.5px] text-[#111114] placeholder:text-[#8A8A96] outline-none transition-colors focus:border-[#2563EB] focus:bg-white"
                />
                {transcriptQuery && (
                  <button
                    type="button"
                    onClick={() => setTranscriptQuery('')}
                    aria-label="Bersihkan pencarian transkrip"
                    className="absolute top-1/2 right-2.5 -translate-y-1/2 rounded-full p-0.5 text-[#7A7A86] hover:bg-[#E7E7EE] hover:text-[#111114]"
                  >
                    <X className="h-3 w-3" />
                  </button>
                )}
              </div>
              {transcriptQuery && filteredTranscript.length > 0 && (
                <button
                  type="button"
                  onClick={handleJumpFirstMatch}
                  className="inline-flex h-9 shrink-0 items-center gap-1 rounded-full border border-[#BAE6FD] bg-[#E0F2FE] px-3 text-[11.5px] font-bold text-[#0C4A6E] hover:bg-[#BAE6FD]"
                >
                  <span className="tabular-nums">{filteredTranscript.length} hasil</span>
                  <ChevronDown className="h-3 w-3" />
                </button>
              )}
            </div>

            {meeting.transcript.length === 0 ? (
              <div className="rounded-2xl border border-dashed border-[#DFDFE8] py-12 text-center text-[13px] text-[#7A7A86]">
                Transkrip belum tersedia. Unggah file rekaman rapat untuk menghasilkan transkrip otomatis.
              </div>
            ) : filteredTranscript.length === 0 ? (
              <div className="py-12 text-center text-[13px] text-[#7A7A86]">
                Kata kunci &ldquo;{transcriptQuery}&rdquo; tidak ditemukan di transkrip.
              </div>
            ) : (
              <div className="space-y-2">
                {filteredTranscript.map((seg) => {
                  const isActive =
                    seg.id === activeSegmentId ||
                    (!activeSegmentId &&
                      currentTimeSec >= seg.startSec &&
                      currentTimeSec < seg.endSec);

                  return (
                    <button
                      key={seg.id}
                      ref={(el) => {
                        segmentRefs.current[seg.id] = el;
                      }}
                      type="button"
                      onClick={() => onSeek(seg.startSec)}
                      className={`w-full rounded-2xl border px-3.5 py-3 text-left transition-all duration-150 ${
                        isActive
                          ? 'bg-blue-flow border-[#BAE6FD]/35 text-white shadow-md shadow-[#1D4ED8]/25'
                          : 'border-[#ECECF2] bg-[#F8F8FB] text-[#111114] hover:border-[#D4D4E0] hover:bg-white'
                      }`}
                    >
                      <div className="flex items-center gap-2">
                        <span
                          className={`flex h-6 w-6 shrink-0 items-center justify-center rounded-full text-[10px] font-bold ${
                            isActive
                              ? 'bg-[#E0F2FE] text-[#0B2459]'
                              : getSpeakerTone(seg.speaker)
                          }`}
                          aria-hidden="true"
                        >
                          {getSpeakerInitials(seg.speaker)}
                        </span>
                        <span
                          className={`truncate text-[12.5px] font-bold ${
                            isActive ? 'text-white' : 'text-[#111114]'
                          }`}
                        >
                          <HighlightText text={seg.speaker} query={transcriptQuery} />
                        </span>
                        <span
                          className={`ml-auto shrink-0 rounded-full px-2 py-0.5 font-mono text-[10.5px] font-bold tabular-nums ${
                            isActive
                              ? 'bg-white text-[#1D4ED8]'
                              : 'bg-white text-[#1D4ED8] border border-[#E7E7EE]'
                          }`}
                        >
                          [{formatTimestamp(seg.startSec)}]
                        </span>
                      </div>
                      <p
                        className={`mt-1.5 pl-8 text-[13px] leading-relaxed ${
                          isActive ? 'text-[#EFF6FF]' : 'text-[#3F3F46]'
                        }`}
                      >
                        <HighlightText text={seg.text} query={transcriptQuery} />
                      </p>
                    </button>
                  );
                })}
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  );
}