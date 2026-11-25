import { Events, Listener, container } from '@sapphire/framework';
import type { Message, PartialMessage } from 'discord.js';
import { runRulesOnMessage, shouldInspect } from '../utils/automod/rules/run';

/** An edit counts as fresh when Discord stamped it within this window. */
const FRESH_EDIT_MS = 60_000;

export const isFreshEdit = (editedTimestamp: number | null, now: number): boolean =>
  editedTimestamp !== null && now - editedTimestamp < FRESH_EDIT_MS;

/**
 * Text automod rules on edits, so a link or invite can't be slipped in after
 * posting. Only the content filters run (Spam links/invites, banned words,
 * Soft Block); duplicates and the shape rules (caps, emoji, newlines,
 * mentions, which don't re-ping on edit) are new-message only.
 *
 * With Partials.Message this also fires for uncached messages; those are only
 * checked when Discord's edit timestamp is fresh (see isFreshEdit).
 */
export class AutomodRulesEditListener extends Listener {
  public constructor(context: Listener.Context, options: Listener.Options) {
    super(context, { ...options, event: Events.MessageUpdate });
  }

  public async run(oldMessage: Message | PartialMessage, newMessage: Message | PartialMessage) {
    // Embed unfurls also fire updates; only a real content change matters.
    if (!oldMessage.partial && oldMessage.content === newMessage.content) return;
    // Uncached (Partials.Message): only a fresh, real edit counts, so an embed
    // refresh on an old message never re-punishes something posted long ago.
    if (oldMessage.partial && !isFreshEdit(newMessage.editedTimestamp, Date.now())) return;
    const message = newMessage.partial ? await newMessage.fetch().catch(() => null) : newMessage;
    if (!message || !shouldInspect(message)) return;
    await runRulesOnMessage(message, true).catch((error) =>
      container.logger.error('Automod rules: checking an edit failed:', error)
    );
  }
}
