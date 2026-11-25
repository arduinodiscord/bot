import type { IncomingUserMessage } from './types';

/** Most DMs held while a member decides whether to send them to staff. */
export const MAX_PENDING_MESSAGES = 10;

export interface PendingOpen {
  userId: string;
  /** The confirmation prompt's message id in the member's DMs. */
  promptMessageId: string | null;
  /** DMs written before confirming; relayed in order once confirmed. */
  messages: IncomingUserMessage[];
  expiresAt: number;
  /** Set once the member confirmed or cancelled in time. */
  settled: boolean;
}

/**
 * Members who were asked "Send this to the staff?" and haven't answered.
 * In memory only: a restart drops pending prompts, and the member simply
 * gets a fresh prompt on their next DM. Expired entries are pruned lazily.
 */
export class PendingOpens {
  private readonly entries = new Map<string, PendingOpen>();

  /** The live (unexpired) prompt for a member, if any. */
  public get(userId: string, now = Date.now()): PendingOpen | null {
    const entry = this.entries.get(userId);
    if (!entry) return null;
    if (entry.expiresAt <= now) {
      this.entries.delete(userId);
      return null;
    }
    return entry;
  }

  /** Start a prompt holding the member's first message. */
  public start(userId: string, first: IncomingUserMessage, expiresAt: number, now = Date.now()): PendingOpen {
    this.prune(now);
    const entry: PendingOpen = { userId, promptMessageId: null, messages: [first], expiresAt, settled: false };
    this.entries.set(userId, entry);
    return entry;
  }

  /** Hold another DM; returns false when the buffer is full (it is dropped). */
  public add(userId: string, message: IncomingUserMessage, now = Date.now()): boolean {
    const entry = this.get(userId, now);
    if (!entry || entry.messages.length >= MAX_PENDING_MESSAGES) return false;
    entry.messages.push(message);
    return true;
  }

  /**
   * Remove and return the prompt (confirm or cancel), marking it settled.
   * Null if gone or expired; an expired entry is dropped unsettled.
   */
  public take(userId: string, now = Date.now()): PendingOpen | null {
    const entry = this.entries.get(userId);
    this.entries.delete(userId);
    if (!entry || entry.expiresAt <= now) return null;
    entry.settled = true;
    return entry;
  }

  private prune(now: number): void {
    for (const [id, entry] of this.entries) if (entry.expiresAt <= now) this.entries.delete(id);
  }

  public get size(): number {
    return this.entries.size;
  }
}
