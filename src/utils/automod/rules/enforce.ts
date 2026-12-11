import { formatDuration } from '../../moderation/duration';
import { container } from '@sapphire/framework';
import type { Guild, GuildMember, Message } from 'discord.js';
import { config, automodConfig, automodRulesConfig, type AutomodRuleId } from '../../config';
import type { RuleAction } from '../../settings/registry';
import { deleteIncidentMessages, isAutomodImmune, logModerationAction } from '../console';
import { withAlertPing } from '../alertPing';
import { buildRuleAlertPayload, createRuleIncident, type RuleOutcome } from './alerts';
import { hitReason, type RuleHit } from './evaluate';
import { addViolation, automodTimeoutActive, noteAutomodTimeout, persistViolation } from './violations';

/**
 * Carries out a rule hit: delete, notice, DM, violation, timeout, kick and
 * moderator alert, as configured per rule (automodRulesConfig.rules).
 * Audit rows use the short `hitReason` ("automod: spam (repeated message)"),
 * never message text.
 */

/**
 * The DM for a spam hit, saying what actually happened (sent after the
 * timeout is applied, and before a kick so it can still be delivered).
 */
export function spamDm(opts: {
  inName: boolean;
  timedOutMs?: number;
  kicking: boolean;
  violationRecorded: boolean;
}): string {
  const cause = opts.inName
    ? 'your name contains a Discord server invite, which counts as spam'
    : 'a message you sent was caught by the spam filter';
  const fix = opts.inName ? ' Remove the invite from your name.' : '';
  if (opts.kicking)
    return `You are being removed from the Arduino server because ${cause}, after repeated spam. You can rejoin with an invite.${fix}`;
  const recorded = opts.violationRecorded ? ' A spam violation was recorded.' : '';
  if (opts.timedOutMs)
    return `You were timed out for ${formatDuration(opts.timedOutMs)} in the Arduino server because ${cause}.${recorded}${fix}`;
  return `In the Arduino server, ${cause}${opts.inName ? '' : ', so it was removed'}.${recorded}${fix}`;
}

/** Short in-channel notices (the message is already gone; the notice deletes itself). */
export const NOTICE_TEXT: Record<AutomodRuleId, string> = {
  spam: 'your message was removed as spam.',
  words: "your message was removed because it contained a word that isn't allowed here.",
  mentions: "your message was removed. Please don't mass-mention people or ping @everyone/@here.",
  zalgo: "your message was removed. Please don't use Zalgo text.",
  caps: "your message was removed. Please don't type in all caps.",
  emoji: "your message was removed. Please don't spam emoji.",
};

export interface EnforceTarget {
  guild: Guild;
  userId: string;
  member: GuildMember | null;
  /** The offending message, if there is one (not for name or native-AutoMod hits). */
  message?: Message<true>;
  /** Channel for alerts/notices when there's no message (native AutoMod). */
  channelId?: string;
  /** Message to delete when there's no Message object (native AutoMod alert). */
  messageId?: string;
  /** Text shown to moderators in the alert (in memory, Discord only). */
  excerpt?: string;
}

/** Per-user notice cooldown, so a flood of deletions doesn't become a flood of notices. */
const NOTICE_COOLDOWN_MS = 15_000;
const lastNotice = new Map<string, number>();
/** Per-user, per-rule alert cooldown for rules that don't time out (e.g. banned words). */
const lastAlert = new Map<string, number>();

/** Test-only reset. */
export function __resetEnforce(): void {
  lastNotice.clear();
  lastAlert.clear();
}

async function timeoutFor(guild: Guild, member: GuildMember | null, userId: string, ms: number, reason: string): Promise<boolean> {
  const target = member ?? (await guild.members.fetch(userId).catch(() => null));
  if (!target || !target.moderatable) {
    container.logger.warn(`Automod rules: cannot time out ${userId} (not in guild, or missing Moderate Members / role order).`);
    return false;
  }
  return target
    .timeout(ms, reason)
    .then(() => true)
    .catch((error) => {
      container.logger.warn(`Automod rules: timing out ${userId} failed:`, error);
      return false;
    });
}

async function kick(guild: Guild, member: GuildMember | null, userId: string, reason: string): Promise<boolean> {
  const target = member ?? (await guild.members.fetch(userId).catch(() => null));
  if (!target) return false;
  if (isAutomodImmune(target) || !target.kickable) {
    container.logger.warn(`Automod rules: cannot kick ${userId} (immune, or missing Kick Members / role order).`);
    return false;
  }
  return target
    .kick(reason)
    .then(() => true)
    .catch((error) => {
      container.logger.warn(`Automod rules: kicking ${userId} failed:`, error);
      return false;
    });
}

async function sendNotice(message: Message<true>, rule: AutomodRuleId): Promise<void> {
  const now = Date.now();
  const last = lastNotice.get(message.author.id);
  if (last && now - last < NOTICE_COOLDOWN_MS) return;
  lastNotice.set(message.author.id, now);
  if (!message.channel.isSendable()) return;
  const notice = await message.channel
    .send({ content: `<@${message.author.id}>, ${NOTICE_TEXT[rule]}`, allowedMentions: { users: [message.author.id] } })
    .catch(() => null);
  if (notice) setTimeout(() => void notice.delete().catch(() => null), automodRulesConfig.noticeMs).unref();
}

async function postAlert(payload: ReturnType<typeof buildRuleAlertPayload>): Promise<void> {
  if (!config.modLogChannelId) return;
  const channel = await container.client.channels.fetch(config.modLogChannelId).catch(() => null);
  if (!channel?.isSendable()) {
    container.logger.warn(`Automod rules: logs.modChannelId ${config.modLogChannelId} is not sendable; alert dropped.`);
    return;
  }
  await channel.send(withAlertPing(payload)).catch((error) => container.logger.error('Automod rules: posting alert failed:', error));
}

