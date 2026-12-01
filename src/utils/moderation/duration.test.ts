import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  MAX_TEMP_BAN_MS,
  MAX_TIMEOUT_MS,
  formatDuration,
  parseBanDuration,
  parseDuration,
  parseTimeoutDuration,
} from './duration';

const S = 1000;
const M = 60 * S;
const H = 60 * M;
const D = 24 * H;

test('parseDuration reads single and combined units', () => {
  assert.equal(parseDuration('10m'), 10 * M);
  assert.equal(parseDuration('1h'), H);
  assert.equal(parseDuration('1d'), D);
  assert.equal(parseDuration('2w'), 14 * D);
  assert.equal(parseDuration('90s'), 90 * S);
  assert.equal(parseDuration('1h30m'), H + 30 * M);
  assert.equal(parseDuration(' 1H 30M '), H + 30 * M);
  assert.equal(parseDuration('2 days'), 2 * D);
  assert.equal(parseDuration('3 hours 5 minutes'), 3 * H + 5 * M);
});

test('parseDuration rejects junk, bare numbers and zero', () => {
  for (const bad of ['', '   ', '10', 'abc', '1x', '1h foo', '-5m', '0m', 'h', '1.5h'])
    assert.equal(parseDuration(bad), null, bad);
});

test('parseTimeoutDuration enforces the 28-day maximum', () => {
  assert.deepEqual(parseTimeoutDuration('28d'), { ms: MAX_TIMEOUT_MS });
  assert.deepEqual(parseTimeoutDuration('4w'), { ms: MAX_TIMEOUT_MS });
  assert.ok('error' in parseTimeoutDuration('28d1s'));
  assert.ok('error' in parseTimeoutDuration('5w'));
  assert.ok('error' in parseTimeoutDuration('soon'));
});

test('parseTimeoutDuration reads a bare number as minutes when asked', () => {
  const opts = { bareMinutes: true };
  assert.deepEqual(parseTimeoutDuration('10', opts), { ms: 10 * M });
  assert.deepEqual(parseTimeoutDuration(' 90 ', opts), { ms: 90 * M });
  assert.deepEqual(parseTimeoutDuration('40320', opts), { ms: MAX_TIMEOUT_MS });
  assert.ok('error' in parseTimeoutDuration('40321', opts));
  // Settings values keep requiring a unit.
  assert.ok('error' in parseTimeoutDuration('10'));
});

test('parseTimeoutDuration explains zero and too-long durations', () => {
  for (const zero of ['0', '0m', '0h 0m']) {
    const result = parseTimeoutDuration(zero, { bareMinutes: true });
    assert.ok('error' in result && /longer than 0/.test(result.error), zero);
  }
  const long = parseTimeoutDuration('30d');
  assert.ok('error' in long && /28 days/.test(long.error) && /4w 2d/.test(long.error));
});

test('parseBanDuration needs a unit and allows up to a year', () => {
  assert.deepEqual(parseBanDuration('7d'), { ms: 7 * D });
  assert.deepEqual(parseBanDuration('365d'), { ms: MAX_TEMP_BAN_MS });
  const bare = parseBanDuration('7');
  assert.ok('error' in bare && /7d/.test(bare.error));
  assert.ok('error' in parseBanDuration('366d'));
  assert.ok('error' in parseBanDuration('0d'));
  assert.ok('error' in parseBanDuration('soon'));
});

test('formatDuration renders compact units', () => {
  assert.equal(formatDuration(10 * M), '10m');
  assert.equal(formatDuration(H + 30 * M), '1h 30m');
  assert.equal(formatDuration(28 * D), '4w');
  assert.equal(formatDuration(D + 2 * H), '1d 2h');
  assert.equal(formatDuration(0), '0s');
});
