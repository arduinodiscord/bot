import { test } from 'node:test';
import assert from 'node:assert/strict';
import { selectPurgeTargets } from './purge';

const DAY = 24 * 60 * 60 * 1000;
const now = Date.UTC(2026, 10, 25);
const msg = (id: string, author: string, ageDays: number, pinned = false) => ({
  id,
  author: { id: author },
  createdTimestamp: now - ageDays * DAY,
  pinned,
});

test('purge takes the newest unpinned messages up to the count', () => {
  const recent = [msg('1', 'a', 0), msg('2', 'b', 0, true), msg('3', 'a', 1), msg('4', 'b', 2)];
  const { deletable, tooOld } = selectPurgeTargets(recent, 2, null, now);
  assert.deepEqual(deletable.map((m) => m.id), ['1', '3']);
  assert.equal(tooOld, 0);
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
