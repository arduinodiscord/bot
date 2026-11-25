import { test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { __resetViolations, addViolation, countViolations, removeViolation } from './violations';
import { automodRulesConfig } from '../../config';
import { describeOutcome } from './alerts';
import { parsePhishingList } from './phishingList';

const HOUR = 3_600_000;

beforeEach(() => __resetViolations());

test('defaults match YAGPDB: kick at 3 spam violations in 48h, 3h timeout', () => {
  assert.equal(automodRulesConfig.spamKickThreshold, 3);
  assert.equal(automodRulesConfig.spamKickWindowMs, 48 * HOUR);
  assert.equal(automodRulesConfig.spamTimeoutMs, 3 * HOUR);
});

test('the third violation inside the window kicks', () => {
  assert.equal(addViolation('u', 'spam', 0).kick, false);
  assert.equal(addViolation('u', 'spam', 1 * HOUR).kick, false);
  const third = addViolation('u', 'spam', 2 * HOUR);
  assert.equal(third.count, 3);
  assert.equal(third.kick, true);
});

test('violations decay out of the window', () => {
  addViolation('u', 'spam', 0);
  addViolation('u', 'spam', 1 * HOUR);
  const later = addViolation('u', 'spam', 49 * HOUR);
  assert.equal(later.count, 2); // the first one expired
  assert.equal(later.kick, false);
  assert.equal(countViolations('u', 'spam', 51 * HOUR), 1);
});

test('violations are per user', () => {
  addViolation('a', 'spam', 0);
  addViolation('a', 'spam', 0);
  assert.equal(addViolation('b', 'spam', 0).count, 1);
});

test('"Not a violation" removes it from the count', () => {
  addViolation('u', 'spam', 0);
  const second = addViolation('u', 'spam', 0);
  assert.ok(removeViolation('u', second.id));
  assert.equal(addViolation('u', 'spam', 0).kick, false);
  assert.ok(!removeViolation('u', 'missing'));
});

test('alert outcome wording', () => {
  assert.equal(
    describeOutcome({
      deleted: { done: 1, attempted: 1 },
      violation: { count: 1, threshold: 3, windowHours: 48 },
      timedOutMs: 3 * HOUR,
    }),
    'Message deleted, violation added (1/3 in 48h), and user timed out for 3h.'
  );
  assert.equal(describeOutcome({}), 'Nothing was done automatically.');
});

test('phishing lists parse as text, hosts files and JSON', () => {
  assert.deepEqual(
    [...parsePhishingList('# comment\nevil.ru\n0.0.0.0 bad.example\n\nhttps://worse.xyz/path\nnot a domain')].sort(),
    ['bad.example', 'evil.ru', 'worse.xyz']
  );
  assert.deepEqual([...parsePhishingList('["a.ru","b.ru"]')].sort(), ['a.ru', 'b.ru']);
  assert.deepEqual([...parsePhishingList('{"domains":["c.ru"]}')], ['c.ru']);
});
