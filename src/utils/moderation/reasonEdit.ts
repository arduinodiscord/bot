import type { PrismaClient } from '@prisma/client';

/**
 * Whether `editorId` may change the reason of a case issued by `issuerId`:
 * the original moderator, a Manage Server holder, the server owner, or a
 * moderator who outranks the issuer. Cases issued by the bot (automod,
 * escalation) and by people who have left may be edited by any moderator.
 * Returns a refusal or null.
 */
export function reasonEditProblem(input: {
  editorId: string;
  issuerId: string;
  botId: string;
  ownerId: string;
  editorManagesServer: boolean;
  editorTop: number;
  /** The issuer's highest role position, or null if they left. */
  issuerTop: number | null;
}): string | null {
  if (input.editorId === input.issuerId) return null;
  if (input.editorId === input.ownerId || input.editorManagesServer) return null;
  if (input.issuerId === input.ownerId)
    return "That case was logged by the server owner, so you can't change it.";
  if (input.issuerId === input.botId || input.issuerTop === null) return null;
  if (input.issuerTop >= input.editorTop)
    return "That case was logged by someone whose highest role is equal to or above yours, so you can't change it.";
  return null;
}

/** A trailing "[1h]"-style detail the bot appended (timeout/ban duration, purge count). */
const DETAIL_SUFFIX = /\s(\[[^\]]+\])$/;

/**
 * The new stored reason: what the moderator typed, keeping any bracketed
 * detail the bot appended to the old one (e.g. a timeout's " [1h]").
 */
export function editedReason(oldReason: string | null, typed: string): string {
  const suffix = oldReason?.match(DETAIL_SUFFIX)?.[1];
  return suffix && !typed.endsWith(suffix) ? `${typed} ${suffix}` : typed;
}

export interface CaseRow {
  id: string;
  moderatorId: string;
  targetId: string;
  action: string;
  reason: string | null;
  logChannelId: string | null;
  logMessageId: string | null;
}

/**
 * Cases whose id starts with the prefix (at most 2, to spot ambiguity).
 * Mod notes are not cases: they have their own command and must never be
 * posted to the action log, which a /reason edit does.
 */
export function findCases(prisma: PrismaClient, idPrefix: string): Promise<CaseRow[]> {
  return prisma.moderationAction.findMany({
    where: { id: { startsWith: idPrefix.toLowerCase() }, action: { not: 'note' } },
    take: 2,
    select: {
      id: true,
      moderatorId: true,
      targetId: true,
      action: true,
      reason: true,
      logChannelId: true,
      logMessageId: true,
    },
  });
}

/**
 * Replace a case's reason, keeping the old one as previousReason. Only
 * succeeds if the reason is still the one the editor saw, so two edits at
 * once can't silently overwrite each other. Returns whether it changed.
 */
export async function updateCaseReason(
  prisma: PrismaClient,
  row: Pick<CaseRow, 'id' | 'reason'>,
  reason: string,
  editedBy: string
): Promise<boolean> {
  const result = await prisma.moderationAction.updateMany({
    where: { id: row.id, reason: row.reason },
    data: {
      reason,
      previousReason: row.reason,
      reasonEditedBy: editedBy,
      reasonEditedAt: new Date(),
    },
  });
  return result.count > 0;
}
