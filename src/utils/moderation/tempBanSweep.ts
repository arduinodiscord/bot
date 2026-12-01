import { container } from '@sapphire/framework';
import type { Client } from 'discord.js';
import { getPrisma } from '../db';
import { recordModAction } from './actions';
import { isNotMemberError } from './outcome';
import { fetchDueTempBans, markTempBanDone, sweepTempBans, unmarkTempBanDone, type UnbanResult } from './tempBans';

const SWEEP_INTERVAL_MS = 60_000;

/** Discord error 10026: Unknown Ban (they aren't banned any more). */
const isUnknownBan = (error: unknown): boolean =>
  (error as { code?: unknown } | null)?.code === 10026;

let running = false;

async function sweepOnce(client: Client<true>): Promise<void> {
  const prisma = getPrisma();
  if (!prisma || running) return;
  running = true;
  try {
    const result = await sweepTempBans(
      {
        fetchDue: (now) => fetchDueTempBans(prisma, now),
        unban: async (row, reason): Promise<UnbanResult> => {
          const guild = await client.guilds.fetch(row.guildId).catch(() => null);
          if (!guild) return 'failed';
          try {
            await guild.members.unban(row.userId, reason.slice(0, 512));
            return 'unbanned';
          } catch (error) {
            if (isUnknownBan(error) || isNotMemberError(error)) return 'not-banned';
            container.logger.warn(`Temp bans: unbanning ${row.userId} failed; will retry:`, error);
            return 'failed';
          }
        },
        markDone: (id) => markTempBanDone(prisma, id),
        unmarkDone: (id) => unmarkTempBanDone(prisma, id),
        record: async (row, reason) => {
          await recordModAction(client, {
            action: 'unban',
            moderatorId: client.user.id,
            targetId: row.userId,
            reason,
          });
        },
      },
      new Date()
    );
    if (result.unbanned > 0)
      container.logger.info(`Temp bans: lifted ${result.unbanned} expired ban(s).`);
  } catch (error) {
    container.logger.error('Temp bans: sweep failed:', error);
  } finally {
    running = false;
  }
}

/**
 * Lift expired temporary bans every minute. Schedules live in the database,
 * so bans that expired while the bot was down are lifted on the first pass.
 * The timer is unref'd so it never keeps the process alive on its own.
 */
export function startTempBanSweep(client: Client<true>): void {
  void sweepOnce(client);
  setInterval(() => void sweepOnce(client), SWEEP_INTERVAL_MS).unref();
}
