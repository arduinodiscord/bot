import { Events, Listener, container } from '@sapphire/framework';
import type { PartialUser, User } from 'discord.js';
import { config } from '../utils/config';
import { runNameCheck } from '../utils/automod/rules/run';

/** The "invite in name" check again when a member changes their username or display name. */
export class AutomodUserNameChangeListener extends Listener {
  public constructor(context: Listener.Context, options: Listener.Options) {
    super(context, { ...options, event: Events.UserUpdate });
  }

  public async run(oldUser: User | PartialUser, newUser: User) {
    if (newUser.bot || oldUser.partial) return;
    if (oldUser.username === newUser.username && oldUser.globalName === newUser.globalName) return;
    const guild = this.container.client.guilds.cache.get(config.serverId);
    const member = guild && (guild.members.cache.get(newUser.id) ?? (await guild.members.fetch(newUser.id).catch(() => null)));
    if (!member) return;
    await runNameCheck(member).catch((error) =>
      container.logger.error('Automod rules: checking a changed username failed:', error)
    );
  }
}
