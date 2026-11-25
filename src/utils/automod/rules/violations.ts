import { randomUUID } from 'node:crypto';
import { container } from '@sapphire/framework';
import { automodRulesConfig } from '../../config';
import { getPrisma } from '../../db';

/**
 * YAGPDB-style named violations ("spam") counted per user inside a sliding
 * window; crossing the threshold escalates (a kick, by default 3 spam
 * violations in 48h).
 *
 * Kept in memory and, when a database is configured, mirrored as
 * ModerationAction rows (action "automod-violation:<name>", reason without
 * any message text), which are read back at startup so a restart doesn't wipe
 * a user's count. The rows fall under the existing 1-year moderation-action
 * retention.
 */
export type ViolationName = 'spam';

interface Violation {
  /** In-memory id; also the ModerationAction id when persisted. */
  id: string;
  name: ViolationName;
  at: number;
}

const byUser = new Map<string, Violation[]>();

export const VIOLATION_ACTION_PREFIX = 'automod-violation:';

const windowMs = () => automodRulesConfig.spamKickWindowMs;

function fresh(userId: string, now: number): Violation[] {
  const horizon = now - windowMs();
  const list = (byUser.get(userId) ?? []).filter((v) => v.at >= horizon);
  if (list.length === 0) byUser.delete(userId);
  else byUser.set(userId, list);
  return list;
}

/** Violations of this name the user has inside the window. */
export const countViolations = (userId: string, name: ViolationName, now = Date.now()): number =>
  fresh(userId, now).filter((v) => v.name === name).length;

export interface RecordedViolation {
  id: string;
  /** Count inside the window, this one included. */
  count: number;
  /** Whether this violation reached the kick threshold. */
  kick: boolean;
}

/** Record a violation in memory (call `persistViolation` to mirror it). */
export function addViolation(userId: string, name: ViolationName, now = Date.now()): RecordedViolation {
  const list = fresh(userId, now);
  const violation: Violation = { id: randomUUID(), name, at: now };
  list.push(violation);
  byUser.set(userId, list);
  const count = list.filter((v) => v.name === name).length;
  const threshold = automodRulesConfig.spamKickThreshold;
  return { id: violation.id, count, kick: threshold > 0 && count >= threshold };
}

/** Undo a violation (a moderator marked it "Not a violation"). */
export function removeViolation(userId: string, id: string): boolean {
  const list = byUser.get(userId);
  if (!list) return false;
  const next = list.filter((v) => v.id !== id);
  if (next.length === list.length) return false;
  if (next.length === 0) byUser.delete(userId);
  else byUser.set(userId, next);
  return true;
}

/** Mirror a recorded violation to the database. Reason must not contain message text. */
export async function persistViolation(
  violation: RecordedViolation,
  name: ViolationName,
  moderatorId: string,
  targetId: string,
  reason: string
): Promise<void> {
  const prisma = getPrisma();
  if (!prisma) return;
  try {
    await prisma.moderationAction.create({
      data: { id: violation.id, moderatorId, targetId, action: `${VIOLATION_ACTION_PREFIX}${name}`, reason },
    });
  } catch (error) {
    container.logger.error('Automod rules: saving violation failed:', error);
  }
}

/** Remove a violation from memory and the database. */
export async function revokeViolation(userId: string, id: string): Promise<boolean> {
  const removed = removeViolation(userId, id);
  const prisma = getPrisma();
  if (prisma)
    await prisma.moderationAction.deleteMany({ where: { id } }).catch((error: unknown) => {
      container.logger.error('Automod rules: deleting violation failed:', error);
    });
  return removed;
}

/** Read the violations still inside the window back from the database. */
export async function loadViolations(now = Date.now()): Promise<void> {
  const prisma = getPrisma();
  if (!prisma) return;
  try {
    const rows = await prisma.moderationAction.findMany({
      where: { action: { startsWith: VIOLATION_ACTION_PREFIX }, time: { gte: new Date(now - windowMs()) } },
      select: { id: true, targetId: true, action: true, time: true },
    });
    for (const row of rows) {
      const name = row.action.slice(VIOLATION_ACTION_PREFIX.length);
      if (name !== 'spam') continue;
      const list = byUser.get(row.targetId) ?? [];
      if (!list.some((v) => v.id === row.id)) list.push({ id: row.id, name, at: row.time.getTime() });
      byUser.set(row.targetId, list);
    }
    if (rows.length > 0) container.logger.info(`Automod rules: restored ${rows.length} recent violation(s).`);
  } catch (error) {
    container.logger.error('Automod rules: loading violations failed:', error);
  }
}

/** Test-only reset. */
export function __resetViolations(): void {
  byUser.clear();
}

const sweep = setInterval(() => {
  const now = Date.now();
  for (const userId of byUser.keys()) fresh(userId, now);
}, 30 * 60_000);
sweep.unref();
