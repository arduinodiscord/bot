import { plural } from '../plural';
/** Discord refuses to bulk-delete messages older than 14 days. */
export const BULK_DELETE_MAX_AGE_MS = 14 * 24 * 60 * 60 * 1000;
/** Safety margin so a message right at the cut-off doesn't fail the batch. */
const AGE_MARGIN_MS = 60_000;

export interface PurgeCandidate {
  id: string;
  createdTimestamp: number;
  pinned: boolean;
  /** Discord system messages (joins, pins, thread notices, boosts...). */
  system: boolean;
  author: { id: string };
}

/**
 * Pick which of the recent messages (newest first) /purge should delete:
 * the newest `count` matching messages, optionally only one user's. Never
 * picks pinned or system messages, nor `protectedId` (a thread's starter
 * message, whose id is the thread id: deleting it deletes the forum post).
 * Those too old to bulk-delete are counted separately so the moderator is told.
 */
export function selectPurgeTargets<T extends PurgeCandidate>(
  recent: readonly T[],
  count: number,
  userId: string | null,
  now: number,
  protectedId: string | null = null
): { deletable: T[]; tooOld: number; skipped: number } {
  const matching = recent.filter((m) => !userId || m.author.id === userId);
  const allowed = matching.filter((m) => !m.pinned && !m.system && m.id !== protectedId);
  const chosen = allowed.slice(0, count);
  const cutoff = now - BULK_DELETE_MAX_AGE_MS + AGE_MARGIN_MS;
  const deletable = chosen.filter((m) => m.createdTimestamp > cutoff);
  return {
    deletable,
    tooOld: chosen.length - deletable.length,
    skipped: matching.length - allowed.length,
  };
}

/**
 * Why fewer messages than asked were deleted, as one short sentence, or ''
 * when the full count went. `removed` is what Discord actually deleted.
 */
export function purgeShortfall(input: {
  count: number;
  removed: number;
  deletable: number;
  tooOld: number;
  skipped: number;
  byUser: boolean;
}): string {
  const { count, removed, deletable, tooOld, skipped, byUser } = input;
  if (removed >= count) return '';
  const reasons: string[] = [];
  const found = deletable + tooOld;
  if (found < count)
    reasons.push(
      `only ${plural(found, 'matching message')} ${found === 1 ? 'was' : 'were'} in the last 100${byUser ? ' messages of this channel' : ''}`
    );
  if (tooOld > 0) reasons.push(`${tooOld} were over 14 days old, which Discord can't bulk-delete`);
  if (skipped > 0) reasons.push(`${plural(skipped, 'pinned or system message')} ${skipped === 1 ? 'was' : 'were'} skipped`);
  if (removed < deletable) reasons.push(`${deletable - removed} couldn't be deleted`);
  if (reasons.length === 0) return '';
  const text = reasons.join('; ');
  return text[0].toUpperCase() + text.slice(1) + '.';
}
