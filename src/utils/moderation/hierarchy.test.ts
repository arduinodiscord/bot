import { test } from 'node:test';
import assert from 'node:assert/strict';
import { hierarchyProblem, planRevocations, revokeProblem, type HierarchyInput } from './hierarchy';

test('planRevocations skips warnings from people who outrank the revoker', () => {
  const ctx = { revokerId: 'mod', botId: 'bot', ownerId: 'owner', revokerTop: 5 };
  const warnings = [
    { id: 'w1', moderatorId: 'junior' },
    { id: 'w2', moderatorId: 'senior' },
    { id: 'w3', moderatorId: 'bot' },
    { id: 'w4', moderatorId: 'mod' },
    { id: 'w5', moderatorId: 'left' },
    { id: 'w6', moderatorId: 'owner' },
  ];
  const tops = new Map<string, number | null>([
    ['junior', 3],
    ['senior', 9],
    ['left', null],
  ]);
  assert.deepEqual(planRevocations(warnings, ctx, tops), {
    allowed: ['w1', 'w3', 'w4', 'w5'],
    skipped: 2,
  });
  // The owner may revoke anything.
  assert.equal(planRevocations(warnings, { ...ctx, revokerId: 'owner' }, tops).skipped, 0);
});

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

test('revokeProblem: a junior moderator cannot revoke a senior moderator\'s warning', () => {
  const r = { revokerId: 'mod', issuerId: 'senior', botId: 'bot', ownerId: 'owner', revokerTop: 10, issuerTop: 15 };
  assert.match(revokeProblem(r)!, /issued by someone/);
  assert.match(revokeProblem({ ...r, issuerTop: 10 })!, /issued by someone/);
  assert.equal(revokeProblem({ ...r, issuerTop: 5 }), null);
});

test('revokeProblem: owner, own, automod and departed issuers are allowed', () => {
  const r = { revokerId: 'mod', issuerId: 'senior', botId: 'bot', ownerId: 'owner', revokerTop: 10, issuerTop: 15 };
  assert.equal(revokeProblem({ ...r, revokerId: 'owner' }), null);
  assert.equal(revokeProblem({ ...r, issuerId: 'mod' }), null);
  assert.equal(revokeProblem({ ...r, issuerId: 'bot' }), null);
  assert.equal(revokeProblem({ ...r, issuerTop: null }), null);
});

test('revokeProblem: only the owner can revoke the owner\'s warnings, whatever their roles', () => {
  const r = { revokerId: 'mod', issuerId: 'owner', botId: 'bot', ownerId: 'owner', revokerTop: 10, issuerTop: 0 };
  assert.match(revokeProblem(r)!, /server owner/);
});
