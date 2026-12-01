import { test } from 'node:test';
import assert from 'node:assert/strict';
import { planEnvImport } from './envImport';

const plan = (env: Record<string, string>, stored: Record<string, unknown> = {}) =>
  planEnvImport(env, new Map(Object.entries(stored)));
const planned = (p: ReturnType<typeof plan>) => Object.fromEntries(p.changes.map((c) => [c.key, c.value]));

test('maps env names to keys and parses per type', () => {
  const p = plan({
    MOD_LOG_CHANNEL_ID: '123456789012345678',
    AUTOMOD_FLOOD_THRESHOLD: '8',
    HELP_STALE_NUDGE_HOURS: '48',
    AUTOMOD_IMMUNE_ROLE_IDS: '123456789012345678, 223456789012345678',
    AUTOMOD_SPAM_ACTIONS: 'delete+alert',
    WARN_TIMEOUT_DURATION: '2h',
  });
  assert.deepEqual(planned(p), {
    'automod.flood.threshold': 8,
    'roles.moderatorRoleIds': ['123456789012345678', '223456789012345678'],
    'automod.rules.spam.actions': ['delete', 'alert'],
    'help.staleNudgeHours': 48,
    'logs.modChannelId': '123456789012345678',
    'moderation.warnTimeoutDuration': '2h',
  });
});

test('blank values (docker-compose "unset") and defaults are skipped', () => {
  const p = plan({
    MOD_LOG_CHANNEL_ID: '',
    AUTOMOD_FLOOD_THRESHOLD: '  ',
    SERVER_ID: '420594746990526466',
    BOT_COMMANDS_CHANNEL_ID: '451158319361556491',
    AUTOMOD_FLOOD_ENABLED: 'true',
  });
  assert.deepEqual(p.changes, []);
  assert.deepEqual(
    p.skipped.map((s) => [s.env, s.reason]),
    [
      ['MOD_LOG_CHANNEL_ID', 'blank'],
      ['AUTOMOD_FLOOD_THRESHOLD', 'blank'],
      ['SERVER_ID', 'same as the default'],
      ['BOT_COMMANDS_CHANNEL_ID', 'same as the default'],
      ['AUTOMOD_FLOOD_ENABLED', 'same as the default'],
    ]
  );
});

test('booleans read the way the old config did', () => {
  // Default-on switches were only turned off by exactly "false".
  assert.deepEqual(planned(plan({ AUTOMOD_FLOOD_ENABLED: 'false' })), { 'automod.flood.enabled': false });
  assert.deepEqual(planned(plan({ AUTOMOD_FLOOD_ENABLED: 'no' })), {}, '"no" left it on');
  // Default-off switches were only turned on by exactly "true".
  assert.deepEqual(planned(plan({ ASK_SUGGEST_ENABLED: 'true' })), { 'suggest.askEnabled': true });
  assert.deepEqual(planned(plan({ ASK_SUGGEST_ENABLED: 'yes' })), {}, '"yes" left it off');
});

test('legacy special cases: learning mode, raid action, 0 = off, fractional days', () => {
  assert.deepEqual(planned(plan({ AUTOMOD_LEARNING_MODE: 'TRUE' })), { 'automod.learning.mode': 'on' });
  assert.deepEqual(planned(plan({ RAID_MIN_ACCOUNT_AGE_ACTION: 'kick' })), { 'raid.minAccountAgeAction': 'kick' });
  assert.deepEqual(planned(plan({ RAID_MIN_ACCOUNT_AGE_ACTION: 'ban' })), {}, 'anything else was alert (default)');
  assert.deepEqual(planned(plan({ AUTOMOD_SPAM_KICK_THRESHOLD: '0' })), { 'automod.rules.spam.kickThreshold': 0 });
  assert.deepEqual(planned(plan({ RAID_MIN_ACCOUNT_AGE_DAYS: '0.5' })), { 'raid.minAccountAgeDays': 0.5 });
  assert.deepEqual(planned(plan({ AUTOMOD_CAPS_ACTIONS: 'none' })), { 'automod.rules.caps.actions': [] });
});

test('invalid values are skipped with a reason, like the old config ignored them', () => {
  const p = plan({ AUTOMOD_FLOOD_THRESHOLD: 'lots', HELP_STALE_NUDGE_HOURS: '0', MOD_LOG_CHANNEL_ID: 'general' });
  assert.deepEqual(p.changes, []);
  assert.equal(p.skipped.length, 3);
  for (const s of p.skipped) assert.match(s.reason, /^invalid: .*used the default/);
});

test('HELP_CHANNEL_IDS and the legacy HELP_FORUM_CHANNEL_IDS are merged', () => {
  const p = plan({
    HELP_CHANNEL_IDS: '123456789012345678',
    HELP_FORUM_CHANNEL_IDS: '223456789012345678,123456789012345678',
  });
  assert.deepEqual(planned(p), { 'help.channelIds': ['123456789012345678', '223456789012345678'] });
  assert.deepEqual(p.changes[0].env, ['HELP_CHANNEL_IDS', 'HELP_FORUM_CHANNEL_IDS']);
});

test('secrets stay in the environment; unknown names are reported', () => {
  const p = plan({ BOT_TOKEN: 'x', DATABASE_URL: 'postgres://', POSTGRES_PASSWORD: 'p', GIT_SHA: 'abc', SOMETHING_ELSE: '1' });
  assert.deepEqual(p.envOnly.sort(), ['BOT_TOKEN', 'DATABASE_URL', 'GIT_SHA', 'POSTGRES_PASSWORD']);
  assert.deepEqual(p.unknown, ['SOMETHING_ELSE']);
  assert.deepEqual(p.changes, []);
});

test('values already stored are not rewritten; different stored values are replaced', () => {
  const same = plan({ AUTOMOD_FLOOD_THRESHOLD: '8' }, { 'automod.flood.threshold': 8 });
  assert.deepEqual(same.changes, []);
  assert.equal(same.skipped[0].reason, 'already set to this value');

  const differ = plan({ AUTOMOD_FLOOD_THRESHOLD: '8' }, { 'automod.flood.threshold': 6 });
  assert.deepEqual(differ.changes, [
    { key: 'automod.flood.threshold', env: ['AUTOMOD_FLOOD_THRESHOLD'], value: 8, current: 6 },
  ]);
});

test('a bad entry in an id list drops only that entry, with a warning', () => {
  const p = plan({ CROSSPOST_CHANNEL_IDS: '123456789012345678, general, 223456789012345678' });
  assert.deepEqual(planned(p), { 'crosspost.channelIds': ['123456789012345678', '223456789012345678'] });
  assert.equal(p.warnings.length, 1);
  assert.match(p.warnings[0], /CROSSPOST_CHANNEL_IDS.*general/);
  assert.deepEqual(p.skipped, []);
});

test('an id list with no valid entries is skipped', () => {
  const p = plan({ CROSSPOST_CHANNEL_IDS: 'general, offtopic' });
  assert.deepEqual(p.changes, []);
  assert.match(p.skipped[0].reason, /no valid Discord ids/);
});

test('merged id lists keep the valid entries of each source', () => {
  const p = plan({ HELP_CHANNEL_IDS: '123456789012345678,oops', HELP_FORUM_CHANNEL_IDS: '223456789012345678' });
  assert.deepEqual(planned(p), { 'help.channelIds': ['123456789012345678', '223456789012345678'] });
  assert.equal(p.warnings.length, 1);
});
