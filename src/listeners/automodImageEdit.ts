import { Events, Listener, container } from '@sapphire/framework';
import type { Message, PartialMessage } from 'discord.js';
import { config } from '../utils/config';
import { isModerator } from '../utils/roles';
import { imageIds } from '../utils/automod/signature';
import { runImageAutomod } from '../utils/automod/imagePipeline';
import { isFreshEdit } from './automodRulesEdit';

export interface ImageChange {
  /** The update brought images the message didn't have before. */
  added: boolean;
  /**
   * The member added them (an upload, or a new image link typed into the
   * text), as opposed to Discord unfurling a link the message already had.
   */
  byEdit: boolean;
}

/**
 * What an update did to a message's images. `before`/`after` are image ids
 * (attachment ids, `embed:<url>` for linked images); `contentChanged` is
 * whether the text changed.
 */
export function imageChange(before: ReadonlySet<string>, after: ReadonlySet<string>, contentChanged: boolean): ImageChange {
  const added = [...after].filter((id) => !before.has(id));
  if (added.length === 0) return { added: false, byEdit: false };
  // An upload can't appear by unfurling; a linked image only by an edit when
  // the text changed too.
  const byEdit = contentChanged || added.some((id) => !id.startsWith('embed:'));
  return { added: true, byEdit };
}

/**
 * Image automod on edits. Raiders post text, then edit images in (often
 * across several channels at once), which messageCreate never saw. Also
 * catches image links that Discord unfurls after the message was created.
 * Only the images an update adds trigger a check; the whole message is then
 * checked like a new one, and its earlier tracker records are replaced, not
 * counted twice.
 *
 * With Partials.Message this also fires for uncached messages; those are only
 * checked when Discord's edit timestamp is fresh (see isFreshEdit), since
 * there is no earlier copy to compare with.
 */
export class AutomodImageEditListener extends Listener {
  public constructor(context: Listener.Context, options: Listener.Options) {
    super(context, { ...options, event: Events.MessageUpdate });
  }

  public async run(oldMessage: Message | PartialMessage, newMessage: Message | PartialMessage) {
    if (newMessage.guildId !== config.serverId || !config.modLogChannelId) return;
    if (oldMessage.partial && !isFreshEdit(newMessage.editedTimestamp, Date.now())) return;
    const message = newMessage.partial ? await newMessage.fetch().catch(() => null) : newMessage;
    if (!message || !message.inGuild() || message.author.bot) return;
    if (message.member && isModerator(message.member)) return;

    const after = imageIds(message);
    if (after.size === 0) return;
    const change = oldMessage.partial
      ? { added: true, byEdit: true }
      : imageChange(imageIds(oldMessage), after, oldMessage.content !== message.content);
    if (!change.added) return;

    container.logger.info(
      `Automod: ${change.byEdit ? 'an edit added' : 'a link unfurl added'} images to ${message.id} from ${message.author.id} in ${message.channelId}; checking them.`
    );
    await runImageAutomod(message, { addedByEdit: change.byEdit }).catch((error) =>
      container.logger.error('Automod: checking images added by an edit failed:', error)
    );
  }
}
