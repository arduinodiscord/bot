import { container } from '@sapphire/framework';
import type { Client } from 'discord.js';
import { formatDuration } from '../moderation/duration';
import { describeDropped } from './attachments';
import { parseBlockDuration } from './blocks';
import {
  ModmailError,
  blockUser,
  cancelTicketClose,
  closeTicket,
  scheduleTicketClose,
  sendStaffReply,
  type StaffReplyInput,
} from './service';
import { parseCloseRequest } from './state';
import type { StaffIdentity, TicketRecord } from './types';

/**
 * Shared handlers behind the slash commands and the ticket buttons/modals,
 * so /close and the Close button (etc.) behave identically. Each returns the
 * text for the staff member's ephemeral confirmation.
 */

const failure = (what: string, error: unknown): string => {
  if (error instanceof ModmailError) return error.message;
  container.logger.error(`Modmail: ${what} failed:`, error);
  return `${what[0].toUpperCase()}${what.slice(1)} failed. Check the bot logs.`;
};

export async function doReply(
  client: Client,
  ticket: TicketRecord,
  input: StaffReplyInput
): Promise<string> {
  try {
    const { delivered, droppedFiles } = await sendStaffReply(client, ticket, input);
    if (!delivered)
      return "Not delivered: the user's DMs are closed or they blocked the bot. The reply is still recorded in the thread.";
    const sent = `Sent${input.anonymous ? ' anonymously' : ''}.`;
    return droppedFiles.length > 0
      ? `${sent} These files were not delivered: ${describeDropped(droppedFiles)}.`
      : sent;
  } catch (error) {
    return failure('sending the reply', error);
  }
}

export async function doClose(
  client: Client,
  ticket: TicketRecord,
  input: { staff: StaffIdentity; delay: string | null; reason: string | null; silent: boolean }
): Promise<string> {
  const request = parseCloseRequest(input.delay);
  try {
    switch (request.kind) {
      case 'error':
        return request.message;
      case 'cancel':
        return (await cancelTicketClose(client, ticket, input.staff))
          ? 'Scheduled close cancelled.'
          : 'No close was scheduled for this ticket.';
      case 'schedule': {
        const result = await scheduleTicketClose(client, ticket, {
          closedBy: input.staff,
          reason: input.reason,
          silent: input.silent,
          delayMs: request.delayMs,
        });
        return result.ok
          ? `This ticket will close in ${formatDuration(request.delayMs)} unless the user replies.`
          : result.reason;
      }
      case 'now': {
        const result = await closeTicket(client, ticket.id, {
          closedBy: input.staff,
          reason: input.reason,
          silent: input.silent,
        });
        if (!result.ok) return result.reason;
        const notes = [
          input.silent ? 'The user was not notified.' : result.dmDelivered ? 'The user was notified.' : "I couldn't DM the user.",
          result.logged ? 'Transcript posted to the modmail log.' : 'No transcript was posted (the modmail log channel is unset or unreachable). It is kept in the database.',
        ];
        return `Ticket closed. ${notes.join(' ')}`;
      }
    }
  } catch (error) {
    return failure('closing the ticket', error);
  }
}

export async function doBlock(
  client: Client,
  input: { staff: StaffIdentity; userId: string; reason: string | null; duration: string | null }
): Promise<string> {
  if (input.userId === input.staff.id) return "You can't block yourself.";
  const parsed = parseBlockDuration(input.duration, Date.now());
  if ('error' in parsed) return parsed.error;
  try {
    await blockUser(client, { userId: input.userId, by: input.staff, reason: input.reason, expiresAt: parsed.expiresAt });
    return parsed.expiresAt
      ? `Blocked <@${input.userId}> from modmail until <t:${Math.floor(parsed.expiresAt.getTime() / 1000)}:f>.`
      : `Blocked <@${input.userId}> from modmail permanently. Use /unblock to lift it.`;
  } catch (error) {
    return failure('blocking', error);
  }
}
