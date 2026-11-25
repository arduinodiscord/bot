import { Events, Listener } from '@sapphire/framework';
import type { Message } from 'discord.js';
import { handleDirectMessage } from '../utils/modmail/dmFlow';
import { modmailDb } from '../utils/modmail/service';

/**
 * Modmail, member side: DMs to the bot open or continue a ticket. Guild
 * messages return immediately, so this never touches the server pipeline
 * (automod, suggestions, ...) in messageCreate.ts and friends.
 */
export class ModmailDmListener extends Listener {
  public constructor(context: Listener.Context, options: Listener.Options) {
    super(context, { ...options, event: Events.MessageCreate });
  }

  public async run(message: Message) {
    if (message.inGuild() || message.guildId) return;
    if (message.author.bot || message.system || message.webhookId) return;
    if (!message.channel.isDMBased()) return;
    if (!modmailDb()) return;
    try {
      await handleDirectMessage(message);
    } catch (error) {
      this.container.logger.error(`Modmail: handling a DM from ${message.author.id} failed:`, error);
    }
  }
}
