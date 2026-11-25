/** Discord refuses to bulk-delete messages older than 14 days. */
export const BULK_DELETE_MAX_AGE_MS = 14 * 24 * 60 * 60 * 1000;
/** Safety margin so a message right at the cut-off doesn't fail the batch. */
const AGE_MARGIN_MS = 60_000;

export interface PurgeCandidate {
  createdTimestamp: number;
  pinned: boolean;
  author: { id: string };
}

/**
 * Pick which of the recent messages (newest first) /purge should delete:
 * the newest `count` unpinned messages, optionally only one user's. Those
 * too old to bulk-delete are counted separately so the moderator is told.
 */
export function selectPurgeTargets<T extends PurgeCandidate>(
  recent: readonly T[],
  count: number,
  userId: string | null,
  now: number
): { deletable: T[]; tooOld: number } {
  const chosen = recent
    .filter((m) => !m.pinned && (!userId || m.author.id === userId))
    .slice(0, count);
  const cutoff = now - BULK_DELETE_MAX_AGE_MS + AGE_MARGIN_MS;
  const deletable = chosen.filter((m) => m.createdTimestamp > cutoff);
  return { deletable, tooOld: chosen.length - deletable.length };
}
