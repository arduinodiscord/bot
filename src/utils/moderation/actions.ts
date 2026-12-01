import { requireLevel } from '../interactionRoles';
import { container } from '@sapphire/framework';
import {
  MessageFlags,
  PermissionFlagsBits,
  type ChatInputCommandInteraction,
  type Client,
  type GuildMember,
  type User,
} from 'discord.js';
import { config } from '../config';
import { getPrisma } from '../db';
import { logModerationAction } from '../automod/console';
import { buildModActionEmbed, type ModActionEntry } from './embeds';
import { checkHierarchy } from './hierarchy';
import { lookupMember, type LogPostResult, type RecordOutcome } from './outcome';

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
 * Runtime access check. Who may act is role based (src/utils/roles.ts):
 * message management (Manage Messages actions) needs helper, every member
 * action needs moderator. The bot itself still needs the Discord permission
 * `flag` to carry it out. Returns a refusal message or null.
 */
export function missingPermission(
  interaction: ChatInputCommandInteraction,
  flag: bigint,
  name: string,
  botNeedsIt = true
): string | null {
  const refusal = requireLevel(interaction, flag === PermissionFlagsBits.ManageMessages ? 'helper' : 'moderator');
  if (refusal) return refusal;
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
  // Only "Unknown Member" means they aren't here; any other failure must not
  // silently skip the rank check below (a /ban by ID would then ignore roles).
  const lookup = await lookupMember(() => guild.members.fetch(user.id));
  if ('error' in lookup) return lookup;
  const { member } = lookup;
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
 * channel is configured). Never throws. The outcome says what failed, so the
 * command can tell the moderator instead of reporting plain success (see
 * recordNote).
 */
export async function recordModAction(
  client: Client,
  entry: ModActionEntry
): Promise<RecordOutcome> {
  const recordId = await logModerationAction(
    entry.moderatorId,
    entry.targetId,
    entry.action,
    entry.reason ?? ''
  );
  // logModerationAction returns null both without a database and on failure.
  const saveFailed = recordId === null && getPrisma() !== null;
  const posted = await sendModActionLog(client, { ...entry, recordId });
  // Remember where the log embed is, so /reason can edit it later. Best effort.
  const prisma = getPrisma();
  if (recordId && posted.message && prisma)
    await prisma.moderationAction
      .update({
        where: { id: recordId },
        data: { logChannelId: posted.message.channelId, logMessageId: posted.message.id },
      })
      .catch((error) => container.logger.warn('Moderation: saving the log message id failed:', error));
  return { recordId, saveFailed, logFailed: posted.result === 'failed' };
}

/** Post an action embed to the mod-action log channel, if one is configured. */
export async function postModActionLog(
  client: Client,
  entry: ModActionEntry
): Promise<LogPostResult> {
  return (await sendModActionLog(client, entry)).result;
}

/** The mod-action log channel, or null (logged) when it is set but unusable. */
export async function modActionLogChannel(client: Client) {
  const channel = await client.channels.fetch(config.modActionLogChannelId).catch(() => null);
  if (channel?.isSendable()) return channel;
  container.logger.warn(
    `Moderation: log channel ${config.modActionLogChannelId} is not a sendable channel.`
  );
  return null;
}

async function sendModActionLog(
  client: Client,
  entry: ModActionEntry
): Promise<{ result: LogPostResult; message?: { id: string; channelId: string } }> {
  if (!config.modActionLogChannelId) return { result: 'skipped' };
  try {
    const channel = await modActionLogChannel(client);
    if (!channel) return { result: 'failed' };
    const message = await channel.send({
      embeds: [buildModActionEmbed(entry)],
      allowedMentions: { parse: [] },
    });
    return { result: 'posted', message: { id: message.id, channelId: message.channelId } };
  } catch (error) {
    container.logger.error('Moderation: posting to the action log failed:', error);
    return { result: 'failed' };
  }
}
