import { ApplicationCommandRegistry, Command } from '@sapphire/framework';
import {
  InteractionContextType,
  MessageFlags,
  PermissionFlagsBits,
  TimestampStyles,
  time,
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
import {
  escalationDue,
  escalationWindowStart,
  existingTimeoutCovers,
} from '../utils/moderation/escalation';
import { formatDuration, parseTimeoutDuration } from '../utils/moderation/duration';
import { joinReply, recordNote } from '../utils/moderation/outcome';
import { countActiveWarnings } from '../utils/moderation/store';

interface Escalation {
  /** Line for the moderator's reply. */
  message: string;
  timedOut: boolean;
  count: number;
  duration: string;
  /** Note about the escalation timeout's own record, if that partly failed. */
  note?: string;
}

/** /warn: record a warning, DM the user, log it, and optionally escalate. */
export class WarnCommand extends Command {
  public constructor(context: Command.Context, options: Command.Options) {
    super(context, {
      ...options,
      name: 'warn',
      description: 'Warn a member. They get a DM and the warning goes in their history.',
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
      'Timeout Members',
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

    const recorded = await recordModAction(interaction.client, {
      action: 'warn',
      moderatorId: interaction.user.id,
      targetId: user.id,
      reason,
    });
    const { recordId } = recorded;

    const escalation = recordId
      ? await this.escalate(target.member!, interaction.client.user.id)
      : null;

    let dm = `You have been warned in **${interaction.guild.name}**.\nReason: ${clip(reason, REASON_MAX)}`;
    if (escalation?.timedOut)
      dm += `\nYou now have ${escalation.count} active warnings, so you have been timed out for ${escalation.duration}.`;
    const delivered = await notifyUser(user, dm);

    const head = recordId
      ? `Warned <@${user.id}> (warning \`${shortId(recordId)}\`).`
      : recorded.saveFailed
        ? `Warned <@${user.id}>, but saving the warning failed, so it won't show in /warnings and can't lead to an automatic timeout.`
        : `Warned <@${user.id}>. No database is configured, so this warning is not stored and won't show in /warnings.`;
    return respond(
      interaction,
      joinReply(
        head,
        delivered ? 'They were notified by DM.' : "I couldn't DM them (their DMs may be closed).",
        escalation?.message,
        // The save failure is already in the head line; only add the log note.
        recordNote({ saveFailed: false, logFailed: recorded.logFailed }),
        escalation?.note
      )
    );
  }

  /**
   * Auto-timeout when active warnings in the window reach the threshold.
   * Returns a line for the moderator's reply, or null when nothing happened.
   */
  private async escalate(member: GuildMember, botId: string): Promise<Escalation | null> {
    const { threshold, windowDays } = warnEscalationConfig;
    const prisma = getPrisma();
    if (!prisma || threshold <= 0) return null;

    let count: number;
    try {
      count = await countActiveWarnings(
        prisma,
        member.id,
        escalationWindowStart(Date.now(), windowDays)
      );
    } catch (error) {
      this.container.logger.error('Moderation: counting warnings failed:', error);
      return {
        message: "I couldn't check their warning count, so no automatic timeout was given.",
        timedOut: false,
        count: 0,
        duration: '',
      };
    }
    if (!escalationDue(count, threshold)) return null;

    const parsed = parseTimeoutDuration(warnEscalationConfig.duration);
    if ('error' in parsed) {
      this.container.logger.warn(
        `Moderation: moderation.warnTimeoutDuration "${warnEscalationConfig.duration}" is invalid; skipping escalation.`
      );
      return {
        message: `They have ${count} active warnings (limit ${threshold}), but the moderation.warnTimeoutDuration setting is invalid, so no timeout was given. A manager can fix it with /settings.`,
        timedOut: false,
        count,
        duration: '',
      };
    }
    const duration = formatDuration(parsed.ms);

    // Never shorten a timeout a moderator already gave.
    const existingUntil = member.communicationDisabledUntilTimestamp;
    if (existingTimeoutCovers(existingUntil, Date.now(), parsed.ms))
      return {
        message: `They have ${count} active warnings (limit ${threshold}). They're already timed out until ${time(Math.floor(existingUntil! / 1000), TimestampStyles.ShortDateTime)}, which is longer than ${duration}, so I left that timeout alone.`,
        timedOut: false,
        count,
        duration,
      };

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
        message: `They have ${count} active warnings (limit ${threshold}), but I couldn't time them out. Check my Timeout Members permission and role position.`,
        timedOut: false,
        count,
        duration,
      };

    const recorded = await recordModAction(this.container.client, {
      action: 'timeout',
      moderatorId: botId,
      targetId: member.id,
      reason: `${reason} [${duration}]`,
      extra: [{ name: 'Duration', value: duration }],
    });
    const note = recordNote(recorded);
    return {
      message: `They reached ${count} active warnings (limit ${threshold}), so I timed them out for ${duration}.`,
      timedOut: true,
      count,
      duration,
      note: note ? `Automatic timeout: ${note.replace(/^Note: /, '')}` : undefined,
    };
  }
}
