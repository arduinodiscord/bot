import { Events, Listener } from '@sapphire/framework';
import type { Message, PartialMessage } from 'discord.js';
import { modmailDb, relayUserEdit } from '../utils/modmail/service';

/**
 * Modmail: a member edited a DM that was relayed to staff. The transcript is
 * updated and the thread gets a before/after note. Guild edits return at once.
 */
export class ModmailDmEditListener extends Listener {
  public constructor(context: Listener.Context, options: Listener.Options) {
    super(context, { ...options, event: Events.MessageUpdate });
  }

  public async run(_old: Message | PartialMessage, updated: Message | PartialMessage) {
    if (updated.guildId) return;
    if (!modmailDb()) return;
    try {
      const message = updated.partial ? await updated.fetch() : updated;
      if (message.inGuild() || message.author.bot || !message.channel.isDMBased()) return;
      await relayUserEdit(message.client, message.id, message.content, message.editedAt ?? new Date());
    } catch (error) {
      this.container.logger.warn(`Modmail: relaying a DM edit (${updated.id}) failed:`, error);
    }
  }
}
