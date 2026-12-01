import { container } from '@sapphire/framework';
import { config } from '../config';
import { getPrisma } from '../db';

/**
 * Words never learned from scam images. Learning takes every token of a
 * mod-confirmed scam image's OCR text, so without this filter ordinary English
 * and everyday Arduino help vocabulary would creep into the store and start
 * matching legitimate screenshots. Keep it generous: a missed scam word only
 * costs a few corroborating points; a learned common word costs false alerts.
 */
const STOP = new Set(
  (
    // Common English
    'the and you your yours for with this that these those have has had from are was were ' +
    'now get got all any not but can will just only also more most some such than then them ' +
    'they their there here what when where which who whom why how into onto over under about ' +
    'after before again once very much many each every other same both few own out off our ours ' +
    'its his her him she hers yes one two three four five first last next new old good best ' +
    'make made take took give gave come came know like want need look see seen use used using ' +
    'time today day days week month year years people person thing things way ways work works ' +
    'said says say tell told call called back well even still really right left long little ' +
    'great high low big small full free ' +
    // Chat / UI chrome that appears in screenshots of apps and websites
    'click here link page home menu settings account login sign profile message messages send ' +
    'sent reply share post posts online followers follow like likes view views video watch ' +
    'download app open close cancel next done save search share balance total amount ' +
    // Arduino / electronics help vocabulary
    'arduino uno nano mega esp esp32 esp8266 board boards code sketch library libraries error ' +
    'errors compile upload uploading port serial monitor pin pins wire wires wiring sensor ' +
    'sensors led leds motor motors servo power voltage volt volts current resistor resistors ' +
    'ground gnd vcc usb cable breadboard module modules void setup loop int float digital ' +
    'analog read write include define help project projects circuit schematic'
  ).split(/\s+/)
);

/**
 * A learned keyword only becomes active once it has appeared in this many
 * separate mod-confirmed scam images. One misclick, or one scam image that
 * happens to contain an unusual word, cannot add a keyword by itself.
 * Seed keywords are always active.
 */
export const LEARNED_ACTIVATION_HITS = 2;

/** Learned keyword -> number of confirmed scam images it appeared in. */
const learned = new Map<string, number>();
/** Words managers blocked: never learned, never matched (seed words included). */
const blocked = new Set<string>();

/** What one "Confirm scam" taught, so "Not spam" on that image can take it back. */
interface LearnSource {
  contentIds: string[];
  keywords: string[];
}
const sources: LearnSource[] = [];

/**
 * The keyword tables added in migration 20261201030000_scam_keyword_governance,
 * typed here so this compiles against a Prisma client generated before them.
 */
interface KeywordTables {
  scamKeywordBlock: {
    findMany(args: object): Promise<Array<{ keyword: string }>>;
    upsert(args: object): Promise<unknown>;
    deleteMany(args: object): Promise<unknown>;
  };
  scamKeywordSource: {
    findMany(args: object): Promise<Array<{ contentIds: string[]; keywords: string[] }>>;
    create(args: object): Promise<unknown>;
    deleteMany(args: object): Promise<unknown>;
  };
}
const tables = (prisma: NonNullable<ReturnType<typeof getPrisma>>) => prisma as unknown as KeywordTables;

const activeLearned = (): string[] =>
  [...learned].filter(([k, hits]) => hits >= LEARNED_ACTIVATION_HITS && !blocked.has(k)).map(([k]) => k);

/** Split OCR text into lowercase alphabetic tokens (length >= 3). */
export function tokenizeOcr(text: string): string[] {
  return (text.toLowerCase().match(/[a-z]+/g) ?? []).filter((t) => t.length >= 3);
}

/** Built-in seed keywords present in the text (a subset of matchKeywords). */
export function matchSeedKeywords(text: string): string[] {
  const seeds = new Set(config.seedScamKeywords);
  return matchKeywords(text).filter((k) => seeds.has(k));
}

/** Distinct scam keywords (seed + active learned, minus blocked) present in the text. */
export function matchKeywords(text: string): string[] {
  const tokens = new Set(tokenizeOcr(text));
  const active = new Set<string>([...config.seedScamKeywords, ...activeLearned()]);
  const hits = new Set<string>();
  for (const kw of active) {
    if (blocked.has(kw)) continue;
    if (kw.includes(' ')) { if (text.toLowerCase().includes(kw)) hits.add(kw); }
    else if (tokens.has(kw)) hits.add(kw);
  }
  return [...hits];
}

/**
 * Record the distinctive tokens of one confirmed scam image (memory + DB).
 * Each call counts as one sighting per distinct token. With the confirmed
 * images' content ids, remembers what was learned so "Not spam" on that image
 * can undo it. Returns the keywords counted.
 */
export async function learnKeywords(tokens: string[], addedBy: string, contentIds: string[] = []): Promise<string[]> {
  const distinct = [...new Set(tokens)].filter(
    (t) => t.length >= 4 && !STOP.has(t) && !blocked.has(t) && !config.seedScamKeywords.includes(t)
  );
  for (const t of distinct) learned.set(t, (learned.get(t) ?? 0) + 1);
  if (distinct.length > 0 && contentIds.length > 0) sources.push({ contentIds, keywords: distinct });
  const prisma = getPrisma();
  if (!prisma || distinct.length === 0) return distinct;
  try {
    await prisma.$transaction(distinct.map((keyword) =>
      prisma.scamKeyword.upsert({
        where: { keyword }, create: { keyword, addedBy },
        update: { hits: { increment: 1 } },
      })));
    if (contentIds.length > 0)
      await tables(prisma).scamKeywordSource.create({ data: { contentIds, keywords: distinct, addedBy } });
  } catch (e) { container.logger.error('Learning keywords failed:', e); }
  return distinct;
}

