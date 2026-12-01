import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { DecodedError } from './errorDecoder';
import {
  AUTO_FOOTER,
  MAX_DECODER_REPLIES_PER_THREAD,
  ThreadMemo,
  decoderCovers,
  decoderEmbed,
  imageTipsOpen,
  isAskerInHelpThread,
  pendingDecoded,
  recordDecoded,
  tagButtons,
  unrecordDecoded,
  type AskerFacts,
} from './assist';
import { decodeErrors } from './errorDecoder';

const asker: AskerFacts = {
  parentId: 'help',
  ownerId: 'u1',
  authorId: 'u1',
  authorIsBot: false,
  authorTrusted: false,
  privateThread: false,
};
const HELP = ['help'];

test('only the asker in a public help thread, below Trusted, counts', () => {
  assert.equal(isAskerInHelpThread(asker, HELP), true);
  assert.equal(isAskerInHelpThread({ ...asker, authorId: 'u2' }, HELP), false);
  assert.equal(isAskerInHelpThread({ ...asker, authorTrusted: true }, HELP), false);
  assert.equal(isAskerInHelpThread({ ...asker, authorIsBot: true }, HELP), false);
  assert.equal(isAskerInHelpThread({ ...asker, parentId: 'general' }, HELP), false);
  assert.equal(isAskerInHelpThread({ ...asker, privateThread: true }, HELP), false);
  assert.equal(isAskerInHelpThread({ ...asker, ownerId: null }, HELP), false);
});

const AVR = 'avrdude: stk500_getsync() attempt 10 of 10: not in sync: resp=0x00';
const BROWNOUT = 'Brownout detector was triggered';
const NOT_DECLARED = "error: 'led' was not declared in this scope";

test('each error is explained once per thread, with a per-thread reply budget', () => {
  const memo = new ThreadMemo();
  const first = pendingDecoded('t', decodeErrors(AVR), memo);
  assert.deepEqual(first.map((d) => d.id), ['avrdude-sync']);
  recordDecoded('t', first, memo);
  assert.deepEqual(pendingDecoded('t', decodeErrors(AVR), memo), []);
  assert.equal(pendingDecoded('other', decodeErrors(AVR), memo).length, 1);

  const second = pendingDecoded('t', decodeErrors(BROWNOUT), memo);
  recordDecoded('t', second, memo);
  assert.equal(MAX_DECODER_REPLIES_PER_THREAD, 2);
  assert.deepEqual(pendingDecoded('t', decodeErrors(NOT_DECLARED), memo), []);
});

test('informational matches are never auto-posted', () => {
  assert.deepEqual(pendingDecoded('t', decodeErrors('rst:0xc (SW_CPU_RESET),boot:0x13'), new ThreadMemo()), []);
});

test('image tips: once per thread and only in the first few asker messages', () => {
  const memo = new ThreadMemo();
  for (let i = 0; i < 3; i++) memo.bump('t', 'askerMessages');
  assert.equal(imageTipsOpen('t', memo), true);
  memo.bump('t', 'askerMessages');
  assert.equal(imageTipsOpen('t', memo), false);
  memo.bump('u', 'imageTips');
  assert.equal(imageTipsOpen('u', memo), false);
});

test('ThreadMemo forgets the oldest threads past its bound', () => {
  const memo = new ThreadMemo(2);
  memo.bump('a', 'x');
  memo.bump('b', 'x');
  memo.bump('c', 'x');
  assert.equal(memo.has('a', 'x'), false);
  assert.equal(memo.has('c', 'x'), true);
});

test('decoderCovers silences tag suggestions only for the asker with a decodable error', () => {
  assert.equal(decoderCovers(AVR, true), true);
  assert.equal(decoderCovers(AVR, false), false);
  assert.equal(decoderCovers('my servo is not in sync', true), false);
});

test('embeds and buttons', () => {
  const [d] = decodeErrors(AVR);
  const auto = decoderEmbed(d, true).toJSON();
  assert.equal(auto.footer?.text, AUTO_FOOTER);
  assert.equal(auto.fields?.[0].name, 'Try');
  assert.equal(decoderEmbed(d, false).toJSON().footer, undefined);
  const buttons = tagButtons([...decodeErrors(AVR), ...decodeErrors(AVR), ...decodeErrors(BROWNOUT)]);
  assert.deepEqual(
    buttons.map((b) => (b.toJSON() as { custom_id: string }).custom_id),
    ['tag:avrdude', 'tag:power']
  );
  assert.deepEqual(tagButtons(decodeErrors(NOT_DECLARED)), []);
});

test('a claim blocks a second reply until released', () => {
  const m = new ThreadMemo();
  const err = [{ id: 'avrdude', auto: true } as DecodedError];
  assert.equal(pendingDecoded('t', err, m).length, 1);
  recordDecoded('t', err, m); // claimed before the slow work
  assert.equal(pendingDecoded('t', err, m).length, 0, 'a concurrent message sees it claimed');
  unrecordDecoded('t', err, m); // the reply failed
  assert.equal(pendingDecoded('t', err, m).length, 1, 'released for the next message');
  m.bump('t', 'imageTips');
  m.drop('t', 'imageTips');
  m.drop('t', 'imageTips'); // never goes below zero
  assert.equal(m.count('t', 'imageTips'), 0);
});
