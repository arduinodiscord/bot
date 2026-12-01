import { ApplicationCommandRegistry, Command } from '@sapphire/framework';
import { InteractionContextType, MessageFlags, PermissionFlagsBits } from 'discord.js';
import { getPrisma } from '../utils/db';
import {
  REASON_MAX,
  missingPermission,
  postModActionLog,
  respond,
} from '../utils/moderation/actions';
import { clip, shortId } from '../utils/moderation/embeds';
import { joinReply, lookupMember, recordNote } from '../utils/moderation/outcome';
import { checkHierarchy, revokeProblem } from '../utils/moderation/hierarchy';
import { WARNING_ID_PATTERN, findWarnings, revokeWarning } from '../utils/moderation/store';

/**
 * /delwarn: revoke a warning. The row is kept and marked revoked (who and
 * when) so the history stays auditable; revoked warnings no longer count
 * toward escalation and are shown struck through in /warnings.
 */
export class DelwarnCommand extends Command {
  public constructor(context: Command.Context, options: Command.Options) {
    super(context, {
      ...options,
      name: 'delwarn',
      description: 'Revoke a warning by its ID (shown in /warnings).',
    });
  }

  public override registerApplicationCommands(registry: ApplicationCommandRegistry) {
    registry.registerChatInputCommand((builder) =>
      builder
        .setName(this.name)
        .setDescription(this.description)
        .setDefaultMemberPermissions(PermissionFlagsBits.ModerateMembers)
        .setContexts(InteractionContextType.Guild)
        .addStringOption((option) =>
          option
            .setName('id')
            .setDescription('Warning ID from /warnings (the 8-character code)')
            .setMinLength(6)
            .setMaxLength(36)
            .setRequired(true)
        )
        .addStringOption((option) =>
          option
            .setName('reason')
            .setDescription('Why the warning is being revoked')
            .setMaxLength(REASON_MAX)
        )
    );
  }

  public override async chatInputRun(interaction: Command.ChatInputCommandInteraction) {
    const denied = missingPermission(
      interaction,
      PermissionFlagsBits.ModerateMembers,
      'Moderate Members',
      false
    );
    if (denied) return respond(interaction, denied);

    const prisma = getPrisma();
    if (!prisma)
      return respond(interaction, 'Warnings are only stored with a database, and none is configured.');

    const id = interaction.options.getString('id', true).trim();
    if (!WARNING_ID_PATTERN.test(id))
      return respond(interaction, "That doesn't look like a warning ID. Copy the code shown in /warnings.");
    const reason = interaction.options.getString('reason');

    await interaction.deferReply({ flags: MessageFlags.Ephemeral });
    try {
      const matches = await findWarnings(prisma, id);
      if (matches.length === 0) return respond(interaction, `No warning with ID \`${id}\`.`);
      if (matches.length > 1)
        return respond(interaction, `More than one warning starts with \`${id}\`. Type more of the ID.`);
      const warning = matches[0];
      const { targetId } = warning;
      if (targetId === interaction.user.id)
        return respond(interaction, "You can't revoke your own warnings.");
      if (warning.revokedAt)
        return respond(interaction, `Warning \`${shortId(warning.id)}\` was already revoked.`);

      // Same rank rules as /warn: you can't clear a warning for someone at or
      // above you, nor undo a warning issued by someone who outranks you.
      if (!interaction.inCachedGuild())
        return respond(interaction, 'This only works inside the server.');
      const { guild, member: invoker } = interaction;
      // Only "Unknown Member" means they left; any other lookup failure must
      // not skip the rank checks.
      const target = await lookupMember(() => guild.members.fetch(targetId));
      if ('error' in target) return respond(interaction, target.error);
      const rankProblem = await checkHierarchy(guild, invoker, targetId, target.member, false);
      if (rankProblem) return respond(interaction, rankProblem);
      const issuer = await lookupMember(() => guild.members.fetch(warning.moderatorId));
      if ('error' in issuer) return respond(interaction, issuer.error);
      const issuerProblem = revokeProblem({
        revokerId: invoker.id,
        issuerId: warning.moderatorId,
        botId: interaction.client.user.id,
        ownerId: guild.ownerId,
        revokerTop: invoker.roles.highest.position,
        issuerTop: issuer.member ? issuer.member.roles.highest.position : null,
      });
      if (issuerProblem) return respond(interaction, issuerProblem);

      if (!(await revokeWarning(prisma, warning.id, interaction.user.id, reason)))
        return respond(interaction, `Warning \`${shortId(warning.id)}\` was already revoked.`);

      const posted = await postModActionLog(interaction.client, {
        action: 'unwarn',
        moderatorId: interaction.user.id,
        targetId,
        reason,
        recordId: warning.id,
        extra: [
          { name: 'Warning', value: `\`${shortId(warning.id)}\` by <@${warning.moderatorId}>` },
          { name: 'Original reason', value: clip(warning.reason || 'No reason given', 500), inline: false },
        ],
      });
      return respond(
        interaction,
        joinReply(
          `Revoked warning \`${shortId(warning.id)}\` for <@${targetId}>.`,
          recordNote({ saveFailed: false, logFailed: posted === 'failed' })
        )
      );
    } catch (error) {
      this.container.logger.error('/delwarn failed:', error);
      return respond(interaction, 'Could not revoke the warning. Try again in a moment.');
    }
  }
}
