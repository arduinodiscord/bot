import { test } from 'node:test';
import assert from 'node:assert/strict';
import { PermissionFlagsBits } from 'discord.js';
import { setSettingsForTests } from './settings/store';
import { atLeast, factsOfRaw, levelOf } from './roles';

const perms = (...flags: bigint[]) => ({ has: (f: bigint) => flags.includes(f) });
const ROLES = {
  'roles.trustedRoleIds': ['100000000000000001'],
  'roles.knowledgeableRoleIds': ['100000000000000002'],
  'roles.helperRoleIds': ['100000000000000003'],
  'roles.moderatorRoleIds': ['100000000000000004'],
  'roles.managerRoleIds': ['100000000000000005'],
};

test('each role maps to its level, highest wins', () => {
  setSettingsForTests(ROLES);
  assert.equal(levelOf(factsOfRaw(perms(), [])), 'member');
  assert.equal(levelOf(factsOfRaw(perms(), ['100000000000000001'])), 'trusted');
  assert.equal(levelOf(factsOfRaw(perms(), ['100000000000000002'])), 'knowledgeable');
  assert.equal(levelOf(factsOfRaw(perms(), ['100000000000000003'])), 'helper');
  assert.equal(levelOf(factsOfRaw(perms(), ['100000000000000004'])), 'moderator');
  assert.equal(levelOf(factsOfRaw(perms(), ['100000000000000005'])), 'manager');
  assert.equal(levelOf(factsOfRaw(perms(), ['100000000000000001', '100000000000000004'])), 'moderator');
});

test('levels include the ones below them', () => {
  setSettingsForTests(ROLES);
  const mod = factsOfRaw(perms(), ['100000000000000004']);
  assert.ok(atLeast(mod, 'trusted') && atLeast(mod, 'helper') && atLeast(mod, 'moderator'));
  assert.ok(!atLeast(mod, 'manager'));
});

test('with roles set, Discord permissions alone do not grant a level', () => {
  setSettingsForTests(ROLES);
  // A helper has Manage Messages; that must not make them a moderator.
  assert.equal(levelOf(factsOfRaw(perms(PermissionFlagsBits.ManageMessages), ['100000000000000003'])), 'helper');
  assert.equal(levelOf(factsOfRaw(perms(PermissionFlagsBits.BanMembers, PermissionFlagsBits.ManageGuild), [])), 'member');
});

test('the owner and Administrator are always managers', () => {
  setSettingsForTests(ROLES);
  assert.equal(levelOf(factsOfRaw(perms(), [], true)), 'manager');
  assert.equal(levelOf(factsOfRaw(perms(PermissionFlagsBits.Administrator), [])), 'manager');
});

test('until a level has roles, its Discord permission stands in', () => {
  const none = Object.fromEntries(Object.keys(ROLES).map((k) => [k, []]));
  setSettingsForTests(none);
  assert.equal(levelOf(factsOfRaw(perms(PermissionFlagsBits.ManageMessages), [])), 'helper');
  assert.equal(levelOf(factsOfRaw(perms(PermissionFlagsBits.BanMembers), [])), 'moderator');
  assert.equal(levelOf(factsOfRaw(perms(PermissionFlagsBits.ManageGuild), [])), 'manager');
  // Only the unset level falls back: setting helper roles doesn't affect moderator.
  setSettingsForTests({ ...none, 'roles.helperRoleIds': ['100000000000000003'] });
  assert.equal(levelOf(factsOfRaw(perms(PermissionFlagsBits.ManageMessages), [])), 'member');
  assert.equal(levelOf(factsOfRaw(perms(PermissionFlagsBits.BanMembers), [])), 'moderator');
});
