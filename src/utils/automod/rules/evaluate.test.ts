import { spamDm } from './enforce';
import { test, beforeEach } from 'node:test';
import { domainToASCII } from 'node:url';
import assert from 'node:assert/strict';
import { evaluateMessage, evaluateMemberNames, hitReason, type EvaluateOptions } from './evaluate';
import { __resetDuplicates } from './duplicates';
import { __resetInviteCache, type InviteContext } from './invites';
import { __setPhishingList } from './phishingList';
import { __resetFilters, addFilters } from '../filters';
import { automodRulesConfig } from '../../config';
import { resetSettingsForTests, setSettingsForTests } from '../../settings/store';

const HOME = '420594746990526466';
let resolveCalls = 0;
const inviteContext = (): InviteContext => ({
  homeGuildId: HOME,
  vanityCode: 'arduino',
  isHomeCode: (code) => code === 'homeCode',
  resolve: async (code) => {
    resolveCalls++;
    if (code === 'resolvesHome') return HOME;
    if (code === 'flaky') throw new Error('network');
    if (code === 'dead') return null;
    return '999999999999999999';
  },
});

const opts = (extra: Partial<EvaluateOptions> = {}): EvaluateOptions => ({ inviteContext, ...extra });
const ruleOf = async (text: string, extra: Partial<EvaluateOptions> = {}) => {
  const hit = await evaluateMessage(text, opts(extra));
  return hit ? `${hit.rule}${hit.trigger ? `:${hit.trigger}` : ''}` : null;
};

beforeEach(() => {
  __resetDuplicates();
  __resetInviteCache();
  __resetFilters();
  __setPhishingList([]);
  resolveCalls = 0;
  resetSettingsForTests();
});

test('clean messages pass', async () => {
  assert.equal(await ruleOf('How do I wire an LED to pin 13? See https://docs.arduino.cc/'), null);
});

test('lookalike phishing domains are spam', async () => {
  assert.equal(await ruleOf('free nitro https://dlscord.gift/abc'), 'spam:phishing');
});

test('the downloaded phishing list is matched, subdomains included', async () => {
  __setPhishingList(['scam-site.example']);
  assert.equal(await ruleOf('go to https://login.scam-site.example/x'), 'spam:phishing');
});

test('staff-denylisted websites are spam', async () => {
  await addFilters('domain', ['grabify.link'], 'mod');
  assert.equal(await ruleOf('look https://www.grabify.link/abc'), 'spam:denylist');
});

test('masked links: bait gets the full Spam treatment, ordinary mismatches only alert', async () => {
  const hit = async (text: string) => evaluateMessage(text, opts());
  // Shows Discord, opens something else: bait.
  const bait = await hit('[discord.com/gift](https://free-gifts.example/x)');
  assert.equal(bait?.trigger, 'maskedLinks');
  assert.ok(!bait?.alertOnly);
  // Two ordinary sites: alert only.
  const plain = await hit('[arduino.cc/download](https://arduino-mirror.example/x)');
  assert.equal(plain?.trigger, 'maskedLinks');
  assert.equal(plain?.alertOnly, true);
  // Same owner: nothing.
  assert.equal(await ruleOf('[youtube.com/watch](https://youtu.be/abc)'), null);
});

test('masked links: one bait link anywhere keeps the full treatment', async () => {
  setSettingsForTests({ 'automod.rules.spam.triggers.phishing': false });
  const hit = await evaluateMessage(
    '[youtube.com](https://example.org) and [steamcommunity.com](https://steamcornmunity.ru)',
    opts()
  );
  assert.equal(hit?.trigger, 'maskedLinks');
  assert.ok(!hit?.alertOnly);
  assert.match(hit!.detail, /steamcornmunity/);
});

test('masked links: an IDN dressed as the shown site is bait', async () => {
  const idn = domainToASCII('аmazon.com'); // Cyrillic а
  const hit = await evaluateMessage(`[amazon.com](https://${idn}/deal)`, opts());
  assert.equal(hit?.trigger, 'maskedLinks');
  assert.ok(!hit?.alertOnly);
});

