import { ApplicationCommandRegistry, Command } from '@sapphire/framework';
import { InteractionContextType, MessageFlags, PermissionFlagsBits } from 'discord.js';
import {
  REASON_MAX,
  missingPermission,
  recordModAction,
  respond,
} from '../utils/moderation/actions';
import { joinReply, recordNote } from '../utils/moderation/outcome';
import { purgeShortfall, selectPurgeTargets } from '../utils/moderation/purge';
import { plural } from '../utils/plural';

/**
 * /purge: bulk-delete recent messages in this channel, optionally only one
 * user's. Looks at the last 100 messages, skips pinned and system messages
 * (and a thread's starter message), and reports what
 * was actually removed (Discord can't bulk-delete messages over 14 days old).
 */
export class PurgeCommand extends Command {
  public constructor(context: Command.Context, options: Command.Options) {
    super(context, {
      ...options,
      name: 'purge',
      description: 'Bulk-delete recent messages in this channel.',
    });
  }

  public override registerApplicationCommands(registry: ApplicationCommandRegistry) {
    registry.registerChatInputCommand((builder) =>
      builder
        .setName(this.name)
        .setDescription(this.description)
        .setDefaultMemberPermissions(PermissionFlagsBits.ManageMessages)
        .setContexts(InteractionContextType.Guild)
        .addIntegerOption((option) =>
          option
            .setName('count')
            .setDescription('How many messages to delete (1-100)')
            .setMinValue(1)
            .setMaxValue(100)
            .setRequired(true)
        )
        .addUserOption((option) =>
          option
            .setName('user')
            .setDescription("Only delete this user's messages (searches the last 100)")
        )
        .addStringOption((option) =>
          option.setName('reason').setDescription('Why (for the action log)').setMaxLength(REASON_MAX)
        )
    );
  }

  public override async chatInputRun(interaction: Command.ChatInputCommandInteraction) {
    if (!interaction.inCachedGuild()) return respond(interaction, 'This only works in the server.');
    const denied = missingPermission(interaction, PermissionFlagsBits.ManageMessages, 'Manage Messages');
    if (denied) return respond(interaction, denied);

    const channel = interaction.channel;
    if (!channel || !('bulkDelete' in channel))
      return respond(interaction, "I can't purge messages in this kind of channel.");

    const count = interaction.options.getInteger('count', true);
    const user = interaction.options.getUser('user');
    const reason = interaction.options.getString('reason');

    await interaction.deferReply({ flags: MessageFlags.Ephemeral });
    let removed: number;
    let picked: { deletable: unknown[]; tooOld: number; skipped: number };
    try {
      const recent = await channel.messages.fetch({ limit: 100 });
      // In a thread the starter message shares the thread's id; deleting it
      // would delete the whole forum post.
      const chosen = selectPurgeTargets(
        [...recent.values()],
        count,
        user?.id ?? null,
        Date.now(),
        channel.isThread() ? channel.id : null
      );
      picked = chosen;
      if (picked.deletable.length === 0)
        return respond(
          interaction,
          picked.tooOld > 0
            ? `Nothing deleted: the matching messages (${picked.tooOld}) are over 14 days old, which Discord can't bulk-delete.`
            : picked.skipped > 0
              ? 'Nothing deleted: the only matching messages in the last 100 are pinned or system messages.'
              : 'No matching messages in the last 100.'
        );
      const deleted = await channel.bulkDelete(chosen.deletable, true);
      removed = deleted.size;
    } catch (error) {
      this.container.logger.warn(`/purge in ${channel.id} failed:`, error);
      return respond(interaction, 'Purging failed. Check that I have Manage Messages and Read Message History here.');
    }

    const recorded = await recordModAction(interaction.client, {
      action: 'purge',
      moderatorId: interaction.user.id,
      targetId: user?.id ?? channel.id,
      targetIsUser: !!user,
      reason: `${reason || 'No reason given'} [${plural(removed, 'message')} in #${channel.name}]`,
      extra: [
        { name: 'Messages removed', value: String(removed) },
        ...(user ? [{ name: 'Channel', value: `<#${channel.id}>` }] : []),
      ],
    });

    const shortfall = purgeShortfall({
      count,
      removed,
      deletable: picked.deletable.length,
      tooOld: picked.tooOld,
      skipped: picked.skipped,
      byUser: !!user,
    });
    return respond(
      interaction,
      joinReply(
        `Deleted ${plural(removed, 'message')}${user ? ` from <@${user.id}>` : ''}.${shortfall ? ` ${shortfall}` : ''}`,
        recordNote(recorded)
      )
    );
  }
}
