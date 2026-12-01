import { container } from '@sapphire/framework';
import type { Message, MessageCreateOptions, PartialMessage, User, PartialUser } from 'discord.js';
import { config, modmailConfig } from '../config';
import type { IgnoreOptions, LogAttachment, LogAuthor, LogScope } from './messageLog';

/** Discord glue for the moderation logs: config lookups and message adapters. */

/**
 * Channels the message log never logs: the log channels themselves, the mod
 * and modmail channels (staff talk and ticket threads), plus
 * logs.ignoreChannelIds. Getters, so live setting changes apply at once.
 */
export function messageLogIgnoredChannelIds(): Set<string> {
  return new Set(
    [
      config.messageLogChannelId,
      config.memberLogChannelId,
      config.joinLeaveLogChannelId,
      config.modLogChannelId,
      config.modActionLogChannelId,
      config.crosspostLogChannelId,
      modmailConfig.channelId,
      modmailConfig.logChannelId,
      ...config.logIgnoreChannelIds,
    ].filter((id) => id.length > 0)
  );
}

export const messageLogIgnoreOptions: IgnoreOptions = {
  get homeGuildId() {
    return config.serverId;
  },
  get ignoredChannelIds() {
    return messageLogIgnoredChannelIds();
  },
};

/** Read the fields the ignore rules need, tolerating partial messages. */
export function scopeOf(message: Message | PartialMessage): LogScope {
  const channel = message.channel as { isThread?: () => boolean; parentId?: string | null } | null;
  const parentId = channel?.isThread?.() ? (channel.parentId ?? null) : null;
  return {
    guildId: message.guildId ?? null,
    channelId: message.channelId,
    parentId,
    authorBot: message.author ? message.author.bot : null,
    webhookId: message.webhookId ?? null,
    system: message.partial ? null : message.system,
  };
}

export const authorOf = (user: User | PartialUser | null | undefined): LogAuthor | null =>
  user
    ? {
        id: user.id,
        tag: user.tag ?? user.username ?? user.id,
        avatarUrl: user.displayAvatarURL(),
      }
    : null;

export const attachmentsOf = (message: Message | PartialMessage): LogAttachment[] =>
  [...(message.attachments?.values() ?? [])].map((a) => ({ name: a.name, url: a.url }));

/** Send to a log channel by id; failures are logged and swallowed. */
export async function sendToLogChannel(
  channelId: string,
  payload: MessageCreateOptions
): Promise<void> {
  if (!channelId) return;
  const channel = await container.client.channels.fetch(channelId).catch(() => null);
  if (!channel?.isSendable()) return;
  await channel
    .send({ allowedMentions: { parse: [] }, ...payload })
    .catch((error) => container.logger.warn(`Log: sending to ${channelId} failed:`, error));
}
