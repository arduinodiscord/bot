import { Events, Listener } from '@sapphire/framework';
import type { Message } from 'discord.js';
import { noteStickyMessage } from '../utils/stickyRunner';

/** Counts bot-commands channel messages toward moving the guide back down (src/utils/stickyRunner.ts). */
export class StickyMessageListener extends Listener {
  public constructor(context: Listener.Context, options: Listener.Options) {
    super(context, { ...options, event: Events.MessageCreate });
  }

  public run(message: Message) {
    noteStickyMessage(message);
  }
}
