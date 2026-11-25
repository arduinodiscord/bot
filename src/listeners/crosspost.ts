import { Events, Listener, container } from '@sapphire/framework';
import { EmbedBuilder, type Message } from 'discord.js';
import { config } from '../utils/config';
import universalEmbed from '../utils/embed';
import { isHomeGuild } from '../utils/homeGuild';

/**
 * Auto-publishes (crossposts) messages in configured announcement/feed channels
 * and logs the result, mirroring the legacy bot's behaviour. Disabled unless
 * crosspost.channelIds is set.
 */
export class CrosspostListener extends Listener {
  public constructor(context: Listener.Context, options: Listener.Options) {
    super(context, { ...options, event: Events.MessageCreate });
  }

  public async run(message: Message) {
    if (config.crosspostChannelIds.length === 0) return;
    if (!message.inGuild() || !isHomeGuild(message.guildId)) return;
    if (!config.crosspostChannelIds.includes(message.channelId)) return;
    if (!message.crosspostable) return;

    const channelName =
      'name' in message.channel ? message.channel.name : message.channelId;

    try {
      await message.crosspost();
      await this.log(`Auto-crossposted in #${channelName}`);
    } catch (error) {
      container.logger.error(`Auto-crosspost failed in #${channelName}:`, error);
      await this.log(
        `Failed to auto-crosspost in #${channelName}`,
        'Probably rate limited. Check the logs for details.'
      );
    }
  }

  private async log(title: string, description?: string): Promise<void> {
    if (!config.crosspostLogChannelId) return;
    const channel = await container.client.channels
      .fetch(config.crosspostLogChannelId)
      .catch(() => null);
    if (!channel?.isSendable()) return;

    const embed = new EmbedBuilder(universalEmbed)
      .setTitle(title)
      .setTimestamp();
    if (description) embed.setDescription(description);
    await channel.send({ embeds: [embed] }).catch(() => null);
  }
}