test('a lookalike target is caught as phishing before the masked check', async () => {
  assert.equal(await ruleOf('[arduino.cc](https://dlscord.gift/x)'), 'spam:phishing');
});

test('protected domains never match the phishing list', async () => {
  __setPhishingList(['arduino.cc']);
  assert.equal(await ruleOf('see https://docs.arduino.cc/x'), null);
});

test('foreign invites are spam; home invites, vanity and allowed codes are not', async () => {
  assert.equal(await ruleOf('join discord.gg/foreign1'), 'spam:invites');
  assert.equal(await ruleOf('join discord.gg/arduino'), null);
  assert.equal(await ruleOf('join discord.gg/homeCode'), null);
  assert.equal(await ruleOf('join discord.gg/resolvesHome'), null);
  assert.equal(await ruleOf('join discord.gg/dead'), 'spam:invites');
  // A transient lookup failure only alerts.
  const flaky = await evaluateMessage('join discord.gg/flaky', opts());
  assert.equal(flaky?.trigger, 'invites');
  assert.equal(flaky?.alertOnly, true);
  // ...but a confirmed foreign invite in the same message wins.
  const both = await evaluateMessage('discord.gg/flaky discord.gg/foreign2', opts());
  assert.ok(!both?.alertOnly);
  assert.match(both!.detail, /foreign2/);
  await addFilters('invite-allow', ['https://discord.gg/partner'], 'mod');
  assert.equal(await ruleOf('join discord.gg/partner'), null);
  assert.equal(await ruleOf('dsc.gg/whatever'), 'spam:invites');
  assert.equal(await ruleOf(`https://discord.com/servers/arduino-${HOME}`), null);
});

test('invite resolution is cached', async () => {
  await ruleOf('discord.gg/foreign1');
  await ruleOf('discord.gg/foreign1');
  assert.equal(resolveCalls, 1);
});

test('four identical messages in one channel within 30s are spam, deleting every copy', async () => {
  const dup = (id: string, channelId = 'c1', now = 1_000) => ({ userId: 'u1', channelId, messageId: id, now });
  assert.equal(await ruleOf('buy my stuff', { duplicate: dup('m1') }), null);
  assert.equal(await ruleOf('BUY MY STUFF', { duplicate: dup('m2') }), null);
  // Other channels never count (that's the crosspost detector's job).
  assert.equal(await ruleOf('buy my stuff', { duplicate: dup('x1', 'c2') }), null);
  assert.equal(await ruleOf('buy mу stuff', { duplicate: dup('m3') }), null); // Cyrillic у
  const hit = await evaluateMessage('buy my stuff', opts({ duplicate: dup('m4') }));
  assert.equal(hit?.trigger, 'duplicates');
  assert.deepEqual(hit?.extraMessageIds, ['m1', 'm2', 'm3']);
});

test('duplicates outside the window do not count', async () => {
  const w = automodRulesConfig.duplicateWindowMs;
  for (let i = 0; i < 3; i++)
    assert.equal(await ruleOf('same', { duplicate: { userId: 'u', channelId: 'c', messageId: `a${i}`, now: i * w } }), null);
});

test('banned words (empty by default) apply once listed', async () => {
  assert.equal(await ruleOf('you are a muppet'), null);
  await addFilters('word', ['muppet'], 'mod');
  assert.equal(await ruleOf('you are a mupp3t'), 'words');
});

test('banned words ignore code blocks and inline code', async () => {
  await addFilters('word', ['muppet', 'ass'], 'mod');
  assert.equal(await ruleOf('```cpp\nint muppet = 5;\n```'), null);
  assert.equal(await ruleOf('my variable `muppet` is wrong'), null);
  assert.equal(await ruleOf('int a = 5; s = 5; s = 6;'), null);
  assert.equal(await ruleOf('```\ncode\n``` you muppet'), 'words');
});

test('headings, long pastes and blank lines are never acted on', async () => {
  assert.equal(await ruleOf('# PLEASE HELP'), null);
  const paste = Array.from({ length: 60 }, (_, i) => `line ${i} of my error log`).join('\n');
  assert.equal(await ruleOf(paste), null);
  assert.equal(await ruleOf('a' + '\n'.repeat(20) + 'b'), null);
});

