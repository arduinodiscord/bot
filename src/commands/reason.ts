import { isManager } from '../utils/roles';
import { ApplicationCommandRegistry, Command } from '@sapphire/framework';
import {
  EmbedBuilder,
  InteractionContextType,
  MessageFlags,
  PermissionFlagsBits,
  type Client,
} from 'discord.js';
import { getPrisma } from '../utils/db';
import { config } from '../utils/config';
import {
  REASON_MAX,
  missingPermission,
  modActionLogChannel,
  respond,
} from '../utils/moderation/actions';
import { actionLabel, clip, shortId } from '../utils/moderation/embeds';
import { EMBED_LIMITS } from '../utils/embedLimits';
import { WARNING_ID_PATTERN } from '../utils/moderation/store';
import { joinReply, lookupMember } from '../utils/moderation/outcome';
import {
  editedReason,
  findCases,
  reasonEditProblem,
  updateCaseReason,
  type CaseRow,
} from '../utils/moderation/reasonEdit';

/**
 * /reason: change the reason of a logged moderation case, by the short id
 * shown in /warnings and the action log. The previous reason is kept.
 * The log embed is updated in place when its message is known; otherwise a
 * short "reason updated" line is posted to the action log.
 */
export class ReasonCommand extends Command {
  public constructor(context: Command.Context, options: Command.Options) {
    super(context, {
      ...options,
      name: 'reason',
      description: 'Change the reason on a case (ID from /warnings or the action log).',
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
            .setName('case')
            .setDescription('Case ID (the 8-character code)')
            .setMinLength(6)
            .setMaxLength(36)
            .setRequired(true)
        )
        .addStringOption((option) =>
          option
            .setName('reason')
            .setDescription('The new reason')
            .setMaxLength(REASON_MAX)
            .setRequired(true)
        )
    );
  }

  public override async chatInputRun(interaction: Command.ChatInputCommandInteraction) {
    if (!interaction.inCachedGuild()) return respond(interaction, 'This only works in the server.');
    const denied = missingPermission(
      interaction,
      PermissionFlagsBits.ModerateMembers,
      'Timeout Members',
      false
    );
    if (denied) return respond(interaction, denied);

    const prisma = getPrisma();
    if (!prisma) return respond(interaction, 'Cases are only stored with a database, and none is configured.');

    const id = interaction.options.getString('case', true).trim();
    if (!WARNING_ID_PATTERN.test(id))
      return respond(interaction, "That doesn't look like a case ID. Copy the 8-character code from /warnings or the action log.");
    const typed = interaction.options.getString('reason', true).trim();

    await interaction.deferReply({ flags: MessageFlags.Ephemeral });
    try {
      const matches = await findCases(prisma, id);
      if (matches.length === 0) return respond(interaction, `No case with ID \`${id}\`. (Notes are changed with /modnote.)`);
      if (matches.length > 1)
        return respond(interaction, `More than one case starts with \`${id}\`. Type more of the ID.`);
      const row = matches[0];

      const { guild, member: editor } = interaction;
      const issuer = await lookupMember(() => guild.members.fetch(row.moderatorId));
      if ('error' in issuer) return respond(interaction, issuer.error);
      const problem = reasonEditProblem({
        editorId: editor.id,
        issuerId: row.moderatorId,
        botId: interaction.client.user.id,
        ownerId: guild.ownerId,
        // Community managers outrank every moderator (role based).
        editorManagesServer: isManager(editor),
        editorTop: editor.roles.highest.position,
        issuerTop: issuer.member ? issuer.member.roles.highest.position : null,
      });
      if (problem) return respond(interaction, problem);

      const reason = editedReason(row.reason, typed);
      if (!(await updateCaseReason(prisma, row, reason, editor.id)))
        return respond(interaction, 'That case changed while you were editing it. Run /reason again.');

      const logged = await this.updateLog(interaction.client, row, reason, editor.id);
      return respond(
        interaction,
        joinReply(
          `Updated the reason of case \`${shortId(row.id)}\` (${actionLabel(row.action)} for <@${row.targetId}>).`,
          logged ? '' : "Note: I couldn't update the action log."
        )
      );
    } catch (error) {
      this.container.logger.error('/reason failed:', error);
      return respond(interaction, "Couldn't update the reason. Try again in a moment.");
    }
  }

  /**
   * Update the case's log embed in place, or post a short line when the
   * embed can't be found. Returns false only when a configured log failed.
   */
  private async updateLog(client: Client, row: CaseRow, reason: string, editorId: string): Promise<boolean> {
    if (row.logChannelId && row.logMessageId) {
      const edited = await (async () => {
        const channel = await client.channels.fetch(row.logChannelId!).catch(() => null);
        if (!channel?.isTextBased()) return false;
        const message = await channel.messages.fetch(row.logMessageId!).catch(() => null);
        const embed = message?.embeds[0];
        if (!message || !embed) return false;
        const fields = (embed.fields ?? []).map((field) =>
          field.name === 'Reason' || field.name === 'Reason (edited)'
            ? { name: 'Reason (edited)', value: clip(reason, EMBED_LIMITS.fieldValue), inline: field.inline }
            : field
        );
        await message.edit({ embeds: [EmbedBuilder.from(embed).setFields(fields)] });
        return true;
      })().catch((error) => {
        this.container.logger.warn(`/reason: editing the log message of ${row.id} failed:`, error);
        return false;
      });
      if (edited) return true;
    }

    if (!config.modActionLogChannelId) return true;
    const channel = await modActionLogChannel(client);
    if (!channel) return false;
    return channel
      .send({
        content: `Case \`${shortId(row.id)}\` reason updated by <@${editorId}>: ${clip(reason, 1500)}`,
        allowedMentions: { parse: [] },
      })
      .then(() => true)
      .catch((error) => {
        this.container.logger.warn('/reason: posting the update to the log failed:', error);
        return false;
      });
  }
}
