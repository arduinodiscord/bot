import { Events, Listener } from '@sapphire/framework';
import {
  ChannelType,
  EmbedBuilder,
  PermissionFlagsBits,
  type GuildMember,
  type GuildTextBasedChannel,
  type Message,
  type Role,
} from 'discord.js';
import universalEmbed from '../utils/embed';
import { isHomeGuild } from '../utils/homeGuild';
import { automodConfig } from '../utils/config';
import { Cooldown } from '../utils/cooldown';
import { isHelper } from '../utils/roles';
import { MAX_QUOTES_PER_MESSAGE, linkQuotes, quoteLimit } from '../utils/linkQuotes';

// Matches https://discord.com/channels/<guild>/<channel>/<message> (and the
// canary/ptb subdomains). IDs are 17-20 digits to be future-proof.
const MESSAGE_LINK =
  /https?:\/\/(?:canary\.|ptb\.)?discord\.com\/channels\/(\d{17,20})\/(\d{17,20})\/(\d{17,20})/g;

/** One quote batch per user per 30s (helpers and staff exempt). */
const cooldown = new Cooldown(30_000);

/** What someone needs to be able to read a message in a channel. */
const READ_PERMISSIONS = [
  PermissionFlagsBits.ViewChannel,
  PermissionFlagsBits.ReadMessageHistory,
];

/**
 * When a user posts a link to another message in this server, re-posts that
 * message's content inline as a quote embed for context. Same-guild only.
 *
 * The bot can read channels most members can't (staff/mod channels), so a
 * linked message is only quoted when its channel is readable by BOTH the
 * poster and the @everyone role — i.e. it is public. Otherwise anyone could
 * leak a private channel by pasting a link to it somewhere public. Private
 * threads are never quoted; public threads use their parent's permissions.
 */
export class MessageLinkEmbedListener extends Listener {
  public constructor(context: Listener.Context, options: Listener.Options) {
    super(context, { ...options, event: Events.MessageCreate });
  }

  public async run(message: Message) {
    if (!message.inGuild() || message.author.bot) return;
    if (!isHomeGuild(message.guildId)) return;

    const matches = [...message.content.matchAll(MESSAGE_LINK)];
    if (matches.length === 0) return;

    const member =
      message.member ??
      (await message.guild.members.fetch(message.author.id).catch(() => null));
    if (!member) return;

    // One quote batch per user per cooldown, so link dumps can't flood a
    // channel. Helpers and staff are exempt.
    const exempt = isHelper(member);
    if (!exempt && cooldown.remaining(member.id) > 0) return;
    const limit = exempt
      ? MAX_QUOTES_PER_MESSAGE
      : quoteLimit(member.joinedTimestamp, Date.now(), automodConfig.newMemberWindowMs);

    const seen = new Set<string>();
    let posted = 0;

    for (const [, guildId, channelId, messageId] of matches) {
      if (posted >= limit) break;
      if (guildId !== message.guildId || seen.has(messageId)) continue;
      seen.add(messageId);

      const channel = await message.client.channels
        .fetch(channelId)
        .catch(() => null);
      if (!channel?.isTextBased() || channel.isDMBased()) continue;
      if (channel.guildId !== message.guildId) continue;
      if (!isPubliclyReadable(channel, member, message.guild.roles.everyone))
        continue;

      const linked = await channel.messages.fetch(messageId).catch(() => null);
      if (!linked || (!linked.content && linked.embeds.length === 0)) continue;

      const embed = new EmbedBuilder(universalEmbed)
        .setAuthor({
          name: `${linked.author.tag} said:`,
          iconURL: linked.author.displayAvatarURL(),
        })
        .setDescription(linked.content || '*[no text content]*')
        .setFooter({
          text: `Quoted by ${message.author.tag}. Open the link for full context.`,
        })
        .setTimestamp(linked.createdAt);

      const sent = await message.channel
        .send({ embeds: [embed], allowedMentions: { parse: [] } })
        .catch(() => null);
      if (sent) {
        posted++;
        linkQuotes.add(message.id, message.channelId, sent.id);
      }
    }
    if (posted > 0 && !exempt) cooldown.record(member.id);
  }
}

/**
 * True only when both the poster and @everyone can view the channel and read
 * its history. Threads inherit visibility from their parent; private threads
 * are membership-gated, so they are always treated as private.
 */
function isPubliclyReadable(
  channel: GuildTextBasedChannel,
  member: GuildMember,
  everyone: Role
): boolean {
  if (channel.type === ChannelType.PrivateThread) return false;
  const target = channel.isThread() ? channel.parent : channel;
  if (!target) return false;
  return (
    target.permissionsFor(everyone)?.has(READ_PERMISSIONS) === true &&
    target.permissionsFor(member)?.has(READ_PERMISSIONS) === true
  );
}
