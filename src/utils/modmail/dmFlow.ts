import { container } from '@sapphire/framework';
import {
  TimestampStyles,
  time,
  type Client,
  type TextBasedChannel,
  type Message,
  type User,
} from 'discord.js';
import { modmailConfig } from '../config';
import { Cooldown } from '../cooldown';
import { BLOCKED_MESSAGE } from './blocks';
import { confirmButtons, confirmPromptEmbed, systemEmbed } from './embeds';
import { KeyedLock } from './keyedLock';
import {
  activeBlock,
  checkTicketLimit,
  getOpenTicket,
  openTicket,
  pendingOpens,
  relayUserMessage,
} from './service';
import type { IncomingUserMessage } from './types';

/**
 * The member's side of modmail, driven by their DMs. Everything per member
 * runs under one lock so a burst of DMs (or a DM racing the confirm click)
 * is handled in order and can't open two tickets or two prompts.
 */

export const dmLocks = new KeyedLock();

/** One refusal per member per 10 minutes, so a blocked user can't make the bot spam. */
const refusalCooldown = new Cooldown(10 * 60_000);

export const DELIVERED_REACTION = '✅';
export const FAILED_REACTION = '❌';

/** A DM reduced to what the relay needs. */
export function toIncoming(message: Message): IncomingUserMessage {
  return {
    id: message.id,
    content: message.content,
    attachments: [...message.attachments.values()].map((a) => ({
      name: a.name,
      url: a.url,
      size: a.size,
      contentType: a.contentType ?? null,
    })),
    stickers: [...message.stickers.values()].map((s) => s.name),
    createdAt: message.createdAt,
  };
}

const authorOf = (user: User) => ({
  id: user.id,
  displayName: user.tag,
  avatarUrl: user.displayAvatarURL(),
});

async function refuseOnce(message: Message, content: string): Promise<void> {
  if (refusalCooldown.remaining(message.author.id) > 0) return;
  refusalCooldown.record(message.author.id);
  await message.reply({ content, allowedMentions: { parse: [] } }).catch(() => undefined);
}

/** Handle one DM from a member (the listener has already checked it is a DM). */
export function handleDirectMessage(message: Message): Promise<void> {
  return dmLocks.run(message.author.id, () => handleLocked(message));
}

async function handleLocked(message: Message): Promise<void> {
  const user = message.author;
  const incoming = toIncoming(message);
  if (!incoming.content.trim() && incoming.attachments.length === 0 && !incoming.stickers?.length) return;

  if (await activeBlock(user.id)) {
    await refuseOnce(message, BLOCKED_MESSAGE);
    return;
  }

  const open = await getOpenTicket(user.id);
  if (open) {
    const result = await relayUserMessage(message.client, open, authorOf(user), incoming);
    if (result.ok) {
      await message.react(DELIVERED_REACTION).catch(() => undefined);
      return;
    }
    if (!result.threadMissing) {
      await message.react(FAILED_REACTION).catch(() => undefined);
      await refuseOnce(message, "Sorry, I couldn't deliver that to the staff right now. Please try again in a few minutes.");
      return;
    }
    // The ticket's thread was deleted; fall through and offer a new ticket.
  }

  // Already asked? Hold this DM with the others until they answer.
  if (pendingOpens.get(user.id)) {
    pendingOpens.add(user.id, incoming);
    return;
  }

  const limit = await checkTicketLimit(user.id);
  if (!limit.ok) {
    await refuseOnce(
      message,
      `You've contacted the staff several times recently. You can open a new conversation ${time(limit.retryAt, TimestampStyles.RelativeTime)}.`
    );
    return;
  }

  const expiresAt = Date.now() + modmailConfig.confirmTimeoutMs;
  const pending = pendingOpens.start(user.id, incoming, expiresAt);
  const prompt = await message
    .reply({
      embeds: [confirmPromptEmbed(new Date(expiresAt))],
      components: [confirmButtons()],
      allowedMentions: { parse: [] },
    })
    .catch(() => null);
  if (!prompt) {
    pendingOpens.take(user.id);
    return;
  }
  pending.promptMessageId = prompt.id;

  // Replace the buttons once the prompt expires unanswered.
  setTimeout(() => {
    void dmLocks.run(user.id, async () => {
      // The expired entry itself is dropped lazily by PendingOpens.
      if (pending.settled) return;
      await prompt
        .edit({ embeds: [systemEmbed(EXPIRED_TEXT)], components: [] })
        .catch(() => undefined);
    });
  }, modmailConfig.confirmTimeoutMs + 1_000).unref();
}

const EXPIRED_TEXT =
  'This request expired and nothing was sent. Send a new message if you still want to contact the staff.';

/**
 * The member clicked "Send to staff": open their ticket and relay the held
 * DMs in order. Returns a message to show in place of the prompt.
 */
export function confirmOpen(
  client: Client,
  user: User,
  channel: TextBasedChannel | null
): Promise<{ ok: boolean; text?: string }> {
  return dmLocks.run(user.id, async () => {
    const pending = pendingOpens.take(user.id);
    if (!pending) return { ok: false, text: EXPIRED_TEXT };

    if (await activeBlock(user.id)) return { ok: false, text: BLOCKED_MESSAGE };
    const existing = await getOpenTicket(user.id);
    if (!existing) {
      const limit = await checkTicketLimit(user.id);
      if (!limit.ok)
        return {
          ok: false,
          text: `You've contacted the staff several times recently. You can open a new conversation ${time(limit.retryAt, TimestampStyles.RelativeTime)}.`,
        };
    }

    let ticket;
    try {
      ({ ticket } = await openTicket(client, { userId: user.id, openedBy: user.id }));
    } catch (error) {
      container.logger.error(`Modmail: opening a ticket for ${user.id} failed:`, error);
      return { ok: false, text: "Sorry, something went wrong and your message wasn't sent. Please try again later." };
    }

    let failed = 0;
    for (const message of pending.messages) {
      const result = await relayUserMessage(client, ticket, authorOf(user), message).catch((error) => {
        container.logger.error('Modmail: relaying a held DM failed:', error);
        return { ok: false as const, threadMissing: false };
      });
      if (!result.ok) failed++;
      await channel?.messages
        .react(message.id, result.ok ? DELIVERED_REACTION : FAILED_REACTION)
        .catch(() => undefined);
    }
    return failed > 0
      ? { ok: true, text: `Your conversation is open, but ${failed} message(s) couldn't be delivered. Please send them again.` }
      : { ok: true };
  });
}

/** The member clicked "Cancel". */
export function cancelOpen(userId: string): Promise<void> {
  return dmLocks.run(userId, async () => {
    pendingOpens.take(userId);
  });
}

