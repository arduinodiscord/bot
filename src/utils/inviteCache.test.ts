import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  attributeInvites,
  createInviteResolver,
  getInviteUses,
  seedInviteCache,
  type InviteLike,
} from './inviteCache';

test('attributeInvites names the one invite whose uses grew', () => {
  seedInviteCache([{ code: 'a1', uses: 3 }, { code: 'b1', uses: 7 }]);
  const source = attributeInvites([
    { code: 'a1', uses: 4, inviter: { tag: 'alice' } },
    { code: 'b1', uses: 7, inviter: { tag: 'bob' } },
  ]);
  assert.equal(source, '`a1` by alice');
  assert.equal(getInviteUses('a1'), 4);
});

test('attributeInvites lists candidates when several grew, null when none did', () => {
  seedInviteCache([{ code: 'a2', uses: 0 }, { code: 'b2', uses: 0 }]);
  assert.equal(
    attributeInvites([
      { code: 'a2', uses: 1 },
      { code: 'b2', uses: 2 },
    ]),
    'One of `a2`, `b2`'
  );
  assert.equal(attributeInvites([{ code: 'a2', uses: 1 }]), null);
});

test('concurrent joins share one fetch, and fetches are spaced out', async () => {
  let clock = 0;
  let fetches = 0;
  let release!: (invites: InviteLike[]) => void;
  const resolve = createInviteResolver(
    () => {
      fetches++;
      return new Promise<InviteLike[]>((r) => (release = r));
    },
    5000,
    () => clock
  );

  const first = resolve();
  const second = resolve();
  release([{ code: 'c3', uses: 1, inviter: { tag: 'carol' } }]);
  assert.deepEqual(await first, { source: '`c3` by carol' });
  assert.deepEqual(await second, { source: '`c3` by carol' });
  assert.equal(fetches, 1);

  clock = 1000;
  assert.deepEqual(await resolve(), { busy: true });
  assert.equal(fetches, 1);

  clock = 6000;
  const later = resolve();
  release([{ code: 'c3', uses: 3, inviter: { tag: 'carol' } }]);
  assert.deepEqual(await later, { source: '`c3` by carol' });
  assert.equal(fetches, 2);
});

test('a failed fetch is reported to every waiter and does not stick', async () => {
  let clock = 0;
  let fail = true;
  const resolve = createInviteResolver(
    async () => {
      if (fail) throw new Error('no Manage Server');
      return [];
    },
    5000,
    () => clock
  );
  await assert.rejects(resolve());
  clock = 10_000;
  fail = false;
  assert.deepEqual(await resolve(), { source: null });
});
