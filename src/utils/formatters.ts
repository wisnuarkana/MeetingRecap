import { ExportFormat, Meeting } from '../types/meeting';

export function formatTimestamp(seconds: number): string {
  const safe = Math.max(0, Math.floor(Number.isFinite(seconds) ? seconds : 0));
  const hh = Math.floor(safe / 3600);
  const mm = Math.floor((safe % 3600) / 60);
  const ss = safe % 60;
  return `${String(hh).padStart(2, '0')}:${String(mm).padStart(2, '0')}:${String(ss).padStart(2, '0')}`;
}

export function formatDurationCompact(seconds: number): string {
  const safe = Math.max(0, Math.floor(Number.isFinite(seconds) ? seconds : 0));
  const hh = Math.floor(safe / 3600);
  const mm = Math.floor((safe % 3600) / 60);
  const ss = safe % 60;
  if (hh > 0) return `${hh}j ${mm}m`;
  if (mm > 0) return `${mm}m ${ss}d`;
  return `${ss}d`;
}

export function formatIndonesianDate(isoString: string): string {
  const date = new Date(isoString);
  if (Number.isNaN(date.getTime())) return isoString;
  return new Intl.DateTimeFormat('id-ID', {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  }).format(date);
}

export function formatIndonesianShortDate(isoString: string): string {
  const date = new Date(isoString);
  if (Number.isNaN(date.getTime())) return isoString;
  return new Intl.DateTimeFormat('id-ID', {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
  }).format(date);
}

export function formatSrtTime(seconds: number): string {
  const safe = Math.max(0, Number.isFinite(seconds) ? seconds : 0);
  const whole = Math.floor(safe);
  const ms = Math.floor((safe - whole) * 1000);
  const hh = Math.floor(whole / 3600);
  const mm = Math.floor((whole % 3600) / 60);
  const ss = whole % 60;
  return `${String(hh).padStart(2, '0')}:${String(mm).padStart(2, '0')}:${String(ss).padStart(2, '0')},${String(ms).padStart(3, '0')}`;
}

export function formatFileSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

export function sanitizeFileName(title: string): string {
  return (
    title
      .trim()
      .toLowerCase()
      .replace(/[^a-z0-9\s-_]/g, '')
      .replace(/\s+/g, '-')
      .slice(0, 60) || 'rapat'
  );
}

