import type { Command } from '@sapphire/framework';
import { TimeoutCommand } from './timeout';

/** /mute: the same command as /timeout under YAGPDB's name. */
export class MuteCommand extends TimeoutCommand {
  public constructor(context: Command.Context, options: Command.Options) {
    super(context, options, { name: 'mute', description: 'Time out a member (same as /timeout).' });
  }
}
