import { domainToASCII, domainToUnicode } from 'node:url';
import { registrableDomain, sameSite } from './domains';
import { foldConfusables, stripInvisible } from './normalize';

/**
 * Link, domain and invite extraction for the automod text rules. Pure and
 * synchronous: nothing here touches the network. Every check runs locally, so
 * no message URL is ever sent to a third party.
 */

/** Undo the common "[.]" / "(dot)" defanging so obfuscated links are still seen. */
export function deobfuscate(text: string): string {
  return stripInvisible(text)
    .normalize('NFKC')
    .replace(/\s*(?:\[\s*(?:\.|dot)\s*\]|\(\s*(?:\.|dot)\s*\)|\{\s*(?:\.|dot)\s*\})\s*/gi, '.');
}

/** Canonical ASCII (punycode) host, or null when it isn't a valid domain name. */
export function canonicalHost(raw: string): string | null {
  const trimmed = raw.trim().toLowerCase().replace(/\.+$/, '');
  if (!trimmed || !trimmed.includes('.')) return null;
  const ascii = domainToASCII(trimmed);
  if (!ascii || !/^[a-z0-9.-]+$/.test(ascii)) return null;
  // The last label must look like a TLD (letters, or punycode).
  const tld = ascii.slice(ascii.lastIndexOf('.') + 1);
  if (!/^(?:[a-z]{2,63}|xn--[a-z0-9-]+)$/.test(tld)) return null;
  return ascii;
}

/**
 * Normalise a staff-entered domain ("https://Evil.example/path", "*.evil.ru",
 * "evil[.]ru") to its ASCII host, or null if it isn't a domain.
 */