test('mention threshold', async () => {
  const many = Array.from({ length: 5 }, (_, i) => `<@11111111111111111${i}>`).join(' ');
  const four = Array.from({ length: 4 }, (_, i) => `<@11111111111111111${i}>`).join(' ');
  assert.equal(await ruleOf(many), 'mentions');
  assert.equal(await ruleOf(four), null);
});

test('@everyone without permission counts only with a link by default', async () => {
  assert.equal(await ruleOf('@everyone can someone help with my servo?'), null);
  assert.equal(await ruleOf('@everyone free stuff https://example.com/x'), 'mentions');
  assert.equal(await ruleOf('@here join discord.gg/arduino'), 'mentions');
  assert.equal(await ruleOf('@everyone https://example.com/x', { canMentionEveryone: true }), null);
});

test('zalgo is on by default; caps and emoji are opt-in', async () => {
  assert.equal(await ruleOf('h\u0300\u0301\u0302\u0303\u0304\u0305\u0306ello'), 'zalgo');
  assert.equal(await ruleOf('THIS IS REALLY LOUD AND ANNOYING TEXT'), null);
  assert.equal(await ruleOf('😀'.repeat(30)), null);
});

test('caps and emoji apply once enabled', async () => {
  setSettingsForTests({ 'automod.rules.caps.enabled': true, 'automod.rules.emoji.enabled': true });
  assert.equal(await ruleOf('THIS IS REALLY LOUD AND ANNOYING TEXT'), 'caps');
  assert.equal(await ruleOf('😀'.repeat(15)), 'emoji');
  assert.equal(await ruleOf('😀'.repeat(14)), null);
});

test('@everyone sub-trigger modes', async () => {
  setSettingsForTests({ 'automod.rules.mentions.everyone': 'always' });
  assert.equal(await ruleOf('@everyone hi'), 'mentions');
  setSettingsForTests({ 'automod.rules.mentions.everyone': 'off' });
  assert.equal(await ruleOf('@everyone https://example.com/x'), null);
});

test('edits only run the content filters', async () => {
  assert.equal(await ruleOf('edited in https://dlscord.gift/x', { edited: true }), 'spam:phishing');
  assert.equal(await ruleOf('h\u0300\u0301\u0302\u0303\u0304\u0305\u0306ello', { edited: true }), 'zalgo');
  const many = Array.from({ length: 6 }, (_, i) => `<@11111111111111111${i}>`).join(' ');
  assert.equal(await ruleOf(many, { edited: true }), null);
});

test('spam outranks the low-severity rules', async () => {
  assert.equal(await ruleOf('@everyone FREE NITRO AT HTTPS://DLSCORD.GIFT/ABC'), 'spam:phishing');
});

test('Discord AutoMod hits are not a Spam trigger by default', () => {
  assert.equal(automodRulesConfig.spamTriggers.native, false);
});

test('invite in a joining member name', async () => {
  assert.equal((await evaluateMemberNames(['bob', 'discord.gg/foreign1'], inviteContext))?.trigger, 'joinName');
  assert.equal(await evaluateMemberNames(['bob', null, 'discord.gg/arduino'], inviteContext), null);
});

test('stored reasons never contain message text', async () => {
  const hit = await evaluateMessage('secret words https://dlscord.gift/x', opts());
  assert.equal(hitReason(hit!), 'automod: spam (scam/phishing link)');
  assert.ok(!hitReason(hit!).includes('secret'));
});

test('the spam DM says what actually happened', () => {
  assert.match(spamDm({ inName: false, timedOutMs: 3 * 3_600_000, kicking: false, violationRecorded: true }), /timed out for 3h.*violation was recorded/);
  // No timeout applied (already timed out, failed, or not in the rule's actions): don't claim one.
  const noTimeout = spamDm({ inName: false, kicking: false, violationRecorded: false });
  assert.doesNotMatch(noTimeout, /timed out|violation/);
  assert.match(noTimeout, /removed/);
  assert.match(spamDm({ inName: true, kicking: true, violationRecorded: true }), /being removed.*Remove the invite from your name/);
});
