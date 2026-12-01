import {
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
  PermissionFlagsBits,
  type APIEmbed,
  type InteractionReplyOptions,
} from 'discord.js';
import { EMBED_LIMITS } from './embedLimits';
import { factsOfRaw, isManagerFacts, type MemberFacts } from './roles';
import {
  SETTING_KEYS,
  getDef,
  isCliOnly,
  type SettingKey,
} from './settings/registry';
import type { AppliedChange, HistoryRow } from './settings/repo';
import { settingsStore } from './settings/store';
import { parseInput, type Validated } from './settings/values';

/**
 * The parts of /settings that don't talk to Discord or the database: who may
 * use it, input parsing, autocomplete and the embeds. Kept pure for tests.
 */

const COLOR = 0xdc5b05;

// --- Permissions ---------------------------------------------------------------

/** Managers (Manage Server, or a role in roles.managerRoleIds) may use /settings. */
export const canUseSettings = (facts: MemberFacts): boolean => isManagerFacts(facts);

export const NOT_A_MANAGER = 'Only community managers can use this (Manage Server or a manager role).';

/** Why this member may not change this key from Discord, or null when they may. */
export function changeRefusal(key: SettingKey, facts: MemberFacts): string | null {
  if (isCliOnly(key))
    return `\`${key}\` can only be changed with the settings CLI on the server (npm run settings).`;
  // Settings that decide who gets privileges or which roles members can give
  // themselves. A manager role without Manage Server could otherwise make its
  // own role a moderator role, hand /settings to others, or point a
  // self-assign button at a staff role.
  if (isPrivilegeKey(key) && !facts.permissions?.has(PermissionFlagsBits.ManageGuild))
    return `Only members with Manage Server can change \`${key}\`.`;
  return null;
}

/** Keys that grant privileges or roles: changing them needs Manage Server. */
export const isPrivilegeKey = (key: string): boolean =>
  key.startsWith('roles.') || (key.startsWith('roleSelect.') && key.endsWith('RoleId'));

// --- Categories ------------------------------------------------------------------

export const categoryOf = (key: string): string => key.slice(0, key.indexOf('.'));

/** Top-level groups in registry order: core, roles, logs, ..., modmail. */
export const CATEGORIES: readonly string[] = [...new Set(SETTING_KEYS.map(categoryOf))];

// --- Input -------------------------------------------------------------------------

