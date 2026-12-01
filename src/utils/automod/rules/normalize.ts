/**
 * Text normalisation for the automod text rules: defeats the usual filter
 * evasion tricks (zero-width characters, accents, fullwidth/maths letters,
 * Cyrillic/Greek lookalikes, leetspeak, s.p.a.c.i.n.g, elongation) without
 * gluing separate words together, so whole-word entries keep avoiding the
 * Scunthorpe problem ("class" never matches "ass").
 *
 * Everything here is pure and synchronous.
 */

/** Invisible/format characters (zero-width space/joiners, BOM, bidi marks, soft hyphen, Hangul fillers). */
const INVISIBLE = /[\p{Cf}͏ᅟᅠ឴឵᠎ㅤﾠ︀-️]/gu;

/** Remove characters that render as nothing but split a word for a naive filter. */
export const stripInvisible = (text: string): string => text.replace(INVISIBLE, '');

/**
 * Lookalike letters from other scripts, mapped to the Latin letter they
 * imitate. Applied after lowercasing. NFKD already folds fullwidth and
 * mathematical alphanumerics (𝐟𝐫𝐞𝐞, ｆｒｅｅ) and strips accents.
 */
const CONFUSABLES: Record<string, string> = {
  // Cyrillic
  а: 'a', в: 'b', е: 'e', ё: 'e', з: '3', к: 'k', м: 'm', н: 'h', о: 'o', р: 'p', с: 'c', т: 't',
  у: 'y', х: 'x', ѕ: 's', і: 'i', ї: 'i', ј: 'j', ԁ: 'd', ԛ: 'q', ԝ: 'w', ӏ: 'l', ɡ: 'g', ь: 'b',
  // Greek
  α: 'a', β: 'b', γ: 'y', ε: 'e', η: 'n', ι: 'i', κ: 'k', μ: 'u', ν: 'v', ο: 'o', ρ: 'p',
  τ: 't', υ: 'u', χ: 'x', ω: 'w',
  // Latin extensions and symbols that pass for letters
  ı: 'i', ȷ: 'j', ɑ: 'a', ɩ: 'i', ʀ: 'r', ʏ: 'y', ᴅ: 'd', ᴇ: 'e', ɢ: 'g', ʜ: 'h', ᴋ: 'k', ʟ: 'l',
  ᴍ: 'm', ɴ: 'n', ᴏ: 'o', ᴘ: 'p', ᴛ: 't', ᴜ: 'u', ᴠ: 'v', ᴡ: 'w', ᴢ: 'z', ℓ: 'l',
};

/**
 * Canonical "looks the same" form: invisible characters removed, NFKD
 * compatibility folding, accents stripped, lowercased, script lookalikes
 * mapped to Latin. Punctuation and digits are kept.
 */
export function foldConfusables(text: string): string {
  const folded = stripInvisible(text).normalize('NFKD').replace(/\p{M}/gu, '').toLowerCase();
  let out = '';
  for (const ch of folded) out += CONFUSABLES[ch] ?? ch;
  return out;
}

/** Leetspeak substitutions, only applied inside a word (see `leetTokens`). */
const LEET: Record<string, string> = {
  '0': 'o', '1': 'i', '3': 'e', '4': 'a', '5': 's', '6': 'g', '7': 't', '8': 'b', '9': 'g',
  '@': 'a', '$': 's', '!': 'i', '|': 'i', '+': 't', '€': 'e',
};

