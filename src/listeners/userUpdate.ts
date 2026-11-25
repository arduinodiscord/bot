import { Events, Listener } from '@sapphire/framework';
import type { PartialUser, User } from 'discord.js';
import { MEMBER_LOG_CHANNEL_ID, SERVER_ID } from '../utils/config';
import { buildMemberUpdateEmbed, diffUser } from '../utils/modlog/memberLog';
import { authorOf, sendToLogChannel } from '../utils/modlog/discord';

/**
 * Log username and display-name changes. discord.js emits userUpdate when a
 * member update from any shared guild carries changed user data, so only log
 * users who are cached members of the home guild.
 */
export class UserUpdateLogListener extends Listener {
  public constructor(context: Listener.Context, options: Listener.Options) {
    super(context, { ...options, event: Events.UserUpdate });
  }

  public async run(oldUser: User | PartialUser, newUser: User) {
    if (!MEMBER_LOG_CHANNEL_ID || newUser.bot || oldUser.partial) return;
    const guild = this.container.client.guilds.cache.get(SERVER_ID);
    if (!guild?.members.cache.has(newUser.id)) return;

    const changes = diffUser(
      { username: oldUser.username, globalName: oldUser.globalName },
      { username: newUser.username, globalName: newUser.globalName }
    );
    if (changes.length === 0) return;

    const user = authorOf(newUser);
    if (!user) return;
    await sendToLogChannel(MEMBER_LOG_CHANNEL_ID, { embeds: [buildMemberUpdateEmbed(user, changes)] });
  }
}
