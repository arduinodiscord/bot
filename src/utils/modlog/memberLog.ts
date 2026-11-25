import { EmbedBuilder, type APIEmbed } from 'discord.js';
import { EMBED_LIMITS } from '../embedLimits';
import { joinLinesWithin, truncate } from './format';
import type { LogAuthor } from './messageLog';

/** What the bot knows about a member at one moment. */
export interface MemberSnapshot {
  nickname: string | null;
  /** Role ids excluding @everyone. */
  roleIds: string[];
  /** Timeout end (ms since epoch), or null when not timed out. */
  timeoutUntil: number | null;
}

export type MemberChange =
  | { kind: 'nickname'; before: string | null; after: string | null }
  | { kind: 'roles'; added: string[]; removed: string[] }
  | { kind: 'timeout'; until: number }
  | { kind: 'timeoutRemoved' }
  | { kind: 'username'; before: string; after: string }
  | { kind: 'displayName'; before: string | null; after: string | null };

const isActive = (until: number | null, now: number): until is number => until !== null && until > now;

/**
 * Diff two member states. `before` is null when the old state was not cached
 * (a partial member): then nickname and role changes cannot be known, and the
 * only thing reported is an active timeout.
 */
export function diffMember(before: MemberSnapshot | null, after: MemberSnapshot, now: number): MemberChange[] {
  if (!before) return isActive(after.timeoutUntil, now) ? [{ kind: 'timeout', until: after.timeoutUntil }] : [];

  const changes: MemberChange[] = [];
  if (before.nickname !== after.nickname)
    changes.push({ kind: 'nickname', before: before.nickname, after: after.nickname });

  const old = new Set(before.roleIds);
  const next = new Set(after.roleIds);
  const added = after.roleIds.filter((id) => !old.has(id));
  const removed = before.roleIds.filter((id) => !next.has(id));
  if (added.length > 0 || removed.length > 0) changes.push({ kind: 'roles', added, removed });

  const wasActive = isActive(before.timeoutUntil, now);
  if (isActive(after.timeoutUntil, now)) {
    if (after.timeoutUntil !== before.timeoutUntil) changes.push({ kind: 'timeout', until: after.timeoutUntil });
  } else if (wasActive) {
    changes.push({ kind: 'timeoutRemoved' });
  }
  return changes;
}

export interface UserSnapshot {
  username: string;
  globalName: string | null;
}

/** Diff a user's account-wide names (username and display name). */
export function diffUser(before: UserSnapshot, after: UserSnapshot): MemberChange[] {
  const changes: MemberChange[] = [];
  if (before.username !== after.username)
    changes.push({ kind: 'username', before: before.username, after: after.username });
  if (before.globalName !== after.globalName)
    changes.push({ kind: 'displayName', before: before.globalName, after: after.globalName });
  return changes;
}

const name = (value: string | null): string =>
  value === null || value.length === 0 ? '*none*' : truncate(value, 200);

const roleList = (ids: string[]): string =>
  joinLinesWithin(
    ids.map((id) => `<@&${id}>`),
    EMBED_LIMITS.fieldValue
  );

function changeFields(change: MemberChange): { name: string; value: string }[] {
  switch (change.kind) {
    case 'nickname':
      return [{ name: 'Nickname', value: `${name(change.before)} → ${name(change.after)}` }];
    case 'username':
      return [{ name: 'Username', value: `${name(change.before)} → ${name(change.after)}` }];
    case 'displayName':
      return [{ name: 'Display name', value: `${name(change.before)} → ${name(change.after)}` }];
    case 'roles': {
      const fields: { name: string; value: string }[] = [];
      if (change.added.length > 0) fields.push({ name: 'Roles added', value: roleList(change.added) });
      if (change.removed.length > 0) fields.push({ name: 'Roles removed', value: roleList(change.removed) });
      return fields;
    }
    case 'timeout': {
      const s = Math.floor(change.until / 1000);
      return [{ name: 'Timed out', value: `Until <t:${s}:f> (<t:${s}:R>)` }];
    }
    case 'timeoutRemoved':
      return [{ name: 'Timeout removed', value: 'The timeout was lifted before it expired.' }];
  }
}

/** One embed describing every change in a member/user update. */
export function buildMemberUpdateEmbed(user: LogAuthor, changes: MemberChange[], previousUnknown = false): APIEmbed {
  const timeout = changes.some((c) => c.kind === 'timeout');
  const embed = new EmbedBuilder()
    .setTitle(timeout ? 'Member timed out' : 'Member updated')
    .setColor(timeout ? 0xe03131 : 0x1c7ed6)
    .setAuthor({
      name: truncate(`${user.tag} (${user.id})`, EMBED_LIMITS.authorName),
      iconURL: user.avatarUrl ?? undefined,
    })
    .setDescription(
      `<@${user.id}>${previousUnknown ? '\n*Previous state was not cached, so only the current timeout is shown.*' : ''}`
    )
    .setFooter({ text: `User ID: ${user.id}` })
    .setTimestamp();
  const fields = changes.flatMap(changeFields).slice(0, EMBED_LIMITS.fields);
  if (fields.length > 0) embed.addFields(fields);
  return embed.toJSON();
}
