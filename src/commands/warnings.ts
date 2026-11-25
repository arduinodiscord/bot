import { ApplicationCommandRegistry, Command } from '@sapphire/framework';
import { InteractionContextType, MessageFlags, PermissionFlagsBits } from 'discord.js';
import { getPrisma } from '../utils/db';
import { missingPermission, respond } from '../utils/moderation/actions';
import { buildHistoryEmbed } from '../utils/moderation/embeds';
import { fetchHistory } from '../utils/moderation/store';

/**
 * /warnings: a user's moderation history (warnings plus every other recorded
 * action, including automod console actions), newest first, ephemeral.
 */
export class WarningsCommand extends Command {
  public constructor(context: Command.Context, options: Command.Options) {
    super(context, {
      ...options,
      name: 'warnings',
      description: "Show a user's warnings and moderation history.",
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
            .setDescription('User to look up (paste an ID for someone not in the server)')
            .setRequired(true)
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
      return respond(
        interaction,
        'Moderation history needs a database, and none is configured. Warnings are still logged to the mod-action channel.'
      );

    const user = interaction.options.getUser('user', true);
    await interaction.deferReply({ flags: MessageFlags.Ephemeral });
    try {
      const { rows, total, activeWarnings } = await fetchHistory(prisma, user.id);
      return interaction.editReply({
        embeds: [buildHistoryEmbed({ id: user.id, tag: user.tag }, rows, total, activeWarnings)],
        allowedMentions: { parse: [] },
      });
    } catch (error) {
      this.container.logger.error('/warnings failed:', error);
      return respond(interaction, 'Could not load the history. Try again in a moment.');
    }
  }
}
