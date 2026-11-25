import { Events, Listener } from '@sapphire/framework';
import { ChannelType, PermissionFlagsBits, type Client } from 'discord.js';
import { DATABASE_URL, SERVER_ID, modmailConfig } from '../utils/config';
import { startModmailSweep } from '../utils/modmail/sweep';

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
    if (!modmailConfig.channelId) {
      logger.info('Modmail: disabled (MODMAIL_CHANNEL_ID is not set).');
      return;
    }
    if (!DATABASE_URL) {
      logger.warn(
        'Modmail: disabled. It needs DATABASE_URL (tickets, transcripts and blocks are stored in Postgres); DMs to the bot are ignored.'
      );
      return;
    }
    logger.info(
      `Modmail: enabled in channel ${modmailConfig.channelId} (active once the database connects).`
    );
    startModmailSweep(client);
    await this.checkChannels(client).catch((error) =>
      logger.warn('Modmail: startup permission check failed to run:', error)
    );
  }

  private async checkChannels(client: Client<true>): Promise<void> {
    const { logger } = this.container;
    const guild = await client.guilds.fetch(SERVER_ID).catch(() => null);
    if (!guild) return;
    const me = guild.members.me ?? (await guild.members.fetchMe().catch(() => null));
    if (!me) return;

    const channel = await guild.channels.fetch(modmailConfig.channelId).catch(() => null);
    if (!channel) {
      logger.warn(`Modmail: MODMAIL_CHANNEL_ID ${modmailConfig.channelId} not found in ${guild.name}.`);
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
      if (!logChannel) logger.warn(`Modmail: MODMAIL_LOG_CHANNEL_ID ${modmailConfig.logChannelId} not found.`);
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
      logger.warn('Modmail: MODMAIL_LOG_CHANNEL_ID is not set; transcripts are kept in the database only.');
    }
  }
}
