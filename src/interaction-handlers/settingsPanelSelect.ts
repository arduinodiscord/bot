import { InteractionHandler, InteractionHandlerTypes } from '@sapphire/framework';
import type { AnySelectMenuInteraction } from 'discord.js';
import { isSettingKey, type SettingKey } from '../utils/settings/registry';
import { homeView, panelParts, sectionView, settingView } from '../utils/settingsPanel';
import { changeFromPanel, panelAccess, refuse } from '../utils/settingsPanelRun';

/** Dropdowns and role/channel pickers on the /settings menu. */
export class SettingsPanelSelectHandler extends InteractionHandler {
  public constructor(context: InteractionHandler.LoaderContext, options: InteractionHandler.Options) {
    super(context, { ...options, interactionHandlerType: InteractionHandlerTypes.SelectMenu });
  }

  public override parse(interaction: AnySelectMenuInteraction) {
    const parts = panelParts(interaction.customId);
    return parts.length > 0 ? this.some(parts) : this.none();
  }

  public async run(interaction: AnySelectMenuInteraction, parts: string[]) {
    const access = panelAccess(interaction);
    if ('refusal' in access) return refuse(interaction, access.refusal);
    const { facts } = access;
    const [kind, arg] = parts;

    switch (kind) {
      case 'pick-sec':
        return interaction.update(sectionView(interaction.values[0] ?? '', 0));
      case 'pick-key': {
        const key = interaction.values[0] ?? '';
        if (!isSettingKey(key)) return interaction.update(homeView());
        return interaction.update(settingView(key as SettingKey, facts));
      }
      case 'val': {
        await interaction.deferUpdate();
        // Every picked value, comma-joined; nothing picked clears the setting.
        const view = await changeFromPanel(interaction, facts, arg, interaction.values.join(','));
        return interaction.editReply(view ?? homeView());
      }
      default:
        return interaction.update(homeView());
    }
  }
}
