import { ApplicationCommandRegistry, Command } from '@sapphire/framework';
import { InteractionContextType, PermissionFlagsBits } from 'discord.js';
import { REPLY_MAX, runReplyCommand } from '../utils/modmail/commandRun';

/** /reply: answer the member of this modmail ticket, under your own name. */
export class ReplyCommand extends Command {
  public constructor(context: Command.Context, options: Command.Options) {
    super(context, {
      ...options,
      name: 'reply',
      description: 'Modmail: reply to the user of this ticket (shows your name).',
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
    return runReplyCommand(interaction, false);
  }
}
