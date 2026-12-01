import { container } from '@sapphire/framework';
import { automodRulesConfig } from '../config';
import { getPrisma } from '../db';
import { onSettingChange } from '../settings/store';
import { compileWord, type CompiledWord, type WordMatchMode } from './rules/normalize';
import { domainEntryRefusal } from './rules/domains';
import { canonicalDomainEntry } from './rules/links';

/**
 * Staff-curated automod lists: banned words/phrases, the website denylist and
 * allowed invite codes. Mirrored in memory (lookups never touch the database
 * on the message path), loaded from the AutomodFilter table at startup when a
 * database is configured, and seeded from settings so everything also
 * works without one.
 *
 * Only the staff-entered list values are ever stored, never the messages that
 * matched them (see PRIVACY.md).
 */
export type FilterType = 'word' | 'domain' | 'invite-allow';
export type FilterMatchMode = WordMatchMode | 'domain' | 'exact';
export type FilterSource = 'env' | 'db' | 'memory';

export interface FilterEntry {
  type: FilterType;
  value: string;
  matchMode: FilterMatchMode;
  source: FilterSource;
}

export const FILTER_TYPES: readonly FilterType[] = ['word', 'domain', 'invite-allow'];

const entries = new Map<string, FilterEntry>();
const keyOf = (type: FilterType, value: string) => `${type}:${value}`;

let compiledWords: CompiledWord[] = [];
let blockedDomains = new Set<string>();
let allowedInvites = new Set<string>();

function rebuild(): void {
  const words: CompiledWord[] = [];
  const domains = new Set<string>();
  const invites = new Set<string>();
  for (const e of entries.values()) {
    if (e.type === 'word') {
      const compiled = compileWord(e.value, e.matchMode === 'substring' ? 'substring' : 'word');
      if (compiled) words.push(compiled);
    } else if (e.type === 'domain') domains.add(e.value);
    else invites.add(e.value);
  }
  compiledWords = words;
  blockedDomains = domains;
  allowedInvites = invites;
}

export const getCompiledWords = (): readonly CompiledWord[] => compiledWords;
export const getBlockedDomains = (): ReadonlySet<string> => blockedDomains;
export const isInviteCodeAllowed = (code: string): boolean => allowedInvites.has(code);

/**
 * Split a pasted list: commas and newlines separate entries, so a whole
 * exported list can be added in one go. Duplicates are dropped.
 */
export function splitFilterValues(raw: string): string[] {
  return [...new Set(raw.split(/[,\n\r]+/).map((v) => v.trim()).filter(Boolean))];
}

/**
 * Normalise one entry for storage. Words: lowercased; "*word*" (or an explicit
 * substring mode) matches inside other words, otherwise whole words only.
 * Domains: ASCII host, accepted with or without scheme/path. Invite codes:
 * case kept (codes are case-sensitive), a pasted invite URL is reduced to its code.
 */
export function normalizeFilterValue(
  type: FilterType,
  raw: string,
  mode?: WordMatchMode
): { value: string; matchMode: FilterMatchMode } | null {
  const trimmed = raw.trim();
  if (!trimmed) return null;
  switch (type) {
    case 'word': {
      const starred = /^\*.+\*$/.test(trimmed);
      const value = (starred ? trimmed.slice(1, -1) : trimmed).trim().toLowerCase().replace(/\s+/g, ' ');
      if (!value || value.length > 100 || !compileWord(value, 'word')) return null;
      return { value, matchMode: starred ? 'substring' : (mode ?? 'word') };
    }
    case 'domain': {
      const value = canonicalDomainEntry(trimmed);
      return value ? { value, matchMode: 'domain' } : null;
    }
    case 'invite-allow': {
      const code = trimmed.replace(/\/+$/, '').split('/').pop() ?? '';
      return /^[\w-]{2,100}$/.test(code) ? { value: code, matchMode: 'exact' } : null;
    }
  }
}

export interface AddResult {
  added: string[];
  existing: string[];
  invalid: string[];
  /** Domains that may not be denylisted (official sites, public suffixes), with the reason. */
  refused: { value: string; reason: string }[];
  /** False when a database is configured but writing failed (entries are live in memory only). */
  persisted: boolean;
}

