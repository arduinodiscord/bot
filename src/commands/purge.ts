import { ApplicationCommandRegistry, Command } from '@sapphire/framework';
import { InteractionContextType, MessageFlags, PermissionFlagsBits } from 'discord.js';
import {
  REASON_MAX,
  missingPermission,
  recordModAction,
  respond,
} from '../utils/moderation/actions';
import { selectPurgeTargets } from '../utils/moderation/purge';

/**
 * /purge: bulk-delete recent messages in this channel, optionally only one
 * user's. Looks at the last 100 messages, skips pinned ones, and reports what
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
            .setDescription('Only delete this user\'s messages (from the last 100)')
        )
        .addStringOption((option) =>
          option.setName('reason').setDescription('Why').setMaxLength(REASON_MAX)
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
    let tooOld: number;
    try {
      const recent = await channel.messages.fetch({ limit: 100 });
      const picked = selectPurgeTargets([...recent.values()], count, user?.id ?? null, Date.now());
      tooOld = picked.tooOld;
      if (picked.deletable.length === 0)
        return respond(
          interaction,
          tooOld > 0
            ? `Nothing deleted: the ${tooOld} matching message(s) are over 14 days old, which Discord can't bulk-delete.`
            : 'No matching messages in the last 100.'
        );
      const deleted = await channel.bulkDelete(picked.deletable, true);
      removed = deleted.size;
    } catch (error) {
      this.container.logger.warn(`/purge in ${channel.id} failed:`, error);
      return respond(interaction, 'Purging failed. Check that I have Manage Messages and Read Message History here.');
    }

    await recordModAction(interaction.client, {
      action: 'purge',
      moderatorId: interaction.user.id,
      targetId: user?.id ?? channel.id,
      targetIsUser: !!user,
      reason: `${reason || 'No reason given'} [${removed} message(s) in #${channel.name}]`,
      extra: [
        { name: 'Messages removed', value: String(removed) },
        ...(user ? [{ name: 'Channel', value: `<#${channel.id}>` }] : []),
      ],
    });

    const parts = [`Deleted ${removed} message(s)${user ? ` from <@${user.id}>` : ''}.`];
    if (removed < count)
      parts.push(
        user
          ? `Only the last 100 messages in the channel are searched${tooOld > 0 ? `, and ${tooOld} were over 14 days old` : ''}.`
          : tooOld > 0
            ? `${tooOld} were over 14 days old, which Discord can't bulk-delete.`
            : 'Pinned messages are skipped.'
      );
    return respond(interaction, parts.join(' '));
  }
}
