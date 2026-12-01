import { container } from '@sapphire/framework';
import { modmailConfig } from './config';
import { getPrisma } from './db';

const DAY_MS = 24 * 60 * 60 * 1000;
/** Grace before this sweep deletes modmail tickets the modmail sweep should have handled. */
const MODMAIL_BACKSTOP_DAYS = 2;

/**
 * Retention periods promised in PRIVACY.md. Changing one of these changes a
 * public commitment: update the policy in the same PR.
 */
export const RETENTION = {
  /** Member join/leave events (and the unused message/command analytics tables). */
  analyticsDays: 90,
  /** Audit trail of moderation actions taken through the bot. */
  moderationActionDays: 365,
  /**
   * Closed modmail tickets with their full transcripts, counted from the
   * close. modmail.retentionDays, default 365. Expired modmail blocks are
   * deleted as soon as the sweep sees them.
   */
  get modmailDays() {
    return modmailConfig.retentionDays;
  },
};

/** Delete rows past their retention period. No-op without a database. */
export async function pruneExpiredData(now = Date.now()): Promise<void> {
  const prisma = getPrisma();
  if (!prisma) return;
  const analyticsCutoff = new Date(now - RETENTION.analyticsDays * DAY_MS);
  const moderationCutoff = new Date(now - RETENTION.moderationActionDays * DAY_MS);
  try {
    const [members, messages, commands, actions] = await Promise.all([
      prisma.memberAnalytics.deleteMany({ where: { time: { lt: analyticsCutoff } } }),
      prisma.messageAnalytics.deleteMany({ where: { time: { lt: analyticsCutoff } } }),
      prisma.commandAnalytics.deleteMany({ where: { time: { lt: analyticsCutoff } } }),
      prisma.moderationAction.deleteMany({ where: { time: { lt: moderationCutoff } } }),
    ]);
    const total = members.count + messages.count + commands.count + actions.count;
    if (total > 0)
      container.logger.info(
        `Retention: pruned ${members.count} member, ${messages.count} message, ${commands.count} command analytics row(s) and ${actions.count} moderation action(s).`
      );
  } catch (error) {
    container.logger.error('Retention: pruning expired data failed:', error);
  }

  // Temporary-ban schedules are only needed until the ban ends or is lifted.
  try {
    const done = await prisma.tempBan.deleteMany({ where: { done: true } });
    if (done.count > 0)
      container.logger.info(`Retention: pruned ${done.count} finished temporary-ban schedule(s).`);
  } catch (error) {
    container.logger.error('Retention: pruning temporary-ban schedules failed:', error);
  }

  // Modmail: closed tickets past retention (messages go with them via the
  // ON DELETE CASCADE foreign key), and blocks that have expired. The modmail
  // sweep (modmail/sweep.ts) deletes expired tickets hourly together with
  // their Discord thread and log-channel transcript; this is only a backstop
  // for rows it missed, so it waits a further MODMAIL_BACKSTOP_DAYS.
  const modmailCutoff = new Date(now - (RETENTION.modmailDays + MODMAIL_BACKSTOP_DAYS) * DAY_MS);
  try {
    const [tickets, blocks] = await Promise.all([
      prisma.modmailTicket.deleteMany({
        where: { status: 'closed', closedAt: { lt: modmailCutoff } },
      }),
      prisma.modmailBlock.deleteMany({ where: { expiresAt: { lt: new Date(now) } } }),
    ]);
    if (tickets.count + blocks.count > 0)
      container.logger.info(
        `Retention: pruned ${tickets.count} closed modmail ticket(s) with their transcripts and ${blocks.count} expired modmail block(s).`
      );
  } catch (error) {
    container.logger.error('Retention: pruning modmail data failed:', error);
  }
}

/** Prune now and then daily. The timer is unref'd so it never holds the process open. */
export function startRetentionSweep(): void {
  void pruneExpiredData();
  setInterval(() => void pruneExpiredData(), DAY_MS).unref();
}
