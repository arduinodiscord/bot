import { Events, Listener } from '@sapphire/framework';
import type { GuildMember, PartialGuildMember } from 'discord.js';
import { MEMBER_LOG_CHANNEL_ID } from '../utils/config';
import { isHomeGuild } from '../utils/homeGuild';
import { buildMemberUpdateEmbed, diffMember, type MemberSnapshot } from '../utils/modlog/memberLog';
import { authorOf, sendToLogChannel } from '../utils/modlog/discord';

const snapshot = (member: GuildMember): MemberSnapshot => ({
  nickname: member.nickname,
  roleIds: member.roles.cache.filter((role) => role.id !== member.guild.id).map((role) => role.id),
  timeoutUntil: member.communicationDisabledUntilTimestamp,
});

/**
 * Log nickname, role and timeout changes to MEMBER_LOG_CHANNEL_ID (falls back
 * to JOIN_LEAVE_LOG_CHANNEL_ID). When the old member was not cached only an
 * active timeout can be reported.
 */
export class GuildMemberUpdateLogListener extends Listener {
  public constructor(context: Listener.Context, options: Listener.Options) {
    super(context, { ...options, event: Events.GuildMemberUpdate });
  }

  public async run(oldMember: GuildMember | PartialGuildMember, newMember: GuildMember) {
    if (!MEMBER_LOG_CHANNEL_ID || !isHomeGuild(newMember.guild.id)) return;
    if (newMember.user.bot) return;

    const before = oldMember.partial ? null : snapshot(oldMember);
    const changes = diffMember(before, snapshot(newMember), Date.now());
    if (changes.length === 0) return;

    const user = authorOf(newMember.user);
    if (!user) return;
    await sendToLogChannel(MEMBER_LOG_CHANNEL_ID, {
      embeds: [buildMemberUpdateEmbed(user, changes, before === null)],
    });
  }
}
