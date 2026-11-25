import { test, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import {
  automodConfig,
  automodRulesConfig,
  config,
  helpAssistConfig,
  joinRaidConfig,
  modmailConfig,
} from './config';
import { resetSettingsForTests, setSettingsForTests } from './settings/store';

afterEach(() => resetSettingsForTests());

test('config views read defaults when nothing is stored', () => {
  assert.equal(config.serverId, '420594746990526466');
  assert.equal(config.botCommandsChannelId, '451158319361556491');
  assert.equal(config.modLogChannelId, '');
  assert.equal(automodConfig.timeoutMs, 60 * 60 * 1000);
  assert.equal(helpAssistConfig.staleNudgeMs, 72 * 60 * 60 * 1000);
  assert.equal(automodRulesConfig.spamKickThreshold, 3);
  assert.deepEqual([...automodRulesConfig.rules.spam.actions].sort(), ['alert', 'delete', 'dm', 'timeout', 'violation']);
  assert.equal(joinRaidConfig.minAccountAgeMs, null);
  assert.equal(modmailConfig.ticketLimit, 3);
});

test('config views are live: a store change shows on the next read', () => {
  const view = automodConfig; // a reference held across the change, like a call site's import
  assert.equal(view.floodThreshold, 5);
  setSettingsForTests({ 'automod.flood.threshold': 9, 'help.staleNudgeHours': 24 });
  assert.equal(view.floodThreshold, 9);
  assert.equal(helpAssistConfig.staleNudgeMs, 24 * 60 * 60 * 1000);
  resetSettingsForTests();
  assert.equal(view.floodThreshold, 5);
});

test('derived values: fallbacks and conversions', () => {
  setSettingsForTests({ 'logs.modChannelId': '100000000000000001', 'logs.joinLeaveChannelId': '100000000000000002' });
  assert.equal(config.modActionLogChannelId, '100000000000000001', 'mod-action log falls back to the mod log');
  assert.equal(config.memberLogChannelId, '100000000000000002', 'member log falls back to the join/leave log');
  setSettingsForTests({ 'logs.modActionChannelId': '100000000000000003', 'logs.memberChannelId': '100000000000000004' });
  assert.equal(config.modActionLogChannelId, '100000000000000003');
  assert.equal(config.memberLogChannelId, '100000000000000004');

  setSettingsForTests({ 'raid.minAccountAgeDays': 0.5, 'automod.rules.spam.timeoutMinutes': 10 });
  assert.equal(joinRaidConfig.minAccountAgeMs, 12 * 60 * 60 * 1000);
  assert.equal(automodRulesConfig.spamTimeoutMs, 10 * 60_000);
});

test('an explicit 0 is kept where 0 means off', () => {
  setSettingsForTests({ 'automod.rules.spam.kickThreshold': 0, 'modmail.ticketLimit': 0 });
  assert.equal(automodRulesConfig.spamKickThreshold, 0);
  assert.equal(modmailConfig.ticketLimit, 0);
});

test('rule actions: an empty list means detect only', () => {
  setSettingsForTests({ 'automod.rules.caps.actions': [] });
  assert.equal(automodRulesConfig.rules.caps.actions.size, 0);
});