export async function addFilters(
  type: FilterType,
  rawValues: string[],
  addedBy: string,
  mode?: WordMatchMode
): Promise<AddResult> {
  const result: AddResult = { added: [], existing: [], invalid: [], refused: [], persisted: true };
  const fresh: { value: string; matchMode: FilterMatchMode }[] = [];
  for (const raw of rawValues) {
    const normalized = normalizeFilterValue(type, raw, mode);
    if (!normalized) {
      result.invalid.push(raw);
      continue;
    }
    const refusal = type === 'domain' ? domainEntryRefusal(normalized.value) : null;
    if (refusal) {
      result.refused.push({ value: normalized.value, reason: refusal });
      continue;
    }
    const key = keyOf(type, normalized.value);
    if (entries.has(key)) {
      result.existing.push(normalized.value);
      continue;
    }
    entries.set(key, { type, ...normalized, source: getPrisma() ? 'db' : 'memory' });
    fresh.push(normalized);
    result.added.push(normalized.value);
  }
  rebuild();
  const prisma = getPrisma();
  if (prisma && fresh.length > 0) {
    try {
      await prisma.automodFilter.createMany({
        data: fresh.map((f) => ({ type, value: f.value, matchMode: f.matchMode, addedBy })),
        skipDuplicates: true,
      });
    } catch (error) {
      result.persisted = false;
      container.logger.error('Automod: saving filter entries failed:', error);
    }
  }
  return result;
}

export interface RemoveResult {
  removed: string[];
  missing: string[];
  /** Entries that come from a seed-list setting: removed until the next restart only. */
  fromEnv: string[];
}

export async function removeFilters(type: FilterType, rawValues: string[]): Promise<RemoveResult> {
  const result: RemoveResult = { removed: [], missing: [], fromEnv: [] };
  for (const raw of rawValues) {
    const normalized = normalizeFilterValue(type, raw);
    const entry = normalized ? entries.get(keyOf(type, normalized.value)) : undefined;
    if (!normalized || !entry) {
      result.missing.push(raw);
      continue;
    }
    entries.delete(keyOf(type, normalized.value));
    result.removed.push(normalized.value);
    if (entry.source === 'env') result.fromEnv.push(normalized.value);
  }
  rebuild();
  const prisma = getPrisma();
  if (prisma && result.removed.length > 0) {
    try {
      await prisma.automodFilter.deleteMany({ where: { type, value: { in: result.removed } } });
    } catch (error) {
      container.logger.error('Automod: deleting filter entries failed:', error);
    }
  }
  return result;
}

export function listFilters(type: FilterType): FilterEntry[] {
  return [...entries.values()].filter((e) => e.type === type).sort((a, b) => a.value.localeCompare(b.value));
}

export const filterCount = (type: FilterType): number => listFilters(type).length;

/** Skip (with a warning) a stored or seeded domain that may not be denylisted. */
function refuseLoaded(domain: string): boolean {
  const refusal = domainEntryRefusal(domain);
  if (refusal) container.logger?.warn(`Automod rules: ignoring denylist entry ${domain} (${refusal}).`);
  return Boolean(refusal);
}

/**
 * (Re)apply the seed lists from settings (automod.rules.words.bannedWords,
 * automod.rules.spam.blockedDomains, automod.rules.spam.inviteAllowCodes):
 * previous seeds are dropped first, so removing a value from a setting removes
 * it here too. Entries staff added to the database win over seeds.
 */
export function seedFiltersFromSettings(): void {
  for (const [key, entry] of entries) if (entry.source === 'env') entries.delete(key);
  const seed = (type: FilterType, values: string[]) => {
    for (const raw of values) {
      const normalized = normalizeFilterValue(type, raw);
      if (!normalized) continue;
      if (type === 'domain' && refuseLoaded(normalized.value)) continue;
      const key = keyOf(type, normalized.value);
      if (!entries.has(key)) entries.set(key, { type, ...normalized, source: 'env' });
    }
  };
  seed('word', automodRulesConfig.seedBannedWords);
  seed('domain', automodRulesConfig.seedBlockedDomains);
  seed('invite-allow', automodRulesConfig.inviteAllowCodes);
  rebuild();
}

/** Load the staff lists from the database. Safe (a no-op) without one. */
export async function loadFilters(): Promise<void> {
  const prisma = getPrisma();
  if (!prisma) return;
  try {
    const rows = await prisma.automodFilter.findMany({ select: { type: true, value: true, matchMode: true } });
    for (const row of rows) {
      if (!(FILTER_TYPES as readonly string[]).includes(row.type)) continue;
      const type = row.type as FilterType;
      if (type === 'domain' && refuseLoaded(row.value)) continue;
      entries.set(keyOf(type, row.value), {
        type,
        value: row.value,
        matchMode: row.matchMode as FilterMatchMode,
        source: 'db',
      });
    }
    rebuild();
    container.logger.info(
      `Automod rules: loaded ${filterCount('word')} banned word(s), ${filterCount('domain')} denylisted domain(s), ${filterCount('invite-allow')} allowed invite code(s).`
    );
  } catch (error) {
    container.logger.error('Automod rules: loading filter lists failed:', error);
  }
}

/** Test-only reset (drops env seeds too). */
export function __resetFilters(): void {
  entries.clear();
  rebuild();
}

seedFiltersFromSettings();
// Live: a changed seed list applies without a restart.
for (const key of [
  'automod.rules.words.bannedWords',
  'automod.rules.spam.blockedDomains',
  'automod.rules.spam.inviteAllowCodes',
] as const)
  onSettingChange(key, () => seedFiltersFromSettings());
