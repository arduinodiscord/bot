import { Events, Listener, container } from '@sapphire/framework';
import type { GuildMember } from 'discord.js';
import { config } from '../utils/config';
import { isAutomodImmune } from '../utils/automod/console';
import { enforceHit } from '../utils/automod/rules/enforce';
import { evaluateMemberNames } from '../utils/automod/rules/evaluate';
import { homeInviteContext, rulesActive } from '../utils/automod/rules/run';

/**
 * Spam trigger "invite in username": a joining member whose username, global
 * display name or server nickname carries an invite to another server gets
 * the Spam treatment (violation, timeout, DM, alert). Runs beside the
 * join-log listener in memberAdd.ts.
 */
export class AutomodJoinNameListener extends Listener {
  public constructor(context: Listener.Context, options: Listener.Options) {
    super(context, { ...options, event: Events.GuildMemberAdd });
  }

  public async run(member: GuildMember) {
    if (!rulesActive() || member.guild.id !== config.serverId || member.user.bot) return;
    if (isAutomodImmune(member)) return;
    try {
      const hit = await evaluateMemberNames(
        [member.user.username, member.user.globalName, member.nickname],
        () => homeInviteContext(member.guild)
      );
      if (!hit) return;
      await enforceHit({ guild: member.guild, userId: member.id, member }, hit);
    } catch (error) {
      container.logger.error('Automod rules: checking a new member name failed:', error);
    }
  }
}
