import { ApplicationCommandRegistry, Command } from '@sapphire/framework';
import { InteractionContextType, MessageFlags, PermissionFlagsBits } from 'discord.js';
import { getPrisma } from '../utils/db';
import {
  REASON_MAX,
  missingPermission,
  postModActionLog,
  respond,
} from '../utils/moderation/actions';
import { checkHierarchy, planRevocations } from '../utils/moderation/hierarchy';
import { joinReply, lookupMember, recordNote } from '../utils/moderation/outcome';
import { fetchActiveWarnings, revokeWarnings } from '../utils/moderation/store';
import { plural } from '../utils/plural';

/**
 * /clearwarnings: revoke all of a user's active warnings at once. Each
 * warning follows /delwarn's rules: ones issued by someone who outranks you
 * are skipped (and counted in the reply). Logged once.
 */
export class ClearWarningsCommand extends Command {
  public constructor(context: Command.Context, options: Command.Options) {
    super(context, {
      ...options,
      name: 'clearwarnings',
      description: "Revoke all of a user's active warnings.",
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
          option
            .setName('user')
            .setDescription('User whose warnings to revoke (paste an ID for someone not in the server)')
            .setRequired(true)
        )
        .addStringOption((option) =>
          option
            .setName('reason')
            .setDescription('Why the warnings are being revoked')
            .setMaxLength(REASON_MAX)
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
    if (!prisma)
      return respond(interaction, 'Warnings are only stored with a database, and none is configured.');

    const user = interaction.options.getUser('user', true);
    const reason = interaction.options.getString('reason');
    const { guild, member: invoker } = interaction;

    await interaction.deferReply({ flags: MessageFlags.Ephemeral });
    try {
      // Same rank rules as /warn for the user themselves.
      const target = await lookupMember(() => guild.members.fetch(user.id));
      if ('error' in target) return respond(interaction, target.error);
      const rankProblem = await checkHierarchy(guild, invoker, user.id, target.member, false);
      if (rankProblem) return respond(interaction, rankProblem);

      const warnings = await fetchActiveWarnings(prisma, user.id);
      if (warnings.length === 0) return respond(interaction, `<@${user.id}> has no active warnings.`);

      // Each issuer's rank, looked up once per issuer.
      const issuerTops = new Map<string, number | null>();
      for (const issuerId of new Set(warnings.map((w) => w.moderatorId))) {
        const issuer = await lookupMember(() => guild.members.fetch(issuerId));
        if ('error' in issuer) return respond(interaction, issuer.error);
        issuerTops.set(issuerId, issuer.member ? issuer.member.roles.highest.position : null);
      }
      const plan = planRevocations(
        warnings,
        {
          revokerId: invoker.id,
          botId: interaction.client.user.id,
          ownerId: guild.ownerId,
          revokerTop: invoker.roles.highest.position,
        },
        issuerTops
      );
      const skippedLine =
        plan.skipped > 0
          ? `Skipped ${plural(plan.skipped, 'warning')} issued by someone whose highest role is equal to or above yours.`
          : '';
      if (plan.allowed.length === 0)
        return respond(interaction, joinReply(`Revoked no warnings for <@${user.id}>.`, skippedLine));

      const revoked = await revokeWarnings(prisma, plan.allowed, invoker.id, reason);
      const posted = await postModActionLog(interaction.client, {
        action: 'clearwarnings',
        moderatorId: invoker.id,
        targetId: user.id,
        reason,
        extra: [
          { name: 'Warnings revoked', value: String(revoked) },
          ...(plan.skipped > 0 ? [{ name: 'Skipped (issued by a higher rank)', value: String(plan.skipped) }] : []),
        ],
      });
      return respond(
        interaction,
        joinReply(
          `Revoked ${plural(revoked, 'warning')} for <@${user.id}>.`,
          skippedLine,
          recordNote({ saveFailed: false, logFailed: posted === 'failed' })
        )
      );
    } catch (error) {
      this.container.logger.error('/clearwarnings failed:', error);
      return respond(interaction, "Couldn't revoke the warnings. Try again in a moment.");
    }
  }
}
