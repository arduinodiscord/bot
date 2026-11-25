import { InteractionHandler, InteractionHandlerTypes } from '@sapphire/framework';
import { MessageFlags, type ModalSubmitInteraction } from 'discord.js';
import { isHomeGuild } from '../utils/homeGuild';
import { doBlock, doClose, doReply } from '../utils/modmail/actions';
import { ephemeral, staffGate, staffIdentity, ticketForChannel } from '../utils/modmail/discord';
import { MODMAIL_IDS } from '../utils/modmail/embeds';

type ModalAction = 'reply' | 'areply' | 'close' | 'block';

const ACTIONS: Record<string, ModalAction> = {
  [MODMAIL_IDS.replyModal]: 'reply',
  [MODMAIL_IDS.anonReplyModal]: 'areply',
  [MODMAIL_IDS.closeModal]: 'close',
  [MODMAIL_IDS.blockModal]: 'block',
};

/** Submissions of the modals opened by the ticket buttons. */
export class ModmailModalsHandler extends InteractionHandler {
  public constructor(context: InteractionHandler.LoaderContext, options: InteractionHandler.Options) {
    super(context, { ...options, interactionHandlerType: InteractionHandlerTypes.ModalSubmit });
  }

  public override parse(interaction: ModalSubmitInteraction) {
    const action = ACTIONS[interaction.customId];
    if (!action || !isHomeGuild(interaction.guildId)) return this.none();
    return this.some(action);
  }

  public async run(interaction: ModalSubmitInteraction, action: ModalAction) {
    // Re-check: permissions or the ticket may have changed while the modal was open.
    const denied = staffGate(interaction);
    if (denied) return ephemeral(interaction, denied);
    await interaction.deferReply({ flags: MessageFlags.Ephemeral });
    const found = await ticketForChannel(interaction);
    if ('error' in found) return ephemeral(interaction, found.error);
    const { ticket } = found;
    const staff = staffIdentity(interaction);
    const field = (id: string) => interaction.fields.getTextInputValue(id).trim() || null;

    switch (action) {
      case 'reply':
      case 'areply':
        return ephemeral(
          interaction,
          await doReply(interaction.client, ticket, {
            staff,
            content: interaction.fields.getTextInputValue('content'),
            anonymous: action === 'areply',
          })
        );
      case 'close':
        return ephemeral(
          interaction,
          await doClose(interaction.client, ticket, {
            staff,
            delay: field('delay'),
            reason: field('reason'),
            silent: false,
          })
        );
      case 'block':
        return ephemeral(
          interaction,
          await doBlock(interaction.client, {
            staff,
            userId: ticket.userId,
            reason: field('reason'),
            duration: field('duration'),
          })
        );
    }
  }
}