/** Sentence punctuation trimmed from the ends of a word before leet mapping ("shit!" must stay "shit"). */
const EDGE_PUNCT = /^[\s.,;:?!'"`()[\]{}<>*_~-]+|[\s.,;:?!'"`()[\]{}<>*_~-]+$/g;

/** Plain word tokens: letters and digits, split on anything else. */
export function plainTokens(text: string): string[] {
  return foldConfusables(text).split(/[^\p{L}\p{N}]+/u).filter(Boolean);
}

/**
 * Leet-decoded words of each chunk, before single-letter runs are joined.
 * Only chunks with at least one letter are decoded ("sh1t" yes, "5;" no), so
 * numbers in code or maths never turn into words. A chunk with no letter
 * ("=", "5;") is a `null` break: letters on either side are not joined into a
 * run, so "a = 1; s = 2" never reads as "as". Pure punctuation that trims to
 * nothing ("-", ".") is skipped, so "s - h - i - t" still joins.
 */
function leetWords(text: string): (string | null)[] {
  const words: (string | null)[] = [];
  for (const chunk of foldConfusables(text).split(/\s+/)) {
    const trimmed = chunk.replace(EDGE_PUNCT, '');
    if (!trimmed) continue;
    if (!/\p{L}/u.test(trimmed)) {
      words.push(null);
      continue;
    }
    let mapped = '';
    for (const ch of trimmed) mapped += LEET[ch] ?? ch;
    const word = mapped.replace(/[^\p{L}]+/gu, '');
    words.push(word || null);
  }
  return words;
}

/** Runs of 3+ single letters, joined ("you are a s h i t" -> "ashit"). */
export function spacedRuns(text: string): string[] {
  const runs: string[] = [];
  let run: string[] = [];
  for (const w of [...leetWords(text), null]) {
    if (w !== null && w.length === 1) run.push(w);
    else {
      if (run.length >= 3) runs.push(run.join(''));
      run = [];
    }
  }
  return runs;
}

/**
 * Leet-decoded tokens. Each whitespace-separated chunk that has a letter gets
 * its edge punctuation trimmed, leet characters mapped, and remaining
 * separators removed, so "sh1t", "$h!t" and "s.h.i.t" all become "shit". Runs
 * of three or more single letters are joined ("s h i t" -> "shit").
 */
export function leetTokens(text: string): string[] {
  const words = leetWords(text);
  // Join runs of 3+ single-letter tokens: "f u c k" -> "fuck".
  const out: string[] = [];
  let run: string[] = [];
  const flush = () => {
    if (run.length >= 3) out.push(run.join(''));
    else out.push(...run);
    run = [];
  };
  for (const w of words) {
    if (w !== null && w.length === 1) run.push(w);
    else {
      flush();
      if (w !== null) out.push(w);
    }
  }
  flush();
  return out;
}

/** Collapse runs of a repeated character to one ("fuuuck" -> "fuck"). */
export const squeeze = (word: string): string => word.replace(/(.)\1+/gu, '$1');

/** Whether a word has a deliberate elongation (3+ of the same character in a row). */
export const isElongated = (word: string): boolean => /(.)\1\1/u.test(word);

export type WordMatchMode = 'word' | 'substring';

/** A banned word/phrase prepared for matching. */
export interface CompiledWord {
  /** The entry as staff wrote it (shown in alerts and lists). */
  source: string;
  mode: WordMatchMode;
  /** Plain-normalised tokens of the entry. */
  plain: string[];
  /** Leet-normalised tokens of the entry. */
  leet: string[];
}

export function compileWord(source: string, mode: WordMatchMode): CompiledWord | null {
  const plain = plainTokens(source);
  const leet = leetTokens(source);
  if (plain.length === 0 && leet.length === 0) return null;
  return { source, mode, plain, leet };
}

/** Does `word` (one message token) equal `entry` (one entry token)? */
function tokenEquals(word: string, entry: string): boolean {
  if (word === entry) return true;
  // "shiiiit" matches "shit", but "as" never matches "ass": only a word that
  // was deliberately stretched is compared in squeezed form.
  return isElongated(word) && squeeze(word) === squeeze(entry);
}

function tokenContains(word: string, entry: string): boolean {
  if (word.includes(entry)) return true;
  return isElongated(word) && squeeze(word).includes(squeeze(entry));
}

/** Whether the token sequence contains the entry tokens consecutively. */
function sequenceMatches(tokens: string[], entry: string[], mode: WordMatchMode): boolean {
  if (entry.length === 0 || tokens.length < entry.length) return false;
  if (mode === 'substring' && entry.length === 1)
    return tokens.some((t) => tokenContains(t, entry[0]));
  // Multi-word substring entries are matched against the space-joined text.
  if (mode === 'substring') return tokens.join(' ').includes(entry.join(' '));
  for (let i = 0; i + entry.length <= tokens.length; i++) {
    let ok = true;
    for (let j = 0; j < entry.length && ok; j++) ok = tokenEquals(tokens[i + j], entry[j]);
    if (ok) return true;
  }
  return false;
}

/** Message text prepared once and matched against every entry. */
export interface PreparedText {
  plain: string[];
  leet: string[];
  /** Spaced-out letter runs; a whole-word entry may sit anywhere inside one ("a s h i t"). */
  runs: string[];
}

export const prepareText = (text: string): PreparedText => ({
  plain: plainTokens(text),
  leet: leetTokens(text),
  runs: spacedRuns(text),
});

/** The first entry the text matches, or null. */
export function matchWords(text: string | PreparedText, entries: readonly CompiledWord[]): CompiledWord | null {
  if (entries.length === 0) return null;
  const prepared = typeof text === 'string' ? prepareText(text) : text;
  for (const entry of entries)
    if (
      sequenceMatches(prepared.plain, entry.plain, entry.mode) ||
      sequenceMatches(prepared.leet, entry.leet, entry.mode) ||
      (entry.leet.length === 1 && entry.leet[0].length >= 3 && prepared.runs.some((r) => r.includes(entry.leet[0])))
    )
      return entry;
  return null;
}

/**
 * Normalised form used to decide two messages are "the same" for the
 * duplicate check: visually similar characters fold together, whitespace
 * collapses, case is ignored.
 */
export const duplicateKey = (text: string): string =>
  foldConfusables(text).replace(/\s+/g, ' ').trim();
