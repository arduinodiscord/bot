import { InteractionHandler, InteractionHandlerTypes } from '@sapphire/framework';
import { factsOfInteraction } from '../utils/interactionRoles';
import { MessageFlags, type ButtonInteraction } from 'discord.js';
import { isHomeGuild } from '../utils/homeGuild';
import {
  CATEGORIES,
  NOT_A_MANAGER,
  VIEW_BUTTON_PREFIX,
  canUseSettings,
  viewReply,
} from '../utils/settingsCommand';

/** Previous/Next buttons on /settings view. Rebuilt from current values on each click. */
export class SettingsViewHandler extends InteractionHandler {
  public constructor(context: InteractionHandler.LoaderContext, options: InteractionHandler.Options) {
    super(context, { ...options, interactionHandlerType: InteractionHandlerTypes.Button });
  }

  public override parse(interaction: ButtonInteraction) {
    if (!interaction.customId.startsWith(VIEW_BUTTON_PREFIX)) return this.none();
    if (!isHomeGuild(interaction.guildId)) return this.none();
    const [category, page] = interaction.customId.slice(VIEW_BUTTON_PREFIX.length).split('|');
    if (category !== '*' && !CATEGORIES.includes(category)) return this.none();
    return this.some({ category: category === '*' ? undefined : category, page: Number(page) || 0 });
  }

  public async run(interaction: ButtonInteraction, { category, page }: { category: string | undefined; page: number }) {
    const facts = factsOfInteraction(interaction);
    if (!facts || !canUseSettings(facts))
      return interaction.reply({ content: NOT_A_MANAGER, flags: MessageFlags.Ephemeral });
    return interaction.update(viewReply(category, page));
  }
}
