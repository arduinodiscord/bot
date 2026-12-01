const DAY_MS = 24 * 60 * 60 * 1000;

/**
 * Whether a user's active warning count (including the one just given)
 * triggers an automatic timeout. A threshold of 0 means escalation is off.
 * Every warning at or past the threshold escalates, so a repeat offender who
 * keeps collecting warnings keeps getting timed out.
 */
export function escalationDue(activeWarnings: number, threshold: number): boolean {
  return threshold > 0 && activeWarnings >= threshold;
}

/**
 * Whether an existing timeout (ending at `existingUntil`, ms epoch, or null)
 * already lasts at least as long as a new one of `durationMs` would. Automatic
 * escalation then leaves it alone rather than shortening a moderator's timeout.
 */
export function existingTimeoutCovers(
  existingUntil: number | null,
  now: number,
  durationMs: number
): boolean {
  return existingUntil !== null && existingUntil >= now + durationMs;
}

/** Oldest warning time that still counts toward escalation. */
export function escalationWindowStart(now: number, windowDays: number): Date {
  return new Date(now - windowDays * DAY_MS);
}
