import { test } from 'node:test';
import assert from 'node:assert/strict';
import { embedLimitProblems, EMBED_LIMITS } from '../embedLimits';
import { formatAge, joinLinesWithin, truncate } from './format';
import {
  UNCACHED_EDIT_FRESH_MS,
  buildBulkDeleteEmbed,
  buildBulkTranscript,
  buildDeleteLogEmbed,
  buildEditLogEmbed,
  isIgnoredForLogs,
  shouldLogEdit,
  type LogScope,
} from './messageLog';

const HOME = '420594746990526466';
const scope: LogScope = {
  guildId: HOME,
  channelId: 'c1',
  parentId: null,
  authorBot: false,
  webhookId: null,
  system: false,
};
const options = { homeGuildId: HOME, ignoredChannelIds: new Set(['log', 'ignored-forum']) };
const author = { id: '1', tag: 'someone', avatarUrl: null };

test('truncate keeps short text and marks cuts', () => {
  assert.equal(truncate('abc', 5), 'abc');
  assert.equal(truncate('abcdef', 4), 'abc…');
  assert.equal(truncate('abcdef', 4).length, 4);
  assert.equal(truncate('abc', 0), '');
});

test('joinLinesWithin fits the limit and says how many were left out', () => {
  assert.equal(joinLinesWithin(['a', 'b'], 100), 'a\nb');
  const lines = Array.from({ length: 100 }, (_, i) => `line number ${i}`);
  const out = joinLinesWithin(lines, 200);
  assert.ok(out.length <= 200);
  const shown = out.split('\n').length - 1;
  assert.match(out, new RegExp(`…and ${100 - shown} more$`));
  assert.ok(joinLinesWithin(['x'.repeat(500)], 50).length <= 50);
});

test('formatAge is compact', () => {
  assert.equal(formatAge(30_000), '<1m');
  assert.equal(formatAge(5 * 60_000), '5m');
  assert.equal(formatAge(3 * 3_600_000), '3h');
  assert.equal(formatAge(2 * 86_400_000), '2d');
  assert.equal(formatAge(800 * 86_400_000), '2y');
});

test('ignore rules: DMs, other guilds, bots, webhooks, system messages', () => {
  assert.equal(isIgnoredForLogs(scope, options), false);
  assert.equal(isIgnoredForLogs({ ...scope, guildId: null }, options), true);
  assert.equal(isIgnoredForLogs({ ...scope, guildId: 'other' }, options), true);
  assert.equal(isIgnoredForLogs({ ...scope, authorBot: true }, options), true);
  assert.equal(isIgnoredForLogs({ ...scope, webhookId: 'w' }, options), true);
  assert.equal(isIgnoredForLogs({ ...scope, system: true }, options), true);
  // Unknown author (uncached partial) is still logged.
  assert.equal(isIgnoredForLogs({ ...scope, authorBot: null, system: null }, options), false);
});

test('ignore rules: log channels, ignored channels and their threads', () => {
  assert.equal(isIgnoredForLogs({ ...scope, channelId: 'log' }, options), true);
  assert.equal(isIgnoredForLogs({ ...scope, channelId: 'thread', parentId: 'ignored-forum' }, options), true);
  assert.equal(isIgnoredForLogs({ ...scope, channelId: 'thread', parentId: 'c1' }, options), false);
});

test('edit decision: cached messages log only real text changes', () => {
  assert.equal(shouldLogEdit('hello', 'hello world', null, 0), true);
  // Embed unfurl / pin / flag updates keep the same text.
  assert.equal(shouldLogEdit('see https://x.y', 'see https://x.y', 1, 2), false);
  assert.equal(shouldLogEdit('hello', null, 1, 2), false);
});

test('edit decision: uncached messages log only fresh edits', () => {
  const now = 1_000_000;
  assert.equal(shouldLogEdit(null, 'new', now - 1_000, now), true);
  assert.equal(shouldLogEdit(null, 'new', now - UNCACHED_EDIT_FRESH_MS - 1, now), false);
  assert.equal(shouldLogEdit(null, 'new', null, now), false);
});

