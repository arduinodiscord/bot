import { test } from 'node:test';
import assert from 'node:assert/strict';
import { escalationDue, escalationWindowStart, existingTimeoutCovers } from './escalation';

test('escalation never shortens a longer existing timeout', () => {
  const now = 1_000_000;
  const hour = 3_600_000;
  assert.equal(existingTimeoutCovers(null, now, hour), false);
  assert.equal(existingTimeoutCovers(now + 30 * 60_000, now, hour), false);
  assert.equal(existingTimeoutCovers(now + hour, now, hour), true);
  assert.equal(existingTimeoutCovers(now + 24 * hour, now, hour), true);
});

test('escalation is off with a zero threshold', () => {
  assert.equal(escalationDue(100, 0), false);
});

test('escalation triggers at and past the threshold', () => {
  assert.equal(escalationDue(2, 3), false);
  assert.equal(escalationDue(3, 3), true);
  assert.equal(escalationDue(4, 3), true);
});

test('the escalation window counts back whole days from now', () => {
  const now = Date.UTC(2026, 10, 25);
  assert.equal(escalationWindowStart(now, 30).toISOString(), '2026-10-26T00:00:00.000Z');
});
