import { test } from 'node:test';
import assert from 'node:assert/strict';
import { escalationDue, escalationWindowStart } from './escalation';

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
