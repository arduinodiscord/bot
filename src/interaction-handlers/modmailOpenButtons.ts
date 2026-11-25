import { InteractionHandler, InteractionHandlerTypes } from '@sapphire/framework';
import type { ButtonInteraction } from 'discord.js';
import { cancelOpen, confirmOpen } from '../utils/modmail/dmFlow';
import { COLORS, MODMAIL_IDS, systemEmbed, ticketOpenedDmEmbed } from '../utils/modmail/embeds';
import { modmailDb } from '../utils/modmail/service';

/**
 * The "Send to staff" / "Cancel" buttons on the confirmation prompt in a
 * member's DMs. DM-only by design (there is no guild here), so it doesn't
 * use the home-guild check the server-side handlers use.
 */
export class ModmailOpenButtonsHandler extends InteractionHandler {
  public constructor(context: InteractionHandler.LoaderContext, options: InteractionHandler.Options) {
    super(context, { ...options, interactionHandlerType: InteractionHandlerTypes.Button });
  }

  public override parse(interaction: ButtonInteraction) {
    if (interaction.guildId) return this.none();
    if (interaction.customId === MODMAIL_IDS.confirmOpen) return this.some('confirm' as const);
    if (interaction.customId === MODMAIL_IDS.cancelOpen) return this.some('cancel' as const);
    return this.none();
  }

  public async run(interaction: ButtonInteraction, action: 'confirm' | 'cancel') {
    if (action === 'cancel') {
      await cancelOpen(interaction.user.id);
      return interaction.update({
        embeds: [systemEmbed('Cancelled. Nothing was sent to the staff.')],
        components: [],
      });
    }

    if (!modmailDb())
      return interaction.update({
        embeds: [systemEmbed("Sorry, the staff can't be reached through the bot right now. Please try again later.", COLORS.failed)],
        components: [],
      });

    await interaction.deferUpdate();
    const result = await confirmOpen(interaction.client, interaction.user, interaction.channel).catch(
      (error) => {
        this.container.logger.error('Modmail: confirming a ticket failed:', error);
        return { ok: false, text: "Sorry, something went wrong and your message wasn't sent. Please try again later." };
      }
    );
    const embeds = result.ok
      ? [ticketOpenedDmEmbed(), ...(result.text ? [systemEmbed(result.text, COLORS.failed)] : [])]
      : [systemEmbed(result.text ?? 'Nothing was sent.', COLORS.failed)];
    return interaction.editReply({ embeds, components: [] }).catch(() => undefined);
  }
}
