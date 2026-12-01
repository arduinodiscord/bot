import { AuditLogEvent } from 'discord.js';
import { formatDuration } from './duration';
import type { ModActionEntry } from './embeds';

/** The parts of an audit log entry that matter here, as plain data. */
export interface AuditEntryFacts {
  action: AuditLogEvent;
  executorId: string | null;
  targetId: string | null;
  reason: string | null;
  changes: readonly { key: string; old?: unknown; new?: unknown }[];
}

/** Shown in the mod-action log so staff know it wasn't a bot command. */
const SOURCE_FIELD = { name: 'Done with', value: "Discord's own tools" };

/**
 * Turn a ban, unban, kick or timeout done with Discord's own UI into a
 * moderation record, so it shows in /warnings and the mod-action log like a
 * command would. Returns null for anything else, and for the bot's own
 * actions (the command that did them already recorded them).
 */
export function nativeModAction(
  entry: AuditEntryFacts,
  botId: string,
  now: number
): ModActionEntry | null {
  const { executorId, targetId } = entry;
  if (!executorId || !targetId || executorId === botId) return null;
  const base = { moderatorId: executorId, targetId, reason: entry.reason, extra: [SOURCE_FIELD] };

  switch (entry.action) {
    case AuditLogEvent.MemberBanAdd:
      return { ...base, action: 'ban' };
    case AuditLogEvent.MemberBanRemove:
      return { ...base, action: 'unban' };
    case AuditLogEvent.MemberKick:
      return { ...base, action: 'kick' };
    case AuditLogEvent.MemberUpdate: {
      const change = entry.changes.find((c) => c.key === 'communication_disabled_until');
      if (!change) return null;
      const until = typeof change.new === 'string' ? Date.parse(change.new) : NaN;
      if (Number.isFinite(until) && until > now) {
        const duration = formatDuration(until - now);
        return {
          ...base,
          action: 'timeout',
          // Same shape as /timeout's records: "<reason> [<duration>]".
          reason: `${entry.reason || 'No reason given'} [${duration}]`,
          extra: [{ name: 'Duration', value: duration }, SOURCE_FIELD],
        };
      }
      // Cleared (or set to the past): the timeout was lifted.
      if (change.old !== undefined && change.old !== null) return { ...base, action: 'untimeout' };
      return null;
    }
    default:
      return null;
  }
}
