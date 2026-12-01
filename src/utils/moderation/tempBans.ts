import type { PrismaClient } from '@prisma/client';

/** A scheduled unban, as the sweep sees it. */
export interface TempBanRow {
  id: string;
  userId: string;
  guildId: string;
  unbanAt: Date;
  moderatorId: string;
  reason: string | null;
}

/** How many due unbans one sweep pass handles (the rest wait for the next). */
export const SWEEP_BATCH = 25;

/**
 * Schedule an unban, replacing any earlier schedule for the same user: a
 * re-ban with a new duration moves the end, it never leaves two schedules.
 */
export async function scheduleTempBan(
  prisma: PrismaClient,
  ban: Omit<TempBanRow, 'id'> & { moderationActionId: string | null }
): Promise<void> {
  await prisma.$transaction([
    prisma.tempBan.updateMany({
      where: { userId: ban.userId, guildId: ban.guildId, done: false },
      data: { done: true },
    }),
    prisma.tempBan.create({ data: ban }),
  ]);
}

/** Cancel a user's scheduled unban (on /unban, or a permanent re-ban). Returns how many were cancelled. */
export async function cancelTempBans(
  prisma: PrismaClient,
  userId: string,
  guildId: string
): Promise<number> {
  const result = await prisma.tempBan.updateMany({
    where: { userId, guildId, done: false },
    data: { done: true },
  });
  return result.count;
}

/** The pending schedule for a user, if any. */
export function activeTempBan(
  prisma: PrismaClient,
  userId: string,
  guildId: string
): Promise<TempBanRow | null> {
  return prisma.tempBan.findFirst({
    where: { userId, guildId, done: false },
    orderBy: { createdAt: 'desc' },
  });
}

export function fetchDueTempBans(prisma: PrismaClient, now: Date): Promise<TempBanRow[]> {
  return prisma.tempBan.findMany({
    where: { done: false, unbanAt: { lte: now } },
    orderBy: { unbanAt: 'asc' },
    take: SWEEP_BATCH,
  });
}

/** Mark one schedule done, unless something else (an /unban) got there first. */
export async function markTempBanDone(prisma: PrismaClient, id: string): Promise<boolean> {
  const result = await prisma.tempBan.updateMany({ where: { id, done: false }, data: { done: true } });
  return result.count > 0;
}

/** Reopen a schedule whose unban failed, so the next sweep retries it. */
export async function unmarkTempBanDone(prisma: PrismaClient, id: string): Promise<void> {
  await prisma.tempBan.updateMany({ where: { id, done: true }, data: { done: false } });
}

/** The reason recorded for the automatic unban. */
export const expiryReason = (row: Pick<TempBanRow, 'moderatorId' | 'reason'>): string =>
  `Temporary ban expired (banned by <@${row.moderatorId}>: ${row.reason || 'No reason given'})`;

/** What unbanning one user came to. */
export type UnbanResult = 'unbanned' | 'not-banned' | 'failed';

export interface SweepDeps {
  fetchDue(now: Date): Promise<TempBanRow[]>;
  unban(row: TempBanRow, reason: string): Promise<UnbanResult>;
  markDone(id: string): Promise<boolean>;
  /** Undo markDone after a failed unban, so the next pass retries. */
  unmarkDone(id: string): Promise<void>;
  record(row: TempBanRow, reason: string): Promise<void>;
}

/**
 * One sweep pass: unban every due user. A schedule is marked done once the
 * user is unbanned, or found not banned any more (lifted by hand); a failed
 * unban (Discord error, missing permission) stays pending and is retried on
 * the next pass. The unban is recorded only when this pass did it.
 */
export async function sweepTempBans(deps: SweepDeps, now: Date): Promise<{ unbanned: number; failed: number }> {
  let unbanned = 0;
  let failed = 0;
  for (const row of await deps.fetchDue(now)) {
    const reason = expiryReason(row);
    // Claim the schedule BEFORE unbanning: a moderator extending the ban
    // (which closes this schedule and opens a new one) or an /unban in the
    // meantime makes the claim fail, and the user stays banned. Only the pass
    // that claims it records it.
    if (!(await deps.markDone(row.id))) continue;
    const result = await deps.unban(row, reason);
    if (result === 'failed') {
      failed++;
      await deps.unmarkDone(row.id);
      continue;
    }
    if (result === 'unbanned') {
      unbanned++;
      await deps.record(row, reason);
    }
  }
  return { unbanned, failed };
}
