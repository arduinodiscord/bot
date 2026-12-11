import { Events, Listener } from '@sapphire/framework';
import { ChannelType, PermissionFlagsBits, type Client, type Guild } from 'discord.js';
import { config, DATABASE_URL, modmailConfig } from '../utils/config';
import { nonStaffViewers } from '../utils/modmail/permissions';
import { postModmailLog } from '../utils/modmail/service';
import { startModmailSweep } from '../utils/modmail/sweep';
import { onSettingChange } from '../utils/settings/store';
import { refreshBotPresence } from '../utils/presence';

const P = PermissionFlagsBits;

/**
 * Modmail startup: log whether it is on (and why not), check the channels'
 * permissions, and start the scheduled-close sweep. Separate from ready.ts so
 * the feature stays self-contained.
 */
export class ModmailReadyListener extends Listener {
  public constructor(context: Listener.Context, options: Listener.Options) {
    super(context, { ...options, once: true, event: Events.ClientReady });
  }

  public async run(client: Client<true>) {
    const { logger } = this.container;
    // The status tells members they can DM the bot, so it follows whether
    // modmail is on.
    refreshBotPresence(client);
    onSettingChange('modmail', (change) => {
      if (change.key === 'modmail.channelId') refreshBotPresence(client);
    });
    if (!DATABASE_URL) {
      if (modmailConfig.channelId)
        logger.warn(
          'Modmail: disabled. It needs DATABASE_URL (tickets, transcripts and blocks are stored in Postgres); DMs to the bot are ignored.'
        );
      return;
    }
    // The sweep is a no-op while modmail is unconfigured, so it can always
    // run: setting modmail.channelId later needs no restart.
    startModmailSweep(client);
    // Re-check whenever a modmail channel setting changes, so a bad live
    // change is reported right away.
    let pending: NodeJS.Timeout | null = null;
    const recheck = () => {
      if (pending) clearTimeout(pending);
      pending = setTimeout(() => void this.report(client), 2000);
    };
    onSettingChange('modmail', (change) => {
      if (change.key === 'modmail.channelId' || change.key === 'modmail.logChannelId') recheck();
    });
    // Who counts as staff changed: re-run the visibility check.
    onSettingChange('roles.moderatorRoleIds', recheck);
    await this.report(client);
  }

  private async report(client: Client<true>): Promise<void> {
    const { logger } = this.container;
    if (!modmailConfig.channelId) {
      logger.info('Modmail: disabled (modmail.channelId is not set).');
      return;
    }
    logger.info(
      `Modmail: enabled in channel ${modmailConfig.channelId} (active once the database connects).`
    );
    await this.checkChannels(client).catch((error) =>
      logger.warn('Modmail: startup permission check failed to run:', error)
    );
  }

  private async checkChannels(client: Client<true>): Promise<void> {
    const { logger } = this.container;
    const guild = await client.guilds.fetch(config.serverId).catch(() => null);
    if (!guild) return;
    const me = guild.members.me ?? (await guild.members.fetchMe().catch(() => null));
    if (!me) return;

    const channel = await guild.channels.fetch(modmailConfig.channelId).catch(() => null);
    if (!channel) {
      logger.warn(`Modmail: modmail.channelId ${modmailConfig.channelId} not found in ${guild.name}.`);
    } else if (channel.type !== ChannelType.GuildText && channel.type !== ChannelType.GuildForum) {
      logger.warn(`Modmail: #${channel.name} is not a text or forum channel; tickets can't be created.`);
    } else {
      const required: Array<[string, bigint]> = [
        ['ViewChannel', P.ViewChannel],
        ['SendMessages', P.SendMessages],
        ['SendMessagesInThreads', P.SendMessagesInThreads],
        ['ManageThreads (lock/archive, see private threads)', P.ManageThreads],
        ['EmbedLinks', P.EmbedLinks],
        ['AttachFiles (re-upload attachments)', P.AttachFiles],
        ['ReadMessageHistory', P.ReadMessageHistory],
      ];
      if (channel.type === ChannelType.GuildText)
        required.push(['CreatePrivateThreads', P.CreatePrivateThreads]);
      const perms = channel.permissionsFor(me);
      const gaps = required.filter(([, flag]) => !perms.has(flag)).map(([name]) => name);
      if (gaps.length > 0) logger.warn(`Modmail: #${channel.name} is missing ${gaps.join(', ')}.`);
    }

    if (modmailConfig.logChannelId) {
      const logChannel = await guild.channels.fetch(modmailConfig.logChannelId).catch(() => null);
      if (!logChannel) logger.warn(`Modmail: modmail.logChannelId ${modmailConfig.logChannelId} not found.`);
      else {
        const perms = logChannel.permissionsFor(me);
        const gaps = (
          [
            ['ViewChannel', P.ViewChannel],
            ['SendMessages', P.SendMessages],
            ['EmbedLinks', P.EmbedLinks],
            ['AttachFiles (transcripts)', P.AttachFiles],
          ] as Array<[string, bigint]>
        )
          .filter(([, flag]) => !perms.has(flag))
          .map(([name]) => name);
        if (gaps.length > 0) logger.warn(`Modmail: log channel #${logChannel.name} is missing ${gaps.join(', ')}.`);
      }
    } else {
      logger.warn('Modmail: modmail.logChannelId is not set; transcripts are kept in the database only.');
    }

    await this.checkVisibility(client, guild);
  }

  /**
   * Tickets must be staff-only. Warn (log + one message in the log channel)
   * when @everyone or a role that isn't a moderator role and lacks Moderate
   * Members can view the modmail channel or the log channel. In forum mode
   * every post is readable by anyone who can view the forum.
   */
  private async checkVisibility(client: Client<true>, guild: Guild): Promise<void> {
    await guild.roles.fetch().catch(() => undefined);
    const problems: string[] = [];
    const check = async (id: string, what: string) => {
      const channel = await guild.channels.fetch(id).catch(() => null);
      if (!channel) return;
      const viewers = nonStaffViewers(
        [...guild.roles.cache.values()].map((role) => ({
          id: role.id,
          name: role.name,
          canView: channel.permissionsFor(role).has(P.ViewChannel),
          isAdmin: role.permissions.has(P.Administrator),
          hasBanMembers: role.permissions.has(P.BanMembers),
          isOwnBotRole: role.tags?.botId === client.user.id,
        })),
        [...config.moderatorRoleIds, ...config.managerRoleIds],
        guild.id
      );
      if (viewers.length > 0)
        problems.push(`${what} <#${channel.id}> can be viewed by non-staff roles: ${viewers.join(', ')}.`);
    };
    await check(modmailConfig.channelId, 'The modmail channel');
    if (modmailConfig.logChannelId) await check(modmailConfig.logChannelId, 'The modmail log channel');
    if (problems.length === 0) return;
    const text =
      `Modmail privacy warning: ${problems.join(' ')} ` +
      'Tickets and transcripts should be visible to moderators only (roles.moderatorRoleIds and managers; not helpers).';
    this.container.logger.warn(text.replace(/<#(\d+)>/g, '$1'));
    await postModmailLog(client, text);
  }
}
