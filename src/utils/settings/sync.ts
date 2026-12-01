import { Client } from 'pg';
import { ENV_TO_KEY, getDef } from './registry';
import { PgSettingsRepo, SETTINGS_CHANNEL } from './repo';
import { settingsLogger, settingsStore, type SettingChangeEvent } from './store';
import { formatValue } from './values';

/**
 * Keeps the bot's settings cache in step with the `Setting` table:
 *
 * - at startup, loads every row before anything reads a setting;
 * - LISTENs on `bot_settings_changed` (the CLI / dashboard NOTIFY after each
 *   write) and reloads on every notification;
 * - polls every 60s as a fallback (a missed notification, a manual SQL edit),
 *   which is also when a dropped connection is re-established.
 *
 * A reload reads the whole (small) table and diffs it, so it is idempotent
 * and order-insensitive. If the database is unreachable the bot keeps the
 * last values it saw (or the defaults) and keeps retrying.
 */

const POLL_MS = 60_000;
const NOTIFY_DEBOUNCE_MS = 250;
const STARTUP_ATTEMPTS = 5;
const RECONNECT_MS = 5_000;

let client: Client | null = null;
let connecting: Promise<boolean> | null = null;
let databaseUrl = '';
let loadedOnce = false;
/** Startup finished (loaded, or gave up and fell back to defaults). */
let startupDone = false;
let stopped = false;
let pollTimer: NodeJS.Timeout | null = null;
let debounceTimer: NodeJS.Timeout | null = null;

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

function logChanges(changes: SettingChangeEvent[], initial: boolean): void {
  const log = settingsLogger();
  for (const change of changes) {
    if (initial) continue;
    const def = getDef(change.key);
    log.info(`Settings: ${change.key} changed ${formatValue(change.oldValue)} -> ${formatValue(change.newValue)}`);
    if (def.restart)
      log.warn(`Settings: ${change.key} only takes effect after a restart (docker compose restart bot).`);
  }
}

/** Load all rows into the cache. Returns false when the database couldn't be read. */
async function reload(): Promise<boolean> {
  if (!client) return false;
  try {
    const rows = await new PgSettingsRepo(client).load();
    // A first load that only happens after startup gave up is a live change.
    const initial = !loadedOnce && !startupDone;
    const changes = settingsStore.replaceAll(rows);
    if (!loadedOnce)
      settingsLogger().info(
        `Settings: loaded ${rows.length} customised setting(s) from the database; everything else uses defaults.`
      );
    loadedOnce = true;
    logChanges(changes, initial);
    return true;
  } catch (error) {
    settingsLogger().error('Settings: reading the settings table failed (are migrations applied?):', error);
    return false;
  }
}

function dropClient(reason: string): void {
  if (!client) return;
  settingsLogger().warn(`Settings: lost the database connection (${reason}); keeping current values and retrying.`);
  const old = client;
  client = null;
  void old.end().catch(() => undefined);
  // Try again soon; if that fails too, the 60s poll keeps retrying.
  setTimeout(() => void connect(), RECONNECT_MS).unref();
}

/** Connect, LISTEN and load. Concurrent callers share one attempt. */
function connect(): Promise<boolean> {
  if (client) return Promise.resolve(true);
  if (stopped || !databaseUrl) return Promise.resolve(false);
  connecting ??= (async () => {
    const next = new Client({ connectionString: databaseUrl });
    next.on('error', (error) => {
      if (client === next) dropClient(error.message);
    });
    next.on('end', () => {
      if (client === next) dropClient('connection closed');
    });
    next.on('notification', (msg) => {
      if (msg.channel !== SETTINGS_CHANNEL) return;
      if (debounceTimer) clearTimeout(debounceTimer);
      debounceTimer = setTimeout(() => void reload(), NOTIFY_DEBOUNCE_MS);
    });
    try {
      await next.connect();
      await next.query(`LISTEN ${SETTINGS_CHANNEL}`);
      client = next;
      return await reload();
    } catch (error) {
      settingsLogger().error('Settings: could not connect to the database:', error);
      client = null;
      await next.end().catch(() => undefined);
      return false;
    }
  })().finally(() => {
    connecting = null;
  });
  return connecting;
}

/**
 * Reload now (after a change made from inside the bot), so the next read
 * already sees it instead of waiting for the NOTIFY round trip. Safe to call
 * without a connection: it then does nothing.
 */
export async function reloadSettingsNow(): Promise<void> {
  if (client) await reload();
}

/** Warn about settings still present as environment variables: they are ignored now. */
function warnLegacyEnv(env: NodeJS.ProcessEnv): void {
  const legacy = Object.keys(env).filter((name) => ENV_TO_KEY.has(name) && env[name]?.trim());
  if (legacy.length === 0) return;
  settingsLogger().warn(
    `Settings: ignoring ${legacy.length} legacy environment variable(s) (${legacy.slice(0, 5).join(', ')}${
      legacy.length > 5 ? ', ...' : ''
    }). Settings now live in the database: import them with \`npm run settings -- import-env --file .env\`.`
  );
}

/**
 * Load settings before the bot starts, then keep them live. Without a
 * database URL the bot runs on defaults (read-only).
 */
export async function startSettingsSync(url: string, env: NodeJS.ProcessEnv = process.env): Promise<void> {
  warnLegacyEnv(env);
  if (!url) {
    settingsLogger().warn(
      'Settings: DATABASE_URL not set — using built-in defaults (read-only). The settings CLI needs a database.'
    );
    return;
  }
  databaseUrl = url;
  stopped = false;
  for (let attempt = 1; attempt <= STARTUP_ATTEMPTS; attempt++) {
    if (client ? await reload() : await connect()) break;
    if (attempt === STARTUP_ATTEMPTS) {
      settingsLogger().error(
        'Settings: database unavailable at startup — running on DEFAULTS until it is reachable (retrying every minute).'
      );
      break;
    }
    await sleep(Math.min(2 ** attempt * 1000, 15_000));
  }
  startupDone = true;
  pollTimer = setInterval(() => void (client ? reload() : connect()), POLL_MS);
  pollTimer.unref();
}

/** Stop syncing (shutdown, tests). */
export async function stopSettingsSync(): Promise<void> {
  stopped = true;
  if (pollTimer) clearInterval(pollTimer);
  if (debounceTimer) clearTimeout(debounceTimer);
  pollTimer = debounceTimer = null;
  const old = client;
  client = null;
  await old?.end().catch(() => undefined);
}
