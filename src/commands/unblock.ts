import { ApplicationCommandRegistry, Command } from '@sapphire/framework';
import { InteractionContextType, MessageFlags, PermissionFlagsBits } from 'discord.js';
import { ephemeral, staffGate, staffIdentity } from '../utils/modmail/discord';
import { unblockUser } from '../utils/modmail/service';

/** /unblock: let a blocked user use modmail again. */
export class UnblockCommand extends Command {
  public constructor(context: Command.Context, options: Command.Options) {
    super(context, {
      ...options,
      name: 'unblock',
      description: 'Modmail: let a blocked user open tickets again.',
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
          option.setName('user').setDescription('User to unblock').setRequired(true)
        )
    );
  }

  public override async chatInputRun(interaction: Command.ChatInputCommandInteraction) {
    const denied = staffGate(interaction);
    if (denied) return ephemeral(interaction, denied);
    const user = interaction.options.getUser('user', true);
    await interaction.deferReply({ flags: MessageFlags.Ephemeral });
    try {
      const removed = await unblockUser(interaction.client, { userId: user.id, by: staffIdentity(interaction) });
      return ephemeral(
        interaction,
        removed ? `Unblocked <@${user.id}>. They can use modmail again.` : `<@${user.id}> wasn't blocked.`
      );
    } catch (error) {
      this.container.logger.error('Modmail: unblocking failed:', error);
      return ephemeral(interaction, 'Unblocking failed. Check the bot logs.');
    }
  }
}
