import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  MEMBER_LOOKUP_FAILED,
  isNotMemberError,
  joinReply,
  lookupMember,
  recordNote,
} from './outcome';

const apiError = (code: number) => Object.assign(new Error('api'), { code });

test('only Unknown Member / Unknown User count as "not a member"', () => {
  assert.equal(isNotMemberError(apiError(10007)), true);
  assert.equal(isNotMemberError(apiError(10013)), true);
  assert.equal(isNotMemberError(apiError(50013)), false);
  assert.equal(isNotMemberError(new Error('ECONNRESET')), false);
  assert.equal(isNotMemberError(null), false);
  assert.equal(isNotMemberError({ code: '10007' }), false);
});

test('lookupMember returns the member, null for non-members, an error otherwise', async () => {
  assert.deepEqual(await lookupMember(async () => 'm'), { member: 'm' });
  assert.deepEqual(
    await lookupMember(async () => {
      throw apiError(10007);
    }),
    { member: null }
  );
  assert.deepEqual(
    await lookupMember(async () => {
      throw new Error('timeout');
    }),
    { error: MEMBER_LOOKUP_FAILED }
  );
  assert.deepEqual(
    await lookupMember(async () => {
      throw apiError(429);
    }),
    { error: MEMBER_LOOKUP_FAILED }
  );
});

test('recordNote is empty when everything configured worked', () => {
  assert.equal(recordNote({ saveFailed: false, logFailed: false }), '');
  assert.match(recordNote({ saveFailed: true, logFailed: false }), /history/);
  assert.match(recordNote({ saveFailed: false, logFailed: true }), /log/);
  const both = recordNote({ saveFailed: true, logFailed: true });
  assert.match(both, /history/);
  assert.match(both, /log/);
});

test('joinReply drops empty parts', () => {
  assert.equal(joinReply('a', '', null, undefined, false, 'b'), 'a\nb');
});
