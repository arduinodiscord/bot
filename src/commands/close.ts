import { ApplicationCommandRegistry, Command } from '@sapphire/framework';
import {
  InteractionContextType,
  PermissionFlagsBits,
  type AutocompleteInteraction,
} from 'discord.js';
import { REASON_MAX } from '../utils/moderation/actions';
import { formatDuration, parseDuration } from '../utils/moderation/duration';
import { doClose } from '../utils/modmail/actions';
import { runInTicket } from '../utils/modmail/commandRun';
import { staffIdentity } from '../utils/modmail/discord';

const DELAY_SUGGESTIONS = [
  { name: 'Now', value: 'now' },
  { name: '30 minutes', value: '30m' },
  { name: '2 hours', value: '2h' },
  { name: '12 hours', value: '12h' },
  { name: '1 day', value: '1d' },
  { name: '3 days', value: '3d' },
  { name: 'Cancel a scheduled close', value: 'cancel' },
];

/** /close: close this ticket now or after a delay (a user reply cancels a delayed close). */
export class CloseCommand extends Command {
  public constructor(context: Command.Context, options: Command.Options) {
    super(context, {
      ...options,
      name: 'close',
      description: 'Modmail: close this ticket now or after a delay.',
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
          option
            .setName('delay')
            .setDescription('Close after this long, e.g. 2h or 1d ("cancel" stops a scheduled close)')
            .setMaxLength(32)
            .setAutocomplete(true)
        )
        .addStringOption((option) =>
          option.setName('reason').setDescription('Why (shown to the user)').setMaxLength(REASON_MAX)
        )
        .addBooleanOption((option) =>
          option.setName('silent').setDescription("Don't message the user about the close")
        )
    );
  }

  public override async autocompleteRun(interaction: AutocompleteInteraction) {
    const typed = String(interaction.options.getFocused()).trim().toLowerCase();
    const ms = typed ? parseDuration(typed) : null;
    const choices = ms ? [{ name: `${typed} (${formatDuration(ms)})`, value: typed }] : [];
    for (const s of DELAY_SUGGESTIONS)
      if (!typed || s.value.startsWith(typed) || s.name.toLowerCase().includes(typed))
        if (!choices.some((c) => c.value === s.value)) choices.push(s);
    return interaction.respond(choices.slice(0, 25)).catch(() => undefined);
  }

  public override chatInputRun(interaction: Command.ChatInputCommandInteraction) {
    return runInTicket(interaction, (ticket) =>
      doClose(interaction.client, ticket, {
        staff: staffIdentity(interaction),
        delay: interaction.options.getString('delay'),
        reason: interaction.options.getString('reason'),
        silent: interaction.options.getBoolean('silent') ?? false,
      })
    );
  }
}
