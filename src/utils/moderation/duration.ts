/** Longest timeout Discord allows: 28 days. */
export const MAX_TIMEOUT_MS = 28 * 24 * 60 * 60 * 1000;

const UNIT_MS: Record<string, number> = {
  s: 1000,
  m: 60 * 1000,
  h: 60 * 60 * 1000,
  d: 24 * 60 * 60 * 1000,
  w: 7 * 24 * 60 * 60 * 1000,
};

/** Unit aliases accepted on input, mapped to the single-letter unit. */
const UNIT_ALIASES: Record<string, string> = {
  s: 's', sec: 's', secs: 's', second: 's', seconds: 's',
  m: 'm', min: 'm', mins: 'm', minute: 'm', minutes: 'm',
  h: 'h', hr: 'h', hrs: 'h', hour: 'h', hours: 'h',
  d: 'd', day: 'd', days: 'd',
  w: 'w', wk: 'w', wks: 'w', week: 'w', weeks: 'w',
};

/**
 * Parse a duration like `10m`, `1h`, `1d`, `1h30m` or `2 days` into
 * milliseconds. Returns null for anything unparseable or zero. A unit is
 * required (modmail and /close rely on that); /timeout also accepts a bare
 * number as minutes (see parseTimeoutDuration). Callers enforce their own
 * maximum (see MAX_TIMEOUT_MS).
 */
export function parseDuration(input: string): number | null {
  const total = sumDuration(input.trim().toLowerCase());
  return total !== null && total > 0 ? total : null;
}

/** Sum a duration text into milliseconds, zero included; null if unparseable. */
function sumDuration(text: string): number | null {
  if (!text) return null;
  const pattern = /(\d+)\s*([a-z]+)/g;
  let total = 0;
  let consumed = '';
  for (const match of text.matchAll(pattern)) {
    const unit = UNIT_ALIASES[match[2]];
    if (!unit) return null;
    total += Number(match[1]) * UNIT_MS[unit];
    consumed += match[0];
  }
  // Reject leftovers such as "10" (no unit) or "1h foo".
  if (consumed.replace(/\s+/g, '') !== text.replace(/\s+/g, '')) return null;
  return Number.isSafeInteger(total) ? total : null;
}

/** Format milliseconds as a compact human duration, e.g. `1d 2h`, `10m`. */
export function formatDuration(ms: number): string {
  const parts: string[] = [];
  let rest = Math.max(0, Math.round(ms / 1000)) * 1000;
  for (const unit of ['w', 'd', 'h', 'm', 's']) {
    const size = UNIT_MS[unit];
    const count = Math.floor(rest / size);
    if (count > 0) {
      parts.push(`${count}${unit}`);
      rest -= count * size;
    }
  }
  return parts.length > 0 ? parts.join(' ') : '0s';
}

/** Suggested values offered by /timeout's duration autocomplete. */
export const DURATION_SUGGESTIONS: readonly { name: string; value: string }[] = [
  { name: '60 seconds', value: '60s' },
  { name: '5 minutes', value: '5m' },
  { name: '10 minutes', value: '10m' },
  { name: '1 hour', value: '1h' },
  { name: '6 hours', value: '6h' },
  { name: '1 day', value: '1d' },
  { name: '3 days', value: '3d' },
  { name: '1 week', value: '1w' },
  { name: '28 days (maximum)', value: '28d' },
];

/**
 * Parse a timeout duration and check it against Discord's limit. With
 * `bareMinutes`, a plain number is minutes (`/timeout user 10`, as with
 * YAGPDB); stored settings keep requiring a unit. Returns the milliseconds,
 * or a message to show the moderator.
 */
export function parseTimeoutDuration(
  input: string,
  { bareMinutes = false }: { bareMinutes?: boolean } = {}
): { ms: number } | { error: string } {
  const text = input.trim().toLowerCase();
  const ms =
    bareMinutes && /^\d{1,9}$/.test(text) ? Number(text) * UNIT_MS.m : sumDuration(text);
  if (ms === null)
    return {
      error: `"${input.slice(0, 40)}" isn't a duration I understand. Use something like 10m, 1h, 1d or 1h30m${bareMinutes ? ' (a plain number means minutes)' : ''}.`,
    };
  if (ms === 0) return { error: 'The duration has to be longer than 0.' };
  if (ms > MAX_TIMEOUT_MS)
    return { error: `Timeouts can last at most 28 days (you asked for ${formatDuration(ms)}).` };
  return { ms };
}

/** Longest temporary ban: a year. Longer than that, ban permanently. */
export const MAX_TEMP_BAN_MS = 365 * UNIT_MS.d;

/**
 * Parse a temporary-ban duration (same syntax as /timeout, up to 365 days).
 * A unit is required: a bare "7" is far more likely to mean days than
 * minutes, so it is refused rather than guessed.
 */
export function parseBanDuration(input: string): { ms: number } | { error: string } {
  const text = input.trim().toLowerCase();
  if (/^\d+$/.test(text))
    return { error: `Add a unit to the ban duration, e.g. ${text}d for ${text} days.` };
  const ms = sumDuration(text);
  if (ms === null)
    return {
      error: `"${input.slice(0, 40)}" isn't a duration I understand. Use something like 12h, 7d or 2w.`,
    };
  if (ms === 0) return { error: 'The duration has to be longer than 0.' };
  if (ms > MAX_TEMP_BAN_MS)
    return {
      error: `Temporary bans can last at most 365 days (you asked for ${formatDuration(ms)}). Leave the duration out for a permanent ban.`,
    };
  return { ms };
}
