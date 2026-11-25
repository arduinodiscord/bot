import { container } from '@sapphire/framework';
import type { Client } from 'discord.js';
import { runScheduledCloses } from './service';

/** How often scheduled closes are checked. */
const SWEEP_INTERVAL_MS = 60_000;

let running = false;

/**
 * Close tickets whose scheduled close has come due. The schedule lives in
 * the database (ModmailTicket.scheduledCloseAt), so a restart simply resumes
 * here: anything that fell due while the bot was down closes on the first
 * pass. Unref'd, so it never holds the process open. Each pass is a no-op
 * until the database is connected.
 */
export function startModmailSweep(client: Client): void {
  const tick = async () => {
    if (running) return;
    running = true;
    try {
      const closed = await runScheduledCloses(client);
      if (closed > 0) container.logger.info(`Modmail: closed ${closed} ticket(s) on schedule.`);
    } catch (error) {
      container.logger.error('Modmail: scheduled-close sweep failed:', error);
    } finally {
      running = false;
    }
  };
  setTimeout(() => void tick(), 15_000).unref();
  setInterval(() => void tick(), SWEEP_INTERVAL_MS).unref();
}
