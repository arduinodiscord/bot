import { MessageFlags, type Interaction } from 'discord.js';
import { isHomeGuild } from './homeGuild';
import { factsOfInteraction } from './interactionRoles';
import type { MemberFacts } from './roles';
import { isSettingKey, type SettingKey } from './settings/registry';
import { applySettingChange } from './settingsApply';
import { NOT_A_MANAGER, canUseSettings } from './settingsCommand';
import { settingView, type PanelView } from './settingsPanel';

/** The manager behind a settings-menu interaction, or a refusal. Checked on every click. */
export function panelAccess(interaction: Interaction): { facts: MemberFacts } | { refusal: string } {
  if (!interaction.inGuild() || !isHomeGuild(interaction.guildId)) return { refusal: 'This only works in the server.' };
  const facts = factsOfInteraction(interaction);
  if (!facts || !canUseSettings(facts)) return { refusal: NOT_A_MANAGER };
  return { facts };
}

export const refuse = (interaction: Interaction & { reply: (o: object) => Promise<unknown> }, content: string) =>
  interaction.reply({ content, flags: MessageFlags.Ephemeral, allowedMentions: { parse: [] } });

/** Apply a change from the menu and return the refreshed setting view with the outcome on top. */
export async function changeFromPanel(
  interaction: Interaction,
  facts: MemberFacts,
  key: string,
  raw: string | undefined
): Promise<PanelView | null> {
  if (!isSettingKey(key) || !interaction.guildId) return null;
  const result = await applySettingChange({
    key: key as SettingKey,
    raw,
    facts,
    userId: interaction.user.id,
    guildId: interaction.guildId,
  });
  return settingView(key as SettingKey, facts, `${result.ok ? '✅' : '❌'} ${result.message}`);
}
