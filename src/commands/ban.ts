import { ApplicationCommandRegistry, Command } from '@sapphire/framework';
import { InteractionContextType, MessageFlags, PermissionFlagsBits } from 'discord.js';
import {
  REASON_MAX,
  auditReason,
  missingPermission,
  notifyUser,
  recordModAction,
  resolveTarget,
  respond,
} from '../utils/moderation/actions';
import { clip } from '../utils/moderation/embeds';
import { joinReply, recordNote } from '../utils/moderation/outcome';
import { getPrisma } from '../utils/db';
import { modmailConfig } from '../utils/config';

const HOUR = 60 * 60;

/** Choices for how much of the user's recent message history to delete. */
const DELETE_CHOICES = [
  { name: "Don't delete any", value: 0 },
  { name: 'Previous hour', value: HOUR },
  { name: 'Previous 6 hours', value: 6 * HOUR },
  { name: 'Previous 24 hours', value: 24 * HOUR },
  { name: 'Previous 3 days', value: 3 * 24 * HOUR },
  { name: 'Previous 7 days', value: 7 * 24 * HOUR },
];

/** /ban: ban a user, in the server or not (paste an ID into the user option). */
export class BanCommand extends Command {
  public constructor(context: Command.Context, options: Command.Options) {
    super(context, {
      ...options,
      name: 'ban',
      description: 'Ban a user (works by ID for users not in the server).',
    });
  }

  public override registerApplicationCommands(registry: ApplicationCommandRegistry) {
    registry.registerChatInputCommand((builder) =>
      builder
        .setName(this.name)
        .setDescription(this.description)
        .setDefaultMemberPermissions(PermissionFlagsBits.BanMembers)
        .setContexts(InteractionContextType.Guild)
        .addUserOption((option) =>
          option
            .setName('user')
            .setDescription('User to ban (paste an ID for someone not in the server)')
            .setRequired(true)
        )
        .addStringOption((option) =>
          option
            .setName('reason')
            .setDescription('Why (sent to them if they are in the server)')
            .setMaxLength(REASON_MAX)
            .setRequired(true)
        )
        .addIntegerOption((option) =>
          option
            .setName('delete_messages')
            .setDescription("How much of their recent messages to delete (default: none)")
            .addChoices(...DELETE_CHOICES)
        )
    );
  }

  public override async chatInputRun(interaction: Command.ChatInputCommandInteraction) {
    if (!interaction.inCachedGuild()) return respond(interaction, 'This only works in the server.');
    const denied = missingPermission(interaction, PermissionFlagsBits.BanMembers, 'Ban Members');
    if (denied) return respond(interaction, denied);

    const user = interaction.options.getUser('user', true);
    const reason = interaction.options.getString('reason', true);
    const deleteMessageSeconds = interaction.options.getInteger('delete_messages') ?? 0;
    const target = await resolveTarget(interaction, user, { botActs: true, requireMember: false });
    if ('error' in target) return respond(interaction, target.error);
    if (target.member && !target.member.bannable)
      return respond(interaction, "I can't ban them (they may outrank me).");

    await interaction.deferReply({ flags: MessageFlags.Ephemeral });
    const existing = await interaction.guild.bans.fetch({ user: user.id, force: true }).catch(() => null);
    if (existing) return respond(interaction, `<@${user.id}> is already banned.`);

    // DM first, and only members: after the ban we can no longer reach them.
    const delivered = target.member
      ? await notifyUser(
          user,
          `You have been banned from **${interaction.guild.name}**.\nReason: ${clip(reason, REASON_MAX)}` +
            (modmailConfig.channelId && getPrisma()
              ? '\nTo appeal, reply here: your message goes to the moderators.'
              : '')
        )
      : false;
    try {
      await interaction.guild.members.ban(user.id, {
        reason: auditReason(interaction.user, reason),
        deleteMessageSeconds,
      });
    } catch (error) {
      this.container.logger.warn(`/ban of ${user.id} failed:`, error);
      return respond(
        interaction,
        `Banning <@${user.id}> failed.${delivered ? ' They may already have received the ban DM.' : ''}`
      );
    }

    const deleted = DELETE_CHOICES.find((c) => c.value === deleteMessageSeconds)?.name ?? 'None';
    const recorded = await recordModAction(interaction.client, {
      action: 'ban',
      moderatorId: interaction.user.id,
      targetId: user.id,
      reason,
      extra: [
        { name: 'Messages deleted', value: deleteMessageSeconds ? deleted : 'None' },
        ...(target.member ? [] : [{ name: 'Note', value: 'Not in the server (banned by ID)' }]),
      ],
    });
    const dmNote = !target.member
      ? 'They were not in the server, so no DM was sent.'
      : delivered
        ? 'They were notified by DM.'
        : "I couldn't DM them.";
    return respond(interaction, joinReply(`Banned <@${user.id}>. ${dmNote}`, recordNote(recorded)));
  }
}
