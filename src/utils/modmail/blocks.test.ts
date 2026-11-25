import { test } from 'node:test';
import assert from 'node:assert/strict';
import { MAX_BLOCK_MS, isBlockActive, parseBlockDuration } from './blocks';

const D = 24 * 60 * 60 * 1000;

test('no block is never active; permanent blocks never expire', () => {
  assert.equal(isBlockActive(null, 0), false);
  assert.equal(isBlockActive(undefined, 0), false);
  assert.equal(isBlockActive({ expiresAt: null }, Number.MAX_SAFE_INTEGER), true);
});

test('temporary blocks apply until, but not at, their expiry', () => {
  const block = { expiresAt: new Date(1000) };
  assert.equal(isBlockActive(block, 999), true);
  assert.equal(isBlockActive(block, 1000), false);
  assert.equal(isBlockActive(block, 5000), false);
});

test('parseBlockDuration: empty or "permanent" means no expiry', () => {
  assert.deepEqual(parseBlockDuration(null, 0), { expiresAt: null });
  assert.deepEqual(parseBlockDuration('  ', 0), { expiresAt: null });
  assert.deepEqual(parseBlockDuration('Permanent', 0), { expiresAt: null });
});

test('parseBlockDuration: durations become an expiry from now', () => {
  assert.deepEqual(parseBlockDuration('7d', 100), { expiresAt: new Date(100 + 7 * D) });
  assert.ok('error' in parseBlockDuration('a while', 0));
  assert.ok('error' in parseBlockDuration(`${MAX_BLOCK_MS / D + 1}d`, 0));
});
