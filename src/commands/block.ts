import { ApplicationCommandRegistry, Command } from '@sapphire/framework';
import { InteractionContextType, MessageFlags, PermissionFlagsBits } from 'discord.js';
import { REASON_MAX } from '../utils/moderation/actions';
import { doBlock } from '../utils/modmail/actions';
import { ephemeral, staffGate, staffIdentity } from '../utils/modmail/discord';

/** /block: stop a user from contacting staff through modmail. */
export class BlockCommand extends Command {
  public constructor(context: Command.Context, options: Command.Options) {
    super(context, {
      ...options,
      name: 'block',
      description: 'Modmail: stop a user from opening tickets.',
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
          option.setName('user').setDescription('User to block from modmail').setRequired(true)
        )
        .addStringOption((option) =>
          option.setName('reason').setDescription('Why (staff only)').setMaxLength(REASON_MAX)
        )
        .addStringOption((option) =>
          option
            .setName('duration')
            .setDescription('How long, e.g. 7d or 30d (empty = permanent)')
            .setMaxLength(32)
        )
    );
  }

  public override async chatInputRun(interaction: Command.ChatInputCommandInteraction) {
    const denied = staffGate(interaction);
    if (denied) return ephemeral(interaction, denied);
    const user = interaction.options.getUser('user', true);
    if (user.bot) return ephemeral(interaction, 'Bots never use modmail.');
    await interaction.deferReply({ flags: MessageFlags.Ephemeral });
    return ephemeral(
      interaction,
      await doBlock(interaction.client, {
        staff: staffIdentity(interaction),
        userId: user.id,
        reason: interaction.options.getString('reason'),
        duration: interaction.options.getString('duration'),
      })
    );
  }
}
