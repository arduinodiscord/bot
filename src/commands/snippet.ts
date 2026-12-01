import { ApplicationCommandRegistry, Command } from '@sapphire/framework';
import {
  ActionRowBuilder,
  InteractionContextType,
  MessageFlags,
  ModalBuilder,
  PermissionFlagsBits,
  TextInputBuilder,
  TextInputStyle,
  type AutocompleteInteraction,
} from 'discord.js';
import tags from '../utils/tags';
import { isHomeGuild } from '../utils/homeGuild';
import { interactionIsStaff } from '../utils/modmail/permissions';
import { clip } from '../utils/moderation/embeds';
import { doReply } from '../utils/modmail/actions';
import { runInTicket } from '../utils/modmail/commandRun';
import { ephemeral, staffGate, staffIdentity } from '../utils/modmail/discord';
import { MODMAIL_IDS } from '../utils/modmail/embeds';
import { modmailDb } from '../utils/modmail/service';
import {
  SNIPPET_CONTENT_MAX,
  renderTagSnippet,
  snippetChoices,
  snippetNameProblem,
} from '../utils/modmail/snippets';
import { deleteSnippet, findSnippet, listSnippetNames, listSnippets } from '../utils/modmail/store';

/**
 * /snippet send|add|remove|list. Snippets are saved modmail replies: the
 * bot's tags (sent as the tag itself) plus staff-written text snippets.
 */
export class SnippetCommand extends Command {
  public constructor(context: Command.Context, options: Command.Options) {
    super(context, {
      ...options,
      name: 'snippet',
      description: 'Modmail: send or manage saved replies.',
    });
  }

  public override registerApplicationCommands(registry: ApplicationCommandRegistry) {
    registry.registerChatInputCommand((builder) =>
      builder
        .setName(this.name)
        .setDescription(this.description)
        .setDefaultMemberPermissions(PermissionFlagsBits.ModerateMembers)
        .setContexts(InteractionContextType.Guild)
        .addSubcommand((sub) =>
          sub
            .setName('send')
            .setDescription('Send a snippet or tag to the user of this ticket')
            .addStringOption((option) =>
              option.setName('name').setDescription('Snippet or tag').setAutocomplete(true).setRequired(true)
            )
            .addBooleanOption((option) =>
              option.setName('anonymous').setDescription('Send as "Arduino Staff Team"')
            )
        )
        .addSubcommand((sub) =>
          sub
            .setName('add')
            .setDescription('Create or edit a snippet (needs Manage Messages)')
            .addStringOption((option) =>
              option.setName('name').setDescription('Lowercase name, e.g. appeal-info').setMaxLength(32).setRequired(true)
            )
        )
        .addSubcommand((sub) =>
          sub
            .setName('remove')
            .setDescription('Delete a snippet (needs Manage Messages)')
            .addStringOption((option) =>
              option.setName('name').setDescription('Snippet').setAutocomplete(true).setRequired(true)
            )
        )
        .addSubcommand((sub) => sub.setName('list').setDescription('List snippets and tags'))
    );
  }

  public override async autocompleteRun(interaction: AutocompleteInteraction) {
    // Snippet names are staff-only: nothing for other servers or non-staff.
    if (!isHomeGuild(interaction.guildId) || !interactionIsStaff(interaction))
      return interaction.respond([]).catch(() => undefined);
    const prisma = modmailDb();
    const custom = prisma ? await listSnippetNames(prisma).catch(() => []) : [];
    const typed = String(interaction.options.getFocused());
    const choices =
      interaction.options.getSubcommand() === 'remove'
        ? snippetChoices(typed, custom, [])
        : snippetChoices(typed, custom);
    return interaction.respond(choices).catch(() => undefined);
  }

  public override async chatInputRun(interaction: Command.ChatInputCommandInteraction) {
    switch (interaction.options.getSubcommand()) {
      case 'send':
        return this.send(interaction);
      case 'add':
        return this.add(interaction);
      case 'remove':
        return this.remove(interaction);
      default:
        return this.list(interaction);
    }
  }

