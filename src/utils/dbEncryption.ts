import type { PrismaClient } from '@prisma/client';
import { container } from '@sapphire/framework';

/**
 * Encryption at rest is provided by Percona pg_tde (docker/postgres/): every
 * table, index and the WAL are encrypted. pg_tde does NOT encrypt system
 * catalogs, and ANALYZE stores sampled column values in one of them
 * (pg_statistic). Turning statistics off for every column of our tables keeps
 * those samples from ever being written. At this database's size the planner
 * does not need them.
 *
 * Idempotent; also in migration 20261125050000_no_column_statistics. Running it
 * on every start covers columns added by later migrations.
 */
export const DISABLE_COLUMN_STATISTICS_SQL = `
DO $$
DECLARE r record;
BEGIN
  FOR r IN
    SELECT n.nspname, c.relname, a.attname
    FROM pg_attribute a
    JOIN pg_class c ON c.oid = a.attrelid
    JOIN pg_namespace n ON n.oid = c.relnamespace
    WHERE n.nspname = 'public'
      AND c.relkind IN ('r', 'p')
      AND a.attnum > 0
      AND NOT a.attisdropped
      AND a.attstattarget IS DISTINCT FROM 0
  LOOP
    EXECUTE format('ALTER TABLE %I.%I ALTER COLUMN %I SET STATISTICS 0', r.nspname, r.relname, r.attname);
  END LOOP;
END $$;`;

/** Tables and indexes in `public`, and how many of them pg_tde has encrypted. */
const ENCRYPTION_STATUS_SQL = `
SELECT count(*)::int AS total,
       count(*) FILTER (WHERE pg_tde_is_encrypted(c.oid))::int AS encrypted
FROM pg_class c
JOIN pg_namespace n ON n.oid = c.relnamespace
WHERE n.nspname = 'public' AND c.relkind IN ('r', 'p', 'i')`;

export type EncryptionStatus =
  | { kind: 'encrypted'; total: number }
  | { kind: 'partial'; total: number; encrypted: number }
  | { kind: 'unencrypted' };

/** Pure: turn the status query result into a verdict (unit-tested). */
export function encryptionVerdict(hasExtension: boolean, total: number, encrypted: number): EncryptionStatus {
  if (!hasExtension) return { kind: 'unencrypted' };
  return encrypted === total ? { kind: 'encrypted', total } : { kind: 'partial', total, encrypted };
}

/** Disable column statistics and log whether the database is encrypted at rest. Never throws. */
export async function checkDatabaseEncryption(prisma: PrismaClient): Promise<EncryptionStatus | null> {
  const { logger } = container;
  try {
    await prisma.$executeRawUnsafe(DISABLE_COLUMN_STATISTICS_SQL);
    const ext = await prisma.$queryRawUnsafe<{ n: number }[]>(
      `SELECT count(*)::int AS n FROM pg_extension WHERE extname = 'pg_tde'`
    );
    const hasExtension = (ext[0]?.n ?? 0) > 0;
    const counts = hasExtension
      ? (await prisma.$queryRawUnsafe<{ total: number; encrypted: number }[]>(ENCRYPTION_STATUS_SQL))[0]
      : { total: 0, encrypted: 0 };
    const status = encryptionVerdict(hasExtension, counts.total, counts.encrypted);
    if (status.kind === 'encrypted')
      logger.info(`Database: encrypted at rest (pg_tde; ${status.total} tables and indexes, WAL included).`);
    else if (status.kind === 'partial')
      logger.error(
        `Database: only ${status.encrypted} of ${status.total} tables and indexes are encrypted at rest. See SETUP.md (encryption at rest).`
      );
    else
      logger.warn('Database: NOT encrypted at rest (pg_tde not installed). See SETUP.md (encryption at rest).');
    return status;
  } catch (error) {
    logger.error('Database: checking encryption at rest failed:', error);
    return null;
  }
}
