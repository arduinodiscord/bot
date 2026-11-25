/**
 * Decide whether a member may open another ticket, given when their recent
 * self-opened tickets started. `max` 0 means unlimited. Pure, for testing;
 * the caller supplies the timestamps from the database so the limit
 * survives restarts.
 */
export function ticketRateLimit(
  recentOpenTimes: readonly Date[],
  now: number,
  options: { max: number; windowMs: number }
): { ok: true } | { ok: false; retryAt: Date } {
  if (options.max <= 0) return { ok: true };
  const windowStart = now - options.windowMs;
  const inWindow = recentOpenTimes
    .map((d) => d.getTime())
    .filter((t) => t > windowStart)
    .sort((a, b) => a - b);
  if (inWindow.length < options.max) return { ok: true };
  // The slot frees up when the oldest ticket that keeps us at the limit ages out.
  const blocking = inWindow[inWindow.length - options.max];
  return { ok: false, retryAt: new Date(blocking + options.windowMs) };
}
