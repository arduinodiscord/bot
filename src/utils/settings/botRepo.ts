import { Pool } from 'pg';
import { DATABASE_URL } from '../env';
import { PgSettingsRepo, type SettingsRepo } from './repo';
import { settingsLogger } from './store';

/**
 * Settings writes from inside the bot (/settings). A small pool, separate
 * from the LISTEN connection in ./sync.ts; each call checks out its own
 * client because PgSettingsRepo.apply runs a transaction on it.
 */

let pool: Pool | null = null;

/** Whether settings can be changed at all (a database is configured). */
export const settingsWritable = (): boolean => DATABASE_URL.length > 0;

/** Run `fn` with a repo on a pooled connection. Throws when no database is configured. */
export async function withSettingsRepo<T>(fn: (repo: SettingsRepo) => Promise<T>): Promise<T> {
  if (!settingsWritable()) throw new Error('DATABASE_URL is not set');
  if (!pool) {
    pool = new Pool({ connectionString: DATABASE_URL, max: 2, idleTimeoutMillis: 30_000 });
    // An idle client dropping must not crash the bot; the next call reconnects.
    pool.on('error', (error) => settingsLogger().warn(`Settings: idle database connection failed: ${error.message}`));
  }
  const client = await pool.connect();
  try {
    return await fn(new PgSettingsRepo(client));
  } finally {
    client.release();
  }
}
