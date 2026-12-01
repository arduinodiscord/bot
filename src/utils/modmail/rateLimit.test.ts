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

test('withSlot: N concurrent opens with cap K open at most K, even when all check first', async () => {
  const w = new SlidingWindow(3, 60_000);
  let opened = 0;
  const tick = () => new Promise((r) => setTimeout(r, 5));
  const results = await Promise.all(
    Array.from({ length: 20 }, () =>
      w.withSlot('all', async () => {
        await tick(); // the open takes time; others arrive meanwhile
        opened++;
        return true;
      }, 1000)
    )
  );
  assert.equal(opened, 3);
  assert.equal(results.filter((r) => r === 'full').length, 17);
});

test('withSlot gives the slot back when the open fails or is refused', async () => {
  const w = new SlidingWindow(1, 60_000);
  await assert.rejects(w.withSlot('all', async () => Promise.reject(new Error('boom')), 0));
  assert.equal(await w.withSlot('all', async () => false, 0), false);
  assert.equal(await w.withSlot('all', async () => true, 0), true);
  assert.equal(await w.withSlot('all', async () => true, 0), 'full');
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
