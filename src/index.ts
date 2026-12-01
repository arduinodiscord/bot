import { SapphireClient, Logger, LogLevel } from '@sapphire/framework';
import {
  ActivityType,
  GatewayIntentBits,
  Options,
  Partials,
  Sweepers,
  type Message,
} from 'discord.js';
import { BOT_TOKEN, DATABASE_URL } from './utils/env';
import { setSettingsLogger } from './utils/settings/store';
import { startSettingsSync } from './utils/settings/sync';
import { version } from '../package.json';

const logger = new Logger(LogLevel.Info);

if (!BOT_TOKEN) {
  logger.fatal('Missing required environment variable BOT_TOKEN.');
  process.exit(1);
}

const client = new SapphireClient({
  intents: [
    GatewayIntentBits.Guilds,
    GatewayIntentBits.GuildMessages,
    GatewayIntentBits.GuildMembers,
    GatewayIntentBits.GuildInvites,
    GatewayIntentBits.MessageContent,
    // Non-privileged: Discord AutoMod hits feed the automod Spam rule.
    GatewayIntentBits.AutoModerationExecution,
    // Modmail: members DM the bot to reach staff (src/listeners/modmailDm.ts).
    GatewayIntentBits.DirectMessages,
    // Non-privileged: audit log events, so bans/kicks/timeouts done with
    // Discord's own UI are recorded (src/listeners/auditLogModeration.ts).
    GatewayIntentBits.GuildModeration,
  ],
  // Leave events for members not in the cache (most of a 41k-member server)
  // are only emitted as partials; without these they are silently dropped.
  // Partials.Message: deletes/edits of messages the bot never cached (or lost
  // on restart) still arrive, so the message log can record them as
  // "content unavailable" instead of silently missing them.
  // Partials.Channel: DM channels are never cached up front, so without it the
  // first DM from a member (modmail) is dropped.
  partials: [Partials.GuildMember, Partials.User, Partials.Message, Partials.Channel],
  // The message cache is what lets the edit/delete log show old text. PRIVACY.md
  // promises it is held in memory for at most 24 hours: keep at most 200 per
  // channel, and every hour drop anything created more than 23 hours ago, so
  // no message outlives 24 hours. Sweeping by creation time (not the default
  // edited-or-created) keeps an edited message from extending its stay.
  makeCache: Options.cacheWithLimits({
    ...Options.DefaultMakeCacheSettings,
    MessageManager: 200,
  }),
  sweepers: {
    ...Options.DefaultSweeperSettings,
    messages: {
      interval: 3600,
      filter: Sweepers.filterByLifetime({
        lifetime: 23 * 3600,
        getComparisonTimestamp: (message: Message) => message.createdTimestamp,
      }),
    },
  },
  presence: {
    activities: [{ name: `/tag • v${version}`, type: ActivityType.Watching }],
  },
});

async function main(): Promise<void> {
  // Settings must be loaded before Sapphire loads its pieces (on login) and
  // before anything reads them; after this they stay live (LISTEN/NOTIFY + poll).
  setSettingsLogger({
    info: (m) => logger.info(m),
    warn: (m) => logger.warn(m),
    error: (m, e) => (e === undefined ? logger.error(m) : logger.error(m, e)),
  });
  await startSettingsSync(DATABASE_URL);

  logger.info('Attempting to connect to discord client...');
  try {
    await client.login(BOT_TOKEN);
  } catch (error) {
    // Usually a wrong BOT_TOKEN, or a privileged intent not enabled in the
    // Developer Portal. Exit so the container restarts instead of idling.
    logger.fatal(
      'Discord login failed. Check BOT_TOKEN and that the Server Members and Message Content intents are enabled:',
      error
    );
    process.exit(1);
  }
}

// Last-resort guards. A stray rejected promise is logged and the bot keeps
// running; an uncaught exception leaves the process in an unknown state, so
// it is logged and the process exits for the container to restart it cleanly.
process.on('unhandledRejection', (reason) => {
  logger.error('Unhandled promise rejection:', reason);
});
process.on('uncaughtException', (error) => {
  logger.fatal('Uncaught exception, exiting:', error);
  process.exit(1);
});

main().catch((error) => {
  logger.fatal('Startup failed:', error);
  process.exit(1);
});
