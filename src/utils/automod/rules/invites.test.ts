import { test } from 'node:test';
import assert from 'node:assert/strict';
import { isInviteAllowed, type InviteContext } from './invites';
import { __resetFilters, addFilters } from '../filters';

const ctx: InviteContext = { homeGuildId: 'home', resolve: async () => 'elsewhere' };

test('an allow-listed code passes as a Discord invite but not on a shortener', async () => {
  __resetFilters();
  await addFilters('invite-allow', ['partner'], 'mod');
  assert.equal(await isInviteAllowed({ code: 'partner', kind: 'invite' }, ctx), true);
  assert.equal(await isInviteAllowed({ code: 'partner', kind: 'shortener' }, ctx), false);
  __resetFilters();
});
