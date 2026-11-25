import { Events, Listener } from '@sapphire/framework';
import type { Message, PartialMessage } from 'discord.js';
import { MESSAGE_LOG_CHANNEL_ID } from '../utils/config';
import { buildEditLogEmbed, isIgnoredForLogs, shouldLogEdit } from '../utils/modlog/messageLog';
import { authorOf, messageLogIgnoreOptions, scopeOf, sendToLogChannel } from '../utils/modlog/discord';

/**
 * Log message edits to MESSAGE_LOG_CHANNEL_ID. The old text comes only from
 * the in-memory message cache (bounded to 24h in src/index.ts).
 */
export class MessageUpdateLogListener extends Listener {
  public constructor(context: Listener.Context, options: Listener.Options) {
    super(context, { ...options, event: Events.MessageUpdate });
  }

  public async run(oldMessage: Message | PartialMessage, newMessage: Message | PartialMessage) {
    if (!MESSAGE_LOG_CHANNEL_ID) return;
    if (isIgnoredForLogs(scopeOf(newMessage), messageLogIgnoreOptions)) return;

    const before = oldMessage.partial ? null : oldMessage.content;
    const after = newMessage.partial ? null : newMessage.content;
    if (!shouldLogEdit(before, after, newMessage.editedTimestamp ?? null, Date.now())) return;

    const author = authorOf(newMessage.author);
    if (!author || !newMessage.guildId || after === null) return;

    await sendToLogChannel(MESSAGE_LOG_CHANNEL_ID, {
      embeds: [
        buildEditLogEmbed({
          guildId: newMessage.guildId,
          channelId: newMessage.channelId,
          messageId: newMessage.id,
          author,
          before,
          after,
        }),
      ],
    });
  }
}
