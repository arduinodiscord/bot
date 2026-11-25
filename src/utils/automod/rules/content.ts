/**
 * Content-shape checks for the low-severity text rules (mentions, caps,
 * emoji, newlines) and YAGPDB's "Soft Block". Pure and synchronous.
 */

/**
 * Remove fenced and inline code: code is judged by nobody's caps/newline
 * rules, and mentions inside code don't ping. Only COMPLETE fences count:
 * Discord renders an unclosed ``` as plain text, so its mentions still ping.
 */
export const stripCode = (text: string): string =>
  text.replace(/```[\s\S]*?```/g, ' ').replace(/`[^`\n]*`/g, ' ');

/**
 * Unique user and role mentions written in the message. Counted on the RAW
 * text on purpose: any mismatch between a local markdown parser and Discord's
 * (unclosed fences, nested backticks) would let pings through, while a false
 * positive here only costs a deleted message and a notice.
 */
export function countMentions(text: string): number {
  const ids = new Set<string>();
  for (const m of text.matchAll(/<@(!|&)?(\d{15,25})>/g)) ids.add(`${m[1] === '&' ? 'r' : 'u'}${m[2]}`);
  return ids.size;
}

/** Whether the message tries to ping @everyone or @here. */
export const mentionsEveryone = (text: string): boolean => /@(?:everyone|here)\b/.test(stripCode(text));

/**
 * Upper-case share of the letters in ordinary words. Code, links, mentions,
 * custom emoji and identifier-like tokens (LED_BUILTIN, digitalWrite(...),
 * ESP32) don't count: Arduino code pasted without a code block is full of
 * upper-case constants and must not read as shouting.
 */
export function capsStats(text: string): { letters: number; upper: number } {
  const cleaned = stripCode(text)
    .replace(/https?:\/\/\S+/g, ' ')
    .replace(/<a?:\w+:\d+>|<[@#][!&]?\d+>/g, ' ');
  let letters = 0;
  let upper = 0;
  for (const raw of cleaned.split(/\s+/)) {
    const word = raw.replace(/^[^\p{L}]+|[^\p{L}]+$/gu, '');
    if (!word || !/^[\p{L}']+$/u.test(word)) continue;
    for (const ch of word) {
      if (!/\p{L}/u.test(ch)) continue;
      letters++;
      if (ch !== ch.toLowerCase() && ch === ch.toUpperCase()) upper++;
    }
  }
  return { letters, upper };
}

export function isExcessiveCaps(text: string, minLetters: number, pct: number): boolean {
  const { letters, upper } = capsStats(text);
  return letters >= minLetters && (upper / letters) * 100 >= pct;
}

const segmenter = new Intl.Segmenter('en', { granularity: 'grapheme' });

/** Unicode emoji (one per grapheme, so flags and ZWJ families count once) plus custom emoji. */
export function countEmoji(text: string): number {
  let count = 0;
  const withoutCustom = text.replace(/<a?:\w+:\d+>/g, () => {
    count++;
    return ' ';
  });
  for (const { segment } of segmenter.segment(withoutCustom))
    if (/\p{Extended_Pictographic}|\p{Regional_Indicator}/u.test(segment)) count++;
  return count;
}

/**
 * Line counts outside code blocks. `codeLike` marks unformatted code pastes
 * (many lines ending in ; { } or starting with # or //), which the
 * codeblock nudge handles instead of the newlines rule.
 */
export function lineStats(text: string): { lines: number; blank: number; codeLike: boolean } {
  const lines = text.replace(/```[\s\S]*?(?:```|$)/g, '').split('\n');
  const blank = lines.filter((l) => l.trim() === '').length;
  const nonBlank = lines.length - blank;
  const codeish = lines.filter((l) => /[;{}]\s*$|^\s*(?:#|\/\/)/.test(l)).length;
  return { lines: lines.length, blank, codeLike: nonBlank > 0 && codeish / nonBlank >= 0.3 };
}

export function isExcessiveNewlines(text: string, lineThreshold: number, blankThreshold: number): boolean {
  const { lines, blank, codeLike } = lineStats(text);
  if (blank >= blankThreshold) return true;
  return lines >= lineThreshold && !codeLike;
}

/**
 * YAGPDB "Soft Block": `^#\s.*$` without the multiline flag. In both Go's
 * RE2 and JS, `.` stops at a newline and `$` only matches at the very end, so
 * only a message that is a single "# heading" line matches; a multi-line help
 * post that merely starts with a heading is left alone. This reproduces that
 * exactly. ("## " and "-# " don't match either.)
 */
export const isSoftBlocked = (text: string): boolean => /^#\s.*$/.test(text);
