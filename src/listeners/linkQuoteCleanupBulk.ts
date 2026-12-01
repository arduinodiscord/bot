import { Events, Listener } from '@sapphire/framework';
import type { Collection, Message, PartialMessage, Snowflake } from 'discord.js';
import { linkQuotes } from '../utils/linkQuotes';

/**
 * Bulk deletes (/purge, the 24-hour purge on a ban) don't fire MessageDelete:
 * remove the bot's link quotes of every purged message here too.
 */
export class LinkQuoteCleanupBulkListener extends Listener {
  public constructor(context: Listener.Context, options: Listener.Options) {
    super(context, { ...options, event: Events.MessageBulkDelete });
  }

  public async run(messages: Collection<Snowflake, Message | PartialMessage>) {
    for (const id of messages.keys()) {
      const quotes = linkQuotes.take(id);
      if (!quotes) continue;
      const channel = await this.container.client.channels.fetch(quotes.channelId).catch(() => null);
      if (!channel?.isTextBased()) continue;
      for (const quoteId of quotes.ids)
        await channel.messages
          .delete(quoteId)
          .catch((error) => this.container.logger.debug(`Link quote ${quoteId} already gone:`, error));
    }
  }
}
