import { useEffect, useRef, useState } from 'react';
import { AlertCircle, Loader2, MessageSquare, RotateCcw, Send } from 'lucide-react';
import { askMeetingQuestion, QaMessage } from '../services/desktopBridge';

interface MeetingQaCardProps {
  meetingId: string;
  groqModel?: string;
  aiProvider?: 'groq' | 'local';
  localModelId?: string;
  onSeek: (targetSec: number) => void;
}

const QUICK_QUESTIONS = [
  'Apa keputusan utama rapat ini?',
  'Buatkan draf pesan follow-up WhatsApp',
  'Tugas apa saja yang perlu segera dikerjakan?',
] as const;

const TIMESTAMP_PATTERN = /\[(\d{2}):(\d{2}):(\d{2})\]/g;

function parseTimestampSeconds(hh: string, mm: string, ss: string): number {
  return Number(hh) * 3600 + Number(mm) * 60 + Number(ss);
}

function AnswerWithTimestamps({
  text,
  onSeek,
}: {
  text: string;
  onSeek: (sec: number) => void;
}) {
  const parts: React.ReactNode[] = [];
  let lastIndex = 0;
  TIMESTAMP_PATTERN.lastIndex = 0;

  let match: RegExpExecArray | null;
  while ((match = TIMESTAMP_PATTERN.exec(text)) !== null) {
    if (match.index > lastIndex) {
      parts.push(
        <span key={`txt-${lastIndex}`}>{text.slice(lastIndex, match.index)}</span>
      );
    }
    const label = match[0];
    const sec = parseTimestampSeconds(match[1], match[2], match[3]);
    parts.push(
      <button
        key={`ts-${match.index}`}
        type="button"
        onClick={() => onSeek(sec)}
        title={`Lompat ke detik ${label}`}
        className="mx-0.5 inline-flex items-center rounded-full border border-[#BFDBFE] bg-[#EFF6FF] px-1.5 py-0.5 font-mono text-[10.5px] font-bold leading-none tabular-nums text-[#1D4ED8] transition-colors hover:border-[#2563EB] hover:bg-[#2563EB] hover:text-white"
      >
        {label}
      </button>
    );
    lastIndex = match.index + label.length;
  }

  if (lastIndex < text.length) {
    parts.push(<span key={`txt-${lastIndex}`}>{text.slice(lastIndex)}</span>);
  }

  return <p className="whitespace-pre-wrap text-[12.5px] leading-relaxed">{parts}</p>;
}

