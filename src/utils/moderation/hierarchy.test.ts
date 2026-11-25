import { test } from 'node:test';
import assert from 'node:assert/strict';
import { hierarchyProblem, type HierarchyInput } from './hierarchy';

const base: HierarchyInput = {
  invokerId: 'mod',
  targetId: 'member',
  botId: 'bot',
  ownerId: 'owner',
  invokerTop: 10,
  targetTop: 1,
  botTop: 20,
  botActs: true,
};

test('a moderator may act on a lower-ranked member', () => {
  assert.equal(hierarchyProblem(base), null);
});

test('refuses self, the bot and the server owner', () => {
  assert.match(hierarchyProblem({ ...base, targetId: 'mod' })!, /yourself/);
  assert.match(hierarchyProblem({ ...base, targetId: 'bot' })!, /myself/);
  assert.match(hierarchyProblem({ ...base, targetId: 'owner', targetTop: 0 })!, /owner/);
});

test('refuses a target at or above the moderator, unless the moderator owns the server', () => {
  assert.match(hierarchyProblem({ ...base, targetTop: 10 })!, /above yours/);
  assert.match(hierarchyProblem({ ...base, targetTop: 15 })!, /above yours/);
  assert.equal(hierarchyProblem({ ...base, invokerId: 'owner', targetTop: 15 }), null);
});

test('refuses a target at or above the bot only when the bot acts', () => {
  const outranksBot = { ...base, invokerTop: 30, targetTop: 20 };
  assert.match(hierarchyProblem(outranksBot)!, /above mine/);
  assert.equal(hierarchyProblem({ ...outranksBot, botActs: false }), null);
  // The owner still can't make the bot act above its own role.
  assert.match(hierarchyProblem({ ...outranksBot, invokerId: 'owner' })!, /above mine/);
});

test('non-members (ban by ID) only get the identity checks', () => {
  assert.equal(hierarchyProblem({ ...base, targetTop: null }), null);
  assert.match(hierarchyProblem({ ...base, targetTop: null, targetId: 'mod' })!, /yourself/);
});
