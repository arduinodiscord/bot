import {
  SETTING_KEYS,
  getDef,
  isSettingKey,
  keyMatches,
  type SettingKey,
  type SettingValue,
  type SettingValues,
} from './registry';
import { valuesEqual, validateValue } from './values';

/**
 * The in-memory settings cache the bot reads from. Holds only the values that
 * differ from their defaults (mirroring the `Setting` table); `getSetting`
 * falls back to the registry default. Filled from the database by
 * ./sync.ts, and by tests directly through `setSettingsForTests`.
 *
 * Reads are synchronous and cheap, so call sites read at use time (never
 * into a module-level constant) and so pick up live changes for free.
 */

export interface SettingChangeEvent<K extends SettingKey = SettingKey> {
  key: K;
  oldValue: SettingValue<K>;
  newValue: SettingValue<K>;
}

export type SettingChangeHandler = (change: SettingChangeEvent) => void;

export interface SettingsLogger {
  info(message: string): void;
  warn(message: string): void;
  error(message: string, error?: unknown): void;
}

export interface StoredRow {
  key: string;
  value: unknown;
}

let logger: SettingsLogger = {
  info: (m) => console.log(m),
  warn: (m) => console.warn(m),
  error: (m, e) => console.error(m, e ?? ''),
};

export const setSettingsLogger = (next: SettingsLogger): void => {
  logger = next;
};
export const settingsLogger = (): SettingsLogger => logger;

export class SettingsStore {
  private values = new Map<SettingKey, unknown>();
  private handlers: Array<{ pattern: string; handler: SettingChangeHandler }> = [];
  /** Keys already warned about (unknown or invalid rows), so a poll doesn't repeat it. */
  private warned = new Set<string>();

  public get<K extends SettingKey>(key: K): SettingValue<K> {
    return (this.values.has(key) ? this.values.get(key) : getDef(key).default) as SettingValue<K>;
  }

  public isOverridden(key: SettingKey): boolean {
    return this.values.has(key);
  }

  /** The stored (non-default) values, as rows. */
  public rows(): StoredRow[] {
    return [...this.values].map(([key, value]) => ({ key, value }));
  }

  /** Every effective value, defaults included. */
  public all(): SettingValues {
    return Object.fromEntries(SETTING_KEYS.map((k) => [k, this.get(k)])) as SettingValues;
  }

  /**
   * Replace the whole cache with these rows (the full contents of the
   * `Setting` table) and emit a change for every effective value that moved.
   * Unknown keys and invalid values are logged and ignored (the default
   * applies), so a bad row can never crash the bot.
   */
  public replaceAll(rows: StoredRow[]): SettingChangeEvent[] {
    const next = new Map<SettingKey, unknown>();
    for (const row of rows) {
      if (!isSettingKey(row.key)) {
        this.warnOnce(`unknown:${row.key}`, `Settings: ignoring unknown key "${row.key}" in the database.`);
        continue;
      }
      const result = validateValue(getDef(row.key), row.value);
      if (!result.ok) {
        this.warnOnce(
          `invalid:${row.key}:${JSON.stringify(row.value)}`,
          `Settings: ignoring invalid value for ${row.key} (${result.error}); using the default.`
        );
        continue;
      }
      next.set(row.key, result.value);
    }

    const before = new Map(SETTING_KEYS.map((k) => [k, this.get(k)] as const));
    this.values = next;
    const changes: SettingChangeEvent[] = [];
    for (const key of SETTING_KEYS) {
      const newValue = this.get(key);
      const oldValue = before.get(key);
      if (!valuesEqual(oldValue, newValue)) changes.push({ key, oldValue, newValue } as SettingChangeEvent);
    }
    for (const change of changes) this.emit(change);
    return changes;
  }

  /**
   * Subscribe to changes of one key, or every key in a group (`'help'`
   * matches `help.channelIds`, `help.staleNudgeHours`, ...), or `'*'`.
   * Returns an unsubscribe function.
   */
  public on(pattern: SettingKey | string, handler: SettingChangeHandler): () => void {
    const entry = { pattern, handler };
    this.handlers.push(entry);
    return () => {
      this.handlers = this.handlers.filter((h) => h !== entry);
    };
  }

  private emit(change: SettingChangeEvent): void {
    for (const { pattern, handler } of this.handlers) {
      if (!keyMatches(change.key, pattern)) continue;
      try {
        handler(change);
      } catch (error) {
        logger.error(`Settings: a change handler for ${change.key} threw:`, error);
      }
    }
  }

  private warnOnce(id: string, message: string): void {
    if (this.warned.has(id)) return;
    this.warned.add(id);
    logger.warn(message);
  }
}

/** The bot's settings cache. */
export const settingsStore = new SettingsStore();

/** The current value of a setting (stored value, or the registry default). */
export const getSetting = <K extends SettingKey>(key: K): SettingValue<K> => settingsStore.get(key);

/** Run `handler` whenever a setting (or any setting in a group) changes. Returns an unsubscribe function. */
export const onSettingChange = (pattern: SettingKey | string, handler: SettingChangeHandler): (() => void) =>
  settingsStore.on(pattern, handler);

/**
 * Tests: set these values on top of the current ones. Values are validated
 * like database rows; an invalid one throws so a typo in a test is loud.
 */
export function setSettingsForTests(values: Partial<SettingValues>): SettingChangeEvent[] {
  const rows = new Map(settingsStore.rows().map((r) => [r.key, r] as const));
  for (const [key, value] of Object.entries(values)) {
    if (!isSettingKey(key)) throw new Error(`unknown setting ${key}`);
    const result = validateValue(getDef(key), value);
    if (!result.ok) throw new Error(`invalid test value for ${key}: ${result.error}`);
    rows.set(key, { key, value: result.value });
  }
  return settingsStore.replaceAll([...rows.values()]);
}

/** Tests: back to every default. */
export const resetSettingsForTests = (): SettingChangeEvent[] => settingsStore.replaceAll([]);
