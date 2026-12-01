import type { ClientBase } from 'pg';
import { isSettingKey } from './registry';
import { isDefaultValue, valuesEqual } from './values';

/**
 * Persistence for settings: the `Setting` table (only non-default values) and
 * the `SettingChange` history. Plain `pg` rather than Prisma so the CLI and
 * the bot's LISTEN connection share one small code path; the tables are
 * declared in prisma/schema.prisma and created by its migrations.
 */

/** Postgres NOTIFY channel the bot LISTENs on; the payload is the changed key (or `*`). */
export const SETTINGS_CHANNEL = 'bot_settings_changed';

/** Where a change came from; 'discord' = the /settings command (changedBy is the user id). */
export type ChangeSource = 'cli' | 'dashboard' | 'import' | 'discord';

export interface SettingRow {
  key: string;
  value: unknown;
  updatedBy: string;
  updatedAt: Date;
}

export interface HistoryRow {
  id: number;
  key: string;
  oldValue: unknown;
  newValue: unknown;
  changedBy: string;
  changedAt: Date;
  source: ChangeSource;
}

/** One requested change: a new (already validated) value, or `undefined` to reset to default. */
export interface PendingChange {
  key: string;
  value: unknown;
}

/** A change that was applied. `undefined` means "the default" (no row). */
export interface AppliedChange {
  key: string;
  oldValue: unknown;
  newValue: unknown;
}

export interface SettingsRepo {
  load(): Promise<SettingRow[]>;
  /**
   * Apply changes in one transaction, record history and notify the bot.
   * A value equal to the default deletes the row. No-op changes are skipped.
   */
  apply(changes: PendingChange[], changedBy: string, source: ChangeSource): Promise<AppliedChange[]>;
  history(key: string | undefined, limit: number): Promise<HistoryRow[]>;
}

/** Decide what a change does to a stored row: null = nothing to do. */
function resolveChange(
  change: PendingChange,
  stored: unknown
): { store: unknown; applied: AppliedChange } | null {
  if (!isSettingKey(change.key)) throw new Error(`unknown setting "${change.key}"`);
  const next = change.value === undefined || isDefaultValue(change.key, change.value) ? undefined : change.value;
  if (valuesEqual(stored, next)) return null;
  return { store: next, applied: { key: change.key, oldValue: stored, newValue: next } };
}

export class PgSettingsRepo implements SettingsRepo {
  public constructor(private readonly db: ClientBase) {}

  public async load(): Promise<SettingRow[]> {
    const { rows } = await this.db.query<SettingRow>(
      'SELECT "key", "value", "updatedBy", "updatedAt" FROM "Setting" ORDER BY "key"'
    );
    return rows;
  }

  public async apply(changes: PendingChange[], changedBy: string, source: ChangeSource): Promise<AppliedChange[]> {
    const applied: AppliedChange[] = [];
    await this.db.query('BEGIN');
    try {
      for (const change of changes) {
        const { rows } = await this.db.query<{ value: unknown }>(
          'SELECT "value" FROM "Setting" WHERE "key" = $1 FOR UPDATE',
          [change.key]
        );
        const resolved = resolveChange(change, rows[0]?.value);
        if (!resolved) continue;
        if (resolved.store === undefined)
          await this.db.query('DELETE FROM "Setting" WHERE "key" = $1', [change.key]);
        else
          await this.db.query(
            `INSERT INTO "Setting" ("key", "value", "updatedBy", "updatedAt")
             VALUES ($1, $2::jsonb, $3, now())
             ON CONFLICT ("key") DO UPDATE
               SET "value" = EXCLUDED."value", "updatedBy" = EXCLUDED."updatedBy", "updatedAt" = now()`,
            [change.key, JSON.stringify(resolved.store), changedBy]
          );
        await this.db.query(
          `INSERT INTO "SettingChange" ("key", "oldValue", "newValue", "changedBy", "source")
           VALUES ($1, $2::jsonb, $3::jsonb, $4, $5::"SettingChangeSource")`,
          [
            change.key,
            resolved.applied.oldValue === undefined ? null : JSON.stringify(resolved.applied.oldValue),
            resolved.applied.newValue === undefined ? null : JSON.stringify(resolved.applied.newValue),
            changedBy,
            source,
          ]
        );
        applied.push(resolved.applied);
      }
      // Delivered to listeners when the transaction commits.
      if (applied.length > 0)
        await this.db.query('SELECT pg_notify($1, $2)', [
          SETTINGS_CHANNEL,
          applied.length === 1 ? applied[0].key : '*',
        ]);
      await this.db.query('COMMIT');
    } catch (error) {
      await this.db.query('ROLLBACK').catch(() => undefined);
      throw error;
    }
    return applied;
  }

  public async history(key: string | undefined, limit: number): Promise<HistoryRow[]> {
    const { rows } = await this.db.query<HistoryRow>(
      `SELECT "id", "key", "oldValue", "newValue", "changedBy", "changedAt", "source"
       FROM "SettingChange"
       WHERE $1::varchar IS NULL OR "key" = $1 OR "key" LIKE $1 || '.%'
       ORDER BY "changedAt" DESC, "id" DESC
       LIMIT $2`,
      [key ?? null, limit]
    );
    return rows;
  }
}

/** In-memory repo: tests, and a reference for the semantics above. */
export class MemorySettingsRepo implements SettingsRepo {
  public rows = new Map<string, SettingRow>();
  public changes: HistoryRow[] = [];
  public notifications: string[] = [];
  private nextId = 1;

  public async load(): Promise<SettingRow[]> {
    return [...this.rows.values()].sort((a, b) => a.key.localeCompare(b.key));
  }

  public async apply(changes: PendingChange[], changedBy: string, source: ChangeSource): Promise<AppliedChange[]> {
    const rows = new Map(this.rows);
    const history: HistoryRow[] = [];
    const applied: AppliedChange[] = [];
    for (const change of changes) {
      const resolved = resolveChange(change, rows.get(change.key)?.value);
      if (!resolved) continue;
      if (resolved.store === undefined) rows.delete(change.key);
      else rows.set(change.key, { key: change.key, value: resolved.store, updatedBy: changedBy, updatedAt: new Date() });
      history.push({
        id: this.nextId++,
        key: change.key,
        oldValue: resolved.applied.oldValue ?? null,
        newValue: resolved.applied.newValue ?? null,
        changedBy,
        changedAt: new Date(),
        source,
      });
      applied.push(resolved.applied);
    }
    // Commit only once every change resolved (mirrors the transaction).
    this.rows = rows;
    this.changes.push(...history);
    if (applied.length > 0) this.notifications.push(applied.length === 1 ? applied[0].key : '*');
    return applied;
  }

  public async history(key: string | undefined, limit: number): Promise<HistoryRow[]> {
    return this.changes
      .filter((c) => key === undefined || c.key === key || c.key.startsWith(`${key}.`))
      .reverse()
      .slice(0, limit);
  }
}
