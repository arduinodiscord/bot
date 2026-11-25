import { ApplicationCommandRegistry, Command } from '@sapphire/framework';
import {
  InteractionContextType,
  MessageFlags,
  PermissionFlagsBits,
  type GuildMember,
} from 'discord.js';
import { getPrisma } from '../utils/db';
import { warnEscalationConfig } from '../utils/config';
import {
  REASON_MAX,
  missingPermission,
  notifyUser,
  recordModAction,
  resolveTarget,
  respond,
} from '../utils/moderation/actions';
import { clip, shortId } from '../utils/moderation/embeds';
import { escalationDue, escalationWindowStart } from '../utils/moderation/escalation';
import { formatDuration, parseTimeoutDuration } from '../utils/moderation/duration';
import { countActiveWarnings } from '../utils/moderation/store';

/** /warn: record a warning, DM the user, log it, and optionally escalate. */
export class WarnCommand extends Command {
  public constructor(context: Command.Context, options: Command.Options) {
    super(context, {
      ...options,
      name: 'warn',
      description: 'Warn a member: records it, DMs them and logs it.',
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
          option.setName('user').setDescription('Member to warn').setRequired(true)
        )
        .addStringOption((option) =>
          option
            .setName('reason')
            .setDescription('Why they are being warned (sent to them)')
            .setMaxLength(REASON_MAX)
            .setRequired(true)
        )
    );
  }

  public override async chatInputRun(interaction: Command.ChatInputCommandInteraction) {
    if (!interaction.inCachedGuild()) return respond(interaction, 'This only works in the server.');
    // The bot needs Moderate Members only if escalation times someone out;
    // that path reports its own failure.
    const denied = missingPermission(
      interaction,
      PermissionFlagsBits.ModerateMembers,
      'Moderate Members',
      false
    );
    if (denied) return respond(interaction, denied);

    const user = interaction.options.getUser('user', true);
    const reason = interaction.options.getString('reason', true);
    const target = await resolveTarget(interaction, user, {
      botActs: false,
      requireMember: true,
    });
    if ('error' in target) return respond(interaction, target.error);

    await interaction.deferReply({ flags: MessageFlags.Ephemeral });

    const recordId = await recordModAction(interaction.client, {
      action: 'warn',
      moderatorId: interaction.user.id,
      targetId: user.id,
      reason,
    });

    const escalation = recordId
      ? await this.escalate(target.member!, interaction.client.user.id)
      : null;

    let dm = `You have been warned in **${interaction.guild.name}**.\nReason: ${clip(reason, REASON_MAX)}`;
    if (escalation?.timedOut)
      dm += `\nYou now have ${escalation.count} active warnings, so you have been timed out for ${escalation.duration}.`;
    const delivered = await notifyUser(user, dm);

    const lines = [
      recordId
        ? `Warned <@${user.id}> (warning \`${shortId(recordId)}\`).`
        : `Warned <@${user.id}>. No database is configured (or saving failed), so this warning is not stored and won't show in /warnings.`,
      delivered ? 'They were notified by DM.' : "I couldn't DM them (their DMs may be closed).",
    ];
    if (escalation) lines.push(escalation.message);
    return respond(interaction, lines.join('\n'));
  }

  /**
   * Auto-timeout when active warnings in the window reach the threshold.
   * Returns a line for the moderator's reply, or null when nothing happened.
   */
  private async escalate(
    member: GuildMember,
    botId: string
  ): Promise<{ message: string; timedOut: boolean; count: number; duration: string } | null> {
    const { threshold, windowDays } = warnEscalationConfig;
    const prisma = getPrisma();
    if (!prisma || threshold <= 0) return null;

    const count = await countActiveWarnings(
      prisma,
      member.id,
      escalationWindowStart(Date.now(), windowDays)
    ).catch((error) => {
      this.container.logger.error('Moderation: counting warnings failed:', error);
      return 0;
    });
    if (!escalationDue(count, threshold)) return null;

    const parsed = parseTimeoutDuration(warnEscalationConfig.duration);
    if ('error' in parsed) {
      this.container.logger.warn(
        `Moderation: moderation.warnTimeoutDuration "${warnEscalationConfig.duration}" is invalid; skipping escalation.`
      );
      return {
        message: `They have ${count} active warnings (threshold ${threshold}), but moderation.warnTimeoutDuration is invalid, so no timeout was applied.`,
        timedOut: false,
        count,
        duration: '',
      };
    }
    const duration = formatDuration(parsed.ms);
    const reason = `Automatic: ${count} active warnings in ${windowDays} days (threshold ${threshold})`;

    const timedOut =
      member.moderatable &&
      (await member
        .timeout(parsed.ms, reason)
        .then(() => true)
        .catch((error) => {
          this.container.logger.warn(`Moderation: escalation timeout of ${member.id} failed:`, error);
          return false;
        }));

    if (!timedOut)
      return {
        message: `They have ${count} active warnings (threshold ${threshold}), but I couldn't time them out. Check my Moderate Members permission and role position.`,
        timedOut: false,
        count,
        duration,
      };

    await recordModAction(this.container.client, {
      action: 'timeout',
      moderatorId: botId,
      targetId: member.id,
      reason: `${reason} [${duration}]`,
      extra: [{ name: 'Duration', value: duration }],
    });
    return {
      message: `They reached ${count} active warnings (threshold ${threshold}), so I timed them out for ${duration}.`,
      timedOut: true,
      count,
      duration,
    };
  }
}
