import { Events, Listener, container } from '@sapphire/framework';
import type { GuildMember } from 'discord.js';
import { runNameCheck } from '../utils/automod/rules/run';

/**
 * Spam trigger "invite in username": a joining member whose username, global
 * display name or server nickname carries an invite to another server gets
 * the Spam treatment (violation, timeout, DM, alert). Runs beside the
 * join-log listener in memberAdd.ts. Later name changes are checked by
 * automodNameChange.ts and automodUserNameChange.ts.
 */
export class AutomodJoinNameListener extends Listener {
  public constructor(context: Listener.Context, options: Listener.Options) {
    super(context, { ...options, event: Events.GuildMemberAdd });
  }

  public async run(member: GuildMember) {
    await runNameCheck(member).catch((error) =>
      container.logger.error('Automod rules: checking a new member name failed:', error)
    );
  }
}
