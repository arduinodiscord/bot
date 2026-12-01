import { test } from 'node:test';
import assert from 'node:assert/strict';
import { stickyDecision, stickyEmbed } from './sticky';
import { embedLimitProblems } from './embedLimits';

const opts = { minMessages: 10, minIntervalMs: 300_000 };

test('the guide stays put until enough messages have pushed it up', () => {
  assert.equal(stickyDecision({ since: 3, postedAt: 0 }, 1_000_000, opts), 'no');
});

test('enough messages and enough time: move it now', () => {
  assert.equal(stickyDecision({ since: 10, postedAt: 0 }, 300_000, opts), 'now');
});

test('enough messages but too soon: move it later', () => {
  assert.equal(stickyDecision({ since: 50, postedAt: 100_000 }, 200_000, opts), 'later');
});

test('the guide fits Discord embed limits', () => {
  assert.deepEqual(embedLimitProblems(stickyEmbed()), []);
});
