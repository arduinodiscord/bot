import { container } from '@sapphire/framework';
import {
  MessageFlags,
  type ChatInputCommandInteraction,
  type Client,
  type GuildMember,
  type User,
} from 'discord.js';
import { config } from '../config';
import { logModerationAction } from '../automod/console';
import { buildModActionEmbed, type ModActionEntry } from './embeds';
import { checkHierarchy } from './hierarchy';

/** Longest reason a moderator can type (keeps embeds and audit logs in bounds). */
export const REASON_MAX = 500;

/** Reply ephemerally, or edit the deferred reply. */
export function respond(
  interaction: ChatInputCommandInteraction,
  content: string
) {
  return interaction.deferred || interaction.replied
    ? interaction.editReply({ content, allowedMentions: { parse: [] } })
    : interaction.reply({
        content,
        flags: MessageFlags.Ephemeral,
        allowedMentions: { parse: [] },
      });
}

/**
 * Runtime permission check (commands are also gated by default member
 * permissions, which server admins can override). Checks the moderator and
 * the bot. Returns a refusal message or null.
 */
export function missingPermission(
  interaction: ChatInputCommandInteraction,
  flag: bigint,
  name: string,
  botNeedsIt = true
): string | null {
  if (!interaction.memberPermissions?.has(flag))
    return `You need the ${name} permission to use this.`;
  if (botNeedsIt && !interaction.appPermissions.has(flag))
    return `I need the ${name} permission to do that.`;
  return null;
}

/**
 * Resolve the target as a member and apply the hierarchy rules. With
 * `requireMember`, a user who isn't in the server is refused.
 */
export async function resolveTarget(
  interaction: ChatInputCommandInteraction<'cached'>,
  user: User,
  options: { botActs: boolean; requireMember: boolean }
): Promise<{ member: GuildMember | null } | { error: string }> {
  const guild = interaction.guild;
  const member = await guild.members.fetch(user.id).catch(() => null);
  if (!member && options.requireMember)
    return { error: `<@${user.id}> isn't in this server.` };
  const problem = await checkHierarchy(
    guild,
    interaction.member,
    user.id,
    member,
    options.botActs
  );
  return problem ? { error: problem } : { member };
}

/** Reason for Discord's audit log: who did it and why, within 512 chars. */
export const auditReason = (moderator: User, reason: string | null): string =>
  `${moderator.tag}: ${reason || 'No reason given'}`.slice(0, 512);

/**
 * DM a user about an action taken against them. Best effort: closed DMs or
 * a blocked bot must never fail the command. Returns whether it was delivered.
 */
export async function notifyUser(user: User, content: string): Promise<boolean> {
  if (user.bot) return false;
  return user
    .send({ content, allowedMentions: { parse: [] } })
    .then(() => true)
    .catch(() => false);
}

/**
 * Record a moderation action: write a ModerationAction row (no-op without a
 * database) and post an embed to the mod-action log channel (skipped when no
 * channel is configured). Never throws. Resolves to the row id, if stored.
 */
export async function recordModAction(
  client: Client,
  entry: ModActionEntry
): Promise<string | null> {
  const recordId = await logModerationAction(
    entry.moderatorId,
    entry.targetId,
    entry.action,
    entry.reason ?? ''
  );
  await postModActionLog(client, { ...entry, recordId });
  return recordId;
}

/** Post an action embed to the mod-action log channel, if one is configured. */
export async function postModActionLog(
  client: Client,
  entry: ModActionEntry
): Promise<void> {
  if (!config.modActionLogChannelId) return;
  try {
    const channel = await client.channels
      .fetch(config.modActionLogChannelId)
      .catch(() => null);
    if (!channel?.isSendable()) {
      container.logger.warn(
        `Moderation: log channel ${config.modActionLogChannelId} is not a sendable channel.`
      );
      return;
    }
    await channel.send({
      embeds: [buildModActionEmbed(entry)],
      allowedMentions: { parse: [] },
    });
  } catch (error) {
    container.logger.error('Moderation: posting to the action log failed:', error);
  }
}
