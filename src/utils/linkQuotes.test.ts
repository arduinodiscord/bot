import { test } from 'node:test';
import assert from 'node:assert/strict';
import { MAX_QUOTES_NEW_MEMBER, MAX_QUOTES_PER_MESSAGE, QuoteTracker, quoteLimit } from './linkQuotes';

const HOUR = 3_600_000;

test('new members get one quote, established members the normal limit', () => {
  const now = 100 * HOUR;
  assert.equal(quoteLimit(now - HOUR, now, 24 * HOUR), MAX_QUOTES_NEW_MEMBER);
  assert.equal(quoteLimit(now - 48 * HOUR, now, 24 * HOUR), MAX_QUOTES_PER_MESSAGE);
  assert.equal(quoteLimit(null, now, 24 * HOUR), MAX_QUOTES_NEW_MEMBER);
});

test('the tracker returns quotes once per trigger', () => {
  const tracker = new QuoteTracker();
  tracker.add('t1', 'c1', 'q1');
  tracker.add('t1', 'c1', 'q2');
  assert.deepEqual(tracker.take('t1'), { channelId: 'c1', ids: ['q1', 'q2'] });
  assert.equal(tracker.take('t1'), null);
  assert.equal(tracker.take('unknown'), null);
});

test('the tracker drops the oldest triggers past its bound', () => {
  const tracker = new QuoteTracker(2);
  tracker.add('t1', 'c', 'q1');
  tracker.add('t2', 'c', 'q2');
  tracker.add('t3', 'c', 'q3');
  assert.equal(tracker.size, 2);
  assert.equal(tracker.take('t1'), null);
  assert.deepEqual(tracker.take('t3')?.ids, ['q3']);
});
