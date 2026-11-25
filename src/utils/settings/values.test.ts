import { test } from 'node:test';
import assert from 'node:assert/strict';
import { getDef } from './registry';
import { formatValue, parseInput, validateEntry, validateValue } from './values';

const parse = (key: Parameters<typeof getDef>[0], raw: string) => parseInput(getDef(key), raw);
const value = (r: ReturnType<typeof parseInput>) => (r.ok ? r.value : `ERR ${r.error}`);

test('bool: true/false and the usual synonyms', () => {
  for (const t of ['true', 'TRUE', 'yes', 'on', '1']) assert.equal(value(parse('automod.flood.enabled', t)), true);
  for (const f of ['false', 'no', 'off', '0']) assert.equal(value(parse('automod.flood.enabled', f)), false);
  assert.equal(parse('automod.flood.enabled', 'maybe').ok, false);
});

test('int: whole numbers within bounds', () => {
  assert.equal(value(parse('automod.flood.threshold', '7')), 7);
  assert.equal(parse('automod.flood.threshold', '0').ok, false, 'min 1');
  assert.equal(parse('automod.flood.threshold', '2.5').ok, false);
  assert.equal(parse('automod.flood.threshold', '').ok, false);
  assert.equal(parse('automod.flood.threshold', 'abc').ok, false);
  assert.equal(value(parse('automod.rules.spam.kickThreshold', '0')), 0, 'min 0 where 0 = off');
  assert.equal(parse('automod.crosspost.similarityPct', '101').ok, false, 'max 100');
});

test('number: fractions allowed', () => {
  assert.equal(value(parse('raid.minAccountAgeDays', '0.5')), 0.5);
  assert.equal(parse('raid.minAccountAgeDays', '-1').ok, false);
});

test('snowflake: Discord ids, empty when optional', () => {
  assert.equal(value(parse('logs.modChannelId', ' 123456789012345678 ')), '123456789012345678');
  assert.equal(value(parse('logs.modChannelId', '')), '');
  assert.equal(parse('logs.modChannelId', '#general').ok, false);
  assert.equal(parse('core.serverId', '').ok, false, 'required');
});

test('lists: comma-separated, trimmed, de-duplicated, empty clears', () => {
  assert.deepEqual(
    value(parse('help.channelIds', '123456789012345678, 223456789012345678,123456789012345678')),
    ['123456789012345678', '223456789012345678']
  );
  assert.deepEqual(value(parse('help.channelIds', '')), []);
  assert.equal(parse('help.channelIds', '123456789012345678,nope').ok, false);
  assert.deepEqual(value(parse('automod.scamKeywords', 'Crypto, NITRO')), ['crypto', 'nitro'], 'lowercased');
});

test('enum and action lists', () => {
  assert.equal(value(parse('automod.learning.mode', 'on')), 'on');
  assert.equal(parse('automod.learning.mode', 'sometimes').ok, false);
  assert.deepEqual(value(parse('automod.rules.caps.actions', 'delete+notice')), ['delete', 'notice']);
  assert.deepEqual(value(parse('automod.rules.caps.actions', 'delete, alert')), ['delete', 'alert']);
  assert.deepEqual(value(parse('automod.rules.caps.actions', 'none')), []);
  assert.equal(parse('automod.rules.caps.actions', 'delete+explode').ok, false);
});

test('duration and url', () => {
  assert.equal(value(parse('moderation.warnTimeoutDuration', '1h30m')), '1h30m');
  assert.equal(parse('moderation.warnTimeoutDuration', '10').ok, false);
  assert.equal(parse('moderation.warnTimeoutDuration', '30d').ok, false, 'over Discord max of 28d');
  assert.equal(value(parse('automod.rules.spam.phishingListUrl', 'https://example.com/list.txt')), 'https://example.com/list.txt');
  assert.equal(value(parse('automod.rules.spam.phishingListUrl', '')), '');
  assert.equal(parse('automod.rules.spam.phishingListUrl', 'ftp://example.com').ok, false);
  assert.equal(parse('automod.rules.spam.phishingListUrl', 'not a url').ok, false);
});

test('validateValue rejects wrong JSON types (bad database rows)', () => {
  assert.equal(validateValue(getDef('automod.flood.threshold'), '5').ok, false);
  assert.equal(validateValue(getDef('automod.flood.enabled'), 'true').ok, false);
  assert.equal(validateValue(getDef('help.channelIds'), '123456789012345678').ok, false);
});

test('validateEntry rejects unknown keys', () => {
  assert.equal(validateEntry('automod.nope', 1).ok, false);
  assert.equal(validateEntry('automod.flood.threshold', 3).ok, true);
});

test('formatValue', () => {
  assert.equal(formatValue(['a', 'b']), 'a,b');
  assert.equal(formatValue([]), '(empty list)');
  assert.equal(formatValue(''), '(empty)');
  assert.equal(formatValue(undefined), '(default)');
  assert.equal(formatValue(5), '5');
});
