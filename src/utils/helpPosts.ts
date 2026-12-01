import {
  ChannelType,
  SnowflakeUtil,
  type Client,
  type Message,
  type ThreadChannel,
} from 'discord.js';
import { config } from './config';
import { SOLVED_PREFIX } from './solveThread';

export interface OpenHelpPost {
  thread: ThreadChannel;
  /**
   * Timestamp (ms) of the last message. When the last message couldn't be
   * fetched this is estimated from `thread.lastMessageId`, then thread creation.
   */
  lastActivityAt: number;
  /** The last message itself, when there is one and it could be fetched. */
  lastMessage: Message | null;
  /**
   * Whether the last message was actually fetched (an empty thread counts as
   * known). When false, `lastMessage` is null because the fetch failed, not
   * because the thread is empty, so callers must not act on it.
   */
  lastMessageKnown: boolean;
}

/** Whether a thread has already been marked solved (✅ title prefix). */
export const isSolved = (thread: ThreadChannel): boolean =>
  thread.name.startsWith(SOLVED_PREFIX);

/** Best-effort activity estimate when the last message can't be fetched. */
export function estimateLastActivity(
  lastMessageId: string | null,
  createdTimestamp: number | null
): number {
  if (lastMessageId) {
    try {
      return SnowflakeUtil.timestampFrom(lastMessageId);
    } catch {
      // fall through to creation time
    }
  }
  return createdTimestamp ?? 0;
}

/** How long a scan is reused by /openposts before scanning again. */
export const OPEN_POSTS_CACHE_MS = 60_000;

let cached: { at: number; posts: OpenHelpPost[] } | null = null;
let inflight: Promise<OpenHelpPost[]> | null = null;

/**
 * The open posts, reusing a scan up to `maxAgeMs` old (the stale sweep's own
 * scans refresh it too). A scan is one REST call per open post, so this keeps
 * /openposts from being spammed into hundreds of calls; concurrent callers
 * share one scan. Posts solved since the scan are dropped on the way out.
 */
export async function fetchOpenHelpPostsCached(
  client: Client,
  maxAgeMs = OPEN_POSTS_CACHE_MS,
  now = Date.now()
): Promise<OpenHelpPost[]> {
  if (cached && now - cached.at < maxAgeMs)
    return cached.posts.filter((post) => !post.thread.archived && !isSolved(post.thread));
  return (inflight ??= fetchOpenHelpPosts(client).finally(() => {
    inflight = null;
  }));
}

/**
 * Find the currently-open (active, unsolved, public) posts across the
 * configured help channels, annotated with last-activity info. Works for
 * threads under both forum and text help channels. Shared by the stale-post
 * sweep and the `/openposts` digest.
 */
export async function fetchOpenHelpPosts(
  client: Client
): Promise<OpenHelpPost[]> {
  if (config.helpChannelIds.length === 0) return [];

  const guild = await client.guilds.fetch(config.serverId).catch(() => null);
  if (!guild) return [];

  const active = await guild.channels.fetchActiveThreads().catch(() => null);
  if (!active) return [];

  const posts: OpenHelpPost[] = [];
  for (const thread of active.threads.values()) {
    if (!thread.parentId || !config.helpChannelIds.includes(thread.parentId))
      continue;
    if (thread.type === ChannelType.PrivateThread) continue;
    if (thread.archived || isSolved(thread)) continue;

    const fetched = await thread.messages
      .fetch({ limit: 1 })
      .then((messages) => ({ ok: true, last: messages.first() ?? null }))
      .catch(() => ({ ok: false, last: null }));

    let lastActivityAt: number;
    if (fetched.last) lastActivityAt = fetched.last.createdTimestamp;
    else if (fetched.ok) lastActivityAt = thread.createdTimestamp ?? 0;
    else
      lastActivityAt = estimateLastActivity(
        thread.lastMessageId,
        thread.createdTimestamp
      );

    posts.push({
      thread,
      lastActivityAt,
      lastMessage: fetched.last,
      lastMessageKnown: fetched.ok,
    });
  }
  cached = { at: Date.now(), posts };
  return posts;
}
