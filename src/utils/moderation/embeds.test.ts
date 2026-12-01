import { test } from 'node:test';
import assert from 'node:assert/strict';
import { embedLimitProblems } from '../embedLimits';
import {
  buildHistoryEmbed,
  buildModActionEmbed,
  formatHistoryRow,
  shortId,
  type HistoryRow,
} from './embeds';

const row = (i: number, over: Partial<HistoryRow> = {}): HistoryRow => ({
  id: `${String(i).padStart(8, '0')}-0000-4000-8000-000000000000`,
  time: new Date(Date.UTC(2026, 10, 25) - i * 60_000),
  moderatorId: '111111111111111111',
  action: 'warn',
  reason: `reason ${i}`,
  revokedAt: null,
  revokedBy: null,
  ...over,
});

test('mod-action embed names the user, moderator, reason and record', () => {
  const embed = buildModActionEmbed({
    action: 'timeout',
    moderatorId: '111',
    targetId: '222',
    reason: 'spam',
    extra: [{ name: 'Duration', value: '1h' }],
    recordId: 'abcdef12-3456',
  });
  assert.equal(embed.title, 'Timeout');
  assert.deepEqual(
    embed.fields!.map((f) => f.name),
    ['User', 'Moderator', 'Duration', 'Reason']
  );
  assert.match(embed.fields![0].value, /<@222>/);
  assert.equal(embed.fields!.at(-1)!.value, 'spam');
  assert.equal(embed.footer?.text, 'Case abcdef12');
  assert.deepEqual(embedLimitProblems(embed), []);
});

test('mod-action embed handles a channel purge and a missing or huge reason', () => {
  const purge = buildModActionEmbed({
    action: 'purge',
    moderatorId: '111',
    targetId: '333',
    targetIsUser: false,
    reason: null,
  });
  assert.equal(purge.fields![0].name, 'Channel');
  assert.equal(purge.fields![0].value, '<#333>');
  assert.equal(purge.fields!.at(-1)!.value, 'No reason given');

  const huge = buildModActionEmbed({
    action: 'ban',
    moderatorId: '1',
    targetId: '2',
    reason: 'x'.repeat(5000),
  });
  assert.deepEqual(embedLimitProblems(huge), []);
});

test('history rows show the short id, label and revocation', () => {
  const active = formatHistoryRow(row(1));
  assert.match(active, /`00000001` \*\*Warning\*\*/);
  assert.match(active, /> reason 1/);
  const revoked = formatHistoryRow(row(2, { revokedAt: new Date(), revokedBy: '999' }));
  assert.match(revoked, /^~~/);
  assert.match(revoked, /Revoked by <@999>/);
  assert.doesNotMatch(revoked, /:\s*\*$/);
  const withReason = formatHistoryRow(
    row(4, { revokedAt: new Date(), revokedBy: '999', revokeReason: 'issued by mistake' })
  );
  assert.match(withReason, /Revoked by <@999> .*: issued by mistake\*$/);
  assert.match(formatHistoryRow(row(3, { action: 'confirmscam' })), /Confirmed scam \(automod\)/);
});

test('history embed stays within limits and says how many are hidden', () => {
  const rows = Array.from({ length: 50 }, (_, i) => row(i, { reason: 'r'.repeat(300) }));
  const embed = buildHistoryEmbed({ id: '222', tag: 'someone' }, rows, 80, 12);
  assert.deepEqual(embedLimitProblems(embed), []);
  assert.match(embed.description!, /older cases not shown/);
  assert.equal(embed.fields!.find((f) => f.name === 'Active warnings')!.value, '12');
});

test('history embed for a clean user', () => {
  const embed = buildHistoryEmbed({ id: '222', tag: 'someone' }, [], 0, 0);
  assert.equal(embed.description, 'No moderation history.');
  assert.equal(shortId('abcdefgh-ijkl'), 'abcdefgh');
});

test('a note shows as a Note; a removed note shows no text', () => {
  const note = row(1, { action: 'note', reason: 'Explained the cross-posting rule' });
  assert.match(formatHistoryRow(note), /\*\*Note\*\*/);
  assert.match(formatHistoryRow(note), /cross-posting/);
  const removed = row(2, {
    action: 'note',
    reason: null,
    revokedAt: new Date(),
    revokedBy: '300000000000000000',
  });
  const text = formatHistoryRow(removed);
  assert.match(text, /Removed by <@300000000000000000>/);
  assert.doesNotMatch(text, /No reason given/);
});
