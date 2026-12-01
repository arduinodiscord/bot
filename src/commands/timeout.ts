import { ApplicationCommandRegistry, Command } from '@sapphire/framework';
import {
  InteractionContextType,
  MessageFlags,
  PermissionFlagsBits,
  TimestampStyles,
  time,
  type AutocompleteInteraction,
} from 'discord.js';
import { joinReply, recordNote } from '../utils/moderation/outcome';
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
import {
  DURATION_SUGGESTIONS,
  formatDuration,
  parseTimeoutDuration,
} from '../utils/moderation/duration';

/** /timeout: time a member out for a typed or suggested duration (max 28 days). */
export class TimeoutCommand extends Command {
  /** `alias` lets a subclass register the same command under another name (/mute). */
  public constructor(
    context: Command.Context,
    options: Command.Options,
    alias?: { name: string; description: string }
  ) {
    super(context, {
      ...options,
      name: alias?.name ?? 'timeout',
      description: alias?.description ?? 'Time out a member (up to 28 days).',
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
          option.setName('user').setDescription('Member to time out').setRequired(true)
        )
        .addStringOption((option) =>
          option
            .setName('duration')
            .setDescription('How long, e.g. 10m, 1h, 1d or 1h30m. A plain number is minutes. Up to 28d.')
            .setMaxLength(32)
            .setAutocomplete(true)
            .setRequired(true)
        )
        .addStringOption((option) =>
          option
            .setName('reason')
            .setDescription('Why (sent to them)')
            .setMaxLength(REASON_MAX)
        )
    );
  }

  public override async autocompleteRun(interaction: AutocompleteInteraction) {
    const typed = String(interaction.options.getFocused()).trim().toLowerCase();
    const parsed = typed ? parseTimeoutDuration(typed, { bareMinutes: true }) : null;
    const choices =
      parsed && 'ms' in parsed
        ? [{ name: `${typed} (${formatDuration(parsed.ms)})`, value: typed }]
        : [];
    for (const suggestion of DURATION_SUGGESTIONS)
      if (!typed || suggestion.value.startsWith(typed) || suggestion.name.includes(typed))
        if (!choices.some((c) => c.value === suggestion.value)) choices.push(suggestion);
    return interaction.respond(choices.slice(0, 25)).catch(() => undefined);
  }

  public override async chatInputRun(interaction: Command.ChatInputCommandInteraction) {
    if (!interaction.inCachedGuild()) return respond(interaction, 'This only works in the server.');
    const denied = missingPermission(interaction, PermissionFlagsBits.ModerateMembers, 'Timeout Members');
    if (denied) return respond(interaction, denied);

    const user = interaction.options.getUser('user', true);
    const reason = interaction.options.getString('reason');
    const parsed = parseTimeoutDuration(interaction.options.getString('duration', true), {
      bareMinutes: true,
    });
    if ('error' in parsed) return respond(interaction, parsed.error);

    const target = await resolveTarget(interaction, user, { botActs: true, requireMember: true });
    if ('error' in target) return respond(interaction, target.error);
    const member = target.member!;
    if (!member.moderatable)
      return respond(interaction, "I can't time them out: they may be an administrator, or their highest role is above mine.");

    await interaction.deferReply({ flags: MessageFlags.Ephemeral });
    const duration = formatDuration(parsed.ms);
    // A moderator chose this duration, so it is applied even if it is
    // shorter than the current timeout; the reply says what it replaced.
    const replacedUntil = member.isCommunicationDisabled()
      ? member.communicationDisabledUntilTimestamp
      : null;
    try {
      await member.timeout(parsed.ms, auditReason(interaction.user, reason));
    } catch (error) {
      this.container.logger.warn(`/timeout of ${user.id} failed:`, error);
      return respond(interaction, `Timing out <@${user.id}> failed. Check my Timeout Members permission and role position.`);
    }

    const recorded = await recordModAction(interaction.client, {
      action: 'timeout',
      moderatorId: interaction.user.id,
      targetId: user.id,
      reason: `${reason || 'No reason given'} [${duration}]`,
      extra: [
        { name: 'Duration', value: duration },
        ...(replacedUntil
          ? [{ name: 'Replaced timeout until', value: time(Math.floor(replacedUntil / 1000), TimestampStyles.ShortDateTime) }]
          : []),
      ],
    });
    const delivered = await notifyUser(
      user,
      `You have been timed out in **${interaction.guild.name}** for ${duration}.` +
        (reason ? `\nReason: ${clip(reason, REASON_MAX)}` : '')
    );
    return respond(
      interaction,
      joinReply(
        `Timed out <@${user.id}> for ${duration}. ${delivered ? 'They were notified by DM.' : "I couldn't DM them."}`,
        replacedUntil !== null &&
          `This replaces an existing timeout until ${time(Math.floor(replacedUntil / 1000), TimestampStyles.ShortDateTime)}.`,
        recordNote(recorded)
      )
    );
  }
}
