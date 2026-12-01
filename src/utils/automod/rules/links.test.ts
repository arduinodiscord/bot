import { test } from 'node:test';
import { domainToASCII } from 'node:url';
import assert from 'node:assert/strict';
import {
  canonicalDomainEntry,
  domainMatches,
  extractHosts,
  extractInvites,
  findMaskedLinkMismatch,
  hostOfUrl,
  lookalikeReason,
} from './links';

test('hosts come from URLs, markdown link targets and bare domains', () => {
  const hosts = extractHosts('see https://Example.com/a, [click](https://evil.ru/x) and steam-gift.xyz/claim');
  assert.ok(hosts.includes('example.com'));
  assert.ok(hosts.includes('evil.ru'));
  assert.ok(hosts.includes('steam-gift.xyz'));
});

test('code and file names are not read as hosts', () => {
  assert.deepEqual(extractHosts('I use discord.py and discord.js with Serial.print in main.cpp and config.h'), []);
});

test('userinfo tricks resolve to the real host', () => {
  assert.equal(hostOfUrl('https://discord.com@evil.ru/login'), 'evil.ru');
});

test('defanged domains are still extracted', () => {
  assert.ok(extractHosts('go to evil[.]ru now').includes('evil.ru'));
  assert.ok(extractHosts('go to evil(dot)ru now').includes('evil.ru'));
});

test('unicode hosts are converted to punycode', () => {
  const hosts = extractHosts('https://dіscord.com/gift'); // Cyrillic і
  assert.equal(hosts.length, 1);
  assert.ok(hosts[0].startsWith('xn--'));
});

test('domain matching includes subdomains only', () => {
  assert.ok(domainMatches('evil.ru', 'evil.ru'));
  assert.ok(domainMatches('a.b.evil.ru', 'evil.ru'));
  assert.ok(!domainMatches('notevil.ru', 'evil.ru'));
});

test('staff domain entries are normalised', () => {
  assert.equal(canonicalDomainEntry('https://Evil.RU/path?x'), 'evil.ru');
  assert.equal(canonicalDomainEntry('*.evil.ru'), 'evil.ru');
  assert.equal(canonicalDomainEntry('www.evil.ru'), 'evil.ru');
  assert.equal(canonicalDomainEntry('evil[.]ru'), 'evil.ru');
  assert.equal(canonicalDomainEntry('not a domain'), null);
});

test('Discord/Steam lookalikes are flagged', () => {
  for (const host of [
    'dlscord.com',
    'discrod.gift',
    'disc0rd.gg',
    'discord-nitro.com',
    'discordgift.ru',
    'free-nitro.xyz',
    'steamcomunity.com',
    'stearncommunity.com', // rn -> m
    'steamcommunity-trade.ru',
    'discord.com.ru',
    'steamcommunity.com-login.xyz',
    'discord.ru',
    'discord-app.com',
    domainToASCII('dіscord.com'), // Cyrillic і, as punycode
  ])
    assert.ok(lookalikeReason(host), host);
});

test('official and unrelated domains are not flagged', () => {
  for (const host of [
    'discord.com',
    'cdn.discordapp.com',
    'discord.gg',
    'discord.gift',
    'ptb.discord.com',
    'steamcommunity.com',
    'store.steampowered.com',
    'discord.js.org',
    'discordjs.guide',
    'discordpy.readthedocs.io',
    'disboard.org',
    'arduino.cc',
    'github.com',
    'serial.print',
  ])
    assert.equal(lookalikeReason(host), null, host);
});

