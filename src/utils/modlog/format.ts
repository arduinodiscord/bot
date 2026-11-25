/** Shorten text to at most `max` characters, marking the cut with an ellipsis. */
export function truncate(text: string, max: number): string {
  if (max <= 0) return '';
  if (text.length <= max) return text;
  return text.slice(0, Math.max(0, max - 1)) + '…';
}

/**
 * Join lines up to `max` characters, ending with "…and N more" when some do
 * not fit, so a long list never pushes an embed past Discord's limits.
 */
export function joinLinesWithin(lines: string[], max: number): string {
  const all = lines.join('\n');
  if (all.length <= max) return all;

  const out: string[] = [];
  let length = 0;
  for (let i = 0; i < lines.length; i++) {
    const extra = (out.length > 0 ? 1 : 0) + lines[i].length;
    const marker = `\n…and ${lines.length - i - 1} more`;
    if (length + extra + marker.length > max) break;
    out.push(lines[i]);
    length += extra;
  }
  const more = `…and ${lines.length - out.length} more`;
  return out.length > 0 ? `${out.join('\n')}\n${more}` : truncate(more, max);
}

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;

/** Compact human age, e.g. "3d", "5h", "12m", "<1m". */
export function formatAge(ms: number): string {
  if (ms < MINUTE) return '<1m';
  if (ms < HOUR) return `${Math.floor(ms / MINUTE)}m`;
  if (ms < DAY) return `${Math.floor(ms / HOUR)}h`;
  if (ms < 365 * DAY) return `${Math.floor(ms / DAY)}d`;
  return `${Math.floor(ms / (365 * DAY))}y`;
}