const MENTION = /<(?:#|@&|@!?)(\d{17,20})>/g;
const CLEAR_WORDS = new Set(['none', 'empty', 'clear']);

/**
 * Turn what a manager typed into what parseInput expects: channel/role/user
 * mentions become ids, id lists may be separated by commas or spaces, and
 * "none" clears an id, text or list setting.
 */
export function normalizeInput(key: SettingKey, raw: string): string {
  const def = getDef(key);
  const trimmed = raw.trim();
  const clearable = ['snowflake', 'snowflakeList', 'stringList', 'string'].includes(def.type);
  if (clearable && CLEAR_WORDS.has(trimmed.toLowerCase())) return '';
  if (def.type === 'snowflake') return trimmed.replace(MENTION, '$1');
  if (def.type === 'snowflakeList')
    return trimmed
      .replace(MENTION, ' $1 ')
      .split(/[\s,]+/)
      .filter((v) => v.length > 0)
      .join(',');
  return trimmed;
}

/** Parse and validate a /settings value. `guildId` is the home server (its id is @everyone). */
export function parseSettingInput(key: SettingKey, raw: string, guildId: string): Validated {
  const result = parseInput(getDef(key), normalizeInput(key, raw));
  if (!result.ok) return result;
  if (key.startsWith('roles.')) {
    const ids = Array.isArray(result.value) ? result.value : [result.value];
    if (ids.includes(guildId)) return { ok: false, error: '@everyone cannot be used here' };
  }
  return result;
}

// --- Autocomplete -----------------------------------------------------------------

export interface Choice {
  name: string;
  value: string;
}

/** Keys matching what was typed: prefix matches first, then substring. At most 25. */
export function keyChoices(typed: string, opts: { writableOnly?: boolean } = {}): Choice[] {
  const q = typed.trim().toLowerCase();
  const keys = SETTING_KEYS.filter((k) => !opts.writableOnly || !isCliOnly(k));
  const starts = keys.filter((k) => k.toLowerCase().startsWith(q));
  const contains = keys.filter((k) => !k.toLowerCase().startsWith(q) && k.toLowerCase().includes(q));
  return [...starts, ...contains].slice(0, EMBED_LIMITS.choices).map((k) => ({ name: k, value: k }));
}

const fitChoice = (s: string) => s.length <= 100;

/**
 * Value suggestions for booleans, enums and action lists (which complete the
 * last comma-separated item). Other types suggest the current value when
 * nothing has been typed yet, so a list can be edited rather than retyped.
 */
export function valueChoices(key: string, typed: string, current: unknown): Choice[] {
  if (!SETTING_KEYS.includes(key as SettingKey)) return [];
  const def = getDef(key as SettingKey);
  const q = typed.trim().toLowerCase();
  let options: string[];
  if (def.type === 'bool') options = ['true', 'false'].filter((v) => v.startsWith(q));
  else if (def.type === 'enum') options = (def.values ?? []).filter((v) => v.startsWith(q));
  else if (def.type === 'enumList') {
    const parts = q.split(/[\s+,]+/);
    const last = parts.pop() ?? '';
    const chosen = parts.filter((p) => p.length > 0);
    const prefix = chosen.length > 0 ? `${chosen.join(',')},` : '';
    options = (def.values ?? [])
      .filter((v) => !chosen.includes(v) && v.startsWith(last))
      .map((v) => prefix + v);
    if (chosen.length > 0 && last === '') options.unshift(chosen.join(','));
    if (q === '' || 'none'.startsWith(q)) options.push('none');
  } else {
    const now = Array.isArray(current) ? current.join(',') : String(current ?? '');
    options = q === '' && now !== '' ? [now] : [];
  }
  return options
    .filter(fitChoice)
    .slice(0, EMBED_LIMITS.choices)
    .map((v) => ({ name: v, value: v }));
}

// --- Display ------------------------------------------------------------------------

const code = (s: string) => `\`${s.replace(/`/g, 'ˋ')}\``;

const isChannelKey = (key: string) => /channelIds?$/i.test(key);
const isRoleKey = (key: string) => /roleIds?$/i.test(key);

function cut(text: string, max: number): string {
  return text.length > max ? `${text.slice(0, max - 1)}…` : text;
}

/**
 * A setting value for an embed: channels and roles as mentions (they never
 * ping inside embeds), everything else as inline code. Long lists are cut
 * with a count of what was left out.
 */
export function displayValue(key: string, value: unknown, max = 200): string {
  if (value === undefined || value === null) return '(default)';
  const one = (v: string) => (isChannelKey(key) ? `<#${v}>` : isRoleKey(key) ? `<@&${v}>` : code(v));
  if (Array.isArray(value)) {
    if (value.length === 0) return '*empty*';
    const parts = value.map((v) => one(String(v)));
    let out = '';
    for (let i = 0; i < parts.length; i++) {
      const next = out ? `${out}, ${parts[i]}` : parts[i];
      const roomForMore = i < parts.length - 1 ? 16 : 0;
      if (out && next.length + roomForMore > max) return `${out} … (+${parts.length - i} more)`;
      out = next;
    }
    return cut(out, max);
  }
  if (value === '') return '*not set*';
  return cut(one(String(value)), max);
}

/** Plain-text value (no mentions or markdown) for audit lines and history. */
export function plainValue(value: unknown, max = 150): string {
  if (value === undefined || value === null) return '(default)';
  if (Array.isArray(value)) return value.length === 0 ? '(empty)' : cut(value.join(', '), max);
  if (value === '') return '(not set)';
  return cut(String(value), max);
}

