import { test } from 'node:test';
import assert from 'node:assert/strict';
import { relationProblems } from './relations';

const stored = (o: Record<string, unknown> = {}) => new Map(Object.entries(o));

test('score thresholds must stay high >= medium >= low', () => {
  assert.equal(relationProblems(stored(), [{ key: 'automod.score.medium', value: 60 }]).length, 1);
  assert.equal(relationProblems(stored(), [{ key: 'automod.score.low', value: 40 }]).length, 1);
  assert.deepEqual(relationProblems(stored(), [{ key: 'automod.score.medium', value: 50 }]), []);
  // Raising high first, then medium, works.
  assert.deepEqual(relationProblems(stored({ 'automod.score.high': 80 }), [{ key: 'automod.score.medium', value: 60 }]), []);
});

test('new-member burst threshold must not exceed the normal one', () => {
  assert.equal(relationProblems(stored(), [{ key: 'automod.image.newMemberBurstThreshold', value: 4 }]).length, 1);
  assert.equal(relationProblems(stored(), [{ key: 'automod.image.burstThreshold', value: 1 }]).length, 1);
  assert.deepEqual(relationProblems(stored(), [{ key: 'automod.image.burstThreshold', value: 5 }]), []);
});

test('resetting a key checks against its default', () => {
  // high stored at 20, medium 10, low 5: resetting high to 50 is fine; resetting low (15) is not.
  const s = stored({ 'automod.score.high': 20, 'automod.score.medium': 10, 'automod.score.low': 5 });
  assert.deepEqual(relationProblems(s, [{ key: 'automod.score.high', value: undefined }]), []);
  assert.equal(relationProblems(s, [{ key: 'automod.score.low', value: undefined }]).length, 1);
});

test('an existing problem does not block unrelated or related changes', () => {
  const broken = stored({ 'automod.score.medium': 70 });
  assert.deepEqual(relationProblems(broken, [{ key: 'automod.flood.threshold', value: 8 }]), []);
  assert.deepEqual(relationProblems(broken, [{ key: 'automod.score.low', value: 10 }]), []);
});
