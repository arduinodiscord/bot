import { ApplicationCommandRegistry, Command } from '@sapphire/framework';
import {
  DiscordAPIError,
  InteractionContextType,
  MessageFlags,
  PermissionFlagsBits,
  RESTJSONErrorCodes,
} from 'discord.js';
import {
  REASON_MAX,
  auditReason,
  missingPermission,
  recordModAction,
  respond,
} from '../utils/moderation/actions';
import { joinReply, recordNote } from '../utils/moderation/outcome';
import { cancelTempBans } from '../utils/moderation/tempBans';
import { getPrisma } from '../utils/db';

/** Discord user ids are 17-20 digit snowflakes. */
const SNOWFLAKE = /^\d{17,20}$/;

/** /unban: lift a ban by user ID. */
export class UnbanCommand extends Command {
  public constructor(context: Command.Context, options: Command.Options) {
    super(context, {
      ...options,
      name: 'unban',
      description: 'Unban a user by their ID.',
    });
  }

  public override registerApplicationCommands(registry: ApplicationCommandRegistry) {
    registry.registerChatInputCommand((builder) =>
      builder
        .setName(this.name)
        .setDescription(this.description)
        .setDefaultMemberPermissions(PermissionFlagsBits.ManageMessages)
        .setContexts(InteractionContextType.Guild)
        .addStringOption((option) =>
          option
            .setName('user_id')
            .setDescription('ID of the banned user')
            .setMinLength(17)
            .setMaxLength(20)
            .setRequired(true)
        )
        .addStringOption((option) =>
          option.setName('reason').setDescription('Why').setMaxLength(REASON_MAX)
        )
    );
  }

  public override async chatInputRun(interaction: Command.ChatInputCommandInteraction) {
    if (!interaction.inCachedGuild()) return respond(interaction, 'This only works in the server.');
    const denied = missingPermission(interaction, PermissionFlagsBits.BanMembers, 'Ban Members');
    if (denied) return respond(interaction, denied);

    const userId = interaction.options.getString('user_id', true).trim();
    if (!SNOWFLAKE.test(userId))
      return respond(interaction, "That isn't a user ID. Turn on Developer Mode, right-click the user and pick Copy User ID.");
    const reason = interaction.options.getString('reason');

    await interaction.deferReply({ flags: MessageFlags.Ephemeral });
    const ban = await interaction.guild.bans.fetch({ user: userId, force: true }).catch(() => null);
    if (!ban) {
      await this.cancelSchedule(userId, interaction.guild.id);
      return respond(interaction, `\`${userId}\` isn't banned.`);
    }
    try {
      await interaction.guild.members.unban(userId, auditReason(interaction.user, reason));
    } catch (error) {
      // The ban was lifted in the meantime (e.g. a temporary ban just ran out).
      if (error instanceof DiscordAPIError && error.code === RESTJSONErrorCodes.UnknownBan) {
        await this.cancelSchedule(userId, interaction.guild.id);
        return respond(interaction, `\`${userId}\` isn't banned any more (it was lifted a moment ago).`);
      }
      this.container.logger.warn(`/unban of ${userId} failed:`, error);
      return respond(interaction, `Unbanning \`${userId}\` failed. Check my Ban Members permission.`);
    }
    const cancelled = await this.cancelSchedule(userId, interaction.guild.id);
    const recorded = await recordModAction(interaction.client, {
      action: 'unban',
      moderatorId: interaction.user.id,
      targetId: userId,
      reason,
      extra: [
        ...(ban.reason ? [{ name: 'Original ban reason', value: ban.reason, inline: false }] : []),
        ...(cancelled ? [{ name: 'Note', value: 'Temporary ban, ended early' }] : []),
      ],
    });
    return respond(
      interaction,
      joinReply(
        `Unbanned <@${userId}> (\`${userId}\`).`,
        cancelled && 'It was a temporary ban, so its scheduled end was cancelled.',
        recordNote(recorded)
      )
    );
  }

  /** Cancel any scheduled temp-ban unban. Returns whether there was one. */
  private async cancelSchedule(userId: string, guildId: string): Promise<boolean> {
    const prisma = getPrisma();
    if (!prisma) return false;
    return cancelTempBans(prisma, userId, guildId)
      .then((count) => count > 0)
      .catch((error) => {
        this.container.logger.error(`/unban: cancelling the temp ban of ${userId} failed:`, error);
        return false;
      });
  }
}
