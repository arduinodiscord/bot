import { formatDuration, parseDuration } from '../moderation/duration';

/** A modmail block as stored (mirrors ModmailBlock). */
export interface BlockRecord {
  userId: string;
  blockedBy: string;
  reason: string | null;
  createdAt: Date;
  /** null = permanent. */
  expiresAt: Date | null;
}

/** Whether a block still applies at `now`. Permanent blocks never expire. */
export function isBlockActive(
  block: Pick<BlockRecord, 'expiresAt'> | null | undefined,
  now: number
): boolean {
  if (!block) return false;
  return block.expiresAt === null || block.expiresAt.getTime() > now;
}

/** Longest temporary block; longer means "make it permanent". */
export const MAX_BLOCK_MS = 365 * 24 * 60 * 60 * 1000;

/**
 * Interpret /block's optional duration: empty or "permanent" means no expiry.
 * Returns the expiry date (or null), or a message for the moderator.
 */
export function parseBlockDuration(
  input: string | null | undefined,
  now: number
): { expiresAt: Date | null } | { error: string } {
  const text = (input ?? '').trim().toLowerCase();
  if (!text || text === 'permanent' || text === 'forever' || text === 'perm')
    return { expiresAt: null };
  const ms = parseDuration(text);
  if (ms === null)
    return {
      error: `"${text.slice(0, 40)}" isn't a duration I understand. Use something like 1d, 1w or 30d, or leave it empty for a permanent block.`,
    };
  if (ms > MAX_BLOCK_MS)
    return { error: `Temporary blocks can last at most ${formatDuration(MAX_BLOCK_MS)}. Leave the duration empty for a permanent block.` };
  return { expiresAt: new Date(now + ms) };
}

/** The polite refusal a blocked member gets when they DM the bot. */
export const BLOCKED_MESSAGE =
  "Sorry, you can't contact the Arduino server staff through this bot at the moment.";