test('edit embed shows before/after, links the message, and fits limits', () => {
  const embed = buildEditLogEmbed({
    guildId: HOME,
    channelId: 'c1',
    messageId: 'm1',
    author,
    before: 'old',
    after: 'new',
  });
  assert.match(embed.description!, /\*\*Before\*\*\nold/);
  assert.match(embed.description!, /\*\*After\*\*\nnew/);
  assert.ok(embed.fields!.some((f) => f.value.includes(`https://discord.com/channels/${HOME}/c1/m1`)));
  assert.deepEqual(embedLimitProblems(embed), []);

  const huge = buildEditLogEmbed({
    guildId: HOME,
    channelId: 'c1',
    messageId: 'm1',
    author: { ...author, tag: 'x'.repeat(400) },
    before: 'a'.repeat(4000),
    after: 'b'.repeat(4000),
  });
  assert.deepEqual(embedLimitProblems(huge), []);
  assert.match(huge.description!, /…/);

  const uncached = buildEditLogEmbed({ guildId: HOME, channelId: 'c1', messageId: 'm1', author, before: null, after: '' });
  assert.match(uncached.description!, /Content unavailable/);
  assert.match(uncached.description!, /no text/);
});

test('delete embed: cached content, attachments, and uncached partials', () => {
  const embed = buildDeleteLogEmbed({
    guildId: HOME,
    channelId: 'c1',
    messageId: 'm1',
    author,
    content: 'secret plans',
    attachments: [{ name: 'photo.png', url: 'https://cdn.example/photo.png' }],
    createdAt: 1_700_000_000_000,
  });
  assert.match(embed.description!, /secret plans/);
  assert.ok(embed.fields!.some((f) => f.name.startsWith('Attachments') && f.value.includes('photo.png')));
  assert.deepEqual(embedLimitProblems(embed), []);

  const partial = buildDeleteLogEmbed({
    guildId: HOME,
    channelId: 'c1',
    messageId: 'm1',
    author: null,
    content: null,
    attachments: [],
    createdAt: 1_700_000_000_000,
  });
  assert.match(partial.description!, /Content unavailable/);
  assert.equal(partial.author!.name, 'Unknown author');
  assert.deepEqual(embedLimitProblems(partial), []);

  const many = buildDeleteLogEmbed({
    guildId: HOME,
    channelId: 'c1',
    messageId: 'm1',
    author,
    content: 'z'.repeat(5000),
    attachments: Array.from({ length: 10 }, (_, i) => ({
      name: `${'n'.repeat(150)}${i}.png`,
      url: `https://cdn.discordapp.com/attachments/1/2/${'u'.repeat(150)}${i}.png`,
    })),
    createdAt: null,
  });
  assert.deepEqual(embedLimitProblems(many), []);
});

test('bulk delete: one summary embed plus an in-memory transcript', () => {
  const cached = [
    { id: '2', author, content: 'second', attachments: [], createdAt: 2_000 },
    {
      id: '1',
      author: { id: '9', tag: 'other' },
      content: 'first',
      attachments: [{ name: 'a.txt', url: 'https://cdn/a.txt' }],
      createdAt: 1_000,
    },
  ];
  const transcript = buildBulkTranscript('#general (c1)', cached)!;
  assert.ok(transcript.indexOf('first') < transcript.indexOf('second'), 'oldest first');
  assert.match(transcript, /\[attachment\] a\.txt https:\/\/cdn\/a\.txt/);
  assert.equal(buildBulkTranscript('#general', []), null);

  const embed = buildBulkDeleteEmbed({ channelId: 'c1', total: 50, cached, hasTranscript: true });
  assert.match(embed.description!, /\*\*50\*\*/);
  assert.match(embed.description!, /attached file/);
  assert.deepEqual(embedLimitProblems(embed), []);

  const crowd = Array.from({ length: 300 }, (_, i) => ({
    id: `${i}`,
    author: { id: `${100000000000000000n + BigInt(i)}`, tag: `u${i}` },
    content: 'x',
    attachments: [],
    createdAt: i,
  }));
  const big = buildBulkDeleteEmbed({ channelId: 'c1', total: 300, cached: crowd, hasTranscript: true });
  assert.deepEqual(embedLimitProblems(big), []);
  assert.ok(big.fields![0].value.length <= EMBED_LIMITS.fieldValue);
});