export function canonicalDomainEntry(entry: string): string | null {
  let value = deobfuscate(entry).trim().toLowerCase();
  value = value.replace(/^[a-z][a-z0-9+.-]*:\/\//, '').replace(/^\*\./, '').replace(/^www\./, '');
  value = value.split(/[/?#:\s]/)[0] ?? '';
  value = value.replace(/^.*@/, '');
  return canonicalHost(value);
}

/**
 * Markdown emphasis, strike and spoiler markers (`_`, `*`, `~`, `|`) at the
 * outer edges of a whitespace-separated token: "_x.ru_", "__x.ru__",
 * "||discord.gg/x||". Discord renders the link inside them. Markers inside a
 * token are never touched: "https://discord.com_@evil.ru" opens evil.ru, and
 * splitting it would hide that.
 */
const LEADING_MARKERS = /(^|[\s([])[*_~|]+/g;
const TRAILING_MARKERS = /[*_~|]+(?=$|[\s)\].,;:!?])/g;

/** Deobfuscated text with markdown markers at token edges blanked out (for bare domains and invites). */
const edgeStripped = (clean: string): string =>
  clean.replace(LEADING_MARKERS, '$1 ').replace(TRAILING_MARKERS, ' ');

const URL_RE = /(?<![a-z0-9])https?:\/\/[^\s<>"'`]+/gi;
const BARE_DOMAIN_RE = /(?<![\p{L}\p{N}_@.-])((?:[\p{L}\p{N}](?:[\p{L}\p{N}-]{0,61}[\p{L}\p{N}])?\.)+[\p{L}][\p{L}\p{N}-]{1,62})(?![\p{L}\p{N}_-])/gu;

/** Host of a URL-ish string, honouring userinfo ("https://discord.com@evil.ru" is evil.ru). */
export function hostOfUrl(url: string): string | null {
  const cleaned = url.replace(/[)\].,;:!?'"*_~|]+$/, '');
  try {
    const withScheme = /^[a-z][a-z0-9+.-]*:\/\//i.test(cleaned) ? cleaned : `https://${cleaned}`;
    return canonicalHost(new URL(withScheme).hostname);
  } catch {
    return null;
  }
}

/** TLDs that make link text read as a website (file extensions like .py/.ino/.cpp/.h stay out). */
const TEXT_TLDS = new Set(
  (
    'com net org gg io co me ru su cn tk ml ga cf gq xyz info biz app dev site online store shop top club ' +
    'live link click gift gifts fun icu vip pro win bid lol cc to ly us uk de fr nl eu tv ws in ua kz pw gd gl ink ' +
    'today world space website tech host cloud page help support community cam rest buzz monster sbs cfd'
  ).split(' ')
);

/**
 * Every host mentioned in the text: scheme URLs (including the targets of
 * markdown links) and bare domains ("evil.ru/free"), after deobfuscation.
 * A bare domain (no scheme) only counts with a website-like TLD or a path
 * ("evil.ru", "x.top/claim"), so code and file names ("discord.py",
 * "discord.js", "Serial.print", "config.h") are never read as hosts.
 */
export function extractHosts(text: string): string[] {
  const deobfuscated = deobfuscate(text);
  const hosts = new Set<string>();
  // Whole URL tokens: the lookbehind lets "_https://" match, and hostOfUrl
  // trims trailing markers, so nothing inside the URL (userinfo) is split.
  for (const match of deobfuscated.matchAll(URL_RE)) {
    const host = hostOfUrl(match[0]);
    if (host) hosts.add(host);
  }
  const clean = edgeStripped(deobfuscated);
  for (const match of clean.matchAll(BARE_DOMAIN_RE)) {
    const host = canonicalHost(match[1]);
    if (!host) continue;
    const tld = host.slice(host.lastIndexOf('.') + 1);
    const after = clean.slice(match.index + match[0].length);
    if (TEXT_TLDS.has(tld) || tld.startsWith('xn--') || after.startsWith('/')) hosts.add(host);
  }
  return [...hosts];
}

/** Whether `host` is `domain` or one of its subdomains. */
export const domainMatches = (host: string, domain: string): boolean =>
  host === domain || host.endsWith(`.${domain}`);

/** `host` and each parent domain ("a.b.evil.ru" -> a.b.evil.ru, b.evil.ru, evil.ru). */
export function hostSuffixes(host: string): string[] {
  const labels = host.split('.');
  const out: string[] = [];
  for (let i = 0; i < labels.length - 1; i++) out.push(labels.slice(i).join('.'));
  return out;
}

/** Whether the host, or any parent domain, is in the set. */
export const hostInSet = (host: string, set: ReadonlySet<string>): boolean =>
  hostSuffixes(host).some((h) => set.has(h));

// --- Lookalike (phishing) detection ---------------------------------------

/** Real Discord and Steam domains (and subdomains): never lookalikes. */
const OFFICIAL_DOMAINS = [
  'discord.com', 'discord.gg', 'discordapp.com', 'discordapp.net', 'discord.gift', 'discord.media',
  'discord.new', 'discord.co', 'discord.dev', 'discord.design', 'discord.store', 'discord.tools',
  'discordstatus.com', 'dis.gd', 'discordmerch.com', 'discord.js.org', 'discordjs.guide',
  'steampowered.com', 'steamcommunity.com', 'steamstatic.com', 'steamgames.com', 'steamusercontent.com',
  'steamcontent.com', 'steamserver.net', 'steam-chat.com', 'steamdeck.com', 'valvesoftware.com',
  's.team', 'steamdb.info', 'steamgifts.com',
  // Third-party invite shorteners: the invite rule decides about these, not the phishing check.
  'discord.me', 'discord.io', 'discord.li', 'discord.plus', 'discord.link',
];
/** Domains whose lookalikes are worth catching (official domains followed by more labels). */
const SPOOFED_PREFIXES = [
  'discord.com', 'discord.gg', 'discordapp.com', 'discord.gift', 'steamcommunity.com', 'steampowered.com',
];

/** Brand labels and the edit distance at which a different label is a typo-squat of them. */
const BRANDS: Array<{ name: string; tolerance: number }> = [
  { name: 'discord', tolerance: 1 },
  { name: 'discordapp', tolerance: 1 },
  { name: 'steamcommunity', tolerance: 2 },
  { name: 'steampowered', tolerance: 2 },
];
const BAIT = '(?:nitro|gifts?|promo|drops?|airdrop|giveaways?|free|claim|reward|bonus|events?|trade|login|verify|auth)';
const BAIT_COMBO = new RegExp(`^(?:discord|discordapp|steam|steamcommunity)${BAIT}|^${BAIT}(?:discord|steam)|nitro(?:gift|free)|freenitro`);

/** Visual skeleton of a domain label: lookalike letters, digits and "rn"/"vv" folded. */
function skeleton(label: string): string {
  const LEET: Record<string, string> = { '0': 'o', '1': 'i', '3': 'e', '4': 'a', '5': 's', '7': 't', l: 'i' };
  let out = '';
  for (const ch of foldConfusables(label)) out += LEET[ch] ?? ch;
  return out.replace(/rn/g, 'm').replace(/vv/g, 'w').replace(/-/g, '');
}

/** Edit distance counting a swap of neighbours as one edit (optimal string alignment), capped past `max`. */
export function editDistance(a: string, b: string, max = 3): number {
  if (Math.abs(a.length - b.length) > max) return max + 1;
  const rows: number[][] = [Array.from({ length: b.length + 1 }, (_, j) => j)];
  for (let i = 1; i <= a.length; i++) {
    const row = [i];
    let best = i;
    for (let j = 1; j <= b.length; j++) {
      let d = Math.min(rows[i - 1][j] + 1, row[j - 1] + 1, rows[i - 1][j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) d = Math.min(d, rows[i - 2][j - 2] + 1);
      row[j] = d;
      best = Math.min(best, d);
    }
    if (best > max) return max + 1;
    rows.push(row);
  }
  return rows[a.length][b.length];
}

export const isOfficialHost = (host: string): boolean => OFFICIAL_DOMAINS.some((d) => domainMatches(host, d));

/**
 * Why a host looks like a Discord/Steam phishing domain, or null. Catches
 * typo-squats (dlscord, steamcomunity), script lookalikes (dіscord.com in
 * Cyrillic), the brand on a foreign domain (discord.ru), brand + bait word
 * (discord-nitro, steamgift, free-nitro) and spoofed prefixes
 * (discord.com.ru, steamcommunity.com-login.xyz).
 */
export function lookalikeReason(host: string): string | null {
  if (isOfficialHost(host)) return null;

  for (const prefix of SPOOFED_PREFIXES)
    if (host.startsWith(`${prefix}.`) || host.startsWith(`${prefix}-`) || host.includes(`.${prefix}.`))
      return `imitates ${prefix}`;

  // A punycode host that renders like an official one.
  const unicode = domainToUnicode(host);
  if (unicode !== host) {
    const visual = foldConfusables(unicode);
    if (isOfficialHost(visual) || SPOOFED_PREFIXES.some((p) => visual.includes(p)))
      return `lookalike characters imitating ${visual}`;
  }

  const labels = host.split('.');
  const registrable = registrableDomain(host).split('.')[0];
  for (const rawLabel of labels.slice(0, -1)) {
    const label = foldConfusables(domainToUnicode(rawLabel));
    const skel = skeleton(label);
    if (BAIT_COMBO.test(label.replace(/-/g, '')) || BAIT_COMBO.test(skel)) return `"${rawLabel}" is Discord/Steam bait`;
    for (const brand of BRANDS) {
      const brandSkel = skeleton(brand.name);
      if (skel === brandSkel) {
        // The exact brand as a subdomain of someone else's site (discord.fandom.com)
        // is fine; as the registrable name on a foreign domain (discord.ru) it isn't.
        if (label !== brand.name || rawLabel === registrable) return `imitates ${brand.name}`;
        continue;
      }
      if (brand.name.length >= 12 && skel.includes(brandSkel)) return `contains ${brand.name}`;
      const distance = editDistance(skel, brandSkel, brand.tolerance);
      if (distance > 0 && distance <= brand.tolerance) return `typo of ${brand.name}`;
    }
  }
  return null;
}

// --- Invites ----------------------------------------------------------------

export type InviteKind = 'invite' | 'server' | 'shortener';

export interface InviteRef {
  /** Invite code (case preserved: codes are case-sensitive), or the guild id for /servers links. */
  code: string;
  kind: InviteKind;
  /** For discord.com/servers/<slug-id> links: the guild id. */
  guildId?: string;
}

const D = String.raw`\s*(?:\.|\s+dot\s+)\s*`;
const SLASH = String.raw`\s*\/+\s*`;
const INVITE_RE = new RegExp(
  String.raw`(?:https?:\/\/)?(?:www${D})?` +
    '(?:' +
    // discord.com/invite/x, discordapp.com/invite/x, ptb./canary. too
    String.raw`(?<official>(?:(?:ptb|canary)${D})?discord(?:app)?${D}com${SLASH}(?<path>invite|servers))` +
    `|(?<gg>discord${D}gg)` +
    // Third-party invite shorteners: cannot be resolved without following them.
    String.raw`|(?<short>discord${D}(?:io|me|li|plus|link)|dsc${D}(?:gg|ink)|invite${D}gg|dcd${D}gg|disboard${D}org${SLASH}server${SLASH}join)` +
    ')' +
    String.raw`${SLASH}(?<code>[a-z0-9][\w-]{1,99})`,
  'gi'
);

/**
 * Discord invite links in the text, including defanged ("discord . gg",
 * "discord(dot)gg"), zero-width-split, fullwidth, ptb/canary and shortener
 * forms. Codes keep their case.
 */
export function extractInvites(text: string): InviteRef[] {
  const clean = edgeStripped(deobfuscate(text));
  const out = new Map<string, InviteRef>();
  for (const m of clean.matchAll(INVITE_RE)) {
    const g = m.groups ?? {};
    const code = g.code;
    if (!code) continue;
    if (g.official && g.path?.toLowerCase() === 'servers') {
      const id = /(\d{17,20})$/.exec(code)?.[1];
      out.set(`server:${code}`, { code, kind: 'server', guildId: id });
    } else if (g.short) out.set(`short:${code}`, { code, kind: 'shortener' });
    else out.set(`invite:${code}`, { code, kind: 'invite' });
  }
  return [...out.values()];
}

// --- Masked links -------------------------------------------------------------

const MASKED_RE = /\[([^\]\n]{1,512})\]\(\s*<?([^\s)<>]+)>?(?:\s+"[^"]*")?\s*\)/g;

/** Domains written in link text (scheme/www/path-qualified, or with a website-like TLD). */
function domainsInLinkText(text: string): string[] {
  const folded = foldConfusables(deobfuscate(text));
  const out: string[] = [];
  for (const m of folded.matchAll(BARE_DOMAIN_RE)) {
    const host = canonicalHost(m[1]);
    if (!host) continue;
    const before = folded.slice(0, m.index);
    const after = folded.slice((m.index ?? 0) + m[0].length);
    const qualified = /(?:https?:\/\/|www\.)$/.test(before) || host.startsWith('www.') || after.startsWith('/');
    const tld = host.slice(host.lastIndexOf('.') + 1);
    if (qualified || TEXT_TLDS.has(tld)) out.push(host.replace(/^www\./, ''));
  }
  return out;
}

export interface MaskedLinkMismatch {
  shown: string;
  target: string;
  /**
   * The target is an internationalised (punycode) host that only looks like
   * the shown domain once lookalike letters are folded, e.g. "аmazon.com"
   * with a Cyrillic "а". Always a mismatch, and always suspicious.
   */
  idnLookalike?: boolean;
}

const isPunycode = (host: string): boolean => host.split('.').some((label) => label.startsWith('xn--'));

/**
 * Every markdown link whose visible text shows a domain other than the one
 * it opens, e.g. [steamcommunity.com/gift](https://steamcornmunity.ru): one
 * entry per (shown domain, target) pair, across all links in the text. The
 * shown text is compared after lookalike folding; domains of the same owner
 * (youtube.com and youtu.be, amazon.de and amzn.to) match (see domains.ts).
 * A punycode target is never folded into a match: "[amazon.com](аmazon.com)"
 * with a Cyrillic "а" is a mismatch. This is a more careful version of
 * YAGPDB's masked-link regex, which flagged any domain-looking link text.
 */
export function findMaskedLinkMismatches(text: string): MaskedLinkMismatch[] {
  const clean = stripInvisible(text);
  const out: MaskedLinkMismatch[] = [];
  for (const m of clean.matchAll(MASKED_RE)) {
    const shownDomains = domainsInLinkText(m[1]);
    if (shownDomains.length === 0) continue;
    const targetHost = hostOfUrl(m[2]);
    if (!targetHost) continue;
    const target = targetHost.replace(/^www\./, '');
    const idn = isPunycode(target);
    const targetVisual = foldConfusables(domainToUnicode(target));
    for (const shown of shownDomains) {
      const shownVisual = foldConfusables(domainToUnicode(shown));
      if (idn) {
        // Only the exact same IDN written in the text is a match.
        if (shown === target) continue;
        out.push({ shown, target: targetHost, idnLookalike: sameSite(shownVisual, targetVisual) });
      } else if (!sameSite(shownVisual, target)) out.push({ shown, target: targetHost });
    }
  }
  return out;
}

/** The first mismatch, or null. */
export function findMaskedLinkMismatch(text: string): MaskedLinkMismatch | null {
  return findMaskedLinkMismatches(text)[0] ?? null;
}