export function MeetingQaCard({
  meetingId,
  groqModel,
  aiProvider = 'groq',
  localModelId,
  onSeek,
}: MeetingQaCardProps) {
  const isLocal = aiProvider === 'local';
  const [messages, setMessages] = useState<QaMessage[]>([]);
  const [input, setInput] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const scrollEndRef = useRef<HTMLDivElement | null>(null);

  // Reset isi percakapan otomatis saat pengguna memilih rapat lain
  useEffect(() => {
    setMessages([]);
    setInput('');
    setLoading(false);
    setError(null);
  }, [meetingId]);

  useEffect(() => {
    if (messages.length > 0 || loading) {
      scrollEndRef.current?.scrollIntoView({ behavior: 'smooth', block: 'end' });
    }
  }, [messages, loading]);

  const sendQuestion = async (rawQuestion: string) => {
    const question = rawQuestion.trim();
    if (!question || loading) return;

    const historySnapshot = messages;
    const nextUserMsg: QaMessage = { role: 'user', content: question };

    setMessages((prev) => [...prev, nextUserMsg]);
    setInput('');
    setError(null);
    setLoading(true);

    try {
      const answer = await askMeetingQuestion(
        meetingId,
        question,
        historySnapshot,
        groqModel,
        aiProvider,
        localModelId
      );
      setMessages((prev) => [...prev, { role: 'assistant', content: answer }]);
    } catch (err) {
      setError(
        err instanceof Error
          ? err.message
          : 'Gagal mendapatkan jawaban dari Groq API.'
      );
    } finally {
      setLoading(false);
    }
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    void sendQuestion(input);
  };

  const handleReset = () => {
    if (loading) return;
    setMessages([]);
    setError(null);
    setInput('');
  };

  return (
    <div className="card-bento flex flex-col gap-3 rounded-[22px] p-4">
      {/* Header ringkas */}
      <div className="flex items-center justify-between gap-2">
        <div className="flex min-w-0 items-center gap-2.5">
          <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-xl bg-[#EFF6FF] text-[#2563EB]">
            <MessageSquare className="h-4 w-4" aria-hidden="true" />
          </div>
          <div className="min-w-0">
            <h2 className="truncate text-[13.5px] font-bold tracking-tight text-[#111114]">
              Tanya tentang Rapat Ini
            </h2>
            <p className="truncate text-[11px] text-[#6A6A76]">
              {isLocal
                ? 'Dijawab AI Lokal berdasarkan transkrip & ringkasan rapat aktif'
                : 'Dijawab Groq berdasarkan transkrip & ringkasan rapat aktif'}
            </p>
          </div>
        </div>

        {messages.length > 0 && (
          <button
            type="button"
            disabled={loading}
            onClick={handleReset}
            className="inline-flex h-7 shrink-0 items-center gap-1 rounded-full border border-[#E2E2EA] bg-[#F7F7FA] px-2.5 text-[11px] font-semibold text-[#52525E] transition-colors hover:border-[#D0D0DC] hover:bg-white hover:text-[#111114] disabled:opacity-50"
          >
            <RotateCcw className="h-3 w-3" aria-hidden="true" />
            <span>Reset</span>
          </button>
        )}
      </div>

      {/* Area percakapan atau chip pertanyaan cepat */}
      {messages.length === 0 ? (
        <div className="flex flex-wrap gap-1.5">
          {QUICK_QUESTIONS.map((q) => (
            <button
              key={q}
              type="button"
              disabled={loading}
              onClick={() => void sendQuestion(q)}
              className="rounded-full border border-[#E2E2EA] bg-[#F6F6F9] px-3 py-1.5 text-left text-[11.5px] font-medium text-[#2B2B33] transition-colors hover:border-[#2563EB]/45 hover:bg-[#EFF6FF] hover:text-[#1D4ED8] disabled:opacity-50"
            >
              {q}
            </button>
          ))}
        </div>
      ) : (
        <div className="desk-scroll max-h-[240px] space-y-2.5 overflow-y-auto pr-1">
          {messages.map((msg, idx) => {
            const isUser = msg.role === 'user';
            return (
              <div
                key={idx}
                className={`flex ${isUser ? 'justify-end' : 'justify-start'}`}
              >
                <div
                  className={`max-w-[90%] rounded-2xl px-3.5 py-2.5 ${
                    isUser
                      ? 'bg-blue-flow rounded-br-sm text-white shadow-xs'
                      : 'rounded-bl-sm border border-[#E7E7EE] bg-[#F6F6F9] text-[#111114]'
                  }`}
                >
                  {isUser ? (
                    <p className="text-[12.5px] leading-relaxed font-medium">
                      {msg.content}
                    </p>
                  ) : (
                    <AnswerWithTimestamps text={msg.content} onSeek={onSeek} />
                  )}
                </div>
              </div>
            );
          })}

          {loading && (
            <div className="flex justify-start">
              <div className="inline-flex items-center gap-2 rounded-2xl rounded-bl-sm border border-[#E7E7EE] bg-[#F6F6F9] px-3.5 py-2 text-[12px] font-medium text-[#52525E]">
                <Loader2 className="h-3.5 w-3.5 animate-spin text-[#2563EB]" />
                <span>Menyusun jawaban dari transkrip...</span>
              </div>
            </div>
          )}
          <div ref={scrollEndRef} />
        </div>
      )}

      {/* Pesan error jika gagal */}
      {error && (
        <div className="flex items-start gap-2 rounded-xl border border-rose-200 bg-rose-50 px-3 py-2 text-[11.5px] font-medium text-rose-800">
          <AlertCircle className="mt-0.5 h-3.5 w-3.5 shrink-0 text-rose-600" />
          <span className="min-w-0 flex-1 leading-snug">{error}</span>
        </div>
      )}

      {/* Input teks satu baris + tombol kirim */}
      <form onSubmit={handleSubmit} className="flex items-center gap-2">
        <input
          type="text"
          value={input}
          disabled={loading}
          onChange={(e) => setInput(e.target.value)}
          placeholder="Tulis pertanyaan tentang isi rapat..."
          aria-label="Pertanyaan tentang rapat ini"
          className="h-9.5 min-w-0 flex-1 rounded-full border border-[#E7E7EE] bg-[#F6F6F9] px-3.5 text-[12.5px] text-[#111114] placeholder:text-[#8A8A96] outline-none transition-colors focus:border-[#2563EB] focus:bg-white disabled:opacity-60"
        />
        <button
          type="submit"
          disabled={loading || !input.trim()}
          aria-label="Kirim pertanyaan"
          title="Kirim pertanyaan"
          className="bg-blue-flow flex h-9.5 w-9.5 shrink-0 items-center justify-center rounded-full text-white shadow-sm shadow-[#1D4ED8]/25 transition-all hover:opacity-95 active:scale-[0.96] disabled:cursor-not-allowed disabled:opacity-45"
        >
          {loading ? (
            <Loader2 className="h-4 w-4 animate-spin" />
          ) : (
            <Send className="h-4 w-4" />
          )}
        </button>
      </form>
    </div>
  );
}
