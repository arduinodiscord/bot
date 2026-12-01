import { test } from 'node:test';
import assert from 'node:assert/strict';
import { AuditLogEvent } from 'discord.js';
import { nativeModAction, type AuditEntryFacts } from './nativeActions';

const BOT = 'bot';
const now = Date.UTC(2026, 11, 1);
const entry = (over: Partial<AuditEntryFacts>): AuditEntryFacts => ({
  action: AuditLogEvent.MemberBanAdd,
  executorId: 'mod',
  targetId: 'user',
  reason: 'spam',
  changes: [],
  ...over,
});

test('bans, unbans and kicks by a moderator are recorded with their reason', () => {
  assert.equal(nativeModAction(entry({}), BOT, now)?.action, 'ban');
  assert.equal(nativeModAction(entry({ action: AuditLogEvent.MemberBanRemove }), BOT, now)?.action, 'unban');
  const kick = nativeModAction(entry({ action: AuditLogEvent.MemberKick }), BOT, now);
  assert.equal(kick?.action, 'kick');
  assert.equal(kick?.moderatorId, 'mod');
  assert.equal(kick?.targetId, 'user');
  assert.equal(kick?.reason, 'spam');
});

test("the bot's own actions and unknown executors are skipped", () => {
  assert.equal(nativeModAction(entry({ executorId: BOT }), BOT, now), null);
  assert.equal(nativeModAction(entry({ executorId: null }), BOT, now), null);
  assert.equal(nativeModAction(entry({ targetId: null }), BOT, now), null);
});

test('timeouts set in Discord are recorded with their duration', () => {
  const until = new Date(now + 60 * 60 * 1000).toISOString();
  const result = nativeModAction(
    entry({
      action: AuditLogEvent.MemberUpdate,
      changes: [{ key: 'communication_disabled_until', new: until }],
    }),
    BOT,
    now
  );
  assert.equal(result?.action, 'timeout');
  assert.equal(result?.reason, 'spam [1h]');
  assert.deepEqual(result?.extra?.[0], { name: 'Duration', value: '1h' });
});

test('a cleared timeout is an untimeout; other member updates are ignored', () => {
  const lifted = nativeModAction(
    entry({
      action: AuditLogEvent.MemberUpdate,
      changes: [{ key: 'communication_disabled_until', old: new Date(now + 1000).toISOString() }],
    }),
    BOT,
    now
  );
  assert.equal(lifted?.action, 'untimeout');
  assert.equal(
    nativeModAction(
      entry({ action: AuditLogEvent.MemberUpdate, changes: [{ key: 'nick', new: 'x' }] }),
      BOT,
      now
    ),
    null
  );
  assert.equal(nativeModAction(entry({ action: AuditLogEvent.ChannelCreate }), BOT, now), null);
});
