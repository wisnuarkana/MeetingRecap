import {
  ChevronLeft,
  ChevronRight,
  HelpCircle,
  Plus,
  Search,
  Settings,
  Trash2,
  Video,
  X,
} from 'lucide-react';
import { Meeting, MeetingStatus } from '../types/meeting';
import { formatDurationCompact, formatIndonesianShortDate } from '../utils/formatters';

interface SidebarProps {
  meetings: Meeting[];
  selectedMeetingId: string | null;
  searchQuery: string;
  collapsed: boolean;
  onSelectMeeting: (id: string) => void;
  onSearchChange: (q: string) => void;
  onToggleCollapse: () => void;
  onOpenNewRecording: () => void;
  onOpenTutorial: () => void;
  onOpenSettings: () => void;
  onOpenWelcome: () => void;
  onDeleteMeeting: (id: string) => void;
}

const STATUS_META: Record<MeetingStatus, { label: string; className: string }> = {
  selesai: { label: 'Selesai', className: 'text-[#0B2459] bg-[#E0F2FE] border-[#BAE6FD]' },
  done: { label: 'Selesai', className: 'text-[#0B2459] bg-[#E0F2FE] border-[#BAE6FD]' },
  memproses: { label: 'Memproses', className: 'text-[#1D4ED8] bg-[#EFF6FF] border-[#BFDBFE]' },
  processing: { label: 'Memproses', className: 'text-[#1D4ED8] bg-[#EFF6FF] border-[#BFDBFE]' },
  merekam: { label: 'Merekam', className: 'text-white bg-rose-600 border-rose-600' },
  menunggu_media: { label: 'Siap Unggah', className: 'text-[#3F3F46] bg-[#F1F1F5] border-[#E4E4EC]' },
  gagal: { label: 'Gagal', className: 'text-rose-700 bg-rose-50 border-rose-200' },
};

