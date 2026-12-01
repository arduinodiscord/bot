import { InteractionHandler, InteractionHandlerTypes } from '@sapphire/framework';
import type { ButtonInteraction } from 'discord.js';
import { isSettingKey, type SettingKey } from '../utils/settings/registry';
import { editModal, homeView, lockReason, panelParts, sectionView, settingView } from '../utils/settingsPanel';
import { changeFromPanel, panelAccess, refuse } from '../utils/settingsPanelRun';

/** Buttons on the /settings menu: navigation, on/off, reset, and opening the form. */
export class SettingsPanelButtonHandler extends InteractionHandler {
  public constructor(context: InteractionHandler.LoaderContext, options: InteractionHandler.Options) {
    super(context, { ...options, interactionHandlerType: InteractionHandlerTypes.Button });
  }

  public override parse(interaction: ButtonInteraction) {
    const parts = panelParts(interaction.customId);
    return parts.length > 0 ? this.some(parts) : this.none();
  }

  public async run(interaction: ButtonInteraction, parts: string[]) {
    const access = panelAccess(interaction);
    if ('refusal' in access) return refuse(interaction, access.refusal);
    const { facts } = access;
    const [kind, arg, extra] = parts;

    switch (kind) {
      case 'home':
        return interaction.update(homeView());
      case 'sec':
        return interaction.update(sectionView(arg, Number(extra) || 0));
      case 'key':
        if (!isSettingKey(arg)) return interaction.update(homeView());
        return interaction.update(settingView(arg as SettingKey, facts));
      case 'edit': {
        if (!isSettingKey(arg)) return interaction.update(homeView());
        const locked = lockReason(arg as SettingKey, facts);
        if (locked) return refuse(interaction, locked);
        return interaction.showModal(editModal(arg as SettingKey));
      }
      case 'bool':
      case 'reset': {
        await interaction.deferUpdate();
        const raw = kind === 'reset' ? undefined : extra === 'on' ? 'true' : 'false';
        const view = await changeFromPanel(interaction, facts, arg, raw);
        return interaction.editReply(view ?? homeView());
      }
      default:
        return interaction.update(homeView());
    }
  }
}
