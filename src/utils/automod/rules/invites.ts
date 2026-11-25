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

async function resolveCached(code: string, ctx: InviteContext, now: number): Promise<string | null> {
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
    // Transient failure: unresolvable means blocked, but don't cache it.
    return null;
  }
}

/** Whether one invite is allowed. Shorteners can't be resolved, so only allow-listed codes pass. */
export async function isInviteAllowed(ref: InviteRef, ctx: InviteContext, now = Date.now()): Promise<boolean> {
  // Allow-listed codes are Discord invite codes: a third-party shortener can
  // register the same slug, so they never carry over to shortener links.
  if (ref.kind === 'invite' && isInviteCodeAllowed(ref.code)) return true;
  if (ref.kind === 'server') return ref.guildId === ctx.homeGuildId;
  if (ref.kind === 'shortener') return false;
  if (ctx.vanityCode && ref.code.toLowerCase() === ctx.vanityCode.toLowerCase()) return true;
  if (ctx.isHomeCode?.(ref.code)) return true;
  return (await resolveCached(ref.code, ctx, now)) === ctx.homeGuildId;
}

/** The first invite that isn't allowed, or null when all are. */
export async function findForeignInvite(refs: InviteRef[], ctx: InviteContext): Promise<InviteRef | null> {
  for (const ref of refs) if (!(await isInviteAllowed(ref, ctx))) return ref;
  return null;
}

/** Test-only reset. */
export function __resetInviteCache(): void {
  cache.clear();
}
