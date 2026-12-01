import { Events, Listener } from '@sapphire/framework';

/**
 * discord.js emits 'error' for websocket and other client-level failures.
 * An EventEmitter 'error' with no listener throws and would crash the bot,
 * so log it here instead.
 */
export class ClientErrorListener extends Listener {
  public constructor(context: Listener.Context, options: Listener.Options) {
    super(context, { ...options, event: Events.Error });
  }

  public run(error: Error) {
    this.container.logger.error('Discord client error:', error);
  }
}
