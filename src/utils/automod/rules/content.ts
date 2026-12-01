/**
 * Content-shape checks for the low-severity text rules (mentions, Zalgo,
 * caps, emoji). Pure and synchronous.
 */

/**
 * Remove fenced and inline code: code is judged by nobody's caps or word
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
 * Combining marks that Zalgo generators stack: Combining Diacritical Marks
 * (and Extended/Supplement), Cyrillic combining marks, combining marks for
 * symbols and half marks. Marks of other scripts (Devanagari vowel signs,
 * Thai tone marks, Hebrew points, Arabic harakat) are deliberately not here,
 * so real writing in those scripts is never counted.
 */
const ZALGO_MARK = /[\u0300-\u036f\u0483-\u0489\u1ab0-\u1aff\u1dc0-\u1dff\u20d0-\u20ff\ufe20-\ufe2f]/u;

/** Runs of stacked combining marks (after NFC, so ordinary accented letters count as none). */
export function zalgoRuns(text: string): number[] {
  const runs: number[] = [];
  let run = 0;
  for (const ch of text.normalize('NFC')) {
    if (ZALGO_MARK.test(ch)) run++;
    else {
      if (run > 0) runs.push(run);
      run = 0;
    }
  }
  if (run > 0) runs.push(run);
  return runs;
}

/**
 * Zalgo text: one letter with 6+ stacked marks (a tall tower), or 3+ letters
 * each carrying 3+ marks. Accented text, Vietnamese (at most 2 marks on a
 * letter even when decomposed), emoji ZWJ sequences, keycaps and code never
 * reach either bar.
 */
export function isZalgo(text: string): boolean {
  let stacked = 0;
  for (const run of zalgoRuns(text)) {
    if (run >= 6) return true;
    if (run >= 3 && ++stacked >= 3) return true;
  }
  return false;
}
