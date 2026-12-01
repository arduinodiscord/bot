import { ChannelType, type Client, type ThreadChannel } from 'discord.js';
import { container } from '@sapphire/framework';
import { config, helpAssistConfig } from '../config';
import { SOLVED_PREFIX } from '../solveThread';
import { SimilarPostIndex, type SolvedPost } from './similarPosts';

/** The index is rebuilt at most this often. */
export const REFRESH_EVERY_MS = 30 * 60_000;
/** Archived-thread pages (100 threads each) read per help channel per refresh. */
const MAX_PAGES_PER_CHANNEL = 5;
/** New starter messages fetched per refresh; the rest are picked up next time. */
const MAX_STARTER_FETCHES = 150;
/** Starter text kept per post. */
const MAX_BODY_CHARS = 1500;

let index: SimilarPostIndex | null = null;
let builtAt = 0;
let building: Promise<void> | null = null;
/**
 * Starter text by thread id. Kept across refreshes so each solved post's
 * opening message is fetched once; pruned to the posts still indexed.
 */
const starterText = new Map<string, string>();

/**
 * The current index (possibly null while the first build runs). Kicks off a
 * background rebuild when the index is older than {@link REFRESH_EVERY_MS};
 * callers never wait for it.
 */
export function similarIndex(client: Client): SimilarPostIndex | null {
  if (Date.now() - builtAt >= REFRESH_EVERY_MS) void refreshSimilarIndex(client);
  return index;
}

/** Rebuild the index now (shares an in-flight build). Never throws. */
export function refreshSimilarIndex(client: Client): Promise<void> {
  if (!helpAssistConfig.similarPostsEnabled || config.helpChannelIds.length === 0) return Promise.resolve();
  // Stamp the attempt up front so a failing build is retried every 30 min,
  // not on every new post.
  if (!building) builtAt = Date.now();
  return (building ??= build(client)
    .catch((error) => container.logger.warn('[similarPosts] Index refresh failed:', error))
    .finally(() => {
      building = null;
    }));
}

async function solvedThreadsIn(client: Client, channelId: string, cutoff: number): Promise<ThreadChannel[]> {
  const channel = await client.channels.fetch(channelId).catch(() => null);
  if (!channel || (channel.type !== ChannelType.GuildForum && channel.type !== ChannelType.GuildText)) return [];
  const solved: ThreadChannel[] = [];
  let before: ThreadChannel | undefined;
  for (let page = 0; page < MAX_PAGES_PER_CHANNEL; page++) {
    const result = await channel.threads.fetchArchived({ type: 'public', limit: 100, before }).catch(() => null);
    if (!result || result.threads.size === 0) break;
    let reachedCutoff = false;
    for (const thread of result.threads.values()) {
      const archivedAt = thread.archiveTimestamp ?? 0;
      if (archivedAt < cutoff) {
        reachedCutoff = true;
        continue;
      }
      if (thread.name.startsWith(SOLVED_PREFIX)) solved.push(thread as ThreadChannel);
      before = thread as ThreadChannel;
    }
    if (reachedCutoff || !result.hasMore) break;
  }
  return solved;
}

async function build(client: Client): Promise<void> {
  const cutoff = Date.now() - helpAssistConfig.similarLookbackMs;
  const threads: ThreadChannel[] = [];
  for (const channelId of config.helpChannelIds) threads.push(...(await solvedThreadsIn(client, channelId, cutoff)));

  // Fetch missing starter messages one at a time (newest first) so a refresh
  // never bursts against the rate limit.
  let fetches = 0;
  for (const thread of threads) {
    if (starterText.has(thread.id) || fetches >= MAX_STARTER_FETCHES) continue;
    fetches++;
    const starter = await thread.fetchStarterMessage().catch(() => null);
    starterText.set(thread.id, (starter?.content ?? '').slice(0, MAX_BODY_CHARS));
  }

  const keep = new Set(threads.map((t) => t.id));
  for (const id of starterText.keys()) if (!keep.has(id)) starterText.delete(id);

  const posts: SolvedPost[] = threads.map((t) => ({
    id: t.id,
    title: t.name.slice(SOLVED_PREFIX.length),
    url: t.url,
    body: starterText.get(t.id) ?? '',
  }));
  index = new SimilarPostIndex(posts);
  builtAt = Date.now();
  container.logger.debug(`[similarPosts] Indexed ${posts.length} solved help posts (${fetches} starters fetched).`);
}