test('invite links are found in plain, obfuscated and shortener forms', () => {
  const codes = (text: string) => extractInvites(text).map((i) => `${i.kind}:${i.code}`);
  assert.deepEqual(codes('join discord.gg/AbC123'), ['invite:AbC123']);
  assert.deepEqual(codes('https://discord.com/invite/xyz'), ['invite:xyz']);
  assert.deepEqual(codes('discordapp.com/invite/xyz'), ['invite:xyz']);
  assert.deepEqual(codes('https://canary.discord.com/invite/xyz'), ['invite:xyz']);
  assert.deepEqual(codes('ptb.discord.com/invite/xyz'), ['invite:xyz']);
  assert.deepEqual(codes('discord . gg / AbC'), ['invite:AbC']);
  assert.deepEqual(codes('discord(dot)gg/AbC'), ['invite:AbC']);
  assert.deepEqual(codes('discord[.]gg/AbC'), ['invite:AbC']);
  assert.deepEqual(codes('discord dot gg/AbC'), ['invite:AbC']);
  assert.deepEqual(codes('disc​ord.gg/AbC'), ['invite:AbC']);
  assert.deepEqual(codes('ｄｉｓｃｏｒｄ.gg/AbC'), ['invite:AbC']);
  assert.deepEqual(codes('dsc.gg/myserver'), ['shortener:myserver']);
  assert.deepEqual(codes('discord.me/myserver'), ['shortener:myserver']);
  assert.deepEqual(codes('invite.gg/myserver'), ['shortener:myserver']);
  assert.equal(codes('the discord.com/channels/1/2/3 link').length, 0);
  assert.equal(codes('I use discord a lot').length, 0);
});

test('discord.com/servers links carry the guild id', () => {
  const [ref] = extractInvites('https://discord.com/servers/arduino-420594746990526466');
  assert.equal(ref.kind, 'server');
  assert.equal(ref.guildId, '420594746990526466');
});

test('masked links: flagged only when the text shows a different domain', () => {
  assert.deepEqual(findMaskedLinkMismatch('[steamcommunity.com/gift](https://steamcornmunity.ru/x)'), {
    shown: 'steamcommunity.com',
    target: 'steamcornmunity.ru',
  });
  assert.ok(findMaskedLinkMismatch('[https://discord.com/gift](<https://evil.ru>)'));
  // Same site, subdomain, or plain words: fine.
  assert.equal(findMaskedLinkMismatch('[arduino.cc](https://docs.arduino.cc/learn)'), null);
  assert.equal(findMaskedLinkMismatch('[github.com/foo](https://github.com/foo)'), null);
  assert.equal(findMaskedLinkMismatch('[the docs](https://evil.ru)'), null);
  // File names are not domains.
  assert.equal(findMaskedLinkMismatch('[config.py](https://github.com/x/config.py)'), null);
  assert.equal(findMaskedLinkMismatch('[Serial.print](https://docs.arduino.cc/x)'), null);
  // Lookalike characters in the text are folded before comparing.
  assert.equal(findMaskedLinkMismatch('[dіscord.com](https://discord.com/x)'), null);
});

test('links wrapped in markdown emphasis, strike or spoilers are extracted', () => {
  for (const text of [
    '_https://dlscord.com/gift_',
    '__https://dlscord.com__',
    '*https://dlscord.com*',
    '**https://dlscord.com/x**',
    '~~https://dlscord.com~~',
    '||https://dlscord.com||',
    '***__https://dlscord.com__***',
    '_dlscord.com_',
    'x_https://dlscord.com',
    '(_https://dlscord.com_)',
  ])
    assert.deepEqual(extractHosts(text), ['dlscord.com'], text);
  // Underscores inside a path or identifier don't split it.
  assert.deepEqual(extractHosts('https://github.com/foo/my_evil.ru_notes'), ['github.com']);
});

test('invites wrapped in markdown keep the right code', () => {
  const codes = (text: string) => extractInvites(text).map((i) => i.code);
  assert.deepEqual(codes('_discord.gg/arduino_'), ['arduino']);
  assert.deepEqual(codes('||discord.gg/AbC||'), ['AbC']);
  assert.deepEqual(codes('**https://discord.gg/AbC**'), ['AbC']);
});

test('markers inside a URL are not split: userinfo still points at the real host', () => {
  assert.deepEqual(extractHosts('https://discord.com_@evil.ru'), ['evil.ru']);
  assert.deepEqual(extractHosts('https://*@evil.ru'), ['evil.ru']);
  assert.deepEqual(extractHosts('_https://discord.com_@evil.ru_'), ['evil.ru']);
  assert.deepEqual(extractHosts('__https://x.ru__'), ['x.ru']);
  assert.deepEqual(extractHosts('||https://evil.ru||'), ['evil.ru']);
  assert.deepEqual(extractHosts('~~https://evil.ru~~'), ['evil.ru']);
});
