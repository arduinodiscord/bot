import { ApplicationCommandRegistry, Command } from '@sapphire/framework';
import { InteractionContextType, MessageFlags, PermissionFlagsBits } from 'discord.js';
import {
  REASON_MAX,
  auditReason,
  missingPermission,
  recordModAction,
  resolveTarget,
  respond,
} from '../utils/moderation/actions';
import { joinReply, recordNote } from '../utils/moderation/outcome';

/** /untimeout: lift a member's timeout early. */
export class UntimeoutCommand extends Command {
  /** `alias` lets a subclass register the same command under another name (/unmute). */
  public constructor(
    context: Command.Context,
    options: Command.Options,
    alias?: { name: string; description: string }
  ) {
    super(context, {
      ...options,
      name: alias?.name ?? 'untimeout',
      description: alias?.description ?? "Remove a member's timeout.",
    });
  }

  public override registerApplicationCommands(registry: ApplicationCommandRegistry) {
    registry.registerChatInputCommand((builder) =>
      builder
        .setName(this.name)
        .setDescription(this.description)
        .setDefaultMemberPermissions(PermissionFlagsBits.ModerateMembers)
        .setContexts(InteractionContextType.Guild)
        .addUserOption((option) =>
          option.setName('user').setDescription('Member whose timeout to remove').setRequired(true)
        )
        .addStringOption((option) =>
          option.setName('reason').setDescription('Why').setMaxLength(REASON_MAX)
        )
    );
  }

  public override async chatInputRun(interaction: Command.ChatInputCommandInteraction) {
    if (!interaction.inCachedGuild()) return respond(interaction, 'This only works in the server.');
    const denied = missingPermission(interaction, PermissionFlagsBits.ModerateMembers, 'Timeout Members');
    if (denied) return respond(interaction, denied);

    const user = interaction.options.getUser('user', true);
    const reason = interaction.options.getString('reason');
    const target = await resolveTarget(interaction, user, { botActs: true, requireMember: true });
    if ('error' in target) return respond(interaction, target.error);
    const member = target.member!;
    if (!member.isCommunicationDisabled())
      return respond(interaction, `<@${user.id}> isn't timed out.`);
    if (!member.moderatable)
      return respond(interaction, "I can't change their timeout: they may be an administrator, or their highest role is above mine.");

    await interaction.deferReply({ flags: MessageFlags.Ephemeral });
    try {
      await member.timeout(null, auditReason(interaction.user, reason));
    } catch (error) {
      this.container.logger.warn(`/untimeout of ${user.id} failed:`, error);
      return respond(interaction, `Removing the timeout from <@${user.id}> failed. Check my Timeout Members permission and role position.`);
    }
    const recorded = await recordModAction(interaction.client, {
      action: 'untimeout',
      moderatorId: interaction.user.id,
      targetId: user.id,
      reason,
    });
    return respond(
      interaction,
      joinReply(`Removed the timeout from <@${user.id}>.`, recordNote(recorded))
    );
  }
}
