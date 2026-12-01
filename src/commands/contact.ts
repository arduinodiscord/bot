import { ApplicationCommandRegistry, Command } from '@sapphire/framework';
import { InteractionContextType, MessageFlags, PermissionFlagsBits } from 'discord.js';
import { REPLY_MAX } from '../utils/modmail/commandRun';
import { ephemeral, staffGate, staffIdentity } from '../utils/modmail/discord';
import { ModmailError, openTicket, postModmailLog, sendStaffReply } from '../utils/modmail/service';

/** /contact: open a modmail ticket with a user, optionally sending a first message. */
export class ContactCommand extends Command {
  public constructor(context: Command.Context, options: Command.Options) {
    super(context, {
      ...options,
      name: 'contact',
      description: 'Modmail: open a ticket with a user.',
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
          option.setName('user').setDescription('Who to contact').setRequired(true)
        )
        .addStringOption((option) =>
          option
            .setName('message')
            .setDescription('First message to send them (optional)')
            .setMaxLength(REPLY_MAX)
        )
        .addBooleanOption((option) =>
          option.setName('anonymous').setDescription('Send the first message as "Arduino Staff Team"')
        )
    );
  }

  public override async chatInputRun(interaction: Command.ChatInputCommandInteraction) {
    const denied = staffGate(interaction);
    if (denied) return ephemeral(interaction, denied);
    const user = interaction.options.getUser('user', true);
    if (user.bot) return ephemeral(interaction, "Bots can't be contacted through modmail.");
    await interaction.deferReply({ flags: MessageFlags.Ephemeral });

    const staff = staffIdentity(interaction);
    try {
      const { ticket, thread, created } = await openTicket(interaction.client, {
        userId: user.id,
        openedBy: staff.id,
      });
      const lines = [created ? `Opened a ticket with <@${user.id}>: ${thread.url}` : `<@${user.id}> already has an open ticket: ${thread.url}`];
      const message = interaction.options.getString('message');
      const anonymous = interaction.options.getBoolean('anonymous') ?? false;
      let sent = 'no message';
      if (message) {
        const { delivered } = await sendStaffReply(interaction.client, ticket, { staff, content: message, anonymous });
        lines.push(delivered ? 'Your message was delivered.' : "I couldn't DM them (their DMs may be closed); it's recorded in the ticket.");
        sent = `${anonymous ? 'anonymous ' : ''}message ${delivered ? 'sent' : 'not delivered'}`;
      }
      // Every /contact is on record, so an anonymous DM can't be sent quietly.
      void postModmailLog(
        interaction.client,
        `<@${staff.id}> used /contact on <@${user.id}> (\`${user.id}\`): ${created ? 'new ticket' : 'existing ticket'} <#${thread.id}>, ${sent}.`
      );
      return ephemeral(interaction, lines.join('\n'));
    } catch (error) {
      if (error instanceof ModmailError) return ephemeral(interaction, error.message);
      this.container.logger.error('Modmail: /contact failed:', error);
      return ephemeral(interaction, 'Opening the ticket failed. Check the bot logs and my permissions in the modmail channel.');
    }
  }
}
