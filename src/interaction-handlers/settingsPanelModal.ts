import { InteractionHandler, InteractionHandlerTypes } from '@sapphire/framework';
import { MessageFlags, type ModalSubmitInteraction } from 'discord.js';
import { homeView, panelParts } from '../utils/settingsPanel';
import { changeFromPanel, panelAccess, refuse } from '../utils/settingsPanelRun';

/** The /settings menu's form for text, number and duration settings. */
export class SettingsPanelModalHandler extends InteractionHandler {
  public constructor(context: InteractionHandler.LoaderContext, options: InteractionHandler.Options) {
    super(context, { ...options, interactionHandlerType: InteractionHandlerTypes.ModalSubmit });
  }

  public override parse(interaction: ModalSubmitInteraction) {
    const parts = panelParts(interaction.customId);
    return parts[0] === 'modal' ? this.some(parts[1]) : this.none();
  }

  public async run(interaction: ModalSubmitInteraction, key: string) {
    const access = panelAccess(interaction);
    if ('refusal' in access) return refuse(interaction, access.refusal);
    const raw = interaction.fields.getTextInputValue('value');
    // Acknowledge first: the save below talks to the database.
    const fromMessage = interaction.isFromMessage();
    if (fromMessage) await interaction.deferUpdate();
    else await interaction.deferReply({ flags: MessageFlags.Ephemeral });
    // An empty box clears text and list settings; for numbers parsing explains what's needed.
    const view = await changeFromPanel(interaction, access.facts, key, raw.trim() === '' ? 'none' : raw);
    return interaction.editReply(view ?? homeView());
  }
}
