import { test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import {
  __resetFilters,
  addFilters,
  getBlockedDomains,
  isInviteCodeAllowed,
  listFilters,
  normalizeFilterValue,
  removeFilters,
  splitFilterValues,
} from './filters';

beforeEach(() => __resetFilters());

test('pasted lists split on commas and newlines', () => {
  assert.deepEqual(splitFilterValues('a, b\nc\r\n,a,, '), ['a', 'b', 'c']);
});

test('values are normalised per type', () => {
  assert.deepEqual(normalizeFilterValue('word', '  Bad  Phrase '), { value: 'bad phrase', matchMode: 'word' });
  assert.deepEqual(normalizeFilterValue('word', '*Slur*'), { value: 'slur', matchMode: 'substring' });
  assert.deepEqual(normalizeFilterValue('domain', 'https://Evil.ru/x'), { value: 'evil.ru', matchMode: 'domain' });
  assert.equal(normalizeFilterValue('domain', 'nope'), null);
  // Invite codes keep their case; URLs reduce to the code.
  assert.deepEqual(normalizeFilterValue('invite-allow', 'https://discord.gg/AbC'), { value: 'AbC', matchMode: 'exact' });
});

test('add, list and remove work without a database', async () => {
  const added = await addFilters('domain', ['evil.ru', 'EVIL.ru', 'bad.example', 'not a domain'], 'mod');
  assert.deepEqual(added.added, ['evil.ru', 'bad.example']);
  assert.deepEqual(added.existing, ['evil.ru']);
  assert.deepEqual(added.invalid, ['not a domain']);
  assert.ok(getBlockedDomains().has('evil.ru'));
  assert.deepEqual(listFilters('domain').map((e) => e.value), ['bad.example', 'evil.ru']);

  const removed = await removeFilters('domain', ['https://evil.ru', 'missing.ru']);
  assert.deepEqual(removed.removed, ['evil.ru']);
  assert.deepEqual(removed.missing, ['missing.ru']);
  assert.ok(!getBlockedDomains().has('evil.ru'));
});

test('invite allow codes are case-sensitive', async () => {
  await addFilters('invite-allow', ['AbC'], 'mod');
  assert.ok(isInviteCodeAllowed('AbC'));
  assert.ok(!isInviteCodeAllowed('abc'));
});

test('protected domains and public suffixes are refused with a reason', async () => {
  const result = await addFilters('domain', ['https://docs.arduino.cc/x', 'github.io', 'co.uk', 'evil.ru', 'bob.github.io'], 'mod');
  assert.deepEqual(result.added, ['evil.ru', 'bob.github.io']);
  assert.deepEqual(
    result.refused.map((r) => r.value),
    ['docs.arduino.cc', 'github.io', 'co.uk']
  );
  assert.ok(result.refused.every((r) => r.reason.length > 0));
  assert.ok(!getBlockedDomains().has('docs.arduino.cc'));
});