/**
 * Undo what confirming these images as scams taught (a "Not spam" on a wrong
 * "Confirm scam"): each keyword learned from them loses one sighting, and is
 * dropped at zero. Returns the keywords affected.
 */
export async function unlearnKeywordsFor(contentIds: string[]): Promise<string[]> {
  if (contentIds.length === 0) return [];
  const ids = new Set(contentIds);
  const matching = sources.filter((s) => s.contentIds.some((id) => ids.has(id)));
  if (matching.length === 0) return [];
  for (const s of matching) sources.splice(sources.indexOf(s), 1);
  const decrements = new Map<string, number>();
  for (const s of matching) for (const k of s.keywords) decrements.set(k, (decrements.get(k) ?? 0) + 1);
  for (const [k, n] of decrements) {
    const left = (learned.get(k) ?? 0) - n;
    if (left > 0) learned.set(k, left);
    else learned.delete(k);
  }
  const prisma = getPrisma();
  if (prisma) {
    try {
      for (const [keyword, n] of decrements)
        await prisma.scamKeyword.updateMany({ where: { keyword }, data: { hits: { decrement: n } } });
      await prisma.scamKeyword.deleteMany({ where: { hits: { lte: 0 } } });
      await tables(prisma).scamKeywordSource.deleteMany({ where: { contentIds: { hasSome: contentIds } } });
    } catch (e) { container.logger.error('Unlearning keywords failed:', e); }
  }
  return [...decrements.keys()];
}

/** Normalise a keyword typed by a moderator; null when it can't be a keyword. */
export function normalizeKeyword(raw: string): string | null {
  const k = raw.toLowerCase().trim().replace(/\s+/g, ' ');
  return /^[a-z0-9][a-z0-9 ]{1,62}[a-z0-9]$/.test(k) ? k : null;
}

export interface LearnedKeyword {
  keyword: string;
  hits: number;
  active: boolean;
}

/** Learned keywords, most-seen first. */
export function listLearnedKeywords(): LearnedKeyword[] {
  return [...learned]
    .map(([keyword, hits]) => ({ keyword, hits, active: hits >= LEARNED_ACTIVATION_HITS && !blocked.has(keyword) }))
    .sort((a, b) => b.hits - a.hits || a.keyword.localeCompare(b.keyword));
}

export const listBlockedKeywords = (): string[] => [...blocked].sort();
export const isSeedKeyword = (keyword: string): boolean => config.seedScamKeywords.includes(keyword);

/** Forget a learned keyword (it can be learned again). Returns whether it was learned. */
export async function removeLearnedKeyword(keyword: string): Promise<boolean> {
  const had = learned.delete(keyword);
  for (const s of sources) s.keywords = s.keywords.filter((k) => k !== keyword);
  const prisma = getPrisma();
  if (prisma) {
    try {
      await prisma.scamKeyword.deleteMany({ where: { keyword } });
    } catch (e) { container.logger.error('Removing a learned keyword failed:', e); }
  }
  return had;
}

/**
 * Block a word: removed from the learned list, never learned again, and never
 * matched (even when it is a seed keyword). Resolves to whether it was saved
 * to the database (false without one).
 */
export async function blockKeyword(keyword: string, addedBy: string): Promise<boolean> {
  blocked.add(keyword);
  await removeLearnedKeyword(keyword);
  const prisma = getPrisma();
  if (!prisma) return false;
  try {
    await tables(prisma).scamKeywordBlock.upsert({ where: { keyword }, create: { keyword, addedBy }, update: {} });
    return true;
  } catch (e) {
    container.logger.error('Blocking a keyword failed:', e);
    return false;
  }
}

/** Take a word off the block list. Returns whether it was blocked. */
export async function unblockKeyword(keyword: string): Promise<boolean> {
  const had = blocked.delete(keyword);
  const prisma = getPrisma();
  if (prisma) {
    try {
      await tables(prisma).scamKeywordBlock.deleteMany({ where: { keyword } });
    } catch (e) { container.logger.error('Unblocking a keyword failed:', e); }
  }
  return had;
}

/** Load learned keywords, blocked words and learn records on startup. Safe without a database. */
export async function loadKeywords(): Promise<void> {
  const prisma = getPrisma();
  if (!prisma) return;
  try {
    // Blocks first, so a blocked word in the learned table is ignored.
    for (const { keyword } of await tables(prisma).scamKeywordBlock.findMany({ select: { keyword: true } }))
      blocked.add(keyword);
    const rows = await prisma.scamKeyword.findMany({ select: { keyword: true, hits: true } });
    let skipped = 0;
    for (const { keyword, hits } of rows) {
      // Rows learned before the stopword list grew are ignored, not deleted,
      // so a moderator can still review them.
      if (STOP.has(keyword) || blocked.has(keyword)) { skipped++; continue; }
      learned.set(keyword, hits);
    }
    for (const s of await tables(prisma).scamKeywordSource.findMany({ select: { contentIds: true, keywords: true } }))
      sources.push({ contentIds: s.contentIds, keywords: s.keywords });
    container.logger.info(
      `Automod: loaded ${learned.size} learned scam keyword(s), ${activeLearned().length} active (seen in ${LEARNED_ACTIVATION_HITS}+ confirmed scams)${skipped ? `; ignored ${skipped} stopword/blocked row(s)` : ''}; ${blocked.size} blocked.`
    );
  } catch (e) { container.logger.error('Loading keywords failed:', e); }
}

export function __resetKeywords(): void {
  learned.clear();
  blocked.clear();
  sources.length = 0;
}
