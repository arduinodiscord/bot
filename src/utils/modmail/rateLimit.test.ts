import { test } from 'node:test';
import assert from 'node:assert/strict';
import { SlidingWindow, ticketRateLimit } from './rateLimit';

const H = 60 * 60 * 1000;
const opts = { max: 3, windowMs: 24 * H };

test('allows tickets below the limit', () => {
  assert.deepEqual(ticketRateLimit([], 0, opts), { ok: true });
  assert.deepEqual(ticketRateLimit([new Date(0), new Date(H)], 2 * H, opts), { ok: true });
});

test('refuses at the limit and says when the oldest blocking ticket ages out', () => {
  const now = 10 * H;
  const times = [new Date(9 * H), new Date(H), new Date(5 * H)];
  const result = ticketRateLimit(times, now, opts);
  assert.equal(result.ok, false);
  assert.ok(!result.ok && result.retryAt.getTime() === H + 24 * H);
});

test('tickets outside the window do not count', () => {
  const now = 30 * H;
  const times = [new Date(0), new Date(H), new Date(2 * H), new Date(29 * H)];
  assert.deepEqual(ticketRateLimit(times, now, opts), { ok: true });
});

test('with more tickets than the limit, the retry time frees exactly one slot', () => {
  const now = 10 * H;
  const times = [1, 2, 3, 4].map((h) => new Date(h * H));
  const result = ticketRateLimit(times, now, opts);
  // Four in the window, limit three: two must age out, so wait for the 2h one.
  assert.ok(!result.ok && result.retryAt.getTime() === 2 * H + 24 * H);
});

test('max 0 means unlimited', () => {
  const times = Array.from({ length: 50 }, () => new Date(0));
  assert.deepEqual(ticketRateLimit(times, 1, { max: 0, windowMs: H }), { ok: true });
});

test('sliding window allows max hits per window and frees up as they age out', () => {
  const w = new SlidingWindow(2, 1000);
  assert.equal(w.take('a', 0), true);
  assert.equal(w.take('a', 100), true);
  assert.equal(w.take('a', 200), false);
  assert.equal(w.take('b', 200), true, 'keys are independent');
  assert.equal(w.allows('a', 999), false);
  assert.equal(w.take('a', 1000), true);
  assert.equal(w.take('a', 1050), false);
});

test('sliding window: record counts past the limit, allows() does not record, stale keys go', () => {
  const w = new SlidingWindow(1, 1000);
  w.record('a', 0);
  w.record('a', 10);
  assert.equal(w.allows('a', 500), false);
  assert.equal(w.allows('a', 1005), false, 'the second hit still counts');
  assert.equal(w.allows('a', 1010), true);
  assert.equal(w.size, 0);
});
