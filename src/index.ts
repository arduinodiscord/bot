import { SapphireClient, Logger, LogLevel } from '@sapphire/framework';
import { ActivityType, GatewayIntentBits, Partials } from 'discord.js';
import { BOT_TOKEN } from './utils/config';
import { version } from '../package.json';

const logger = new Logger(LogLevel.Info);

const client = new SapphireClient({
  intents: [
    GatewayIntentBits.Guilds,
    GatewayIntentBits.GuildMessages,
    GatewayIntentBits.GuildMembers,
    GatewayIntentBits.GuildInvites,
    GatewayIntentBits.MessageContent,
    // Modmail: members DM the bot to reach staff (src/listeners/modmailDm.ts).
    GatewayIntentBits.DirectMessages,
  ],
  // Leave events for members not in the cache (most of a 41k-member server)
  // are only emitted as partials; without these they are silently dropped.
  // Channel: DM channels are never cached up front, so without it the first
  // DM from a member (modmail) is dropped.
  partials: [Partials.GuildMember, Partials.User, Partials.Channel],
  presence: {
    activities: [{ name: `/tag • v${version}`, type: ActivityType.Watching }],
  },
});

logger.info('Attempting to connect to discord client...');
void client.login(BOT_TOKEN);
