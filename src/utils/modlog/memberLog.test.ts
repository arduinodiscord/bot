import { test } from 'node:test';
import assert from 'node:assert/strict';
import { embedLimitProblems } from '../embedLimits';
import { buildMemberUpdateEmbed, diffMember, diffUser, type MemberSnapshot } from './memberLog';

const now = 1_000_000_000;
const base: MemberSnapshot = { nickname: null, roleIds: ['a', 'b'], timeoutUntil: null };
const user = { id: '1', tag: 'someone' };

test('member diff: nickname and roles', () => {
  assert.deepEqual(diffMember(base, base, now), []);
  assert.deepEqual(diffMember(base, { ...base, nickname: 'nick' }, now), [
    { kind: 'nickname', before: null, after: 'nick' },
  ]);
  assert.deepEqual(diffMember(base, { ...base, roleIds: ['b', 'c'] }, now), [
    { kind: 'roles', added: ['c'], removed: ['a'] },
  ]);
});

test('member diff: timeouts applied, extended, removed and expired', () => {
  const until = now + 60_000;
  assert.deepEqual(diffMember(base, { ...base, timeoutUntil: until }, now), [{ kind: 'timeout', until }]);
  const timedOut = { ...base, timeoutUntil: until };
  assert.deepEqual(diffMember(timedOut, timedOut, now), []);
  assert.deepEqual(diffMember(timedOut, { ...base, timeoutUntil: until + 1 }, now), [
    { kind: 'timeout', until: until + 1 },
  ]);
  assert.deepEqual(diffMember(timedOut, base, now), [{ kind: 'timeoutRemoved' }]);
  // A timeout that already ran out is not reported as "removed".
  assert.deepEqual(diffMember({ ...base, timeoutUntil: now - 1 }, base, now), []);
});

test('member diff: unknown previous state only reports an active timeout', () => {
  assert.deepEqual(diffMember(null, { ...base, nickname: 'x' }, now), []);
  assert.deepEqual(diffMember(null, { ...base, timeoutUntil: now + 5 }, now), [
    { kind: 'timeout', until: now + 5 },
  ]);
});

test('user diff: username and display name', () => {
  assert.deepEqual(diffUser({ username: 'a', globalName: null }, { username: 'a', globalName: null }), []);
  assert.deepEqual(diffUser({ username: 'a', globalName: null }, { username: 'b', globalName: 'B' }), [
    { kind: 'username', before: 'a', after: 'b' },
    { kind: 'displayName', before: null, after: 'B' },
  ]);
});

test('member update embed fits limits even with many roles', () => {
  const ids = Array.from({ length: 200 }, (_, i) => `${100000000000000000n + BigInt(i)}`);
  const embed = buildMemberUpdateEmbed(user, [
    { kind: 'nickname', before: 'x'.repeat(32), after: 'y'.repeat(32) },
    { kind: 'roles', added: ids, removed: ids },
    { kind: 'timeout', until: now + 1000 },
  ]);
  assert.deepEqual(embedLimitProblems(embed), []);
  assert.equal(embed.title, 'Member timed out');
  assert.ok(embed.fields!.some((f) => f.name === 'Roles added'));
  assert.ok(embed.fields!.some((f) => f.name === 'Roles removed'));

  const partial = buildMemberUpdateEmbed(user, [{ kind: 'timeout', until: now + 1000 }], true);
  assert.match(partial.description!, /not cached/);
});
