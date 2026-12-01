import {
  MessageFlags,
  type Attachment,
  type ButtonInteraction,
  type ChatInputCommandInteraction,
  type ModalSubmitInteraction,
} from 'discord.js';
import { isHomeGuild } from '../homeGuild';
import { NOT_STAFF_MESSAGE, interactionIsStaff } from './permissions';
import { getTicketByThread, modmailDb } from './service';
import type { StaffIdentity, StoredAttachment, TicketRecord } from './types';

/**
 * Thin glue between Discord interactions and the modmail service: who is
 * acting, which ticket the interaction belongs to, and ephemeral replies.
 */

type Repliable = ChatInputCommandInteraction | ButtonInteraction | ModalSubmitInteraction;

/** Reply ephemerally, or edit/follow up when already acknowledged. */
export function ephemeral(interaction: Repliable, content: string) {
  const payload = { content, allowedMentions: { parse: [] } } as const;
  if (interaction.deferred) return interaction.editReply(payload);
  if (interaction.replied) return interaction.followUp({ ...payload, flags: MessageFlags.Ephemeral });
  return interaction.reply({ ...payload, flags: MessageFlags.Ephemeral });
}

/** The acting staff member, as the service records them. */
export function staffIdentity(interaction: Repliable): StaffIdentity {
  const member = interaction.inCachedGuild() ? interaction.member : null;
  return {
    id: interaction.user.id,
    displayName: member?.displayName ?? interaction.user.displayName,
    avatarUrl: member?.displayAvatarURL() ?? interaction.user.displayAvatarURL(),
  };
}

export const MODMAIL_OFF_MESSAGE =
  'Modmail is not available right now (no database connection, or modmail.channelId is unset).';

/** Check the invoker is modmail staff and modmail is running. Returns a refusal or null. */
export function staffGate(interaction: Repliable): string | null {
  if (!modmailDb()) return MODMAIL_OFF_MESSAGE;
  // Moderate Members in some other server must not reach this server's modmail.
  if (!isHomeGuild(interaction.guildId)) return NOT_STAFF_MESSAGE;
  if (!interactionIsStaff(interaction)) return NOT_STAFF_MESSAGE;
  return null;
}

/**
 * The open ticket for the thread this interaction happened in, or a
 * message explaining why there isn't one.
 */
export async function ticketForChannel(
  interaction: Repliable,
  options: { allowClosed?: boolean } = {}
): Promise<{ ticket: TicketRecord } | { error: string }> {
  const channel = interaction.channel;
  if (!channel?.isThread()) return { error: 'Use this inside a modmail ticket thread.' };
  const ticket = await getTicketByThread(channel.id);
  if (!ticket) return { error: 'This thread is not a modmail ticket.' };
  if (ticket.status !== 'open' && !options.allowClosed) return { error: 'This ticket is closed.' };
  return { ticket };
}

/** A Discord attachment as the service stores it. */
export const toStoredAttachment = (a: Attachment): StoredAttachment => ({
  name: a.name,
  url: a.url,
  size: a.size,
  contentType: a.contentType ?? null,
});
