import { test, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { PermissionFlagsBits } from 'discord.js';
import { embedLimitProblems } from './embedLimits';
import { factsOfRaw } from './roles';
import { SETTING_KEYS, getDef, type SettingKey } from './settings/registry';
import { resetSettingsForTests, setSettingsForTests, settingsStore } from './settings/store';
import {
  CATEGORIES,
  buildGetEmbed,
  buildHistoryEmbed,
  buildViewPages,
  canUseSettings,
  changeRefusal,
  displayValue,
  interactionFacts,
  keyChoices,
  normalizeInput,
  parseSettingInput,
  valueChoices,
} from './settingsCommand';

afterEach(() => resetSettingsForTests());

const GUILD = '420594746990526466';
const MANAGER_ROLE = '300000000000000001';
const perms = (...flags: bigint[]) => ({ has: (f: bigint) => flags.includes(f) });

test('only managers (by role) may use /settings', () => {
  setSettingsForTests({ 'roles.managerRoleIds': [MANAGER_ROLE] });
  // Role based: once manager roles are set, Manage Server alone is not enough.
  assert.ok(!canUseSettings(factsOfRaw(perms(PermissionFlagsBits.ManageGuild), [])));
  assert.ok(canUseSettings(factsOfRaw(perms(PermissionFlagsBits.Administrator), [])));
  assert.ok(canUseSettings(factsOfRaw(perms(), [], true)), 'the server owner');
  assert.ok(canUseSettings(factsOfRaw(perms(), [MANAGER_ROLE])));
  assert.ok(!canUseSettings(factsOfRaw(perms(PermissionFlagsBits.ManageMessages), ['1'])));
  assert.ok(!canUseSettings(factsOfRaw(null, [])));
});

test('interactionFacts reads cached and raw members', () => {
  setSettingsForTests({ 'roles.managerRoleIds': [MANAGER_ROLE] });
  const raw = interactionFacts({ member: { roles: [MANAGER_ROLE] }, memberPermissions: perms() });
  assert.ok(raw && canUseSettings(raw));
  const cached = interactionFacts({
    member: { roles: { cache: new Map([[MANAGER_ROLE, {}]]) } },
    memberPermissions: perms(),
  });
  assert.ok(cached && canUseSettings(cached));
  assert.equal(interactionFacts({ member: null, memberPermissions: null }), null);
});

test('CLI-only keys are refused from Discord', () => {
  const admin = factsOfRaw(perms(PermissionFlagsBits.ManageGuild), []);
  assert.match(changeRefusal('core.serverId', admin) ?? '', /CLI/);
  assert.match(changeRefusal('automod.rules.spam.phishingListUrl', admin) ?? '', /CLI/);
  assert.equal(changeRefusal('logs.modChannelId', admin), null);
});

test('only Manage Server may change settings that grant roles or privileges', () => {
  setSettingsForTests({ 'roles.managerRoleIds': [MANAGER_ROLE] });
  const roleManager = factsOfRaw(perms(), [MANAGER_ROLE]);
  const owner = factsOfRaw(perms(PermissionFlagsBits.ManageGuild), []);
  for (const key of [
    'roles.managerRoleIds',
    'roles.moderatorRoleIds',
    'roles.helperRoleIds',
    'roleSelect.eventNotifsRoleId',
    'roleSelect.serverUpdateNotifsRoleId',
  ] as const) {
    assert.match(changeRefusal(key, roleManager) ?? '', /Manage Server/, key);
    assert.equal(changeRefusal(key, owner), null, key);
  }
  // Ordinary settings stay open to the manager role.
  assert.equal(changeRefusal('help.staleNudgeHours', roleManager), null);
});

test('mentions, spaces and commas become id lists', () => {
  assert.equal(
    normalizeInput('help.channelIds', '<#123456789012345678>, <#223456789012345678> 323456789012345678'),
    '123456789012345678,223456789012345678,323456789012345678'
  );
  assert.equal(normalizeInput('roles.helperRoleIds', '<@&123456789012345678><@&223456789012345678>'), '123456789012345678,223456789012345678');
  assert.equal(normalizeInput('logs.modChannelId', ' <#123456789012345678> '), '123456789012345678');
  assert.equal(normalizeInput('logs.modChannelId', 'none'), '');
  assert.equal(normalizeInput('help.channelIds', 'None'), '');
  // Not touched for non-id types.
  assert.equal(normalizeInput('automod.flood.threshold', ' 8 '), '8');
});

test('parseSettingInput validates per type', () => {
  assert.deepEqual(parseSettingInput('help.channelIds', '<#123456789012345678>,<#123456789012345678>', GUILD), {
    ok: true,
    value: ['123456789012345678'],
  });
  assert.deepEqual(parseSettingInput('logs.modChannelId', '<#123456789012345678>', GUILD), {
    ok: true,
    value: '123456789012345678',
  });
  assert.deepEqual(parseSettingInput('automod.flood.autoTimeout', 'yes', GUILD), { ok: true, value: true });
  assert.deepEqual(parseSettingInput('automod.rules.caps.actions', 'delete, alert', GUILD), {
    ok: true,
    value: ['delete', 'alert'],
  });
  assert.equal(parseSettingInput('logs.modChannelId', '#general', GUILD).ok, false);
  assert.equal(parseSettingInput('logs.modChannelId', '<#123456789012345678> <#223456789012345678>', GUILD).ok, false);
  assert.equal(parseSettingInput('modmail.confirmSeconds', '99999999', GUILD).ok, false);
  assert.equal(parseSettingInput('automod.learning.mode', 'maybe', GUILD).ok, false);
});

test('@everyone (the server id) is refused in role settings', () => {
  const r = parseSettingInput('roles.moderatorRoleIds', `<@&${GUILD}>`, GUILD);
  assert.equal(r.ok, false);
  assert.equal(parseSettingInput('logs.ignoreChannelIds', GUILD, GUILD).ok, true);
});

test('key autocomplete filters, prefers prefixes, caps at 25 and hides CLI-only keys for set', () => {
  const flood = keyChoices('flood');
  assert.ok(flood.length > 0 && flood.every((c) => c.value.includes('flood')));
  assert.equal(keyChoices('help')[0].value.startsWith('help.'), true);
  assert.ok(keyChoices('').length <= 25);
  assert.ok(keyChoices('core.server').some((c) => c.value === 'core.serverId'));
  assert.ok(!keyChoices('core.server', { writableOnly: true }).some((c) => c.value === 'core.serverId'));
});

test('value autocomplete for bools, enums and action lists', () => {
  assert.deepEqual(valueChoices('automod.flood.enabled', '', true).map((c) => c.value), ['true', 'false']);
  assert.deepEqual(valueChoices('automod.learning.mode', 'o', 'auto').map((c) => c.value), ['on', 'off']);
  const actions = valueChoices('automod.rules.caps.actions', 'delete,no', []).map((c) => c.value);
  assert.ok(actions.includes('delete,notice'));
  assert.deepEqual(valueChoices('automod.flood.threshold', '', 5).map((c) => c.value), ['5']);
  assert.deepEqual(valueChoices('nope', '', 5), []);
});

test('displayValue shows mentions and cuts long lists', () => {
  assert.equal(displayValue('logs.modChannelId', '123456789012345678'), '<#123456789012345678>');
  assert.equal(displayValue('roles.helperRoleIds', ['123456789012345678']), '<@&123456789012345678>');
  assert.equal(displayValue('help.channelIds', []), '*empty*');
  assert.equal(displayValue('help.channelIds', ['123456789012345678']), '<#123456789012345678>');
  assert.equal(displayValue('logs.modChannelId', ''), '*not set*');
  const many = Array.from({ length: 50 }, (_, i) => `word${i}`);
  const shown = displayValue('automod.scamKeywords', many, 100);
  assert.ok(shown.length <= 120, shown);
  assert.match(shown, /more\)$/);
});

