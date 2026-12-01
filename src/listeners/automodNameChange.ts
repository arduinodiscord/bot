import { Events, Listener, container } from '@sapphire/framework';
import type { GuildMember, PartialGuildMember } from 'discord.js';
import { runNameCheck } from '../utils/automod/rules/run';

/** The "invite in name" check again when a member changes their server nickname. */
export class AutomodNameChangeListener extends Listener {
  public constructor(context: Listener.Context, options: Listener.Options) {
    super(context, { ...options, event: Events.GuildMemberUpdate });
  }

  public async run(oldMember: GuildMember | PartialGuildMember, newMember: GuildMember) {
    // Uncached old member: we can't tell what changed, so only check when there is a nickname.
    if (oldMember.partial ? !newMember.nickname : oldMember.nickname === newMember.nickname) return;
    await runNameCheck(newMember).catch((error) =>
      container.logger.error('Automod rules: checking a changed nickname failed:', error)
    );
  }
}
