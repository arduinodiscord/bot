import { test } from 'node:test';
import assert from 'node:assert/strict';
import { isModmailStaff, nonStaffViewers, type RoleVisibility } from './permissions';

test('Moderate Members is always staff', () => {
  assert.equal(isModmailStaff({ hasModerateMembers: true, roleIds: [], staffRoleIds: [] }), true);
});

test('a configured staff role grants access without Moderate Members', () => {
  assert.equal(
    isModmailStaff({ hasModerateMembers: false, roleIds: ['helper', 'support'], staffRoleIds: ['support'] }),
    true
  );
});

test('everyone else is refused, including when no staff roles are configured', () => {
  assert.equal(isModmailStaff({ hasModerateMembers: false, roleIds: ['helper'], staffRoleIds: ['support'] }), false);
  assert.equal(isModmailStaff({ hasModerateMembers: false, roleIds: ['helper'], staffRoleIds: [] }), false);
  // Manage Messages makes someone a moderator everywhere, modmail included.
  assert.equal(
    isModmailStaff({ hasModerateMembers: false, hasManageMessages: true, roleIds: [], staffRoleIds: [] }),
    true
  );
});

test('visibility check flags @everyone and non-staff roles that can view, nothing else', () => {
  const role = (id: string, over: Partial<RoleVisibility> = {}): RoleVisibility => ({
    id,
    name: id,
    canView: true,
    hasModerateMembers: false,
    ...over,
  });
  const roles = [
    role('guild'),
    role('helpers'),
    role('mods'),
    role('admins', { hasModerateMembers: true }),
    role('muted', { canView: false }),
    role('thisbot', { isOwnBotRole: true }),
  ];
  assert.deepEqual(nonStaffViewers(roles, ['mods'], 'guild'), ['@everyone', 'helpers']);
  assert.deepEqual(nonStaffViewers(roles.slice(2), ['mods'], 'guild'), []);
});