function escapeHtml(text: string): string {
  return String(text)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

export function buildMeetingExport(meeting: Meeting, format: ExportFormat): {
  content: string;
  extension: string;
  mimeType: string;
  plainFallback?: string;
} {
  if (format === 'doc') {
    const keyPointsHtml =
      meeting.keyPoints.length > 0
        ? meeting.keyPoints
            .map(
              (kp) => `
              <tr>
                <td style="width:16%;padding:6pt 6pt;border-bottom:1px solid #cbd5e1;vertical-align:top;font-family:'Times New Roman',Times,serif;font-size:10pt;color:#1d4ed8;word-wrap:break-word;">[${formatTimestamp(kp.timestampSec)}]</td>
                <td style="width:84%;padding:6pt 6pt;border-bottom:1px solid #cbd5e1;vertical-align:top;font-family:'Times New Roman',Times,serif;word-wrap:break-word;">
                  <div style="font-weight:bold;color:#0f172a;font-size:11pt;margin-bottom:2pt;font-family:'Times New Roman',Times,serif;">${escapeHtml(kp.title)}</div>
                  <div style="color:#334155;font-size:10.5pt;font-family:'Times New Roman',Times,serif;">${escapeHtml(kp.description)}</div>
                </td>
              </tr>`
            )
            .join('')
        : `<tr><td colspan="2" style="padding:8pt;color:#64748b;font-style:italic;font-family:'Times New Roman',Times,serif;">Belum ada poin diskusi.</td></tr>`;

    const actionItemsHtml =
      meeting.actionItems.length > 0
        ? meeting.actionItems
            .map(
              (item, index) => `
              <tr>
                <td style="width:6%;padding:5pt 4pt;border:1px solid #94a3b8;text-align:center;vertical-align:top;font-family:'Times New Roman',Times,serif;font-size:10pt;color:#334155;word-wrap:break-word;">${index + 1}</td>
                <td style="width:8%;padding:5pt 4pt;border:1px solid #94a3b8;text-align:center;vertical-align:top;font-size:12pt;line-height:1.1;color:${item.completed ? '#15803d' : '#475569'};">
                  <span style="font-family:'Segoe UI Symbol','DejaVu Sans','Times New Roman',serif;">${item.completed ? '&#9745;' : '&#9744;'}</span>
                </td>
                <td style="width:40%;padding:5pt 6pt;border:1px solid #94a3b8;vertical-align:top;font-family:'Times New Roman',Times,serif;font-size:10pt;color:${item.completed ? '#64748b' : '#0f172a'};word-wrap:break-word;overflow-wrap:break-word;">${item.completed ? `<s>${escapeHtml(item.text)}</s>` : escapeHtml(item.text)}</td>
                <td style="width:19%;padding:5pt 6pt;border:1px solid #94a3b8;vertical-align:top;font-family:'Times New Roman',Times,serif;font-size:10pt;color:#1e293b;word-wrap:break-word;overflow-wrap:break-word;">${escapeHtml(item.assignee)}</td>
                <td style="width:14%;padding:5pt 5pt;border:1px solid #94a3b8;vertical-align:top;font-family:'Times New Roman',Times,serif;font-size:9.5pt;color:#1e293b;word-wrap:break-word;overflow-wrap:break-word;">${escapeHtml(item.deadline)}</td>
                <td style="width:13%;padding:5pt 4pt;border:1px solid #94a3b8;text-align:center;vertical-align:top;font-family:'Times New Roman',Times,serif;font-size:9.5pt;color:#1d4ed8;word-wrap:break-word;">[${formatTimestamp(item.timestampSec)}]</td>
              </tr>`
            )
            .join('')
        : `<tr><td colspan="6" style="padding:8pt;border:1px solid #94a3b8;color:#64748b;font-style:italic;font-family:'Times New Roman',Times,serif;">Belum ada action items.</td></tr>`;

    const transcriptHtml =
      meeting.transcript.length > 0
        ? meeting.transcript
            .map(
              (seg) => `
              <p style="margin:0 0 7pt 0;font-family:'Times New Roman',Times,serif;font-size:10.5pt;line-height:1.45;color:#1e293b;">
                <span style="font-family:'Times New Roman',Times,serif;font-size:9.5pt;color:#1d4ed8;font-weight:bold;">[${formatTimestamp(seg.startSec)}]</span>
                <strong style="color:#0f172a;"> ${escapeHtml(seg.speaker)}:</strong>
                ${escapeHtml(seg.text)}
              </p>`
            )
            .join('')
        : `<p style="color:#64748b;font-style:italic;font-family:'Times New Roman',Times,serif;">Belum ada transkrip.</p>`;

    const htmlDoc = `\uFEFF<html xmlns:o="urn:schemas-microsoft-com:office:office" xmlns:w="urn:schemas-microsoft-com:office:word" xmlns="http://www.w3.org/TR/REC-html40">
<head>
  <meta charset="utf-8" />
  <title>${escapeHtml(meeting.title)}</title>
  <!--[if gte mso 9]><xml>
    <w:WordDocument>
      <w:View>Print</w:View>
      <w:Zoom>100</w:Zoom>
      <w:DoNotOptimizeForBrowser/>
    </w:WordDocument>
  </xml><![endif]-->
  <style>
    @page WordSection1 {
      size: 21cm 29.7cm;
      margin: 2cm 2cm 2cm 2cm;
      mso-page-orientation: portrait;
      mso-header-margin: 1cm;
      mso-footer-margin: 1cm;
    }
    div.WordSection1 {
      page: WordSection1;
    }
    body, p, div, li, h1, h2, h3, th, td, span, strong, em {
      font-family: "Times New Roman", Times, serif;
    }
    body {
      color: #0f172a;
      font-size: 11pt;
      line-height: 1.45;
      margin: 0;
    }
    h1 {
      font-size: 16pt;
      margin: 0 0 8pt 0;
      color: #0f172a;
    }
    h2 {
      font-size: 12.5pt;
      margin: 18pt 0 7pt 0;
      padding-bottom: 3pt;
      border-bottom: 1.5pt solid #1e293b;
      color: #0f172a;
    }
    table {
      border-collapse: collapse;
      width: 100%;
      max-width: 100%;
      table-layout: fixed;
      mso-table-lspace: 0pt;
      mso-table-rspace: 0pt;
    }
    th, td {
      word-wrap: break-word;
      overflow-wrap: break-word;
    }
  </style>
</head>
<body>
  <div class="WordSection1">
    <div style="font-size:9.5pt;color:#475569;letter-spacing:0.6pt;margin-bottom:4pt;font-family:'Times New Roman',Times,serif;">MEETINGRECAP — NOTULENSI RAPAT</div>
    <h1>${escapeHtml(meeting.title)}</h1>

    <table style="margin:8pt 0 16pt 0;background:#f8fafc;border:1px solid #cbd5e1;width:100%;table-layout:fixed;">
      <colgroup>
        <col style="width:20%;" />
        <col style="width:80%;" />
      </colgroup>
      <tr>
        <td style="width:20%;padding:5pt 8pt;font-size:10pt;color:#475569;font-family:'Times New Roman',Times,serif;"><strong>Tanggal</strong></td>
        <td style="width:80%;padding:5pt 8pt;font-size:10pt;color:#0f172a;font-family:'Times New Roman',Times,serif;word-wrap:break-word;">${escapeHtml(formatIndonesianDate(meeting.createdAt))}</td>
      </tr>
      <tr>
        <td style="width:20%;padding:5pt 8pt;font-size:10pt;color:#475569;font-family:'Times New Roman',Times,serif;"><strong>Durasi</strong></td>
        <td style="width:80%;padding:5pt 8pt;font-size:10pt;color:#0f172a;font-family:'Times New Roman',Times,serif;">${formatTimestamp(meeting.durationSec)}</td>
      </tr>
      ${
        meeting.participants && meeting.participants.length > 0
          ? `<tr>
              <td style="width:20%;padding:5pt 8pt;font-size:10pt;color:#475569;font-family:'Times New Roman',Times,serif;"><strong>Peserta</strong></td>
              <td style="width:80%;padding:5pt 8pt;font-size:10pt;color:#0f172a;font-family:'Times New Roman',Times,serif;word-wrap:break-word;">${escapeHtml(meeting.participants.join(', '))}</td>
            </tr>`
          : ''
      }
      <tr>
        <td style="width:20%;padding:5pt 8pt;font-size:10pt;color:#475569;font-family:'Times New Roman',Times,serif;"><strong>File Lokal</strong></td>
        <td style="width:80%;padding:5pt 8pt;font-size:9.5pt;color:#334155;font-family:'Times New Roman',Times,serif;word-wrap:break-word;overflow-wrap:break-word;">${escapeHtml(meeting.localPath)}</td>
      </tr>
    </table>

    <h2>Ringkasan Eksekutif</h2>
    <p style="margin:0;font-size:11pt;line-height:1.55;color:#1e293b;text-align:justify;font-family:'Times New Roman',Times,serif;">${
      meeting.executiveSummary ? escapeHtml(meeting.executiveSummary) : '<em>Belum ada ringkasan.</em>'
    }</p>

    <h2>Poin Diskusi Utama</h2>
    <table style="width:100%;table-layout:fixed;border-collapse:collapse;">
      <colgroup>
        <col style="width:16%;" />
        <col style="width:84%;" />
      </colgroup>
      <tbody>${keyPointsHtml}</tbody>
    </table>

    <h2>Action Items</h2>
    <table style="width:100%;max-width:100%;table-layout:fixed;border-collapse:collapse;">
      <colgroup>
        <col style="width:6%;" />
        <col style="width:8%;" />
        <col style="width:40%;" />
        <col style="width:19%;" />
        <col style="width:14%;" />
        <col style="width:13%;" />
      </colgroup>
      <thead>
        <tr style="background:#e2e8f0;">
          <th style="width:6%;padding:6pt 4pt;border:1px solid #94a3b8;font-size:10pt;color:#0f172a;text-align:center;font-family:'Times New Roman',Times,serif;">No</th>
          <th style="width:8%;padding:6pt 4pt;border:1px solid #94a3b8;font-size:10pt;color:#0f172a;text-align:center;font-family:'Segoe UI Symbol','DejaVu Sans','Times New Roman',serif;">&#10003;</th>
          <th style="width:40%;padding:6pt 6pt;border:1px solid #94a3b8;font-size:10pt;color:#0f172a;text-align:left;font-family:'Times New Roman',Times,serif;">Tugas / Action Item</th>
          <th style="width:19%;padding:6pt 6pt;border:1px solid #94a3b8;font-size:10pt;color:#0f172a;text-align:left;font-family:'Times New Roman',Times,serif;">PIC</th>
          <th style="width:14%;padding:6pt 5pt;border:1px solid #94a3b8;font-size:10pt;color:#0f172a;text-align:left;font-family:'Times New Roman',Times,serif;">Tenggat</th>
          <th style="width:13%;padding:6pt 4pt;border:1px solid #94a3b8;font-size:10pt;color:#0f172a;text-align:center;font-family:'Times New Roman',Times,serif;">Waktu</th>
        </tr>
      </thead>
      <tbody>${actionItemsHtml}</tbody>
    </table>

    <h2>Transkrip Lengkap</h2>
    ${transcriptHtml}
  </div>
</body>
</html>`;

    return {
      content: htmlDoc,
      extension: 'doc',
      mimeType: 'application/msword;charset=utf-8',
      plainFallback: buildMeetingExport(meeting, 'txt').content,
    };
  }

  if (format === 'srt') {
    const blocks = meeting.transcript.map((seg, idx) => {
      const start = formatSrtTime(seg.startSec);
      const end = formatSrtTime(Math.max(seg.endSec, seg.startSec + 1));
      return `${idx + 1}\n${start} --> ${end}\n${seg.speaker}: ${seg.text}`;
    });
    return {
      content: blocks.join('\n\n'),
      extension: 'srt',
      mimeType: 'text/plain;charset=utf-8',
    };
  }

  if (format === 'txt') {
    const lines: string[] = [
      meeting.title.toUpperCase(),
      `Tanggal : ${formatIndonesianDate(meeting.createdAt)}`,
      `Durasi  : ${formatTimestamp(meeting.durationSec)}`,
      `File    : ${meeting.localPath}`,
      '',
      'RINGKASAN EKSEKUTIF',
      meeting.executiveSummary || '(Belum ada ringkasan)',
      '',
      'POIN DISKUSI UTAMA',
      ...(meeting.keyPoints.length > 0
        ? meeting.keyPoints.map(
            (kp, i) => `${i + 1}. [${formatTimestamp(kp.timestampSec)}] ${kp.title}\n   ${kp.description}`
          )
        : ['(Belum ada poin diskusi)']),
      '',
      'ACTION ITEMS',
      ...(meeting.actionItems.length > 0
        ? meeting.actionItems.map(
            (item) =>
              `[${item.completed ? 'x' : ' '}] ${item.text} — PIC: ${item.assignee} | Tenggat: ${item.deadline} | [${formatTimestamp(item.timestampSec)}]`
          )
        : ['(Belum ada action items)']),
      '',
      'TRANSKRIP',
      ...(meeting.transcript.length > 0
        ? meeting.transcript.map((seg) => `[${formatTimestamp(seg.startSec)}] ${seg.speaker}: ${seg.text}`)
        : ['(Belum ada transkrip)']),
    ];
    return {
      content: lines.join('\n'),
      extension: 'txt',
      mimeType: 'text/plain;charset=utf-8',
    };
  }

  // Default: Markdown
  const md: string[] = [
    `# ${meeting.title}`,
    '',
    `- **Tanggal:** ${formatIndonesianDate(meeting.createdAt)}`,
    `- **Durasi:** ${formatTimestamp(meeting.durationSec)}`,
    `- **Lokasi Lokal:** \`${meeting.localPath}\``,
    '',
    '## Ringkasan Eksekutif',
    '',
    meeting.executiveSummary || '_Belum ada ringkasan._',
    '',
    '## Poin Diskusi Utama',
    '',
    ...(meeting.keyPoints.length > 0
      ? meeting.keyPoints.map(
          (kp) => `- **[${formatTimestamp(kp.timestampSec)}] ${kp.title}** — ${kp.description}`
        )
      : ['_Belum ada poin diskusi._']),
    '',
    '## Action Items',
    '',
    ...(meeting.actionItems.length > 0
      ? meeting.actionItems.map(
          (item) =>
            `- [${item.completed ? 'x' : ' '}] ${item.text} _(PIC: ${item.assignee} · Tenggat: ${item.deadline} · [${formatTimestamp(item.timestampSec)}])_`
        )
      : ['_Belum ada action items._']),
    '',
    '## Transkrip',
    '',
    ...(meeting.transcript.length > 0
      ? meeting.transcript.map((seg) => `**[${formatTimestamp(seg.startSec)}] ${seg.speaker}:** ${seg.text}`)
      : ['_Belum ada transkrip._']),
  ];
  return {
    content: md.join('\n'),
    extension: 'md',
    mimeType: 'text/markdown;charset=utf-8',
  };
}

export function downloadTextFile(content: string, fileName: string, mimeType: string): void {
  const blob = new Blob([content], { type: mimeType });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = fileName;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  window.setTimeout(() => URL.revokeObjectURL(url), 500);
}

export function buildLocalPath(baseFolder: string, dateIso: string, title: string, extension: string): string {
  const cleanBase = (baseFolder || 'C:\\Users\\Pengguna\\Videos\\MeetingRecap').replace(/[\\/]+$/, '');
  const d = new Date(dateIso);
  const datePart = Number.isNaN(d.getTime())
    ? '2026-12-23'
    : `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  const slug = sanitizeFileName(title);
  return `${cleanBase}\\${datePart}_${slug}.${extension}`;
}
