import { ApplicationCommandRegistry, Command } from '@sapphire/framework';
import {
  InteractionContextType,
  MessageFlags,
  PermissionFlagsBits,
  TimestampStyles,
  time,
} from 'discord.js';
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
import { formatDuration, parseBanDuration } from '../utils/moderation/duration';
import { activeTempBan, cancelTempBans, scheduleTempBan } from '../utils/moderation/tempBans';
import { getPrisma } from '../utils/db';
import { warnEscalationConfig } from '../utils/config';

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

/** "<date> (in 7 days)" for a ban end time. */
const endsAt = (at: Date): string =>
  `${time(at, TimestampStyles.LongDateTime)} (${time(at, TimestampStyles.RelativeTime)})`;

/**
 * /ban: ban a user, in the server or not (paste an ID into the user option).
 * With `duration`, the ban is temporary: the unban is scheduled in the
 * database and lifted by the temp-ban sweep, even across restarts.
 */
export class BanCommand extends Command {
  public constructor(context: Command.Context, options: Command.Options) {
    super(context, {
      ...options,
      name: 'ban',
      description: 'Ban a user, optionally for a set time. Works by ID for users not in the server.',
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
        .addStringOption((option) =>
          option
            .setName('duration')
            .setDescription('Make it temporary, e.g. 12h, 7d or 2w (up to 365d). Leave empty for a permanent ban.')
            .setMaxLength(32)
        )
        .addIntegerOption((option) =>
          option
            .setName('delete_messages')
            .setDescription('How much of their recent message history to delete (default: none)')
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
    const durationText = interaction.options.getString('duration');
    const prisma = getPrisma();

    let durationMs: number | null = null;
    if (durationText) {
      if (!prisma)
        return respond(
          interaction,
          "Temporary bans need a database to remember when to unban, and none is configured. Leave the duration out for a permanent ban."
        );
      const parsed = parseBanDuration(durationText);
      if ('error' in parsed) return respond(interaction, parsed.error);
      durationMs = parsed.ms;
    }

    const target = await resolveTarget(interaction, user, { botActs: true, requireMember: false });
    if ('error' in target) return respond(interaction, target.error);
    if (target.member && !target.member.bannable)
      return respond(interaction, "I can't ban them: their highest role is above mine. Move my role higher.");

    await interaction.deferReply({ flags: MessageFlags.Ephemeral });
    const guildId = interaction.guild.id;
    const unbanAt = durationMs === null ? null : new Date(Date.now() + durationMs);
    const existing = await interaction.guild.bans.fetch({ user: user.id, force: true }).catch(() => null);
    if (existing) return this.changeExistingBan(interaction, user.id, reason, unbanAt);

    // DM first, and only members: after the ban we can no longer reach them.
    const delivered = target.member
      ? await notifyUser(
          user,
          `You have been banned from **${interaction.guild.name}**.\nReason: ${clip(reason, REASON_MAX)}` +
            (unbanAt ? `\nThis ban ends ${endsAt(unbanAt)}.` : '') +
            // A banned user shares no server with the bot, so Discord won't
            // let them DM it: appeals have to go somewhere else.
            (warnEscalationConfig.banAppealText ? `\n${warnEscalationConfig.banAppealText}` : '')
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
        `Banning <@${user.id}> failed. Check my Ban Members permission and role position.${delivered ? ' They may already have received the ban DM.' : ''}`
      );
    }

    const deleted = DELETE_CHOICES.find((c) => c.value === deleteMessageSeconds)?.name ?? 'None';
    const recorded = await recordModAction(interaction.client, {
      action: 'ban',
      moderatorId: interaction.user.id,
      targetId: user.id,
      // Like timeouts, the duration goes in brackets so /warnings shows it.
      reason: unbanAt ? `${reason} [${formatDuration(durationMs!)}]` : reason,
      extra: [
        { name: 'Messages deleted', value: deleteMessageSeconds ? deleted : 'None' },
        ...(unbanAt
          ? [{ name: 'Ends', value: `${endsAt(unbanAt)} [${formatDuration(durationMs!)}]` }]
          : []),
        ...(target.member ? [] : [{ name: 'Note', value: 'Not in the server (banned by ID)' }]),
      ],
    });

    // Schedule the unban, or clear a stale schedule left from an earlier temp ban.
    let scheduleNote = '';
    if (prisma) {
      try {
        if (unbanAt)
          await scheduleTempBan(prisma, {
            userId: user.id,
            guildId,
            unbanAt,
            moderatorId: interaction.user.id,
            reason,
            moderationActionId: recorded.recordId,
          });
        else await cancelTempBans(prisma, user.id, guildId);
      } catch (error) {
        this.container.logger.error(`/ban: scheduling the unban of ${user.id} failed:`, error);
        if (unbanAt)
          scheduleNote = `Saving the unban time failed, so they will **not** be unbanned automatically. Unban them with /unban ${endsAt(unbanAt)}.`;
      }
    }

    const dmNote = !target.member
      ? 'They were not in the server, so no DM was sent.'
      : delivered
        ? 'They were notified by DM.'
        : "I couldn't DM them.";
    return respond(
      interaction,
      joinReply(
        `Banned <@${user.id}>${unbanAt ? ` until ${endsAt(unbanAt)}` : ''}. ${dmNote}`,
        scheduleNote,
        recordNote(recorded)
      )
    );
  }

  /**
   * /ban of someone already banned: with a duration, set (or move) the end of
   * the ban; without one, make a temporary ban permanent. Otherwise there is
   * nothing to do.
   */
  private async changeExistingBan(
    interaction: Command.ChatInputCommandInteraction<'cached'>,
    userId: string,
    reason: string,
    unbanAt: Date | null
  ) {
    const prisma = getPrisma();
    const guildId = interaction.guild.id;
    const current = prisma ? await activeTempBan(prisma, userId, guildId).catch(() => null) : null;
    if (!prisma || (!unbanAt && !current)) return respond(interaction, `<@${userId}> is already banned.`);

    try {
      if (unbanAt)
        await scheduleTempBan(prisma, {
          userId,
          guildId,
          unbanAt,
          moderatorId: interaction.user.id,
          reason,
          moderationActionId: null,
        });
      else await cancelTempBans(prisma, userId, guildId);
    } catch (error) {
      this.container.logger.error(`/ban: changing the ban of ${userId} failed:`, error);
      return respond(interaction, `<@${userId}> is already banned, and changing when the ban ends failed. Try again in a moment.`);
    }

    const change = unbanAt ? `Now ends ${endsAt(unbanAt)}` : 'Now permanent';
    const recorded = await recordModAction(interaction.client, {
      action: 'ban',
      moderatorId: interaction.user.id,
      targetId: userId,
      reason,
      extra: [
        { name: 'Ban changed', value: change },
        ...(current ? [{ name: 'Was ending', value: endsAt(current.unbanAt) }] : []),
      ],
    });
    return respond(
      interaction,
      joinReply(
        `<@${userId}> was already banned. ${unbanAt ? `The ban now ends ${endsAt(unbanAt)}.` : 'The ban is now permanent.'}`,
        recordNote(recorded)
      )
    );
  }
}
