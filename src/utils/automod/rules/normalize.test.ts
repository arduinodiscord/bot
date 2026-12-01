import { test } from 'node:test';
import assert from 'node:assert/strict';
import { compileWord, duplicateKey, foldConfusables, leetTokens, matchWords, stripInvisible, type CompiledWord } from './normalize';

const words = (...entries: Array<[string, 'word' | 'substring']>): CompiledWord[] =>
  entries.map(([w, m]) => compileWord(w, m)!);
const hits = (text: string, list: CompiledWord[]) => matchWords(text, list)?.source ?? null;

test('zero-width and other invisible characters are removed', () => {
  assert.equal(stripInvisible('sh​i‍t﻿'), 'shit');
  assert.equal(hits('sh​it happens', words(['shit', 'word'])), 'shit');
  assert.equal(hits('s­h⁠i‌t', words(['shit', 'word'])), 'shit');
});

test('accents, fullwidth, maths letters and Cyrillic/Greek lookalikes fold to Latin', () => {
  assert.equal(foldConfusables('ｆｒｅｅ'), 'free');
  assert.equal(foldConfusables('𝐟𝐫𝐞𝐞'), 'free');
  assert.equal(foldConfusables('fück'), 'fuck');
  assert.equal(foldConfusables('ѕhіt'), 'shit'); // Cyrillic ѕ and і
  assert.equal(foldConfusables('ΑΡΕ'), 'ape'); // Greek capitals
  assert.equal(hits('you ѕhіt', words(['shit', 'word'])), 'shit');
});

test('leetspeak is decoded inside words without eating sentence punctuation', () => {
  assert.deepEqual(leetTokens('sh1t $h!t a$$ hello!'), ['shit', 'shit', 'ass', 'hello']);
  assert.equal(hits('what the sh1t', words(['shit', 'word'])), 'shit');
  assert.equal(hits('you a$$', words(['ass', 'word'])), 'ass');
  assert.equal(hits('shit!', words(['shit', 'word'])), 'shit');
});

test('dotted and spaced-out words are joined', () => {
  assert.equal(hits('s.h.i.t', words(['shit', 'word'])), 'shit');
  assert.equal(hits('you are a s h i t', words(['shit', 'word'])), 'shit');
});

test('elongated words match, but only when deliberately stretched', () => {
  assert.equal(hits('shiiiiit', words(['shit', 'word'])), 'shit');
  assert.equal(hits('asssss', words(['ass', 'word'])), 'ass');
  // "as" is a normal word, not a squeezed "ass".
  assert.equal(hits('as I said', words(['ass', 'word'])), null);
});

test('whole-word entries avoid the Scunthorpe problem', () => {
  const list = words(['ass', 'word'], ['cunt', 'word'], ['tit', 'word'], ['cock', 'word']);
  for (const clean of [
    'my class is great',
    'the assistant helped',
    'I live in Scunthorpe',
    'what is the title',
    'a cocktail please',
    'passing the assessment',
    'the ESP32 has 34 GPIO pins',
  ])
    assert.equal(hits(clean, list), null, clean);
});

test('substring entries match inside other words', () => {
  const list = words(['nigg', 'substring']);
  assert.equal(hits('n1gger', list), 'nigg');
  assert.equal(hits('nothing to see', list), null);
});

test('phrases match consecutive words', () => {
  const list = words(['free nitro', 'word']);
  assert.equal(hits('get FREE   N1TRO now', list), 'free nitro');
  assert.equal(hits('free time and nitro', list), null);
});

test('the duplicate key folds lookalikes and whitespace', () => {
  assert.equal(duplicateKey('Hello  World'), duplicateKey('hеllo world')); // Cyrillic е
  assert.notEqual(duplicateKey('hello world'), duplicateKey('hello there'));
});

test('code-like text never builds a banned word', () => {
  const ass = [compileWord('ass', 'word')!];
  assert.equal(matchWords('int a = 5; s = 5;', ass), null);
  assert.equal(matchWords('a = 1; s = 2; s = 3;', ass), null);
  assert.equal(matchWords('x = 4 * 5 + 5', [compileWord('ass', 'substring')!]), null);
  // Leet only applies to tokens with a letter, and spaced letters still join.
  assert.ok(matchWords('a55', ass));
  assert.ok(matchWords('a s s', ass));
  assert.ok(matchWords('a - s - s', ass));
});
