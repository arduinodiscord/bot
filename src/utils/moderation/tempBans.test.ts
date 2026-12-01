import { test } from 'node:test';
import assert from 'node:assert/strict';
import { expiryReason, sweepTempBans, type SweepDeps, type TempBanRow, type UnbanResult } from './tempBans';

const row = (id: string, over: Partial<TempBanRow> = {}): TempBanRow => ({
  id,
  userId: `user-${id}`,
  guildId: 'guild',
  unbanAt: new Date(0),
  moderatorId: 'mod',
  reason: 'spam',
  ...over,
});

function fakeDeps(rows: TempBanRow[], results: Record<string, UnbanResult>, alreadyDone: string[] = []) {
  const calls = { unbanned: [] as string[], done: [] as string[], recorded: [] as string[], reopened: [] as string[] };
  const deps: SweepDeps = {
    fetchDue: async () => rows,
    unban: async (r) => {
      calls.unbanned.push(r.id);
      return results[r.id] ?? 'unbanned';
    },
    markDone: async (id) => {
      if (alreadyDone.includes(id)) return false;
      calls.done.push(id);
      return true;
    },
    unmarkDone: async (id) => {
      calls.done = calls.done.filter((d) => d !== id);
      calls.reopened.push(id);
    },
    record: async (r, reason) => {
      calls.recorded.push(`${r.id}:${reason}`);
    },
  };
  return { deps, calls };
}

test('the expiry reason names the original moderator and reason', () => {
  assert.equal(expiryReason(row('1')), 'Temporary ban expired (banned by <@mod>: spam)');
  assert.equal(
    expiryReason(row('1', { reason: null })),
    'Temporary ban expired (banned by <@mod>: No reason given)'
  );
});

test('due bans are lifted, marked done and recorded', async () => {
  const { deps, calls } = fakeDeps([row('1'), row('2')], {});
  assert.deepEqual(await sweepTempBans(deps, new Date()), { unbanned: 2, failed: 0 });
  assert.deepEqual(calls.done, ['1', '2']);
  assert.equal(calls.recorded.length, 2);
  assert.match(calls.recorded[0], /^1:Temporary ban expired/);
});

test('a failed unban stays pending for the next pass', async () => {
  const { deps, calls } = fakeDeps([row('1'), row('2')], { '1': 'failed' });
  assert.deepEqual(await sweepTempBans(deps, new Date()), { unbanned: 1, failed: 1 });
  assert.deepEqual(calls.done, ['2']);
  assert.equal(calls.recorded.length, 1);
});

test('a ban already lifted by hand is closed without a record', async () => {
  const { deps, calls } = fakeDeps([row('1')], { '1': 'not-banned' });
  assert.deepEqual(await sweepTempBans(deps, new Date()), { unbanned: 0, failed: 0 });
  assert.deepEqual(calls.done, ['1']);
  assert.deepEqual(calls.recorded, []);
});

test('a schedule someone else closed first is not unbanned or recorded', async () => {
  // e.g. a moderator extended the ban: the old schedule is closed, a new one opened.
  const { deps, calls } = fakeDeps([row('1')], {}, ['1']);
  await sweepTempBans(deps, new Date());
  assert.deepEqual(calls.unbanned, []);
  assert.deepEqual(calls.recorded, []);
});

test('a failed unban reopens its claimed schedule', async () => {
  const { deps, calls } = fakeDeps([row('1')], { '1': 'failed' });
  await sweepTempBans(deps, new Date());
  assert.deepEqual(calls.reopened, ['1']);
});
