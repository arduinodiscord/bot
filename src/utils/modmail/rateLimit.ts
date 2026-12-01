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

/**
 * In-memory sliding-window limiter: at most `max` hits per key within
 * `windowMs`. For limits that may reset on restart (relayed edits, the
 * global ticket-open rate). Stale keys are pruned as new hits come in.
 */
export class SlidingWindow {
  private readonly hits = new Map<string, number[]>();

  public constructor(
    private readonly max: number,
    private readonly windowMs: number
  ) {}

  private live(key: string, now: number): number[] {
    const start = now - this.windowMs;
    const times = (this.hits.get(key) ?? []).filter((t) => t > start);
    if (times.length > 0) this.hits.set(key, times);
    else this.hits.delete(key);
    return times;
  }

  /** Whether another hit would be allowed now, without recording one. */
  public allows(key: string, now = Date.now()): boolean {
    return this.live(key, now).length < this.max;
  }

  /** Record a hit, even past the limit. */
  public record(key: string, now = Date.now()): void {
    if (this.hits.size > 1000) for (const k of [...this.hits.keys()]) this.live(k, now);
    const times = this.live(key, now);
    times.push(now);
    this.hits.set(key, times);
  }

  /** Record a hit if allowed; returns whether it was. */
  public take(key: string, now = Date.now()): boolean {
    if (!this.allows(key, now)) return false;
    this.record(key, now);
    return true;
  }

  /**
   * Check and record in one synchronous step, so concurrent callers can't
   * all pass the check before any of them records. Returns a function that
   * gives the slot back (call it if the action didn't happen), or null when
   * the window is full.
   */
  public reserve(key: string, now = Date.now()): (() => void) | null {
    if (!this.take(key, now)) return null;
    let released = false;
    return () => {
      if (released) return;
      released = true;
      const times = this.hits.get(key);
      const i = times?.indexOf(now) ?? -1;
      if (times && i >= 0) times.splice(i, 1);
    };
  }

  /**
   * Run `action` holding a reserved slot. The slot is kept only if the
   * action resolves true; it is given back if it resolves false or throws.
   * Returns 'full' (without running it) when no slot is free.
   */
  public async withSlot(key: string, action: () => Promise<boolean>, now = Date.now()): Promise<boolean | 'full'> {
    const release = this.reserve(key, now);
    if (!release) return 'full';
    try {
      const keep = await action();
      if (!keep) release();
      return keep;
    } catch (error) {
      release();
      throw error;
    }
  }

  public get size(): number {
    return this.hits.size;
  }
}
