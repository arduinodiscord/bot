import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  countEmoji,
  countMentions,
  isExcessiveCaps,
  isExcessiveNewlines,
  isSoftBlocked,
  mentionsEveryone,
} from './content';

test('mentions are counted uniquely across users and roles', () => {
  const u = (n: number) => `<@${String(n).padStart(18, '1')}>`;
  assert.equal(countMentions(`${u(1)} ${u(1)} <@!${'1'.repeat(17)}2> <@&${'2'.repeat(18)}>`), 3);
  assert.equal(countMentions('`<@111111111111111111>` in code'), 1); // raw count, by design
});

test('@everyone/@here attempts are detected outside code', () => {
  assert.ok(mentionsEveryone('hey @everyone look'));
  assert.ok(mentionsEveryone('@here'));
  assert.ok(!mentionsEveryone('`@everyone` is a ping'));
});

test('caps: shouting trips, code constants and short messages do not', () => {
  assert.ok(isExcessiveCaps('WHY IS NOTHING WORKING ON MY BOARD TODAY', 20, 75));
  assert.ok(!isExcessiveCaps('OK THANKS', 20, 75)); // too short
  assert.ok(!isExcessiveCaps('Why is nothing working on my board today', 20, 75));
  assert.ok(!isExcessiveCaps('pinMode(LED_BUILTIN, OUTPUT); digitalWrite(LED_BUILTIN, HIGH); ESP32 UART2', 20, 75));
  assert.ok(!isExcessiveCaps('```\nDIGITAL WRITE HIGH LOW OUTPUT INPUT PULLUP\n```', 20, 75));
});

test('emoji are counted per grapheme, plus custom emoji', () => {
  assert.equal(countEmoji('hi 😀😀 👨‍👩‍👧 🇩🇪 <:arduino:123456789012345678>'), 5);
  assert.equal(countEmoji('pin 13 # and *'), 0);
});

test('newlines: many blank lines or a long wall trips; code pastes do not', () => {
  assert.ok(isExcessiveNewlines('a' + '\n'.repeat(12) + 'b', 40, 10));
  assert.ok(isExcessiveNewlines(Array.from({ length: 45 }, (_, i) => `line ${i}`).join('\n'), 40, 10));
  assert.ok(!isExcessiveNewlines('a\n\nb\nc', 40, 10));
  const code = Array.from({ length: 45 }, (_, i) => `  digitalWrite(${i}, HIGH);`).join('\n');
  assert.ok(!isExcessiveNewlines(code, 40, 10));
  assert.ok(!isExcessiveNewlines('```\n' + '\n'.repeat(30) + '```', 40, 10));
});

test('soft block matches only a single-line "# " heading, like YAGPDB', () => {
  assert.ok(isSoftBlocked('# HELP ME'));
  assert.ok(!isSoftBlocked('# My LED does not blink\nHere is my code and wiring...'));
  assert.ok(!isSoftBlocked('## smaller heading'));
  assert.ok(!isSoftBlocked('#include <Wire.h>'));
  assert.ok(!isSoftBlocked('-# subtext'));
  assert.ok(!isSoftBlocked('normal message'));
});

test('an unclosed code fence does not hide mentions (Discord still pings them)', () => {
  const u = (n: number) => `<@${String(n).padStart(18, '1')}>`;
  const pings = [1, 2, 3, 4, 5, 6].map(u).join(' ');
  assert.equal(countMentions('```\n' + pings), 6);
  // Raw count by design: no markdown parsing for attackers to exploit.
  assert.equal(countMentions('```\n' + pings + '\n```'), 6);
  assert.equal(countMentions('`` ` ``' + pings), 6);
  assert.equal(mentionsEveryone('```\n@everyone'), true);
});
