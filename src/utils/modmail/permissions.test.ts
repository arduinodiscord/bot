import { test } from 'node:test';
import assert from 'node:assert/strict';
import { isModmailStaff } from './permissions';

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
});
