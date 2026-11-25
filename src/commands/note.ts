import { ApplicationCommandRegistry, Command } from '@sapphire/framework';
import { InteractionContextType, PermissionFlagsBits } from 'discord.js';
import { REPLY_MAX, runInTicket } from '../utils/modmail/commandRun';
import { staffIdentity } from '../utils/modmail/discord';
import { addNote } from '../utils/modmail/service';

/** /note: add an internal note to the ticket's transcript (never sent to the user). */
export class NoteCommand extends Command {
  public constructor(context: Command.Context, options: Command.Options) {
    super(context, {
      ...options,
      name: 'note',
      description: 'Modmail: add an internal note to this ticket (not sent to the user).',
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
          option.setName('text').setDescription('The note').setMaxLength(REPLY_MAX).setRequired(true)
        )
    );
  }

  public override chatInputRun(interaction: Command.ChatInputCommandInteraction) {
    return runInTicket(interaction, async (ticket) => {
      await addNote(interaction.client, ticket, staffIdentity(interaction), interaction.options.getString('text', true));
      return 'Note added.';
    });
  }
}
