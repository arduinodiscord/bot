import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  matchKeywords,
  tokenizeOcr,
  learnKeywords,
  blockKeyword,
  listBlockedKeywords,
  listLearnedKeywords,
  normalizeKeyword,
  removeLearnedKeyword,
  unlearnKeywordsFor,
  __resetKeywords,
} from './keywords';

test('tokenize lowercases and strips punctuation', () => {
  assert.deepEqual(tokenizeOcr('Free CRYPTO!! withdraw$$'), ['free', 'crypto', 'withdraw']);
});

test('matches distinct seed keywords', () => {
  __resetKeywords();
  const m = matchKeywords('claim your free crypto wallet airdrop now');
  assert.ok(m.length >= 4); // free, crypto, wallet, airdrop
});

test('a learned keyword activates only after a second confirmed scam', () => {
  __resetKeywords();
  learnKeywords(['totallyuniquescamword'], 'modid');
  assert.equal(matchKeywords('totallyuniquescamword here').length, 0);
  learnKeywords(['totallyuniquescamword'], 'modid');
  assert.deepEqual(matchKeywords('totallyuniquescamword here'), ['totallyuniquescamword']);
});

test('one scam image counts once even if a word repeats in it', () => {
  __resetKeywords();
  learnKeywords(['zzscamword', 'zzscamword', 'zzscamword'], 'modid');
  assert.equal(matchKeywords('zzscamword').length, 0);
});

test('common words and Arduino help vocabulary are never learned', () => {
  __resetKeywords();
  for (let i = 0; i < 3; i++) learnKeywords(['arduino', 'upload', 'click', 'balance', 'today'], 'modid');
  assert.deepEqual(matchKeywords('arduino upload click balance today'), []);
});

test('blocked words are forgotten, never learned again and never matched', async () => {
  __resetKeywords();
  await learnKeywords(['zzblockme'], 'mod');
  await learnKeywords(['zzblockme'], 'mod');
  assert.deepEqual(matchKeywords('zzblockme'), ['zzblockme']);
  await blockKeyword('zzblockme', 'mod');
  assert.deepEqual(matchKeywords('zzblockme'), []);
  assert.equal(listLearnedKeywords().length, 0);
  await learnKeywords(['zzblockme'], 'mod');
  await learnKeywords(['zzblockme'], 'mod');
  assert.deepEqual(matchKeywords('zzblockme'), [], 'not learned again');
  assert.deepEqual(listBlockedKeywords(), ['zzblockme']);
});

test('blocking a seed word stops it matching', async () => {
  __resetKeywords();
  assert.ok(matchKeywords('free crypto').includes('crypto'));
  await blockKeyword('crypto', 'mod');
  assert.ok(!matchKeywords('free crypto').includes('crypto'));
});

test('remove forgets a learned word; it can be learned again', async () => {
  __resetKeywords();
  await learnKeywords(['zzremoveme'], 'mod');
  assert.equal(await removeLearnedKeyword('zzremoveme'), true);
  assert.equal(listLearnedKeywords().length, 0);
  await learnKeywords(['zzremoveme'], 'mod');
  assert.deepEqual(listLearnedKeywords(), [{ keyword: 'zzremoveme', hits: 1, active: false }]);
});

test('unlearning an image takes back exactly what its confirmation taught', async () => {
  __resetKeywords();
  await learnKeywords(['zzshared', 'zzonly'], 'mod', ['img-a']);
  await learnKeywords(['zzshared'], 'mod', ['img-b']);
  assert.deepEqual(await unlearnKeywordsFor(['img-a', 'unrelated']), ['zzshared', 'zzonly']);
  assert.deepEqual(listLearnedKeywords(), [{ keyword: 'zzshared', hits: 1, active: false }]);
  assert.deepEqual(await unlearnKeywordsFor(['img-a']), [], 'only once');
});

test('normalizeKeyword accepts words and short phrases only', () => {
  assert.equal(normalizeKeyword('  Free  Nitro '), 'free nitro');
  assert.equal(normalizeKeyword('x'), null);
  assert.equal(normalizeKeyword('drop table;'), null);
});
