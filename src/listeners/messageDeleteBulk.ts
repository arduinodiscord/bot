import { Events, Listener } from '@sapphire/framework';
import type {
  Collection,
  GuildTextBasedChannel,
  Message,
  PartialMessage,
  ReadonlyCollection,
  Snowflake,
} from 'discord.js';
import { MESSAGE_LOG_CHANNEL_ID } from '../utils/config';
import {
  buildBulkDeleteEmbed,
  buildBulkTranscript,
  isIgnoredForLogs,
  type BulkMessage,
} from '../utils/modlog/messageLog';
import { attachmentsOf, authorOf, messageLogIgnoreOptions, scopeOf, sendToLogChannel } from '../utils/modlog/discord';

/**
 * Log a bulk delete (a purge, or a ban that deletes recent messages) as one
 * summary entry. The text of the messages the bot had cached goes into a .txt
 * attachment built in memory and posted to the private log channel; it is
 * never written to disk or the database.
 */
export class MessageDeleteBulkLogListener extends Listener {
  public constructor(context: Listener.Context, options: Listener.Options) {
    super(context, { ...options, event: Events.MessageBulkDelete });
  }

  public async run(
    messages:
      | Collection<Snowflake, Message | PartialMessage>
      | ReadonlyCollection<Snowflake, Message | PartialMessage>,
    channel: GuildTextBasedChannel
  ) {
    if (!MESSAGE_LOG_CHANNEL_ID) return;
    const first = messages.first();
    if (!first) return;
    // Channel-level rules (guild, ignored channels) checked once with no author.
    const channelScope = { ...scopeOf(first), authorBot: null, webhookId: null, system: null };
    if (isIgnoredForLogs(channelScope, messageLogIgnoreOptions)) return;

    const cached: BulkMessage[] = [];
    for (const message of messages.values()) {
      if (message.partial) continue;
      if (isIgnoredForLogs(scopeOf(message), messageLogIgnoreOptions)) continue;
      cached.push({
        id: message.id,
        author: authorOf(message.author),
        content: message.content,
        attachments: attachmentsOf(message),
        createdAt: message.createdTimestamp,
      });
    }

    const label = `#${channel.name} (${channel.id})`;
    const transcript = buildBulkTranscript(label, cached);
    await sendToLogChannel(MESSAGE_LOG_CHANNEL_ID, {
      embeds: [
        buildBulkDeleteEmbed({
          channelId: channel.id,
          total: messages.size,
          cached,
          hasTranscript: transcript !== null,
        }),
      ],
      files: transcript
        ? [{ attachment: Buffer.from(transcript, 'utf8'), name: `bulk-delete-${channel.id}-${Date.now()}.txt` }]
        : [],
    });
  }
}
