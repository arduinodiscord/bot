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
import { joinReply, recordNote } from '../utils/moderation/outcome';
import { clip } from '../utils/moderation/embeds';

/** /kick: remove a member from the server (they can rejoin). */
export class KickCommand extends Command {
  public constructor(context: Command.Context, options: Command.Options) {
    super(context, {
      ...options,
      name: 'kick',
      description: 'Kick a member from the server.',
    });
  }

  public override registerApplicationCommands(registry: ApplicationCommandRegistry) {
    registry.registerChatInputCommand((builder) =>
      builder
        .setName(this.name)
        .setDescription(this.description)
        .setDefaultMemberPermissions(PermissionFlagsBits.ManageMessages)
        .setContexts(InteractionContextType.Guild)
        .addUserOption((option) =>
          option.setName('user').setDescription('Member to kick').setRequired(true)
        )
        .addStringOption((option) =>
          option
            .setName('reason')
            .setDescription('Why (sent to them)')
            .setMaxLength(REASON_MAX)
            .setRequired(true)
        )
    );
  }

  public override async chatInputRun(interaction: Command.ChatInputCommandInteraction) {
    if (!interaction.inCachedGuild()) return respond(interaction, 'This only works in the server.');
    const denied = missingPermission(interaction, PermissionFlagsBits.KickMembers, 'Kick Members');
    if (denied) return respond(interaction, denied);

    const user = interaction.options.getUser('user', true);
    const reason = interaction.options.getString('reason', true);
    const target = await resolveTarget(interaction, user, { botActs: true, requireMember: true });
    if ('error' in target) return respond(interaction, target.error);
    const member = target.member!;
    if (!member.kickable) return respond(interaction, "I can't kick them: their highest role is above mine. Move my role higher.");

    await interaction.deferReply({ flags: MessageFlags.Ephemeral });
    // DM first: once kicked we usually share no server and can't reach them.
    const delivered = await notifyUser(
      user,
      `You have been kicked from **${interaction.guild.name}**.\nReason: ${clip(reason, REASON_MAX)}`
    );
    try {
      await member.kick(auditReason(interaction.user, reason));
    } catch (error) {
      this.container.logger.warn(`/kick of ${user.id} failed:`, error);
      return respond(
        interaction,
        `Kicking <@${user.id}> failed. Check my Kick Members permission and role position.${delivered ? ' They may already have received the kick DM.' : ''}`
      );
    }
    const recorded = await recordModAction(interaction.client, {
      action: 'kick',
      moderatorId: interaction.user.id,
      targetId: user.id,
      reason,
    });
    return respond(
      interaction,
      joinReply(
        `Kicked <@${user.id}>. ${delivered ? 'They were notified by DM.' : "I couldn't DM them."}`,
        recordNote(recorded)
      )
    );
  }
}
