import type { Command } from '@sapphire/framework';
import { UntimeoutCommand } from './untimeout';

/** /unmute: the same command as /untimeout under YAGPDB's name. */
export class UnmuteCommand extends UntimeoutCommand {
  public constructor(context: Command.Context, options: Command.Options) {
    super(context, options, { name: 'unmute', description: "Remove a member's timeout (same as /untimeout)." });
  }
}