export async function enforceHit(target: EnforceTarget, hit: RuleHit): Promise<RuleOutcome> {
  // Alert-only hits (uncertain) never delete, notify, time out or count.
  const actions: ReadonlySet<RuleAction> = hit.alertOnly
    ? new Set<RuleAction>(['alert'])
    : automodRulesConfig.rules[hit.rule].actions;
  const { guild, userId, member, message } = target;
  const reason = hitReason(hit);
  const botId = container.client.user?.id ?? 'automod';
  const channelId = message?.channelId ?? target.channelId;
  const outcome: RuleOutcome = {};

  // 1. Delete the message (and, for duplicates, its earlier copies).
  if (actions.has('delete') && channelId) {
    const ids = [...(hit.extraMessageIds ?? []), ...(message ? [message.id] : target.messageId ? [target.messageId] : [])];
    if (ids.length > 0) {
      const done = await deleteIncidentMessages(container.client, {
        messages: ids.map((messageId) => ({ channelId, messageId })),
      }).catch(() => 0);
      outcome.deleted = { done, attempted: ids.length };
    }
  }

  // 2. Short self-deleting notice in the channel.
  if (actions.has('notice') && message) await sendNotice(message, hit.rule);

  // 3. Named violation (counts toward the kick). Only Spam records violations.
  let violationId: string | undefined;
  let kickDue = false;
  if (actions.has('violation') && hit.rule === 'spam') {
    const recorded = addViolation(userId, 'spam');
    // A burst counts once (see addViolation); later hits only delete.
    if (!recorded.folded) {
      violationId = recorded.id;
      kickDue = recorded.kick;
      await persistViolation(recorded, 'spam', botId, userId, reason);
      outcome.violation = {
        count: recorded.count,
        threshold: automodRulesConfig.spamKickThreshold,
        windowHours: Math.round(automodRulesConfig.spamKickWindowMs / 3_600_000),
      };
    }
  }

  // 4. Timeout.
  let autoTimedOut = false;
  // Already in the automod's timeout: don't restart it for every message of the
  // burst. Checked against the live member too, so a timeout a moderator lifted
  // early (by command, by hand or with Not spam) doesn't block the next one.
  const live = guild.members.cache.get(userId);
  const alreadyTimedOut = automodTimeoutActive(userId) && (live ? live.isCommunicationDisabled() : true);
  if (actions.has('timeout') && !kickDue && !alreadyTimedOut) {
    const ms = hit.rule === 'spam' ? automodRulesConfig.spamTimeoutMs : automodConfig.timeoutMs;
    autoTimedOut = await timeoutFor(guild, member, userId, ms, reason);
    if (autoTimedOut) {
      noteAutomodTimeout(userId, Date.now() + ms);
      outcome.timedOutMs = ms;
      await logModerationAction(botId, userId, 'automod-timeout', reason);
    } else outcome.timeoutFailed = true;
  }

  // 6. DM, after the timeout so it says what happened, and before a kick
  // (a kicked user can no longer be messaged).
  if (actions.has('dm')) {
    const user = member?.user ?? (await container.client.users.fetch(userId).catch(() => null));
    const text =
      hit.rule === 'spam'
        ? spamDm({
            inName: hit.trigger === 'joinName',
            timedOutMs: outcome.timedOutMs,
            kicking: kickDue,
            violationRecorded: Boolean(outcome.violation),
          })
        : `In the Arduino server, ${NOTICE_TEXT[hit.rule]}`;
    const sent = await user?.send(text).then(() => true).catch(() => false);
    if (!sent) outcome.dmFailed = true;
  }

  // 7. Violation threshold reached: kick.
  if (kickDue) {
    const kicked = await kick(guild, member, userId, `${reason}; ${outcome.violation?.count} spam violations`);
    if (kicked) {
      outcome.kicked = true;
      await logModerationAction(botId, userId, 'automod-kick', `automod: ${outcome.violation?.count} spam violations`);
    } else {
      outcome.kickFailed = true;
      // Fall back to the rule's timeout so the user is at least stopped.
      if (actions.has('timeout')) {
        autoTimedOut = await timeoutFor(guild, member, userId, automodRulesConfig.spamTimeoutMs, reason);
        if (autoTimedOut) {
          noteAutomodTimeout(userId, Date.now() + automodRulesConfig.spamTimeoutMs);
          outcome.timedOutMs = automodRulesConfig.spamTimeoutMs;
        }
      }
    }
  }

  if (outcome.deleted && actions.has('alert')) await logModerationAction(botId, userId, 'automod-delete', reason);

  // 7. Alert moderators (always when the bot timed out or kicked someone).
  const escalated = autoTimedOut || outcome.kicked || outcome.kickFailed || outcome.timeoutFailed;
  if (actions.has('alert') || escalated) {
    const key = `${userId}:${hit.rule}`;
    const now = Date.now();
    const last = lastAlert.get(key);
    if (escalated || !last || now - last >= automodConfig.alertCooldownMs) {
      lastAlert.set(key, now);
      const incident = createRuleIncident({
        userId,
        guildId: guild.id,
        rule: hit.rule,
        hit,
        channelId,
        messageId: message?.id ?? target.messageId,
        excerpt: target.excerpt ?? message?.content,
        violationId,
        autoTimedOut,
        kicked: Boolean(outcome.kicked),
      });
      await postAlert(buildRuleAlertPayload(incident, member, outcome));
    }
  }

  container.logger.info(`Automod rules: ${reason} for ${userId}${channelId ? ` in ${channelId}` : ''}.`);
  return outcome;
}
