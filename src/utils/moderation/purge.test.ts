import { test } from 'node:test';
import assert from 'node:assert/strict';
import { purgeShortfall, selectPurgeTargets } from './purge';

const DAY = 24 * 60 * 60 * 1000;
const now = Date.UTC(2026, 10, 25);
const msg = (id: string, author: string, ageDays: number, pinned = false, system = false) => ({
  id,
  author: { id: author },
  createdTimestamp: now - ageDays * DAY,
  pinned,
  system,
});

test('purge takes the newest unpinned messages up to the count', () => {
  const recent = [msg('1', 'a', 0), msg('2', 'b', 0, true), msg('3', 'a', 1), msg('4', 'b', 2)];
  const { deletable, tooOld, skipped } = selectPurgeTargets(recent, 2, null, now);
  assert.deepEqual(deletable.map((m) => m.id), ['1', '3']);
  assert.equal(tooOld, 0);
  assert.equal(skipped, 1);
});

test('purge can filter to one user', () => {
  const recent = [msg('1', 'a', 0), msg('2', 'b', 0), msg('3', 'a', 1), msg('4', 'b', 2)];
  assert.deepEqual(
    selectPurgeTargets(recent, 10, 'b', now).deletable.map((m) => m.id),
    ['2', '4']
  );
});

test('purge counts messages too old to bulk-delete', () => {
  const recent = [msg('1', 'a', 1), msg('2', 'a', 13.9), msg('3', 'a', 14), msg('4', 'a', 30)];
  const { deletable, tooOld } = selectPurgeTargets(recent, 4, null, now);
  assert.deepEqual(deletable.map((m) => m.id), ['1', '2']);
  assert.equal(tooOld, 2);
});

test('purge never picks system messages or the thread starter', () => {
  const recent = [msg('1', 'a', 0), msg('2', 'a', 0, false, true), msg('thread', 'a', 0)];
  const { deletable, skipped } = selectPurgeTargets(recent, 10, null, now, 'thread');
  assert.deepEqual(deletable.map((m) => m.id), ['1']);
  assert.equal(skipped, 2);
});

test('purge explains a shortfall with the real reasons', () => {
  assert.equal(
    purgeShortfall({ count: 5, removed: 5, deletable: 5, tooOld: 0, skipped: 3, byUser: false }),
    ''
  );
  // Fewer messages existed: no claim about pins unless some were skipped.
  assert.equal(
    purgeShortfall({ count: 50, removed: 3, deletable: 3, tooOld: 0, skipped: 0, byUser: false }),
    'Only 3 matching message(s) were in the last 100.'
  );
  const mixed = purgeShortfall({ count: 10, removed: 4, deletable: 5, tooOld: 2, skipped: 1, byUser: true });
  assert.match(mixed, /^Only 7 matching/);
  assert.match(mixed, /2 were over 14 days old/);
  assert.match(mixed, /1 pinned or system/);
  assert.match(mixed, /1 couldn't be deleted/);
});
