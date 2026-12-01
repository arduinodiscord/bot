import { TimestampStyles, time, type APIEmbed } from 'discord.js';
import universalEmbed from '../embed';
import { EMBED_LIMITS } from '../embedLimits';

/** Actions written by the moderation commands. */
export type ModAction =
  | 'warn'
  | 'unwarn'
  | 'clearwarnings'
  | 'timeout'
  | 'untimeout'
  | 'kick'
  | 'ban'
  | 'unban'
  | 'purge'
  | 'modmail-block'
  | 'modmail-unblock'
  | 'note';

/**
 * Display names for every `action` value in ModerationAction, including the
 * ones the automod console buttons write (confirm, confirmscam, ...).
 */
const ACTION_LABEL: Record<string, string> = {
  warn: 'Warning',
  note: 'Note',
  unwarn: 'Warning revoked',
  clearwarnings: 'Warnings cleared',
  timeout: 'Timeout',
  untimeout: 'Timeout removed',
  kick: 'Kick',
  ban: 'Ban',
  unban: 'Unban',
  purge: 'Purge',
  confirm: 'Confirmed spam (automod)',
  confirmscam: 'Confirmed scam (automod)',
  delete: 'Messages deleted (automod)',
  dismiss: 'Marked not spam (automod)',
  'automod-timeout': 'Timeout (automod rule)',
  'automod-kick': 'Kick (automod, repeated spam)',
  'automod-delete': 'Message deleted (automod rule)',
  'automod-violation:spam': 'Spam violation (automod)',
  'automod-rule-timeout': 'Timeout (automod alert)',
  'automod-rule-ban': 'Ban (automod alert)',
  'automod-rule-dismiss': 'Marked not a violation (automod)',
  'raid-kick': 'Kick (join raid)',
  'raid-dismiss': 'Join raid alert dismissed',
  'raid-raise-verification': 'Verification raised (join raid)',
  'raid-restore-verification': 'Verification restored (join raid)',
  'modmail-block': 'Blocked from modmail',
  'modmail-unblock': 'Unblocked from modmail',
};

export const actionLabel = (action: string): string =>
  ACTION_LABEL[action] ?? action;

const ACTION_COLOR: Record<ModAction, number> = {
  warn: 0xf08c00, // amber
  unwarn: 0x2f9e44, // green
  clearwarnings: 0x2f9e44,
  timeout: 0xf08c00,
  untimeout: 0x2f9e44,
  kick: 0xe8590c, // orange
  ban: 0xe03131, // red
  unban: 0x2f9e44,
  purge: 0x868e96, // grey
  'modmail-block': 0xe8590c,
  'modmail-unblock': 0x2f9e44,
  note: 0x868e96, // grey: context, not a sanction
};

/** Short, typeable form of a ModerationAction id (a UUID). */
export const shortId = (id: string): string => id.slice(0, 8);

/** Collapse whitespace and cap length, for one-line display of free text. */
export function clip(text: string, max: number): string {
  const flat = text.replace(/\s+/g, ' ').trim();
  return flat.length > max ? flat.slice(0, max - 1) + '…' : flat;
}

export interface ModActionEntry {
  action: ModAction;
  moderatorId: string;
  /** A user id, or for an unfiltered /purge the channel id. */
  targetId: string;
  /** Whether targetId is a user (false for an unfiltered /purge). */
  targetIsUser?: boolean;
  reason: string | null;
  /** Extra fields, e.g. Duration or Messages removed. */
  extra?: { name: string; value: string; inline?: boolean }[];
  /** ModerationAction row id, when the action was stored. */
  recordId?: string | null;
  at?: Date;
}

