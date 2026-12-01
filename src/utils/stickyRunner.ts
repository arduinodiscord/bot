import { container } from '@sapphire/framework';
import type { Client, Message, SendableChannels } from 'discord.js';
import { config } from './config';
import { STICKY_TITLE, stickyDecision, stickyEmbed, type StickyState } from './sticky';

/**
 * Keeps the bot-commands guide near the bottom of the bot-commands channel:
 * after `sticky.minMessages` messages from others, and at most every
 * `sticky.minIntervalSeconds`, the old copy is deleted and a new one posted.
 * On startup the existing copy is found again (by its title) so restarts
 * don't leave duplicates.
 */
const state: StickyState & { messageId: string | null; channelId: string | null; busy: boolean } = {
  since: 0,
  postedAt: 0,
  messageId: null,
  channelId: null,
  busy: false,
};
let timer: ReturnType<typeof setTimeout> | null = null;

const isGuide = (m: Message, botId: string) =>
  m.author.id === botId && m.embeds[0]?.title === STICKY_TITLE;

async function guideChannel(client: Client): Promise<SendableChannels | null> {
  if (!config.stickyEnabled || !config.botCommandsChannelId) return null;
  const channel = await client.channels.fetch(config.botCommandsChannelId).catch(() => null);
  return channel?.isSendable() && !channel.isDMBased() ? channel : null;
}

/** Delete the old guide (and any stray copies) and post a fresh one at the bottom. */
async function repost(client: Client): Promise<void> {
  if (state.busy) return;
  const channel = await guideChannel(client);
  if (!channel) return;
  state.busy = true;
  try {
    if (state.messageId && state.channelId === channel.id)
      await channel.messages.delete(state.messageId).catch(() => null);
    const sent = await channel.send({ embeds: [stickyEmbed()], allowedMentions: { parse: [] } });
    state.messageId = sent.id;
    state.channelId = channel.id;
    state.since = 0;
    state.postedAt = Date.now();
  } catch (error) {
    container.logger.warn('Sticky: posting the bot-commands guide failed (missing Send Messages / Embed Links?):', error);
  } finally {
    state.busy = false;
  }
}

function consider(client: Client): void {
  const decision = stickyDecision(state, Date.now(), {
    minMessages: config.stickyMinMessages,
    minIntervalMs: config.stickyMinIntervalMs,
  });
  if (decision === 'now') void repost(client);
  else if (decision === 'later' && !timer) {
    timer = setTimeout(() => {
      timer = null;
      consider(client);
    }, Math.max(1000, state.postedAt + config.stickyMinIntervalMs - Date.now()));
    timer.unref();
  }
}

/** Startup: adopt the existing guide (removing duplicates), or post one if missing. */
export async function initSticky(client: Client): Promise<void> {
  const channel = await guideChannel(client);
  if (!channel || !client.user) return;
  const recent = await channel.messages.fetch({ limit: 50 }).catch(() => null);
  if (!recent) return;
  const guides = [...recent.values()].filter((m) => isGuide(m, client.user!.id));
  // Newest first: keep the newest, delete older copies.
  for (const old of guides.slice(1)) await old.delete().catch(() => null);
  const [current] = guides;
  if (current) {
    state.messageId = current.id;
    state.channelId = channel.id;
    state.postedAt = current.createdTimestamp;
    // Messages posted after it while the bot was down count toward a move.
    state.since = [...recent.values()].filter((m) => m.createdTimestamp > current.createdTimestamp).length;
    consider(client);
  } else await repost(client);
}

/** A message arrived in some channel: count it toward the next move. */
export function noteStickyMessage(message: Message): void {
  if (!config.stickyEnabled || message.channelId !== config.botCommandsChannelId) return;
  if (message.client.user && isGuide(message, message.client.user.id)) return;
  state.since++;
  consider(message.client);
}
