import { Events, Listener } from '@sapphire/framework';
import type { Message, PartialMessage } from 'discord.js';
import { config } from '../utils/config';
import { buildDeleteLogEmbed, isIgnoredForLogs } from '../utils/modlog/messageLog';
import { attachmentsOf, authorOf, messageLogIgnoreOptions, scopeOf, sendToLogChannel } from '../utils/modlog/discord';

/**
 * Log message deletions to logs.messageChannelId. Uncached messages (sent
 * before a restart or more than 24h ago) arrive as partials and are logged as
 * "content unavailable" with whatever metadata the partial carries.
 */
export class MessageDeleteLogListener extends Listener {
  public constructor(context: Listener.Context, options: Listener.Options) {
    super(context, { ...options, event: Events.MessageDelete });
  }

  public async run(message: Message | PartialMessage) {
    if (!config.messageLogChannelId || !message.guildId) return;
    if (isIgnoredForLogs(scopeOf(message), messageLogIgnoreOptions)) return;

    await sendToLogChannel(config.messageLogChannelId, {
      embeds: [
        buildDeleteLogEmbed({
          guildId: message.guildId,
          channelId: message.channelId,
          messageId: message.id,
          author: authorOf(message.author),
          content: message.partial ? null : message.content,
          attachments: attachmentsOf(message),
          createdAt: message.createdTimestamp ?? null,
        }),
      ],
    });
  }
}
