/**
 * Domain knowledge for the link rules: shared-hosting suffixes, which domains
 * belong to the same owner (for masked links), and the official domains the
 * server relies on, which no denylist or downloaded list may ever block.
 * Pure data and string checks; no network.
 */

/** Second-level labels under a two-letter country TLD ("co.uk", "com.au"). */
export const SECOND_LEVEL = new Set(['co', 'com', 'net', 'org', 'gov', 'edu', 'ac']);

/**
 * Shared hosting where every subdomain belongs to a different person
 * ("alice.github.io" and "mallory.github.io" are unrelated sites). Treated
 * like public suffixes: the site is the label in front of them.
 */
export const MULTI_TENANT_SUFFIXES = new Set([
  'github.io', 'gitlab.io', 'pages.dev', 'workers.dev', 'netlify.app', 'vercel.app', 'herokuapp.com',
  'web.app', 'firebaseapp.com', 'appspot.com', 'blogspot.com', 'glitch.me', 'repl.co', 'replit.app',
  'onrender.com', 'azurewebsites.net', 'cloudfront.net', 'wixsite.com', 'weebly.com', 'ngrok.io',
  'ngrok-free.app', 'surge.sh', 'fly.dev', 'r2.dev', 'readthedocs.io',
]);

const isUnder = (host: string, domain: string): boolean => host === domain || host.endsWith(`.${domain}`);

/** A bare public suffix such as "co.uk" or "com.au" (single TLDs never parse as domains). */
export function isPublicSuffixLike(host: string): boolean {
  if (MULTI_TENANT_SUFFIXES.has(host)) return true;
  const labels = host.split('.');
  return labels.length === 2 && SECOND_LEVEL.has(labels[0]) && labels[1].length === 2;
}

/** Approximate registrable domain ("a.b.example.co.uk" -> "example.co.uk"). No full PSL, by design. */
export function registrableDomain(host: string): string {
  for (const suffix of MULTI_TENANT_SUFFIXES)
    if (host.endsWith(`.${suffix}`)) {
      const front = host.slice(0, -suffix.length - 1).split('.');
      return `${front[front.length - 1]}.${suffix}`;
    }
  const labels = host.split('.');
  if (labels.length <= 2) return host;
  const take = labels[labels.length - 1].length === 2 && SECOND_LEVEL.has(labels[labels.length - 2]) ? 3 : 2;
  return labels.slice(-take).join('.');
}

// --- Same owner ---------------------------------------------------------------

/** Amazon's own storefront domains (not every TLD: amazon.xyz could belong to anyone). */
const AMAZON_STORES = [
  'amazon.com', 'amazon.ca', 'amazon.com.mx', 'amazon.com.br', 'amazon.co.uk', 'amazon.de', 'amazon.fr',
  'amazon.it', 'amazon.es', 'amazon.nl', 'amazon.se', 'amazon.pl', 'amazon.com.be', 'amazon.ie', 'amazon.in',
  'amazon.co.jp', 'amazon.cn', 'amazon.com.au', 'amazon.sg', 'amazon.ae', 'amazon.sa', 'amazon.eg',
  'amazon.com.tr',
];

/**
 * Registrable domains run by one company, so a masked link showing one and
 * opening another is not a mismatch. Only pairs known to share an owner.
 * github.io is NOT here: its pages are written by anyone.
 */
const SITE_GROUPS: Array<{ site: string; domains: string[] }> = [
  { site: 'youtube', domains: ['youtube.com', 'youtu.be', 'youtube-nocookie.com'] },
  { site: 'github', domains: ['github.com', 'githubusercontent.com', 'githubassets.com'] },
  { site: 'amazon', domains: [...AMAZON_STORES, 'amzn.to', 'amzn.eu', 'amzn.asia', 'a.co'] },
  { site: 'aliexpress', domains: ['aliexpress.com', 'aliexpress.us', 'aliexpress.ru'] },
  { site: 'espressif', domains: ['espressif.com', 'esp32.com'] },
  { site: 'x', domains: ['x.com', 'twitter.com', 't.co'] },
  { site: 'google', domains: ['google.com', 'goo.gl', 'forms.gle', 'g.co'] },
  {
    site: 'discord',
    domains: ['discord.com', 'discord.gg', 'discordapp.com', 'discordapp.net', 'discord.media', 'discord.gift', 'discord.new', 'dis.gd'],
  },
  { site: 'reddit', domains: ['reddit.com', 'redd.it'] },
  { site: 'adafruit', domains: ['adafruit.com', 'adafru.it', 'adafruit.io'] },
  { site: 'wikipedia', domains: ['wikipedia.org', 'wikimedia.org'] },
];

/** Owner key of a host: its site group, or its registrable domain. */
export function siteOf(host: string): string {
  const registrable = registrableDomain(host.replace(/^www\./, ''));
  for (const group of SITE_GROUPS)
    if (group.domains.includes(registrable)) return `@${group.site}`;
  return registrable;
}

/** Same site for masked-link purposes: nested subdomains, same registrable domain, or the same owner. */
export function sameSite(a: string, b: string): boolean {
  return isUnder(a, b) || isUnder(b, a) || siteOf(a) === siteOf(b);
}

// --- Protected official domains ---------------------------------------------

/**
 * Official domains the server relies on (and their subdomains). The staff
 * denylist refuses them and the downloaded phishing list never matches them,
 * so a bad entry can't make the bot delete links to docs, code or Discord.
 */
export const PROTECTED_DOMAINS = [
  'arduino.cc', 'arduino.org',
  'github.com', 'githubusercontent.com', 'githubassets.com', 'gitlab.com',
  'discord.com', 'discord.gg', 'discordapp.com', 'discordapp.net', 'discord.media', 'discord.gift', 'discord.new',
  'youtube.com', 'youtu.be',
  'wokwi.com', 'tinkercad.com', 'platformio.org',
  'espressif.com', 'esp32.com',
  'adafruit.com', 'sparkfun.com', 'pjrc.com', 'seeedstudio.com', 'dfrobot.com', 'pololu.com',
  'raspberrypi.com', 'raspberrypi.org',
  'microchip.com', 'st.com', 'ti.com', 'nordicsemi.com',
  'digikey.com', 'mouser.com',
  'google.com', 'wikipedia.org', 'wikimedia.org',
  'stackoverflow.com', 'stackexchange.com',
  'python.org', 'cppreference.com', 'cplusplus.com',
];

export const isProtectedHost = (host: string): boolean => PROTECTED_DOMAINS.some((d) => isUnder(host, d));

/**
 * Why a domain may not go on the denylist (or a downloaded list), or null.
 * Refuses protected domains and their subdomains, bare public suffixes
 * ("co.uk") and whole shared-hosting suffixes ("github.io"; a single
 * "someone.github.io" is fine).
 */
export function domainEntryRefusal(host: string): string | null {
  if (isProtectedHost(host)) return 'official site the server relies on';
  if (MULTI_TENANT_SUFFIXES.has(host)) return 'shared hosting for many sites; list the specific subdomain';
  if (isPublicSuffixLike(host)) return 'public suffix, would block whole countries';
  return null;
}
