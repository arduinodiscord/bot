import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { Message } from 'discord.js';
import { ruleText } from './run';
import { evaluateMessage } from './evaluate';

const message = (content: string, forwarded: string[] = []) =>
  ({
    content,
    messageSnapshots: new Map(forwarded.map((c, i) => [String(i), { content: c }])),
  }) as unknown as Pick<Message, 'content' | 'messageSnapshots'>;

test('forwarded messages are part of the text the rules see', async () => {
  const text = ruleText(message('', ['free nitro https://dlscord.gift/x']));
  assert.equal(text, 'free nitro https://dlscord.gift/x');
  assert.equal((await evaluateMessage(text))?.trigger, 'phishing');
  assert.equal(ruleText(message('look', ['a', 'b'])), 'look\na\nb');
  assert.equal(ruleText(message('plain')), 'plain');
});
