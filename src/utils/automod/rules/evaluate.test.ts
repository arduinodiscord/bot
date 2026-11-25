import { test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { evaluateMessage, evaluateMemberNames, hitReason, type EvaluateOptions } from './evaluate';
import { __resetDuplicates } from './duplicates';
import { __resetInviteCache, type InviteContext } from './invites';
import { __setPhishingList } from './phishingList';
import { __resetFilters, addFilters } from '../filters';
import { automodRulesConfig } from '../../config';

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

test('masked links with a mismatched domain are spam', async () => {
  assert.equal(await ruleOf('[arduino.cc/download](https://arduino-free.top/x)'), 'spam:maskedLinks');
});

test('foreign invites are spam; home invites, vanity and allowed codes are not', async () => {
  assert.equal(await ruleOf('join discord.gg/foreign1'), 'spam:invites');
  assert.equal(await ruleOf('join discord.gg/arduino'), null);
  assert.equal(await ruleOf('join discord.gg/homeCode'), null);
  assert.equal(await ruleOf('join discord.gg/resolvesHome'), null);
  assert.equal(await ruleOf('join discord.gg/dead'), 'spam:invites');
  assert.equal(await ruleOf('join discord.gg/flaky'), 'spam:invites');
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

test('soft block: a heading-only message', async () => {
  assert.equal(await ruleOf('# PLEASE HELP'), 'softblock');
  assert.equal(await ruleOf('# Servo jitters\nMy servo on pin 9 jitters when...'), null);
});

test('mention threshold and @everyone permission', async () => {
  const many = Array.from({ length: 5 }, (_, i) => `<@11111111111111111${i}>`).join(' ');
  const four = Array.from({ length: 4 }, (_, i) => `<@11111111111111111${i}>`).join(' ');
  assert.equal(await ruleOf(many), 'mentions');
  assert.equal(await ruleOf(four), null);
  assert.equal(await ruleOf('@everyone hi'), 'mentions');
  assert.equal(await ruleOf('@everyone hi', { canMentionEveryone: true }), null);
});

test('caps, emoji and newline thresholds', async () => {
  assert.equal(await ruleOf('THIS IS REALLY LOUD AND ANNOYING TEXT'), 'caps');
  assert.equal(await ruleOf('😀'.repeat(15)), 'emoji');
  assert.equal(await ruleOf('😀'.repeat(14)), null);
  assert.equal(await ruleOf('a' + '\n'.repeat(12) + 'b'), 'newlines');
});

test('edits only run the content filters', async () => {
  assert.equal(await ruleOf('edited in https://dlscord.gift/x', { edited: true }), 'spam:phishing');
  assert.equal(await ruleOf('# heading', { edited: true }), 'softblock');
  assert.equal(await ruleOf('THIS IS REALLY LOUD AND ANNOYING TEXT', { edited: true }), null);
});

test('spam outranks the low-severity rules', async () => {
  assert.equal(await ruleOf('FREE NITRO AT HTTPS://DLSCORD.GIFT/ABC GO GO GO NOW'), 'spam:phishing');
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
