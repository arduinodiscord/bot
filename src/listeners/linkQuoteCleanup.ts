import { Events, Listener } from '@sapphire/framework';
import type { Message, PartialMessage } from 'discord.js';
import { linkQuotes } from '../utils/linkQuotes';

/**
 * When a message that the bot quoted links for is deleted, delete the quotes
 * too, so a removed message (spam, a mistake) doesn't live on in the quote.
 * Separate from the message-log listener on purpose.
 */
export class LinkQuoteCleanupListener extends Listener {
  public constructor(context: Listener.Context, options: Listener.Options) {
    super(context, { ...options, event: Events.MessageDelete });
  }

  public async run(message: Message | PartialMessage) {
    const quotes = linkQuotes.take(message.id);
    if (!quotes) return;
    const channel = await this.container.client.channels.fetch(quotes.channelId).catch(() => null);
    if (!channel?.isTextBased()) return;
    for (const id of quotes.ids)
      await channel.messages
        .delete(id)
        .catch((error) => this.container.logger.debug(`Link quote ${id} already gone:`, error));
  }
}
