import { test } from 'node:test';
import assert from 'node:assert/strict';
import { domainEntryRefusal, isProtectedHost, registrableDomain, sameSite } from './domains';
import { domainToASCII } from 'node:url';
import { findMaskedLinkMismatch } from './links';

const SAME_OWNER: Array<[string, string]> = [
  ['youtube.com', 'youtu.be'],
  ['m.youtube.com', 'youtu.be'],
  ['music.youtube.com', 'www.youtube.com'],
  ['github.com', 'raw.githubusercontent.com'],
  ['github.com', 'gist.github.com'],
  ['github.com', 'objects.githubusercontent.com'],
  ['amazon.com', 'amzn.to'],
  ['amazon.de', 'amzn.eu'],
  ['amazon.co.uk', 'a.co'],
  ['amazon.com.au', 'amazon.com'],
  ['aliexpress.com', 'aliexpress.us'],
  ['aliexpress.com', 'a.aliexpress.com'],
  ['aliexpress.com', 's.click.aliexpress.com'],
  ['aliexpress.com', 'aliexpress.ru'],
  ['arduino.cc', 'docs.arduino.cc'],
  ['forum.arduino.cc', 'store.arduino.cc'],
  ['espressif.com', 'esp32.com'],
  ['espressif.com', 'docs.espressif.com'],
  ['x.com', 'twitter.com'],
  ['twitter.com', 't.co'],
  ['google.com', 'forms.gle'],
  ['docs.google.com', 'drive.google.com'],
  ['google.com', 'goo.gl'],
  ['discord.com', 'discord.gg'],
  ['discord.com', 'discordapp.com'],
  ['cdn.discordapp.com', 'media.discordapp.net'],
  ['reddit.com', 'redd.it'],
  ['en.wikipedia.org', 'de.wikipedia.org'],
  ['en.wikipedia.org', 'upload.wikimedia.org'],
  ['adafruit.com', 'adafru.it'],
  ['learn.adafruit.com', 'io.adafruit.com'],
];

for (const [a, b] of SAME_OWNER)
  test(`same owner: ${a} and ${b}`, () => {
    assert.ok(sameSite(a, b));
    assert.ok(sameSite(b, a));
    assert.equal(findMaskedLinkMismatch(`[${a}](https://${b}/x)`), null);
  });

test('different owners are still mismatches', () => {
  for (const [a, b] of [
    ['github.com', 'alice.github.io'],
    ['alice.github.io', 'mallory.github.io'],
    ['youtube.com', 'evil.ru'],
    ['amazon.com', 'amazon-deals.top'],
    ['arduino.cc', 'arduino-free.top'],
  ]) {
    assert.ok(!sameSite(a, b), `${a} ${b}`);
    assert.ok(findMaskedLinkMismatch(`[${a}](https://${b}/x)`), `${a} ${b}`);
  }
});

test('shared hosting: each subdomain is its own site', () => {
  assert.equal(registrableDomain('alice.github.io'), 'alice.github.io');
  assert.equal(registrableDomain('docs.alice.github.io'), 'alice.github.io');
  assert.equal(registrableDomain('a.b.example.co.uk'), 'example.co.uk');
  assert.equal(registrableDomain('docs.arduino.cc'), 'arduino.cc');
});

test('protected official domains and their subdomains', () => {
  for (const host of ['arduino.cc', 'docs.arduino.cc', 'github.com', 'raw.githubusercontent.com', 'discord.media', 'wokwi.com', 'en.wikipedia.org'])
    assert.ok(isProtectedHost(host), host);
  for (const host of ['arduino-free.top', 'alice.github.io', 'notgithub.com']) assert.ok(!isProtectedHost(host), host);
});

test('denylist refusals: protected domains, public suffixes, whole shared hosting', () => {
  assert.match(domainEntryRefusal('arduino.cc')!, /official/);
  assert.match(domainEntryRefusal('forum.arduino.cc')!, /official/);
  assert.match(domainEntryRefusal('youtu.be')!, /official/);
  assert.match(domainEntryRefusal('co.uk')!, /public suffix/);
  assert.match(domainEntryRefusal('com.au')!, /public suffix/);
  assert.match(domainEntryRefusal('github.io')!, /shared hosting/);
  assert.equal(domainEntryRefusal('mallory.github.io'), null);
  assert.equal(domainEntryRefusal('grabify.link'), null);
});

test('generic TLDs and IDN lookalikes are not the same owner', () => {
  for (const host of ['amazon.xyz', 'amazon.bid', 'amazon.tk', 'amazon.top']) {
    assert.ok(!sameSite('amazon.com', host), host);
    assert.ok(findMaskedLinkMismatch(`[amazon.com](https://${host}/x)`), host);
  }
  assert.ok(!sameSite('google.com', 'google.top'));
  const idn = domainToASCII('аmazon.com'); // Cyrillic а
  const hit = findMaskedLinkMismatch(`[amazon.com](https://${idn}/deal)`);
  assert.ok(hit?.idnLookalike, 'a punycode target is never folded into a match');
  // The same IDN shown in the text is not a mismatch.
  assert.equal(findMaskedLinkMismatch(`[${idn}](https://${idn}/x)`), null);
});
