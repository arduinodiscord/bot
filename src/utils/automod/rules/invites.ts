import { isInviteCodeAllowed } from '../filters';
import type { InviteRef } from './links';

/**
 * Decide whether a posted invite is allowed: only invites to the home server
 * (or explicitly allowed codes) are. Resolution results are cached so a raid
 * repeating one invite costs a single API call.
 */

/** Resolve an invite code to its guild id; null when Discord says it doesn't exist. Throws on transient errors. */
export type InviteResolver = (code: string) => Promise<string | null>;

export interface InviteContext {
  homeGuildId: string;
  /** The home server's vanity code, if it has one. */
  vanityCode?: string | null;
  /** Whether a code is a known invite of the home server (invite cache). */
  isHomeCode?: (code: string) => boolean;
  resolve: InviteResolver;
}

const POSITIVE_TTL_MS = 6 * 60 * 60_000;
const NEGATIVE_TTL_MS = 60 * 60_000;
const MAX_CACHE = 5000;
const cache = new Map<string, { guildId: string | null; at: number }>();

/** Guild id, null when the invite doesn't exist, undefined when Discord couldn't be asked right now. */
async function resolveCached(code: string, ctx: InviteContext, now: number): Promise<string | null | undefined> {
  const hit = cache.get(code);
  if (hit && now - hit.at < (hit.guildId ? POSITIVE_TTL_MS : NEGATIVE_TTL_MS)) return hit.guildId;
  try {
    const guildId = await ctx.resolve(code);
    if (cache.size >= MAX_CACHE) {
      const oldest = cache.keys().next().value;
      if (oldest !== undefined) cache.delete(oldest);
    }
    cache.set(code, { guildId, at: now });
    return guildId;
  } catch {
    // Transient failure: not cached, and not treated as foreign.
    return undefined;
  }
}

/** allowed, foreign, or unresolved (Discord couldn't be asked right now). */
export type InviteVerdict = 'allowed' | 'foreign' | 'unresolved';

/** Whether one invite is allowed. Shorteners can't be resolved, so only allow-listed codes pass. */
export async function inviteVerdict(ref: InviteRef, ctx: InviteContext, now = Date.now()): Promise<InviteVerdict> {
  // Allow-listed codes are Discord invite codes: a third-party shortener can
  // register the same slug, so they never carry over to shortener links.
  if (ref.kind === 'invite' && isInviteCodeAllowed(ref.code)) return 'allowed';
  if (ref.kind === 'server') return ref.guildId === ctx.homeGuildId ? 'allowed' : 'foreign';
  if (ref.kind === 'shortener') return 'foreign';
  if (ctx.vanityCode && ref.code.toLowerCase() === ctx.vanityCode.toLowerCase()) return 'allowed';
  if (ctx.isHomeCode?.(ref.code)) return 'allowed';
  const guildId = await resolveCached(ref.code, ctx, now);
  if (guildId === undefined) return 'unresolved';
  return guildId === ctx.homeGuildId ? 'allowed' : 'foreign';
}

export const isInviteAllowed = async (ref: InviteRef, ctx: InviteContext, now = Date.now()): Promise<boolean> =>
  (await inviteVerdict(ref, ctx, now)) === 'allowed';

/**
 * The first invite that isn't allowed, or null when all are. A confirmed
 * foreign invite wins over one that couldn't be resolved (`unresolved`).
 */
export async function findForeignInvite(
  refs: InviteRef[],
  ctx: InviteContext
): Promise<{ ref: InviteRef; unresolved: boolean } | null> {
  let unresolved: InviteRef | null = null;
  for (const ref of refs) {
    const verdict = await inviteVerdict(ref, ctx);
    if (verdict === 'foreign') return { ref, unresolved: false };
    if (verdict === 'unresolved') unresolved ??= ref;
  }
  return unresolved ? { ref: unresolved, unresolved: true } : null;
}

/** Test-only reset. */
export function __resetInviteCache(): void {
  cache.clear();
}