export function Sidebar({
  meetings,
  selectedMeetingId,
  searchQuery,
  collapsed,
  onSelectMeeting,
  onSearchChange,
  onToggleCollapse,
  onOpenNewRecording,
  onOpenTutorial,
  onOpenSettings,
  onOpenWelcome,
  onDeleteMeeting,
}: SidebarProps) {
  return (
    <aside
      className={`card-bento flex h-full shrink-0 flex-col rounded-[24px] transition-[width] duration-200 ease-out ${
        collapsed ? 'w-[72px]' : 'w-[288px]'
      }`}
    >
      {/* Header merek bergaya desktop */}
      <div className="flex h-16 items-center justify-between px-4">
        {!collapsed && (
          <button
            type="button"
            onClick={onOpenWelcome}
            title="Kembali ke tampilan awal & konfigurasi"
            className="flex min-w-0 items-center gap-2.5 rounded-xl py-1 pr-2 text-left transition-colors hover:bg-[#F5F5F8]"
          >
            <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-xl bg-[#2563EB] text-white shadow-sm shadow-[#2563EB]/30">
              <Video className="h-4 w-4" />
            </div>
            <span className="truncate text-[16px] font-bold tracking-tight text-[#111114]">
              MeetingRecap
            </span>
          </button>
        )}
        <button
          type="button"
          onClick={onToggleCollapse}
          title={collapsed ? 'Perluas sidebar' : 'Ciutkan sidebar'}
          aria-label={collapsed ? 'Perluas sidebar' : 'Ciutkan sidebar'}
          className={`flex h-8 w-8 items-center justify-center rounded-full border border-[#E7E7EE] bg-[#F7F7FA] text-[#52525E] transition-colors hover:bg-[#1D4ED8] hover:border-[#1D4ED8] hover:text-white ${
            collapsed ? 'mx-auto' : ''
          }`}
        >
          {collapsed ? <ChevronRight className="h-4 w-4" /> : <ChevronLeft className="h-4 w-4" />}
        </button>
      </div>

      {/* Tombol utama rekam */}
      <div className="px-3.5 pb-3">
        {collapsed ? (
          <button
            type="button"
            onClick={onOpenNewRecording}
            title="Rekam Rapat Baru"
            aria-label="Rekam Rapat Baru"
            className="bg-blue-flow mx-auto flex h-11 w-11 items-center justify-center rounded-full text-white shadow-md shadow-[#1D4ED8]/30 transition-all duration-150 hover:opacity-95 active:scale-[0.98]"
          >
            <Plus className="h-4 w-4" />
          </button>
        ) : (
          <button
            type="button"
            onClick={onOpenNewRecording}
            className="bg-blue-flow flex h-11 w-full items-center justify-center gap-2 rounded-full px-4 text-[13.5px] font-semibold text-white shadow-md shadow-[#1D4ED8]/30 transition-all duration-150 hover:opacity-95 active:scale-[0.98] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#2563EB]"
          >
            <Plus className="h-4 w-4 shrink-0" />
            <span className="whitespace-nowrap">Rekam Rapat Baru</span>
          </button>
        )}
      </div>

      {/* Kotak pencarian riwayat */}
      {!collapsed && (
        <div className="px-3.5 pt-1 pb-2.5">
          <div className="relative">
            <Search className="pointer-events-none absolute top-1/2 left-3.5 h-3.5 w-3.5 -translate-y-1/2 text-[#7A7A86]" />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => onSearchChange(e.target.value)}
              placeholder="Cari riwayat rapat..."
              aria-label="Cari riwayat rapat"
              className="h-9 w-full rounded-full border border-[#E7E7EE] bg-[#F6F6F9] pr-8 pl-9 text-[12.5px] text-[#111114] placeholder:text-[#8A8A96] outline-none transition-colors focus:border-[#2563EB] focus:bg-white"
            />
            {searchQuery && (
              <button
                type="button"
                onClick={() => onSearchChange('')}
                aria-label="Hapus pencarian"
                className="absolute top-1/2 right-2.5 -translate-y-1/2 rounded-full p-0.5 text-[#7A7A86] hover:bg-[#E7E7EE] hover:text-[#111114]"
              >
                <X className="h-3 w-3" />
              </button>
            )}
          </div>
          <div className="mt-3.5 flex items-center justify-between px-1 text-[11.5px] font-semibold text-[#52525E]">
            <span>Riwayat Rapat</span>
            <span className="bg-blue-flow rounded-full px-2 py-0.5 text-[10.5px] font-bold tabular-nums text-white">
              {meetings.length}
            </span>
          </div>
        </div>
      )}

      {/* Daftar riwayat rapat */}
      <nav aria-label="Daftar riwayat rapat" className="desk-scroll flex-1 overflow-y-auto px-3 py-1">
        {collapsed ? (
          <div className="flex flex-col items-center gap-1.5 py-1">
            {meetings.map((meeting) => {
              const active = meeting.id === selectedMeetingId;
              return (
                <button
                  key={meeting.id}
                  type="button"
                  onClick={() => onSelectMeeting(meeting.id)}
                  title={meeting.title}
                  className={`flex h-10 w-10 items-center justify-center rounded-full text-[12px] font-bold transition-colors ${
                    active
                      ? 'bg-[#2563EB] text-white shadow-sm shadow-[#2563EB]/30'
                      : 'bg-[#F4F4F7] text-[#52525E] hover:bg-[#E7E7EE] hover:text-[#111114]'
                  }`}
                >
                  {meeting.title.slice(0, 2).toUpperCase()}
                </button>
              );
            })}
          </div>
        ) : meetings.length === 0 ? (
          <div className="px-3 py-8 text-center">
            <p className="text-[12.5px] font-semibold text-[#3F3F46]">Tidak ada rapat yang cocok</p>
            <p className="mt-1 text-[11.5px] text-[#7A7A86]">
              Coba ubah kata kunci pencarian atau rekam rapat baru.
            </p>
          </div>
        ) : (
          <ul className="space-y-1.5">
            {meetings.map((meeting) => {
              const active = meeting.id === selectedMeetingId;
              const statusMeta = STATUS_META[meeting.status] ?? STATUS_META.selesai;

              return (
                <li key={meeting.id} className="group relative">
                  <button
                    type="button"
                    onClick={() => onSelectMeeting(meeting.id)}
                    className={`w-full rounded-2xl border px-3.5 py-3 text-left transition-all duration-150 ${
                      active
                        ? 'bg-blue-flow border-[#BAE6FD]/35 text-white shadow-md shadow-[#1D4ED8]/25'
                        : 'border-[#ECECF2] bg-[#F8F8FB] text-[#111114] hover:border-[#D7D7E2] hover:bg-white'
                    }`}
                  >
                    <p
                      className={`line-clamp-2 pr-6 text-[13px] font-semibold leading-snug ${
                        active ? 'text-white' : 'text-[#111114]'
                      }`}
                    >
                      {meeting.title}
                    </p>
                    <div
                      className={`mt-2 flex items-center justify-between gap-2 text-[11px] ${
                        active ? 'text-[#DBEAFE]' : 'text-[#6A6A76]'
                      }`}
                    >
                      <span className="truncate tabular-nums">
                        {formatIndonesianShortDate(meeting.createdAt)} · {formatDurationCompact(meeting.durationSec)}
                      </span>
                      <span
                        className={`shrink-0 rounded-full border px-2 py-0.5 text-[10px] font-bold leading-none ${statusMeta.className}`}
                      >
                        {statusMeta.label}
                      </span>
                    </div>
                  </button>
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      onDeleteMeeting(meeting.id);
                    }}
                    title="Hapus rapat"
                    aria-label={`Hapus ${meeting.title}`}
                    className={`absolute top-2.5 right-2.5 rounded-full p-1 opacity-0 transition-all focus-visible:opacity-100 group-hover:opacity-100 ${
                      active
                        ? 'text-[#A1A1B0] hover:bg-white/15 hover:text-white'
                        : 'text-[#8A8A96] hover:bg-rose-50 hover:text-rose-600'
                    }`}
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                  </button>
                </li>
              );
            })}
          </ul>
        )}
      </nav>

      {/* Tombol panduan & pengaturan di bagian bawah */}
      <div className="space-y-1 border-t border-[#ECECF2] p-3">
        <button
          type="button"
          onClick={onOpenTutorial}
          title="Panduan"
          className={`flex h-9 w-full items-center gap-2.5 rounded-full px-3 text-[13px] font-medium text-[#3F3F46] transition-colors hover:bg-[#F3F3F7] hover:text-[#111114] ${
            collapsed ? 'justify-center px-0' : ''
          }`}
        >
          <HelpCircle className="h-4 w-4 shrink-0 text-[#2563EB]" />
          {!collapsed && <span className="whitespace-nowrap">Panduan</span>}
        </button>

        <button
          type="button"
          onClick={onOpenSettings}
          title="Pengaturan"
          className={`flex h-9 w-full items-center gap-2.5 rounded-full px-3 text-[13px] font-medium text-[#3F3F46] transition-colors hover:bg-[#F3F3F7] hover:text-[#111114] ${
            collapsed ? 'justify-center px-0' : ''
          }`}
        >
          <Settings className="h-4 w-4 shrink-0 text-[#52525E]" />
          {!collapsed && <span className="whitespace-nowrap">Pengaturan</span>}
        </button>
      </div>
    </aside>
  );
}