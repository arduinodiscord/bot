import { InteractionHandler, InteractionHandlerTypes } from '@sapphire/framework';
import { MessageFlags, PermissionFlagsBits, type ModalSubmitInteraction } from 'discord.js';
import { isHomeGuild } from '../utils/homeGuild';
import { ephemeral, staffGate } from '../utils/modmail/discord';
import { MODMAIL_IDS } from '../utils/modmail/embeds';
import { modmailDb } from '../utils/modmail/service';
import { SNIPPET_CONTENT_MAX, snippetNameProblem } from '../utils/modmail/snippets';
import { upsertSnippet } from '../utils/modmail/store';

/** Saves the body typed into /snippet add's modal. */
export class ModmailSnippetModalHandler extends InteractionHandler {
  public constructor(context: InteractionHandler.LoaderContext, options: InteractionHandler.Options) {
    super(context, { ...options, interactionHandlerType: InteractionHandlerTypes.ModalSubmit });
  }

  public override parse(interaction: ModalSubmitInteraction) {
    if (!interaction.customId.startsWith(MODMAIL_IDS.snippetModalPrefix)) return this.none();
    if (!isHomeGuild(interaction.guildId)) return this.none();
    return this.some(interaction.customId.slice(MODMAIL_IDS.snippetModalPrefix.length));
  }

  public async run(interaction: ModalSubmitInteraction, name: string) {
    const denied = staffGate(interaction);
    if (denied) return ephemeral(interaction, denied);
    if (!interaction.memberPermissions?.has(PermissionFlagsBits.ManageMessages))
      return ephemeral(interaction, 'You need the Manage Messages permission to edit snippets.');
    const problem = snippetNameProblem(name);
    if (problem) return ephemeral(interaction, problem);
    const content = interaction.fields.getTextInputValue('content').trim().slice(0, SNIPPET_CONTENT_MAX);
    if (!content) return ephemeral(interaction, 'A snippet needs some text.');

    await interaction.deferReply({ flags: MessageFlags.Ephemeral });
    try {
      await upsertSnippet(modmailDb()!, { name, content, createdBy: interaction.user.id });
      return ephemeral(interaction, `Saved snippet \`${name}\`. Send it in a ticket with /snippet send.`);
    } catch (error) {
      this.container.logger.error('Modmail: saving a snippet failed:', error);
      return ephemeral(interaction, 'Saving the snippet failed.');
    }
  }
}