/** The embed posted to the mod-action log channel for one action. */
export function buildModActionEmbed(entry: ModActionEntry): APIEmbed {
  const target =
    entry.targetIsUser === false
      ? `<#${entry.targetId}>`
      : `<@${entry.targetId}> \`${entry.targetId}\``;
  const fields: NonNullable<APIEmbed['fields']> = [
    { name: entry.targetIsUser === false ? 'Channel' : 'User', value: target, inline: true },
    { name: 'Moderator', value: `<@${entry.moderatorId}>`, inline: true },
    ...(entry.extra ?? []).map((field) => ({
      name: field.name,
      value: clip(field.value, EMBED_LIMITS.fieldValue),
      inline: field.inline ?? true,
    })),
    {
      name: 'Reason',
      value: clip(entry.reason || 'No reason given', EMBED_LIMITS.fieldValue),
    },
  ];
  return {
    ...universalEmbed,
    color: ACTION_COLOR[entry.action],
    title: actionLabel(entry.action),
    fields,
    ...(entry.recordId ? { footer: { text: `Case ${shortId(entry.recordId)}` } } : {}),
    timestamp: (entry.at ?? new Date()).toISOString(),
  };
}

/** One ModerationAction row as /warnings displays it. */
export interface HistoryRow {
  id: string;
  time: Date;
  moderatorId: string;
  action: string;
  reason: string | null;
  revokedAt: Date | null;
  revokedBy: string | null;
  /** Why it was revoked (/delwarn reason); absent on older rows. */
  revokeReason?: string | null;
}

/** Longest reason shown per /warnings entry, so more entries fit. */
const HISTORY_REASON_MAX = 200;

/** Render one history row (newlines removed so entries stay one block each). */
export function formatHistoryRow(row: HistoryRow): string {
  const head = `\`${shortId(row.id)}\` **${actionLabel(row.action)}** ${time(row.time, TimestampStyles.ShortDate)} (${time(row.time, TimestampStyles.RelativeTime)}) by <@${row.moderatorId}>`;
  const reason = `> ${clip(row.reason || 'No reason given', HISTORY_REASON_MAX)}`;
  if (!row.revokedAt) return `${head}\n${reason}`;
  if (row.action === 'note') {
    const by = row.revokedBy ? ` by <@${row.revokedBy}>` : '';
    return `~~${head}~~\n*Removed${by} ${time(row.revokedAt, TimestampStyles.RelativeTime)}*`;
  }
  const by = row.revokedBy ? ` by <@${row.revokedBy}>` : '';
  const why = row.revokeReason ? `: ${clip(row.revokeReason, HISTORY_REASON_MAX)}` : '';
  return `~~${head}~~\n${reason}\n*Revoked${by} ${time(row.revokedAt, TimestampStyles.RelativeTime)}${why}*`;
}

/**
 * The /warnings embed: newest first, as many rows as fit in the description,
 * with a footer saying how many of the user's records are shown.
 */
export function buildHistoryEmbed(
  user: { id: string; tag: string },
  rows: readonly HistoryRow[],
  total: number,
  activeWarnings: number
): APIEmbed {
  // Leave room for the "N more" note.
  const budget = EMBED_LIMITS.description - 100;
  const blocks: string[] = [];
  let length = 0;
  for (const row of rows) {
    const block = formatHistoryRow(row);
    const added = block.length + (blocks.length > 0 ? 2 : 0);
    if (length + added > budget) break;
    blocks.push(block);
    length += added;
  }
  const hidden = total - blocks.length;
  let description =
    blocks.length > 0 ? blocks.join('\n\n') : 'No moderation history.';
  if (hidden > 0)
    description += `\n\n*…and ${hidden} older case${hidden === 1 ? '' : 's'} not shown.*`;

  return {
    ...universalEmbed,
    title: clip(`Moderation history: ${user.tag}`, EMBED_LIMITS.title),
    description,
    fields: [
      { name: 'User', value: `<@${user.id}> \`${user.id}\``, inline: true },
      { name: 'Active warnings', value: String(activeWarnings), inline: true },
      { name: 'Total cases', value: String(total), inline: true },
    ],
    footer: {
      text: 'Cases are kept for 1 year. Revoke a warning with /delwarn.',
    },
  };
}
