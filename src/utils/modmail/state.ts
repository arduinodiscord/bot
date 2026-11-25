import { formatDuration, parseDuration } from '../moderation/duration';
import type { TicketRecord } from './types';

/**
 * Pure ticket state transitions: open -> (scheduled close) -> closed, with a
 * scheduled close cancelled by staff or by the member writing again. The
 * service applies these decisions to the database; keeping them here makes
 * them testable without Discord or Postgres.
 */

/** Longest delay /close accepts. */
export const MAX_CLOSE_DELAY_MS = 30 * 24 * 60 * 60 * 1000;

/** Words that cancel a scheduled close when typed as /close's delay. */
const CANCEL_WORDS = new Set(['cancel', 'off', 'stop', 'none', 'abort']);

export type CloseRequest =
  | { kind: 'now' }
  | { kind: 'schedule'; delayMs: number }
  | { kind: 'cancel' }
  | { kind: 'error'; message: string };

/** Interpret /close's optional delay option. */
export function parseCloseRequest(delay: string | null | undefined): CloseRequest {
  const text = (delay ?? '').trim().toLowerCase();
  if (!text || text === '0' || text === 'now') return { kind: 'now' };
  if (CANCEL_WORDS.has(text)) return { kind: 'cancel' };
  const ms = parseDuration(text);
  if (ms === null)
    return {
      kind: 'error',
      message: `"${text.slice(0, 40)}" isn't a delay I understand. Use something like 30m, 2h or 1d, or "cancel".`,
    };
  if (ms > MAX_CLOSE_DELAY_MS)
    return { kind: 'error', message: `A close can be scheduled at most ${formatDuration(MAX_CLOSE_DELAY_MS)} ahead.` };
  return { kind: 'schedule', delayMs: ms };
}

type TicketState = Pick<TicketRecord, 'status' | 'scheduledCloseAt'>;

export type Transition<T> = { ok: true; value: T } | { ok: false; reason: string };

/** Schedule a close `delayMs` from `now`. Replaces any earlier schedule. */
export function scheduleClose(
  ticket: TicketState,
  now: number,
  delayMs: number
): Transition<Date> {
  if (ticket.status !== 'open') return { ok: false, reason: 'This ticket is already closed.' };
  if (delayMs <= 0) return { ok: false, reason: 'The delay must be positive.' };
  return { ok: true, value: new Date(now + delayMs) };
}

/** Cancel a pending scheduled close (staff request). */
export function cancelScheduledClose(ticket: TicketState): Transition<null> {
  if (ticket.status !== 'open') return { ok: false, reason: 'This ticket is already closed.' };
  if (!ticket.scheduledCloseAt)
    return { ok: false, reason: 'No close is scheduled for this ticket.' };
  return { ok: true, value: null };
}

/**
 * Whether a new message from the member cancels a scheduled close. Staff
 * replies and notes never do: only the member writing back means the
 * conversation is still live.
 */
export function userMessageCancelsClose(ticket: TicketState): boolean {
  return ticket.status === 'open' && ticket.scheduledCloseAt !== null;
}

/** Whether the scheduled-close sweep should close this ticket now. */
export function closeIsDue(ticket: TicketState, now: number): boolean {
  return (
    ticket.status === 'open' &&
    ticket.scheduledCloseAt !== null &&
    ticket.scheduledCloseAt.getTime() <= now
  );
}

/** Close a ticket. Only an open ticket can be closed (makes closing idempotent). */
export function closeTicketState(ticket: TicketState): Transition<'closed'> {
  return ticket.status === 'open'
    ? { ok: true, value: 'closed' }
    : { ok: false, reason: 'This ticket is already closed.' };
}
