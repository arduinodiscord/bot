import { test } from 'node:test';
import assert from 'node:assert/strict';
import { nonStaffViewers, type RoleVisibility } from './permissions';

const role = (id: string, over: Partial<RoleVisibility> = {}): RoleVisibility => ({
  id,
  name: id,
  canView: true,
  ...over,
});

test('visibility check flags @everyone and non-moderator roles (helpers included), nothing else', () => {
  const roles = [
    role('guild'),
    role('helpers'),
    role('mods'),
    role('admins', { isAdmin: true }),
    role('muted', { canView: false }),
    role('thisbot', { isOwnBotRole: true }),
  ];
  assert.deepEqual(nonStaffViewers(roles, ['mods'], 'guild'), ['@everyone', 'helpers']);
  assert.deepEqual(nonStaffViewers(roles.slice(2), ['mods'], 'guild'), []);
});

test('Ban Members only stands in for moderators while no moderator roles are set', () => {
  const roles = [role('banners', { hasBanMembers: true })];
  assert.deepEqual(nonStaffViewers(roles, [], 'guild'), []);
  assert.deepEqual(nonStaffViewers(roles, ['mods'], 'guild'), ['banners']);
});
