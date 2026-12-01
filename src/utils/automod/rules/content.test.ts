import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  countEmoji,
  countMentions,
  isExcessiveCaps,
  isZalgo,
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

test('zalgo: stacked combining marks trip', () => {
  const tower = 'h' + '̀́̂̃̄̅̆';
  assert.ok(isZalgo(`look ${tower}i`));
  const stacked = [...'hello'].map((c) => c + '̖̗̘').join('');
  assert.ok(isZalgo(stacked));
});

test('zalgo: accents, Vietnamese, other scripts, emoji and code never trip', () => {
  for (const text of [
    'Café, naïve, Ångström, façade, jalapeño',
    'Tiếng Việt có nhiều dấu: người, những, được, nghiệp',
    'Tiếng Việt có nhiều dấu: người, những, được, nghiệp'.normalize('NFD'),
    'हिन्दी में क्ष्म्य लिखा है', // Devanagari conjuncts
    'ภาษาไทย น้ำ ที่นี่', // Thai tone marks
    'בְּרֵאשִׁ֖ית בָּרָ֣א', // Hebrew points and cantillation
    '👨‍👩‍👧‍👦 🏳️‍🌈 1️⃣ 2️⃣ 3️⃣ #️⃣',
    'for (int i = 0; i < 10; i++) { Serial.println(i); }',
    's̶t̶r̶i̶k̶e̶ one mark per letter',
  ])
    assert.equal(isZalgo(text), false, text);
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