/** Old and new value of an applied change; undefined means "the default". */
export function changeText(change: AppliedChange, max = 150): { from: string; to: string } {
  const def = getDef(change.key as SettingKey);
  const side = (v: unknown) => (v === undefined ? `${plainValue(def.default, max)} (default)` : plainValue(v, max));
  return { from: side(change.oldValue), to: side(change.newValue) };
}

/** Allowed values or bounds, for /settings get. */
export function rulesText(key: SettingKey): string {
  const def = getDef(key);
  switch (def.type) {
    case 'bool':
      return 'true or false';
    case 'int':
    case 'number':
      return `${def.type === 'int' ? 'whole number' : 'number'} from ${def.min ?? '-∞'} to ${def.max ?? '∞'}`;
    case 'enum':
      return `one of: ${def.values?.join(', ')}`;
    case 'enumList':
      return `comma-separated, any of: ${def.values?.join(', ')} (none = empty)`;
    case 'snowflake':
      return `${isChannelKey(key) ? 'a channel' : isRoleKey(key) ? 'a role' : 'a Discord id'} (mention or id; none = unset)`;
    case 'snowflakeList':
      return `${isChannelKey(key) ? 'channels' : isRoleKey(key) ? 'roles' : 'Discord ids'} (mentions or ids, comma-separated; none = empty)`;
    case 'stringList':
      return 'comma-separated text (none = empty)';
    case 'duration':
      return 'a duration like 10m, 1h, 1d (at most 28d)';
    case 'url':
      return 'an http(s) URL';
    default:
      return 'text';
  }
}

// --- Embeds -------------------------------------------------------------------------

export interface SettingsSnapshot {
  get(key: SettingKey): unknown;
  isOverridden(key: SettingKey): boolean;
}

const PAGE_CHARS = 3800;
const VIEW_FOOTER = 'Bold = changed from the default. "restart" = needs a bot restart. "CLI" = change with the CLI only.';

function viewLine(key: SettingKey, s: SettingsSnapshot): string {
  const def = getDef(key);
  const changed = s.isOverridden(key);
  const name = changed ? `**${code(key)}**` : code(key);
  const tags = [def.restart ? 'restart' : '', isCliOnly(key) ? 'CLI' : ''].filter(Boolean);
  const defaultNote = changed ? ` (default: ${displayValue(key, def.default, 80)})` : '';
  return `${name}: ${displayValue(key, s.get(key), 160)}${defaultNote}${tags.length ? ` [${tags.join(', ')}]` : ''}`;
}

/**
 * /settings view: one embed per page, grouped by category. `category`
 * undefined shows everything. Each page stays under Discord's limits.
 */
export function buildViewPages(category: string | undefined, s: SettingsSnapshot): APIEmbed[] {
  const keys = SETTING_KEYS.filter((k) => !category || categoryOf(k) === category);
  const pages: string[][] = [[]];
  let size = 0;
  let lastCategory = '';
  for (const key of keys) {
    const lines: string[] = [];
    if (categoryOf(key) !== lastCategory) {
      lastCategory = categoryOf(key);
      lines.push(`__**${lastCategory}**__`);
    }
    lines.push(cut(viewLine(key, s), 1000));
    const add = lines.reduce((n, l) => n + l.length + 1, 0);
    if (size + add > PAGE_CHARS && pages[pages.length - 1].length > 0) {
      pages.push([]);
      size = 0;
      // Repeat the heading on a new page.
      if (!lines[0].startsWith('__')) lines.unshift(`__**${lastCategory}**__ (continued)`);
    }
    pages[pages.length - 1].push(...lines);
    size += add;
  }
  const changed = keys.filter((k) => s.isOverridden(k)).length;
  return pages.map((lines, i) => ({
    color: COLOR,
    title: `Settings${category ? `: ${category}` : ''}${pages.length > 1 ? ` (${i + 1}/${pages.length})` : ''}`,
    description: lines.join('\n') || 'No settings.',
    footer: { text: `${changed} of ${keys.length} changed. ${VIEW_FOOTER}` },
  }));
}