  private send(interaction: Command.ChatInputCommandInteraction) {
    return runInTicket(interaction, async (ticket) => {
      const name = interaction.options.getString('name', true).trim().toLowerCase();
      const anonymous = interaction.options.getBoolean('anonymous') ?? false;
      const staff = staffIdentity(interaction);
      const custom = await findSnippet(modmailDb()!, name);
      if (custom)
        return doReply(interaction.client, ticket, {
          staff,
          content: custom.content,
          anonymous,
          label: `Snippet "${name}"`,
        });
      const tag = renderTagSnippet(name, ticket.userId);
      if (!tag) return `There's no snippet or tag called \`${clip(name, 40)}\`.`;
      return doReply(interaction.client, ticket, {
        staff,
        content: tag.text,
        anonymous,
        tagSnippet: tag,
        label: `Tag "${name}"`,
      });
    });
  }

  private async add(interaction: Command.ChatInputCommandInteraction) {
    const denied = staffGate(interaction);
    if (denied) return ephemeral(interaction, denied);
    if (!interaction.memberPermissions?.has(PermissionFlagsBits.ManageMessages))
      return ephemeral(interaction, 'You need the Manage Messages permission to edit snippets.');
    const name = interaction.options.getString('name', true).trim().toLowerCase();
    const problem = snippetNameProblem(name);
    if (problem) return ephemeral(interaction, problem);
    const existing = await findSnippet(modmailDb()!, name).catch(() => null);
    const input = new TextInputBuilder()
      .setCustomId('content')
      .setLabel('Text sent to the user')
      .setStyle(TextInputStyle.Paragraph)
      .setMaxLength(SNIPPET_CONTENT_MAX)
      .setRequired(true);
    if (existing) input.setValue(existing.content);
    return interaction.showModal(
      new ModalBuilder()
        .setCustomId(MODMAIL_IDS.snippetModalPrefix + name)
        .setTitle(clip(`${existing ? 'Edit' : 'New'} snippet: ${name}`, 45))
        .addComponents(new ActionRowBuilder<TextInputBuilder>().addComponents(input))
    );
  }

  private async remove(interaction: Command.ChatInputCommandInteraction) {
    const denied = staffGate(interaction);
    if (denied) return ephemeral(interaction, denied);
    if (!interaction.memberPermissions?.has(PermissionFlagsBits.ManageMessages))
      return ephemeral(interaction, 'You need the Manage Messages permission to edit snippets.');
    const name = interaction.options.getString('name', true).trim().toLowerCase();
    await interaction.deferReply({ flags: MessageFlags.Ephemeral });
    const removed = await deleteSnippet(modmailDb()!, name).catch(() => false);
    return ephemeral(
      interaction,
      removed ? `Deleted snippet \`${name}\`.` : `There's no snippet called \`${clip(name, 40)}\` (tags can't be removed here).`
    );
  }

  private async list(interaction: Command.ChatInputCommandInteraction) {
    const denied = staffGate(interaction);
    if (denied) return ephemeral(interaction, denied);
    await interaction.deferReply({ flags: MessageFlags.Ephemeral });
    const snippets = await listSnippets(modmailDb()!).catch(() => []);
    const tagNames = Object.keys(tags).sort();
    const custom = snippets.length
      ? snippets.map((s) => `\`${s.name}\`: ${clip(s.content, 80)}`).join('\n')
      : '*None yet. Add one with /snippet add.*';
    const text = `**Snippets**\n${custom}\n\n**Tags** (also usable with /snippet send)\n${tagNames.map((n) => `\`${n}\``).join(' ')}`;
    return ephemeral(interaction, clip2(text, 2000));
  }
}

/** Cap length but keep newlines. */
const clip2 = (text: string, max: number) => (text.length > max ? text.slice(0, max - 1) + '…' : text);
