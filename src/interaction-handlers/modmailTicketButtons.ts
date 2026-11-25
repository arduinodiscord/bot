import { InteractionHandler, InteractionHandlerTypes } from '@sapphire/framework';
import {
  ActionRowBuilder,
  ModalBuilder,
  TextInputBuilder,
  TextInputStyle,
  type ButtonInteraction,
} from 'discord.js';
import { isHomeGuild } from '../utils/homeGuild';
import { REASON_MAX } from '../utils/moderation/actions';
import { ephemeral, staffGate, ticketForChannel } from '../utils/modmail/discord';
import { MODMAIL_IDS } from '../utils/modmail/embeds';
import { SNIPPET_CONTENT_MAX } from '../utils/modmail/snippets';

type ButtonAction = 'reply' | 'areply' | 'close' | 'block';

const ACTIONS: Record<string, ButtonAction> = {
  [MODMAIL_IDS.reply]: 'reply',
  [MODMAIL_IDS.anonReply]: 'areply',
  [MODMAIL_IDS.close]: 'close',
  [MODMAIL_IDS.block]: 'block',
};

const row = (input: TextInputBuilder) => new ActionRowBuilder<TextInputBuilder>().addComponents(input);

/** The modal each ticket button opens. */
function modalFor(action: ButtonAction): ModalBuilder {
  switch (action) {
    case 'reply':
    case 'areply':
      return new ModalBuilder()
        .setCustomId(action === 'reply' ? MODMAIL_IDS.replyModal : MODMAIL_IDS.anonReplyModal)
        .setTitle(action === 'reply' ? 'Reply to the user' : 'Anonymous reply (as Arduino Staff Team)')
        .addComponents(
          row(
            new TextInputBuilder()
              .setCustomId('content')
              .setLabel('Message')
              .setStyle(TextInputStyle.Paragraph)
              .setMaxLength(SNIPPET_CONTENT_MAX)
              .setRequired(true)
          )
        );
    case 'close':
      return new ModalBuilder()
        .setCustomId(MODMAIL_IDS.closeModal)
        .setTitle('Close ticket')
        .addComponents(
          row(
            new TextInputBuilder()
              .setCustomId('reason')
              .setLabel('Reason (shown to the user)')
              .setStyle(TextInputStyle.Short)
              .setMaxLength(REASON_MAX)
              .setRequired(false)
          ),
          row(
            new TextInputBuilder()
              .setCustomId('delay')
              .setLabel('Delay (empty = now, e.g. 2h, 1d)')
              .setStyle(TextInputStyle.Short)
              .setMaxLength(32)
              .setRequired(false)
          )
        );
    case 'block':
      return new ModalBuilder()
        .setCustomId(MODMAIL_IDS.blockModal)
        .setTitle('Block user from modmail')
        .addComponents(
          row(
            new TextInputBuilder()
              .setCustomId('reason')
              .setLabel('Reason (staff only)')
              .setStyle(TextInputStyle.Short)
              .setMaxLength(REASON_MAX)
              .setRequired(false)
          ),
          row(
            new TextInputBuilder()
              .setCustomId('duration')
              .setLabel('Duration (empty = permanent, e.g. 7d)')
              .setStyle(TextInputStyle.Short)
              .setMaxLength(32)
              .setRequired(false)
          )
        );
  }
}

/** Reply / Anonymous reply / Close / Block buttons on a ticket's info card. */
export class ModmailTicketButtonsHandler extends InteractionHandler {
  public constructor(context: InteractionHandler.LoaderContext, options: InteractionHandler.Options) {
    super(context, { ...options, interactionHandlerType: InteractionHandlerTypes.Button });
  }

  public override parse(interaction: ButtonInteraction) {
    const action = ACTIONS[interaction.customId];
    if (!action || !isHomeGuild(interaction.guildId)) return this.none();
    return this.some(action);
  }

  public async run(interaction: ButtonInteraction, action: ButtonAction) {
    const denied = staffGate(interaction);
    if (denied) return ephemeral(interaction, denied);
    const found = await ticketForChannel(interaction);
    if ('error' in found) return ephemeral(interaction, found.error);
    return interaction.showModal(modalFor(action));
  }
}
