/**
 * In-memory snapshot of each invite's use count, used to work out which invite
 * a new member joined with (by diffing against the live counts on join).
 * Filled on ready, kept current by the inviteCreate and guildMemberAdd
 * listeners. Not persisted — it is rebuilt from Discord on every startup.
 */
const inviteUses = new Map<string, number>();

export const setInviteUses = (code: string, uses: number): void => {
  inviteUses.set(code, uses);
};

export const getInviteUses = (code: string): number | undefined =>
  inviteUses.get(code);

export const seedInviteCache = (
  invites: Iterable<{ code: string; uses: number | null }>
): void => {
  for (const invite of invites) inviteUses.set(invite.code, invite.uses ?? 0);
};

export interface InviteLike {
  code: string;
  uses: number | null;
  inviter?: { tag: string } | null;
}

/**
 * Compare live invites with the snapshot, update the snapshot, and describe
 * which invite was used: one invite whose count grew is named; several (joins
 * batched together during a burst) are listed as candidates; none gives null.
 */
export function attributeInvites(invites: Iterable<InviteLike>): string | null {
  const grown: InviteLike[] = [];
  for (const invite of invites) {
    const previous = getInviteUses(invite.code) ?? 0;
    if (invite.uses !== null && invite.uses > previous) grown.push(invite);
    setInviteUses(invite.code, invite.uses ?? 0);
  }
  if (grown.length === 0) return null;
  if (grown.length === 1)
    return `\`${grown[0].code}\` by ${grown[0].inviter?.tag ?? 'unknown'}`;
  const listed = grown.slice(0, 3).map((invite) => `\`${invite.code}\``);
  return `One of ${listed.join(', ')}${grown.length > 3 ? ` (+${grown.length - 3} more)` : ''}`;
}

export type InviteSource = { source: string | null } | { busy: true };

/**
 * Coalesce invite lookups so a join raid can't turn into hundreds of
 * invite-list fetches: joins arriving while a fetch is running share its
 * result, and after a fetch no new one starts for `minIntervalMs`; joins in
 * that gap get `{ busy: true }`. Their uses are still counted by the next
 * fetch, which then reports the candidates.
 */
export function createInviteResolver(
  fetchInvites: () => Promise<Iterable<InviteLike>>,
  minIntervalMs: number,
  now: () => number = Date.now
): () => Promise<InviteSource> {
  let inflight: Promise<InviteSource> | null = null;
  let lastStarted = -Infinity;
  return () => {
    if (inflight) return inflight;
    if (now() - lastStarted < minIntervalMs) return Promise.resolve({ busy: true });
    lastStarted = now();
    inflight = fetchInvites()
      .then((invites) => ({ source: attributeInvites(invites) }))
      .finally(() => {
        inflight = null;
      });
    return inflight;
  };
}
