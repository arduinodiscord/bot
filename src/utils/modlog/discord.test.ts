import { test, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { resetSettingsForTests, setSettingsForTests } from '../settings/store';
import { messageLogIgnoreOptions } from './discord';

afterEach(() => resetSettingsForTests());

test('message-log ignore list follows live setting changes', () => {
  assert.equal(messageLogIgnoreOptions.ignoredChannelIds.has('123456789012345678'), false);
  setSettingsForTests({ 'logs.ignoreChannelIds': ['123456789012345678'] });
  assert.equal(messageLogIgnoreOptions.ignoredChannelIds.has('123456789012345678'), true);
});

test('mod, mod-action and modmail channels are never message-logged', () => {
  setSettingsForTests({
    'logs.modChannelId': '100000000000000001',
    'logs.modActionChannelId': '100000000000000002',
    'modmail.channelId': '100000000000000003',
    'modmail.logChannelId': '100000000000000004',
  });
  const ids = messageLogIgnoreOptions.ignoredChannelIds;
  for (const id of ['100000000000000001', '100000000000000002', '100000000000000003', '100000000000000004'])
    assert.ok(ids.has(id), id);
  assert.ok(!ids.has(''));
});

test('home guild is read live', () => {
  setSettingsForTests({ 'core.serverId': '200000000000000001' });
  assert.equal(messageLogIgnoreOptions.homeGuildId, '200000000000000001');
});
