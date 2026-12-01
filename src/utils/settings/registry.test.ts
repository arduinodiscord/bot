import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { parse } from 'dotenv';
import {
  ENV_ONLY,
  ENV_TO_KEY,
  SETTING_KEYS,
  describeRegistry,
  getDef,
  groupOf,
  isCliOnly,
  keyMatches,
} from './registry';
import { validateValue, valuesEqual } from './values';

test('every default passes its own validator unchanged', () => {
  for (const key of SETTING_KEYS) {
    const def = getDef(key);
    const result = validateValue(def, def.default);
    assert.ok(result.ok, `${key}: default invalid (${!result.ok && result.error})`);
    assert.ok(valuesEqual(result.value, def.default), `${key}: default is not normalised`);
  }
});

test('keys are dotted camelCase with a group', () => {
  for (const key of SETTING_KEYS) {
    assert.match(key, /^[a-z][a-zA-Z0-9]*(\.[a-z][a-zA-Z0-9]*)+$/, key);
    assert.ok(groupOf(key).length > 0, key);
  }
});

test('no env var maps to two settings, and none is a secret', () => {
  const seen = new Map<string, string>();
  for (const key of SETTING_KEYS)
    for (const env of getDef(key).env ?? []) {
      assert.ok(!seen.has(env), `${env} maps to both ${seen.get(env)} and ${key}`);
      assert.ok(!(ENV_ONLY as readonly string[]).includes(env), `${env} is a secret`);
      seen.set(env, key);
    }
  assert.equal(seen.size, ENV_TO_KEY.size);
});

