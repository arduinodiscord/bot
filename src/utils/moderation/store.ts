import type { PrismaClient } from '@prisma/client';
import type { HistoryRow } from './embeds';

/** Most rows /warnings fetches; more than fit in one embed anyway. */
export const HISTORY_FETCH_LIMIT = 50;

const HISTORY_SELECT = {
  id: true,
  time: true,
  moderatorId: true,
  action: true,
  reason: true,
  revokedAt: true,
  revokedBy: true,
  revokeReason: true,
} as const;

/** A user's moderation history, newest first, with totals. */
export async function fetchHistory(
  prisma: PrismaClient,
  targetId: string
): Promise<{ rows: HistoryRow[]; total: number; activeWarnings: number }> {
  const [rows, total, activeWarnings] = await Promise.all([
    prisma.moderationAction.findMany({
      where: { targetId },
      orderBy: { time: 'desc' },
      take: HISTORY_FETCH_LIMIT,
      select: HISTORY_SELECT,
    }),
    prisma.moderationAction.count({ where: { targetId } }),
    prisma.moderationAction.count({
      where: { targetId, action: 'warn', revokedAt: null },
    }),
  ]);
  return { rows, total, activeWarnings };
}

/** Active (non-revoked) warnings for a user given at or after `since`. */
export function countActiveWarnings(
  prisma: PrismaClient,
  targetId: string,
  since: Date
): Promise<number> {
  return prisma.moderationAction.count({
    where: { targetId, action: 'warn', revokedAt: null, time: { gte: since } },
  });
}

/** All of a user's active (non-revoked) warnings, any age. */
export function fetchActiveWarnings(
  prisma: PrismaClient,
  targetId: string
): Promise<{ id: string; moderatorId: string }[]> {
  return prisma.moderationAction.findMany({
    where: { targetId, action: 'warn', revokedAt: null },
    select: { id: true, moderatorId: true },
  });
}

/** Revoke several warnings at once (skipping any already revoked). Returns how many changed. */
export async function revokeWarnings(
  prisma: PrismaClient,
  ids: readonly string[],
  revokedBy: string,
  reason: string | null
): Promise<number> {
  if (ids.length === 0) return 0;
  const result = await prisma.moderationAction.updateMany({
    where: { id: { in: [...ids] }, action: 'warn', revokedAt: null },
    data: { revokedAt: new Date(), revokedBy, revokeReason: reason },
  });
  return result.count;
}

/** A warning id as typed: the 8-character short form or the full UUID. */
export const WARNING_ID_PATTERN = /^[0-9a-f-]{6,36}$/i;

/** Warnings whose id starts with the given prefix (at most 2, to spot ambiguity). */
export function findWarnings(
  prisma: PrismaClient,
  idPrefix: string
): Promise<(HistoryRow & { targetId: string })[]> {
  return prisma.moderationAction.findMany({
    where: { action: 'warn', id: { startsWith: idPrefix.toLowerCase() } },
    take: 2,
    select: { ...HISTORY_SELECT, targetId: true },
  });
}

/**
 * Mark a warning revoked. Only succeeds if it isn't already revoked, so two
 * moderators revoking at once can't both "win". Returns whether it changed.
 * The optional reason is kept on the row and shown in /warnings.
 */
export async function revokeWarning(
  prisma: PrismaClient,
  id: string,
  revokedBy: string,
  reason: string | null = null
): Promise<boolean> {
  const result = await prisma.moderationAction.updateMany({
    where: { id, action: 'warn', revokedAt: null },
    data: { revokedAt: new Date(), revokedBy, revokeReason: reason },
  });
  return result.count > 0;
}

/** A user's mod notes (removed ones included), newest first. */
export function fetchNotes(prisma: PrismaClient, targetId: string): Promise<HistoryRow[]> {
  return prisma.moderationAction.findMany({
    where: { targetId, action: 'note' },
    orderBy: { time: 'desc' },
    take: HISTORY_FETCH_LIMIT,
    select: HISTORY_SELECT,
  });
}

/** Notes whose id starts with the given prefix (at most 2, to spot ambiguity). */
export function findNotes(
  prisma: PrismaClient,
  idPrefix: string
): Promise<(HistoryRow & { targetId: string })[]> {
  return prisma.moderationAction.findMany({
    where: { action: 'note', id: { startsWith: idPrefix.toLowerCase() } },
    take: 2,
    select: { ...HISTORY_SELECT, targetId: true },
  });
}

/**
 * Remove a note. Its text is erased (a wrong note shouldn't linger); the row
 * stays, marked removed, so the history shows a note existed and who removed
 * it. Returns whether it changed.
 */
export async function removeNote(prisma: PrismaClient, id: string, removedBy: string): Promise<boolean> {
  const result = await prisma.moderationAction.updateMany({
    where: { id, action: 'note', revokedAt: null },
    data: { revokedAt: new Date(), revokedBy: removedBy, reason: null, previousReason: null },
  });
  return result.count > 0;
}