/** /settings get. */
export function buildGetEmbed(key: SettingKey, s: SettingsSnapshot, last: HistoryRow | undefined): APIEmbed {
  const def = getDef(key);
  const changed = s.isOverridden(key);
  const fields = [
    { name: 'Value', value: cut(`${displayValue(key, s.get(key), 1000)}${changed ? '' : ' (default)'}`, 1024) },
    { name: 'Default', value: displayValue(key, def.default, 1000) },
    { name: 'Allowed', value: cut(rulesText(key), 1024) },
    {
      name: 'Last changed',
      value: last ? `${who(last)} <t:${Math.floor(last.changedAt.getTime() / 1000)}:R>` : 'Never (or no history)',
    },
  ];
  const notes = [
    def.restart ? 'Takes effect after the bot restarts.' : '',
    isCliOnly(key) ? 'Can only be changed with the settings CLI.' : '',
  ].filter(Boolean);
  return {
    color: COLOR,
    title: cut(key, EMBED_LIMITS.title),
    description: cut([def.description, ...notes].join('\n'), EMBED_LIMITS.description),
    fields,
  };
}

/** Who made a change: a mention for /settings changes, otherwise the recorded name. */
export function who(row: Pick<HistoryRow, 'changedBy' | 'source'>): string {
  return row.source === 'discord' && /^\d{17,20}$/.test(row.changedBy)
    ? `<@${row.changedBy}>`
    : code(row.changedBy);
}

/** /settings history. */
export function buildHistoryEmbed(rows: HistoryRow[], key: string | undefined): APIEmbed {
  const lines: string[] = [];
  let size = 0;
  for (const row of rows) {
    const def = SETTING_KEYS.includes(row.key as SettingKey) ? getDef(row.key as SettingKey) : undefined;
    const side = (v: unknown) =>
      v === null || v === undefined ? `${def ? plainValue(def.default, 60) : '?'} (default)` : plainValue(v, 60);
    const line = `<t:${Math.floor(row.changedAt.getTime() / 1000)}:R> ${code(row.key)}: ${code(side(row.oldValue))} → ${code(
      side(row.newValue)
    )} by ${who(row)}`;
    if (size + line.length + 1 > PAGE_CHARS) break;
    lines.push(line);
    size += line.length + 1;
  }
  return {
    color: COLOR,
    title: `Settings history${key ? `: ${cut(key, 200)}` : ''}`,
    description: lines.length > 0 ? lines.join('\n') : 'No changes recorded.',
  };
}

// --- Discord glue ------------------------------------------------------------------

/** Button id prefix for /settings view pages: `settings-view|<category or *>|<page>`. */
export const VIEW_BUTTON_PREFIX = 'settings-view|';

/** Permission facts for the member behind an interaction (cached or raw). */
export function interactionFacts(interaction: {
  member: { roles: string[] | { cache: { keys(): Iterable<string> } } } | null;
  memberPermissions: MemberFacts['permissions'];
}): MemberFacts | null {
  const member = interaction.member;
  if (!member) return null;
  const roles = Array.isArray(member.roles) ? member.roles : [...member.roles.cache.keys()];
  return factsOfRaw(interaction.memberPermissions, roles);
}

/** The embed and Prev/Next buttons for one page of /settings view. */
export function viewReply(category: string | undefined, page: number): Pick<InteractionReplyOptions, 'embeds' | 'components'> {
  const pages = buildViewPages(category, settingsStore);
  const index = Math.min(Math.max(page, 0), pages.length - 1);
  if (pages.length === 1) return { embeds: [pages[0]], components: [] };
  const id = (p: number) => `${VIEW_BUTTON_PREFIX}${category ?? '*'}|${p}`;
  const row = new ActionRowBuilder<ButtonBuilder>().addComponents(
    new ButtonBuilder().setCustomId(id(index - 1)).setLabel('Previous').setStyle(ButtonStyle.Secondary).setDisabled(index === 0),
    new ButtonBuilder()
      .setCustomId(id(index + 1))
      .setLabel('Next')
      .setStyle(ButtonStyle.Secondary)
      .setDisabled(index === pages.length - 1)
  );
  return { embeds: [pages[index]], components: [row] };
}