test('every view page, get embed and history embed fits Discord limits', () => {
  // Long values everywhere to stress the pagination.
  const ids = Array.from({ length: 40 }, (_, i) => `1${String(i).padStart(17, '0')}`);
  setSettingsForTests({
    'help.channelIds': ids,
    'logs.ignoreChannelIds': ids,
    'roles.helperRoleIds': ids,
    'automod.rules.words.bannedWords': Array.from({ length: 200 }, (_, i) => `banned-word-${i}`),
    'automod.flood.threshold': 8,
  });
  for (const category of [undefined, ...CATEGORIES]) {
    const pages = buildViewPages(category, settingsStore);
    assert.ok(pages.length >= 1);
    for (const page of pages) assert.deepEqual(embedLimitProblems(page), [], `${category} ${page.title}`);
  }
  const all = buildViewPages(undefined, settingsStore);
  const text = all.map((p) => p.description).join('\n');
  for (const key of SETTING_KEYS) assert.ok(text.includes(`\`${key}\``), `${key} missing from view`);
  assert.match(text, /\*\*`automod\.flood\.threshold`\*\*: `8` \(default: `5`\)/);

  for (const key of SETTING_KEYS as SettingKey[])
    assert.deepEqual(embedLimitProblems(buildGetEmbed(key, settingsStore, undefined)), [], key);

  const rows = Array.from({ length: 20 }, (_, i) => ({
    id: i,
    key: 'automod.rules.words.bannedWords',
    oldValue: null,
    newValue: Array.from({ length: 200 }, (_, j) => `w${j}`),
    changedBy: i % 2 ? '123456789012345678' : 'cli:max',
    changedAt: new Date(),
    source: (i % 2 ? 'discord' : 'cli') as 'discord' | 'cli',
  }));
  const history = buildHistoryEmbed(rows, undefined);
  assert.deepEqual(embedLimitProblems(history), []);
  assert.match(history.description ?? '', /<@123456789012345678>/);
  assert.ok(getDef('core.serverId').restart);
});
