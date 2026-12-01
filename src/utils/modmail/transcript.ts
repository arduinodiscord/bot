import type { MessageRecord, TicketRecord } from './types';

/** `2026-11-25 03:04:05 UTC`: fixed, timezone-free and sortable. */
export function formatTimestamp(date: Date): string {
  return date.toISOString().replace('T', ' ').replace(/\.\d{3}Z$/, ' UTC');
}

const LABEL: Record<MessageRecord['direction'], string> = {
  user: 'USER',
  staff: 'STAFF',
  note: 'NOTE',
  system: 'SYSTEM',
};

/**
 * Every character a text viewer may treat as a line break. A member could
 * otherwise put one in a DM and have the next text read like a new,
 * unindented transcript entry (a forged staff line, for example).
 */
const LINE_BREAKS = /\r\n|[\r\n\u000b\u000c\u0085\u2028\u2029]/g;

/** Split text into lines on any line break. */
export const splitLines = (text: string): string[] => text.split(LINE_BREAKS);

/** Text that must stay on one line (names, reasons in the header). */
export const oneLine = (text: string): string => text.replace(LINE_BREAKS, ' ');

/** The system entry recorded when the member edits a relayed DM. */
export function editRecordText(sentAt: Date, before: string, after: string): string {
  return [
    `The user edited their message from ${formatTimestamp(sentAt)}.`,
    'Before:',
    before.trim() ? before : '(no text)',
    'After:',
    after.trim() ? after : '(no text)',
  ].join('\n');
}

/** How one entry's author reads in the transcript. */
function authorLabel(message: MessageRecord): string {
  if (message.direction === 'system') return '';
  const name = oneLine(message.authorName ?? 'unknown');
  const who = `${name} (${message.authorId})`;
  return message.direction === 'staff' && message.anonymous ? `${who} [anonymous]` : who;
}

/** Render one transcript entry; continuation lines are indented. */
export function formatTranscriptEntry(message: MessageRecord): string {
  const author = authorLabel(message);
  const head = `[${formatTimestamp(message.createdAt)}] ${LABEL[message.direction]}${author ? ' ' + author : ''}`;
  const edited = message.editedAt ? ` (edited ${formatTimestamp(message.editedAt)})` : '';
  const body = message.content.trim()
    ? splitLines(message.content).map((line) => '    ' + line)
    : [];
  const attachments = message.attachments.map(
    (a) => `    [attachment] ${oneLine(a.name)} (${a.size} bytes) ${oneLine(a.url)}`
  );
  return [head + edited + ':', ...body, ...attachments].join('\n');
}

/**
 * The plain-text transcript posted to the log channel on close. The header
 * summarises the ticket; entries follow oldest first.
 */
export function formatTranscript(
  ticket: TicketRecord,
  messages: readonly MessageRecord[],
  userName: string
): string {
  const sorted = [...messages].sort((a, b) => a.createdAt.getTime() - b.createdAt.getTime());
  const opener =
    ticket.openedBy === ticket.userId ? 'the user (DM)' : `staff ${ticket.openedBy} (/contact)`;
  const header = [
    'Modmail transcript',
    `Ticket:  ${ticket.id}`,
    `User:    ${oneLine(userName)} (${ticket.userId})`,
    `Opened:  ${formatTimestamp(ticket.openedAt)} by ${opener}`,
    ticket.closedAt
      ? `Closed:  ${formatTimestamp(ticket.closedAt)} by ${ticket.closedBy ?? 'unknown'}`
      : 'Closed:  (still open)',
    `Reason:  ${oneLine(ticket.closeReason || 'none given')}`,
    `Entries: ${sorted.length}`,
    '='.repeat(60),
  ];
  const body = sorted.map(formatTranscriptEntry);
  return [...header, '', body.join('\n\n'), ''].join('\n');
}

/** Counts per direction, for the close summary embed. */
export function countByDirection(
  messages: readonly Pick<MessageRecord, 'direction'>[]
): Record<MessageRecord['direction'], number> {
  const counts = { user: 0, staff: 0, note: 0, system: 0 };
  for (const m of messages) counts[m.direction]++;
  return counts;
}

/** File name for a transcript attachment, safe for any username. */
export function transcriptFileName(ticket: Pick<TicketRecord, 'id' | 'userId'>): string {
  return `modmail-${ticket.userId}-${ticket.id.slice(0, 8)}.txt`;
}
