import { createHash } from 'node:crypto';
import { automodRulesConfig } from '../../config';
import { duplicateKey } from './normalize';

/**
 * Same-channel duplicate detection (part of the "Spam" rule): the same text
 * (after lookalike folding) N times within a short window by one user in ONE
 * channel. Deliberately keyed by channel so it never overlaps the crosspost
 * detector, which only counts repeats spread across different channels.
 *
 * Only a SHA-256 of the normalised text is held, in memory, for the window
 * (30s by default), then dropped: never the text itself.
 */
interface Entry {
  at: number;
  key: string;
  messageId: string;
}

const recent = new Map<string, Entry[]>();

export interface DuplicateHit {
  /** How many identical messages are in the window, this one included. */
  count: number;
  /** Every copy in the window (oldest first), this one included. */
  messageIds: string[];
}

/**
 * Record a message and report a hit once the same text reaches the
 * threshold. Every further copy inside the window is a hit too.
 */
export function recordForDuplicates(
  userId: string,
  channelId: string,
  messageId: string,
  text: string,
  now: number
): DuplicateHit | null {
  const normalized = duplicateKey(text);
  if (!normalized) return null;
  const key = createHash('sha256').update(normalized).digest('base64');
  const bucket = `${userId}:${channelId}`;
  const horizon = now - automodRulesConfig.duplicateWindowMs;
  const entries = (recent.get(bucket) ?? []).filter((e) => e.at >= horizon).slice(-49);
  entries.push({ at: now, key, messageId });
  recent.set(bucket, entries);
  const same = entries.filter((e) => e.key === key);
  if (same.length < automodRulesConfig.duplicateThreshold) return null;
  return { count: same.length, messageIds: same.map((e) => e.messageId) };
}

/** Forget a user's duplicate history (after a moderator decision). */
export function clearDuplicateUser(userId: string): void {
  for (const bucket of recent.keys()) if (bucket.startsWith(`${userId}:`)) recent.delete(bucket);
}

/** Test-only reset. */
export function __resetDuplicates(): void {
  recent.clear();
}

const sweep = setInterval(() => {
  const horizon = Date.now() - automodRulesConfig.duplicateWindowMs;
  for (const [bucket, entries] of recent) {
    const fresh = entries.filter((e) => e.at >= horizon);
    if (fresh.length === 0) recent.delete(bucket);
    else recent.set(bucket, fresh);
  }
}, 60_000);
sweep.unref();
