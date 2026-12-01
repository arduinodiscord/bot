import { container } from '@sapphire/framework';
import { automodRulesConfig } from '../../config';
import { onSettingChange } from '../../settings/store';
import { domainEntryRefusal, isProtectedHost } from './domains';
import { canonicalDomainEntry, hostInSet } from './links';

/**
 * Optional downloaded phishing-domain list (automod.rules.spam.phishingListUrl). The
 * bot only DOWNLOADS a public list and matches locally: no message, URL or
 * user data is ever sent anywhere. Refreshed periodically; a failed refresh
 * keeps the previous list, and so does a download that is too large or much
 * smaller than the current list (a truncated or broken feed). Protected
 * official domains and public suffixes are dropped from the list.
 */

/** Largest list body accepted. */
export const MAX_LIST_BYTES = 20 * 1024 * 1024;
/** A new list smaller than this share of the current one is refused. */
export const MIN_KEEP_RATIO = 0.5;
let domains = new Set<string>();
let lastLoadedAt = 0;

/**
 * Parse a list in any of the common shapes: JSON array of domains, JSON
 * object with a `domains` array, plain text (one per line, # comments) or a
 * hosts file ("0.0.0.0 evil.example"). Entries that are protected
 * official domains or public suffixes are dropped (see domains.ts).
 */
export function parsePhishingList(body: string): Set<string> {
  const out = new Set<string>();
  let items: unknown[] | null = null;
  const trimmed = body.trim();
  if (trimmed.startsWith('[') || trimmed.startsWith('{')) {
    try {
      const parsed: unknown = JSON.parse(trimmed);
      if (Array.isArray(parsed)) items = parsed;
      else if (parsed && typeof parsed === 'object' && Array.isArray((parsed as { domains?: unknown }).domains))
        items = (parsed as { domains: unknown[] }).domains;
    } catch {
      items = null;
    }
  }
  const lines =
    items?.filter((i): i is string => typeof i === 'string') ??
    trimmed.split(/\r?\n/).map((line) => line.replace(/#.*$/, '').trim());
  for (const line of lines) {
    if (!line) continue;
    const parts = line.split(/\s+/);
    // hosts-file format: the domain is the last field.
    const host = canonicalDomainEntry(parts[parts.length - 1]);
    if (host && host !== 'localhost' && !domainEntryRefusal(host)) out.add(host);
  }
  return out;
}

export const isListedPhishing = (host: string): boolean =>
  domains.size > 0 && !isProtectedHost(host) && hostInSet(host, domains);
export const phishingListSize = (): number => domains.size;
export const phishingListLoadedAt = (): number => lastLoadedAt;

/** Read a response body as text, failing once it passes `max` bytes. */
export async function readCapped(response: Response, max = MAX_LIST_BYTES): Promise<string> {
  const declared = Number(response.headers.get('content-length'));
  if (declared > max) throw new Error(`the list is too large (${declared} bytes)`);
  if (!response.body) return '';
  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > max) {
      await reader.cancel().catch(() => null);
      throw new Error(`the list is larger than ${max} bytes`);
    }
    chunks.push(value);
  }
  return Buffer.concat(chunks).toString('utf8');
}

/** Why a freshly parsed list must not replace the current one, or null. */
export function refuseSwap(currentSize: number, nextSize: number): string | null {
  if (nextSize === 0) return 'the list was empty or unreadable';
  if (currentSize > 0 && nextSize < currentSize * MIN_KEEP_RATIO)
    return `the new list has ${nextSize} domains, less than half of the current ${currentSize}`;
  return null;
}

export async function refreshPhishingList(url = automodRulesConfig.phishingListUrl): Promise<void> {
  if (!url) return;
  try {
    const response = await fetch(url, { signal: AbortSignal.timeout(30_000) });
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    const parsed = parsePhishingList(await readCapped(response));
    const refused = refuseSwap(domains.size, parsed.size);
    if (refused) throw new Error(refused);
    domains = parsed;
    lastLoadedAt = Date.now();
    container.logger.info(`Automod rules: phishing list loaded (${parsed.size} domains).`);
  } catch (error) {
    container.logger.warn(
      `Automod rules: refreshing the phishing list failed; keeping the previous ${domains.size} domain(s):`,
      error
    );
  }
}

let timer: NodeJS.Timeout | null = null;
let watching = false;

/** Download now, then every automod.rules.spam.phishingListRefreshHours. No-op when unset. */
export function startPhishingListRefresh(): void {
  if (!watching) {
    watching = true;
    // Live: a new URL or interval re-arms the timer; clearing the URL drops the list.
    onSettingChange('automod.rules.spam.phishingListUrl', () => restartPhishingListRefresh(true));
    onSettingChange('automod.rules.spam.phishingListRefreshHours', () => restartPhishingListRefresh(false));
  }
  if (!automodRulesConfig.phishingListUrl || timer) return;
  void refreshPhishingList();
  timer = setInterval(() => void refreshPhishingList(), automodRulesConfig.phishingListRefreshMs);
  timer.unref();
}

function restartPhishingListRefresh(urlChanged: boolean): void {
  if (timer) clearInterval(timer);
  timer = null;
  if (urlChanged) {
    domains = new Set();
    lastLoadedAt = 0;
  }
  if (!automodRulesConfig.phishingListUrl) return;
  if (urlChanged) void refreshPhishingList();
  timer = setInterval(() => void refreshPhishingList(), automodRulesConfig.phishingListRefreshMs);
  timer.unref();
}

/** Test-only: replace the list. */
export function __setPhishingList(list: Iterable<string>): void {
  domains = new Set(list);
}
