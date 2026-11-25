import { test } from 'node:test';
import assert from 'node:assert/strict';
import { SettingsStore, setSettingsLogger, type SettingChangeEvent } from './store';

const silent = { info: () => undefined, warn: () => undefined, error: () => undefined };

test('get falls back to the default; replaceAll emits only effective changes', () => {
  const store = new SettingsStore();
  const seen: SettingChangeEvent[] = [];
  store.on('*', (c) => seen.push(c));

  assert.equal(store.get('automod.flood.threshold'), 5);
  store.replaceAll([{ key: 'automod.flood.threshold', value: 8 }]);
  assert.equal(store.get('automod.flood.threshold'), 8);
  assert.deepEqual(seen, [{ key: 'automod.flood.threshold', oldValue: 5, newValue: 8 }]);

  // Same rows again: nothing moves, nothing fires.
  store.replaceAll([{ key: 'automod.flood.threshold', value: 8 }]);
  assert.equal(seen.length, 1);

  // A stored value equal to the default is not an effective change either.
  store.replaceAll([{ key: 'automod.flood.threshold', value: 8 }, { key: 'raid.enabled', value: true }]);
  assert.equal(seen.length, 1);

  // Row deleted: back to the default.
  store.replaceAll([]);
  assert.equal(store.get('automod.flood.threshold'), 5);
  assert.deepEqual(seen[1], { key: 'automod.flood.threshold', oldValue: 8, newValue: 5 });
});

test('handlers subscribe by key, by group, or *', () => {
  const store = new SettingsStore();
  const byKey: string[] = [];
  const byGroup: string[] = [];
  const all: string[] = [];
  store.on('help.staleNudgeHours', (c) => byKey.push(c.key));
  store.on('help', (c) => byGroup.push(c.key));
  store.on('*', (c) => all.push(c.key));

  store.replaceAll([
    { key: 'help.staleNudgeHours', value: 24 },
    { key: 'help.autoNeedinfo', value: true },
    { key: 'automod.flood.threshold', value: 9 },
  ]);
  assert.deepEqual(byKey, ['help.staleNudgeHours']);
  assert.deepEqual(byGroup.sort(), ['help.autoNeedinfo', 'help.staleNudgeHours']);
  assert.equal(all.length, 3);
});

test('unsubscribe stops delivery; a throwing handler does not break others', () => {
  setSettingsLogger(silent);
  const store = new SettingsStore();
  const got: number[] = [];
  const off = store.on('automod.flood.threshold', () => got.push(1));
  store.on('automod.flood.threshold', () => {
    throw new Error('boom');
  });
  store.on('automod.flood.threshold', () => got.push(3));
  store.replaceAll([{ key: 'automod.flood.threshold', value: 6 }]);
  assert.deepEqual(got, [1, 3]);
  off();
  store.replaceAll([{ key: 'automod.flood.threshold', value: 7 }]);
  assert.deepEqual(got, [1, 3, 3]);
});

test('unknown keys and invalid rows are ignored (default applies) and warned once', () => {
  const warnings: string[] = [];
  setSettingsLogger({ ...silent, warn: (m) => warnings.push(m) });
  const store = new SettingsStore();
  const rows = [
    { key: 'not.a.setting', value: 1 },
    { key: 'automod.flood.threshold', value: 'five' },
    { key: 'logs.modChannelId', value: '123456789012345678' },
  ];
  store.replaceAll(rows);
  store.replaceAll(rows);
  assert.equal(store.get('automod.flood.threshold'), 5);
  assert.equal(store.get('logs.modChannelId'), '123456789012345678');
  assert.equal(warnings.length, 2);
  setSettingsLogger(silent);
});
