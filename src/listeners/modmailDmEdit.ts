import { Events, Listener } from '@sapphire/framework';
import type { Message, PartialMessage } from 'discord.js';
import { modmailDb, relayUserEdit } from '../utils/modmail/service';

/**
 * Modmail: a member edited a DM that was relayed to staff. The transcript
 * keeps the text before the edit and the thread gets a before/after note.
 * Guild edits return at once; edits are rate-limited per member (service).
 */
export class ModmailDmEditListener extends Listener {
  public constructor(context: Listener.Context, options: Listener.Options) {
    super(context, { ...options, event: Events.MessageUpdate });
  }

  public async run(old: Message | PartialMessage, updated: Message | PartialMessage) {
    if (updated.guildId) return;
    if (!modmailDb()) return;
    // Link previews loading fire an update with the same text.
    if (!old.partial && !updated.partial && old.content === updated.content) return;
    try {
      const message = updated.partial ? await updated.fetch() : updated;
      if (message.inGuild() || message.author.bot || !message.channel.isDMBased()) return;
      await relayUserEdit(message.client, message.author.id, message.id, message.content, message.editedAt ?? new Date());
    } catch (error) {
      this.container.logger.warn(`Modmail: relaying a DM edit (${updated.id}) failed:`, error);
    }
  }
}
