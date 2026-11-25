import { Events, Listener, container } from '@sapphire/framework';
import type { Message } from 'discord.js';
import { runRulesOnMessage, shouldInspect } from '../utils/automod/rules/run';

/**
 * Text automod rules (the YAGPDB replacement) on new messages. Runs alongside
 * the image/flood/crosspost pipeline in messageCreate.ts, with the same
 * gating: home guild only, humans only, staff and immune roles exempt.
 */
export class AutomodRulesListener extends Listener {
  public constructor(context: Listener.Context, options: Listener.Options) {
    super(context, { ...options, event: Events.MessageCreate });
  }

  public async run(message: Message) {
    if (!shouldInspect(message)) return;
    await runRulesOnMessage(message, false).catch((error) =>
      container.logger.error('Automod rules: checking a message failed:', error)
    );
  }
}
