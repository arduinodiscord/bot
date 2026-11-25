import {
  MessageFlags,
  type ChatInputCommandInteraction,
} from 'discord.js';
import { doReply } from './actions';
import { ephemeral, staffGate, staffIdentity, ticketForChannel, toStoredAttachment } from './discord';
import type { TicketRecord } from './types';

/**
 * Common shape of the in-ticket slash commands: staff check, ephemeral
 * defer, resolve the ticket from the thread, then run `body` and show the
 * text it returns.
 */
export async function runInTicket(
  interaction: ChatInputCommandInteraction,
  body: (ticket: TicketRecord) => Promise<string>
): Promise<unknown> {
  const denied = staffGate(interaction);
  if (denied) return ephemeral(interaction, denied);
  await interaction.deferReply({ flags: MessageFlags.Ephemeral });
  const found = await ticketForChannel(interaction);
  if ('error' in found) return ephemeral(interaction, found.error);
  return ephemeral(interaction, await body(found.ticket));
}

/** /reply and /areply. */
export function runReplyCommand(
  interaction: ChatInputCommandInteraction,
  anonymous: boolean
): Promise<unknown> {
  return runInTicket(interaction, (ticket) => {
    const attachment = interaction.options.getAttachment('attachment');
    return doReply(interaction.client, ticket, {
      staff: staffIdentity(interaction),
      content: interaction.options.getString('message', true),
      anonymous,
      attachments: attachment ? [toStoredAttachment(attachment)] : [],
    });
  });
}

/** Longest /reply text (fits the reply embed). */
export const REPLY_MAX = 4000;
