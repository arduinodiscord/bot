/** Most quote embeds posted for a single message, to prevent link-dump spam. */
export const MAX_QUOTES_PER_MESSAGE = 3;
/** Members inside the new-member window get at most this many. */
export const MAX_QUOTES_NEW_MEMBER = 1;

/** How many linked messages to quote for one message. */
export function quoteLimit(
  joinedAt: number | null,
  now: number,
  newMemberWindowMs: number
): number {
  // Unknown join time: treat as new, the cautious choice.
  const isNew = joinedAt === null || now - joinedAt < newMemberWindowMs;
  return isNew ? MAX_QUOTES_NEW_MEMBER : MAX_QUOTES_PER_MESSAGE;
}

/**
 * Which bot quote messages were posted for which triggering message, so the
 * quotes can be deleted when the trigger is. Bounded: the oldest entries are
 * dropped past `max`, so memory stays flat (a quote whose entry was dropped
 * just stays up, as before this existed).
 */
export class QuoteTracker {
  private readonly quotes = new Map<string, { channelId: string; ids: string[] }>();

  public constructor(private readonly max = 500) {}

  public add(triggerId: string, channelId: string, quoteId: string): void {
    const entry = this.quotes.get(triggerId);
    if (entry) entry.ids.push(quoteId);
    else this.quotes.set(triggerId, { channelId, ids: [quoteId] });
    while (this.quotes.size > this.max) {
      const oldest = this.quotes.keys().next().value;
      if (oldest === undefined) break;
      this.quotes.delete(oldest);
    }
  }

  /** Remove and return the quotes posted for a trigger, if any. */
  public take(triggerId: string): { channelId: string; ids: string[] } | null {
    const entry = this.quotes.get(triggerId);
    if (!entry) return null;
    this.quotes.delete(triggerId);
    return entry;
  }

  public get size(): number {
    return this.quotes.size;
  }
}

/** Shared between the link-quote listener and the delete cleanup listener. */
export const linkQuotes = new QuoteTracker();
