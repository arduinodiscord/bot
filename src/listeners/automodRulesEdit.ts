import { Events, Listener, container } from '@sapphire/framework';
import type { Message, PartialMessage } from 'discord.js';
import { runRulesOnMessage, shouldInspect } from '../utils/automod/rules/run';

/**
 * Text automod rules on edits, so a link or invite can't be slipped in after
 * posting. Only the content filters run (Spam links/invites, banned words,
 * Soft Block); duplicates and the shape rules (caps, emoji, newlines,
 * mentions, which don't re-ping on edit) are new-message only.
 *
 * Without Partials.Message, discord.js only emits this for messages still in
 * its cache (recent ones), which covers the "post, then edit in a link" case.
 */
export class AutomodRulesEditListener extends Listener {
  public constructor(context: Listener.Context, options: Listener.Options) {
    super(context, { ...options, event: Events.MessageUpdate });
  }

  public async run(oldMessage: Message | PartialMessage, newMessage: Message | PartialMessage) {
    // Embed unfurls also fire updates; only a real content change matters.
    if (!oldMessage.partial && oldMessage.content === newMessage.content) return;
    const message = newMessage.partial ? await newMessage.fetch().catch(() => null) : newMessage;
    if (!message || !shouldInspect(message)) return;
    await runRulesOnMessage(message, true).catch((error) =>
      container.logger.error('Automod rules: checking an edit failed:', error)
    );
  }
}
