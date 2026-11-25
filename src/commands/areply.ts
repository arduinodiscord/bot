import { ApplicationCommandRegistry, Command } from '@sapphire/framework';
import { InteractionContextType, PermissionFlagsBits } from 'discord.js';
import { REPLY_MAX, runReplyCommand } from '../utils/modmail/commandRun';

/** /areply: answer the member anonymously, as "Arduino Staff Team". */
export class AnonymousReplyCommand extends Command {
  public constructor(context: Command.Context, options: Command.Options) {
    super(context, {
      ...options,
      name: 'areply',
      description: 'Modmail: reply anonymously, as "Arduino Staff Team".',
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
          option.setName('message').setDescription('What to send them').setMaxLength(REPLY_MAX).setRequired(true)
        )
        .addAttachmentOption((option) =>
          option.setName('attachment').setDescription('A file to send with it')
        )
    );
  }

  public override chatInputRun(interaction: Command.ChatInputCommandInteraction) {
    return runReplyCommand(interaction, true);
  }
}
