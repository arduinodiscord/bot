/**
 * Pure helpers for the moderation commands: member lookups that tell "not a
 * member" apart from "the lookup failed", and the notes added to a reply when
 * recording an action only partly worked. Kept free of Discord client state
 * so they can be unit-tested.
 */

/** Discord API error codes that mean "this user is not a member here". */
const NOT_A_MEMBER_CODES = new Set([10007 /* Unknown Member */, 10013 /* Unknown User */]);

/** Whether an error from a member fetch means the user simply isn't a member. */
export function isNotMemberError(error: unknown): boolean {
  const code = (error as { code?: unknown } | null)?.code;
  return typeof code === 'number' && NOT_A_MEMBER_CODES.has(code);
}

/** Shown when a member lookup fails for any reason other than "not a member". */
export const MEMBER_LOOKUP_FAILED =
  "I couldn't check their roles (Discord didn't answer). Try again in a moment.";

/**
 * Fetch a member, mapping Unknown Member to null. Any other failure (network,
 * rate limit, Discord outage) is reported as an error, so callers never skip a
 * rank check just because the lookup broke.
 */
export async function lookupMember<T>(
  fetch: () => Promise<T>
): Promise<{ member: T | null } | { error: string }> {
  try {
    return { member: await fetch() };
  } catch (error) {
    if (isNotMemberError(error)) return { member: null };
    return { error: MEMBER_LOOKUP_FAILED };
  }
}

/** What happened to the log post: posted, not configured, or failed. */
export type LogPostResult = 'posted' | 'skipped' | 'failed';

/** What recording a moderation action actually achieved. */
export interface RecordOutcome {
  /** The ModerationAction row id, when the action was stored. */
  recordId: string | null;
  /** A database is configured but writing the row failed. */
  saveFailed: boolean;
  /** A log channel is configured but posting to it failed. */
  logFailed: boolean;
}

/**
 * A short note for the moderator's reply when part of the recording failed,
 * or '' when everything that is configured worked.
 */
export function recordNote(outcome: Pick<RecordOutcome, 'saveFailed' | 'logFailed'>): string {
  if (outcome.saveFailed && outcome.logFailed)
    return "Note: saving this to the history failed and I couldn't post it to the mod-action log.";
  if (outcome.saveFailed) return "Note: saving this to the history failed, so it won't show in /warnings.";
  if (outcome.logFailed) return "Note: I couldn't post this to the mod-action log.";
  return '';
}

/** Join reply parts, dropping empty ones. */
export const joinReply = (...parts: Array<string | null | undefined | false>): string =>
  parts.filter((part): part is string => !!part).join('\n');