test('every variable in .env.example (and the old config) is a setting or an allowlisted secret', () => {
  // The variables the env-based config read before the settings store, so an
  // old .env always imports completely.
  const legacy = [
    'SERVER_ID', 'BOT_COMMANDS_CHANNEL_ID', 'MOD_LOG_CHANNEL_ID', 'JOIN_LEAVE_LOG_CHANNEL_ID',
    'CROSSPOST_LOG_CHANNEL_ID', 'ROLE_SELECT_MESSAGE_ID', 'EVENT_NOTIFS_ROLE_ID', 'SERVER_UPDATE_NOTIFS_ROLE_ID',
    'CROSSPOST_CHANNEL_IDS', 'SUGGEST_IGNORE_CHANNEL_IDS', 'SUGGEST_IMMUNE_ROLE_IDS', 'REQUEST_INFO_ROLE_IDS',
    'HELP_CHANNEL_IDS', 'HELP_FORUM_CHANNEL_IDS', 'TAG_SUGGEST_ENABLED', 'CODE_FORMAT_SUGGEST_ENABLED',
    'ASK_SUGGEST_ENABLED', 'HELP_AUTO_NEEDINFO', 'HELP_NEEDINFO_MIN_CHARS', 'HELP_STALE_SWEEP_ENABLED',
    'HELP_STALE_NUDGE_HOURS', 'HELP_STALE_ARCHIVE_HOURS', 'AUTOMOD_BURST_THRESHOLD', 'AUTOMOD_BURST_WINDOW_MS',
    'AUTOMOD_FANOUT_CHANNELS', 'AUTOMOD_PHASH_THRESHOLD', 'AUTOMOD_PHASH_MAX_CONCURRENCY', 'AUTOMOD_FANOUT_WINDOW_MS',
    'AUTOMOD_TIMEOUT_MS', 'AUTOMOD_ALERT_COOLDOWN_MS', 'AUTOMOD_IMMUNE_ROLE_IDS', 'AUTOMOD_NEW_MEMBER_WINDOW_MS',
    'AUTOMOD_NEW_MEMBER_BURST_THRESHOLD', 'AUTOMOD_FLOOD_ENABLED', 'AUTOMOD_FLOOD_THRESHOLD', 'AUTOMOD_FLOOD_WINDOW_MS',
    'AUTOMOD_FLOOD_MAX_CHARS', 'AUTOMOD_FLOOD_AUTO_TIMEOUT', 'AUTOMOD_CROSSPOST_ENABLED', 'AUTOMOD_CROSSPOST_CHANNELS',
    'AUTOMOD_CROSSPOST_SPREAD_CHANNELS', 'AUTOMOD_CROSSPOST_WINDOW_MS', 'AUTOMOD_CROSSPOST_MIN_CHARS',
    'AUTOMOD_CROSSPOST_SIMILARITY_PCT', 'AUTOMOD_CROSSPOST_AUTO_DELETE', 'AUTOMOD_CLUSTER_MIN_USERS',
    'AUTOMOD_CLUSTER_WINDOW_MS', 'AUTOMOD_SCORE_HIGH', 'AUTOMOD_SCORE_MEDIUM', 'AUTOMOD_SCORE_LOW',
    'AUTOMOD_LOG_LOW_CONFIDENCE', 'AUTOMOD_LEARNING_MODE', 'AUTOMOD_LEARNING_CORPUS_TARGET', 'AUTOMOD_LEARNING_CATCH_ALL',
    'OCR_ENABLED', 'AUTOMOD_OCR_TIMEOUT_MS', 'AUTOMOD_OCR_MAX_CONCURRENCY', 'AUTOMOD_OCR_IMAGE_WIDTH',
    'AUTOMOD_SCAM_KEYWORDS', 'MOD_ACTION_LOG_CHANNEL_ID', 'WARN_TIMEOUT_THRESHOLD', 'WARN_TIMEOUT_DURATION',
    'WARN_TIMEOUT_WINDOW_DAYS', 'MESSAGE_LOG_CHANNEL_ID', 'MEMBER_LOG_CHANNEL_ID', 'LOG_IGNORE_CHANNEL_IDS',
    'RAID_DETECTION_ENABLED', 'RAID_JOIN_THRESHOLD', 'RAID_JOIN_WINDOW_MS', 'RAID_YOUNG_THRESHOLD',
    'RAID_YOUNG_ACCOUNT_DAYS', 'RAID_WAVE_QUIET_MS', 'RAID_MIN_ACCOUNT_AGE_DAYS', 'RAID_MIN_ACCOUNT_AGE_ACTION',
    'AUTOMOD_RULES_ENABLED', 'AUTOMOD_RULES_IGNORE_CHANNEL_IDS',
    ...['SPAM', 'SOFTBLOCK', 'WORDS', 'MENTIONS', 'CAPS', 'EMOJI', 'NEWLINES'].flatMap((r) => [
      `AUTOMOD_${r}_ENABLED`,
      `AUTOMOD_${r}_ACTIONS`,
    ]),
    'AUTOMOD_SPAM_NATIVE', 'AUTOMOD_SPAM_PHISHING', 'AUTOMOD_SPAM_INVITES', 'AUTOMOD_SPAM_JOIN_NAME',
    'AUTOMOD_SPAM_DUPLICATES', 'AUTOMOD_SPAM_MASKED_LINKS', 'AUTOMOD_SPAM_DENYLIST', 'AUTOMOD_SPAM_TIMEOUT_MINUTES',
    'AUTOMOD_SPAM_KICK_THRESHOLD', 'AUTOMOD_SPAM_KICK_WINDOW_MINUTES', 'AUTOMOD_DUPLICATE_THRESHOLD',
    'AUTOMOD_DUPLICATE_WINDOW_MS', 'AUTOMOD_INVITE_ALLOW_CODES', 'AUTOMOD_PHISHING_LIST_URL',
    'AUTOMOD_PHISHING_LIST_REFRESH_HOURS', 'AUTOMOD_MENTION_THRESHOLD', 'AUTOMOD_CAPS_MIN_LETTERS', 'AUTOMOD_CAPS_PCT',
    'AUTOMOD_EMOJI_THRESHOLD', 'AUTOMOD_LINE_THRESHOLD', 'AUTOMOD_BLANK_LINE_THRESHOLD', 'AUTOMOD_NOTICE_SECONDS',
    'AUTOMOD_BANNED_WORDS', 'AUTOMOD_BLOCKED_DOMAINS', 'MODMAIL_CHANNEL_ID', 'MODMAIL_LOG_CHANNEL_ID',
    'MODMAIL_PING_ROLE_ID', 'MODMAIL_STAFF_ROLE_IDS', 'MODMAIL_RETENTION_DAYS', 'MODMAIL_TICKET_LIMIT',
    'MODMAIL_TICKET_LIMIT_HOURS', 'MODMAIL_CONFIRM_SECONDS',
  ];
  // .env.example lists variables commented out too (`# FOO=`).
  const example = readFileSync(join(process.cwd(), '.env.example'), 'utf8');
  const fromExample = [...example.matchAll(/^#?\s*([A-Z][A-Z0-9_]*)=/gm)].map((m) => m[1]);
  const unmapped = [...new Set([...legacy, ...fromExample, ...Object.keys(parse(example))])].filter(
    (name) => !ENV_TO_KEY.has(name) && !(ENV_ONLY as readonly string[]).includes(name)
  );
  assert.deepEqual(unmapped, []);
  assert.equal(legacy.filter((name) => ENV_TO_KEY.has(name)).length, legacy.length);
});

test('describeRegistry is JSON-serialisable and covers every key', () => {
  const described = JSON.parse(JSON.stringify(describeRegistry())) as Array<{ key: string; group: string }>;
  assert.deepEqual(
    described.map((d) => d.key),
    SETTING_KEYS
  );
  const flood = described.find((d) => d.key === 'automod.flood.threshold');
  assert.equal(flood?.group, 'automod.flood');
});

test('only settings that cannot apply live are restart-only', () => {
  assert.deepEqual(
    SETTING_KEYS.filter((k) => getDef(k).restart),
    ['core.serverId']
  );
});

test('keyMatches: exact keys, dotted groups, and *', () => {
  assert.ok(keyMatches('help.channelIds', 'help'));
  assert.ok(keyMatches('help.channelIds', 'help.channelIds'));
  assert.ok(keyMatches('automod.rules.spam.triggers.native', 'automod.rules'));
  assert.ok(!keyMatches('helpers.x', 'help'));
  assert.ok(keyMatches('anything.at.all', '*'));
});

const TIMER_MAX_MS = 2 ** 31 - 1;
const UNIT_MS: Record<string, number> = {
  Ms: 1,
  Seconds: 1000,
  Minutes: 60_000,
  Hours: 3_600_000,
  Days: 86_400_000,
};
/**
 * Durations that are never a timer delay: passed to Discord (timeouts, up to
 * 28 days) or compared against dates/ages.
 */
const NOT_TIMERS = new Set([
  'automod.timeoutMs',
  'automod.rules.spam.timeoutMinutes',
  'raid.youngAccountDays',
  'raid.minAccountAgeDays',
  'moderation.warnTimeoutWindowDays',
  'modmail.retentionDays',
]);
const DISCORD_MAX_TIMEOUT_MS = 28 * 86_400_000;

test('every int/number setting has a max', () => {
  for (const key of SETTING_KEYS) {
    const def = getDef(key);
    if (def.type !== 'int' && def.type !== 'number') continue;
    assert.ok(def.max !== undefined, `${key} has no max`);
    assert.ok(def.min !== undefined && def.min <= (def.default as number), `${key}: min above default`);
    assert.ok((def.default as number) <= def.max!, `${key}: default above max`);
  }
});

test('time settings fit a 32-bit timer (or are not timers) and Discord timeouts fit 28 days', () => {
  for (const key of SETTING_KEYS) {
    const def = getDef(key);
    if (def.type !== 'int' && def.type !== 'number') continue;
    const unit = Object.keys(UNIT_MS).find((u) => key.endsWith(u));
    if (!unit) continue;
    const maxMs = def.max! * UNIT_MS[unit];
    if (NOT_TIMERS.has(key)) continue;
    assert.ok(maxMs <= TIMER_MAX_MS, `${key}: max ${def.max} (${maxMs}ms) overflows setTimeout/setInterval`);
  }
  assert.ok(getDef('automod.timeoutMs').max! <= DISCORD_MAX_TIMEOUT_MS);
  assert.ok(getDef('automod.rules.spam.timeoutMinutes').max! * 60_000 <= DISCORD_MAX_TIMEOUT_MS);
});

test('the server id and URL settings are CLI-only', () => {
  assert.ok(isCliOnly('core.serverId'));
  assert.ok(isCliOnly('automod.rules.spam.phishingListUrl'));
  assert.ok(!isCliOnly('logs.modChannelId'));
});
