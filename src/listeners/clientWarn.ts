import { Events, Listener } from '@sapphire/framework';

/** Log discord.js client warnings (e.g. gateway trouble) instead of dropping them. */
export class ClientWarnListener extends Listener {
  public constructor(context: Listener.Context, options: Listener.Options) {
    super(context, { ...options, event: Events.Warn });
  }

  public run(message: string) {
    this.container.logger.warn(`Discord client warning: ${message}`);
  }
}
