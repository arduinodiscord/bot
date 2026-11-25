#!/usr/bin/env node
// Creates the channels every feature needs in a TEST server and stores their
// ids as settings (the same store `npm run settings` edits), so a dev copy of
// the bot can be run with everything enabled. A running bot picks them up live.
//
// Usage (needs BOT_TOKEN and DATABASE_URL in .env, migrations applied, and a
// build: `npm run build`; the bot must be in the server with Administrator):
//   node scripts/setup-test-server.mjs --server <test server id>
// Without --server it uses the stored core.serverId setting.
//
// Safe to re-run: channels are found by name and reused, and only the
// settings below are written. Refuses to run against the Arduino server.
import 'dotenv/config';
import { userInfo } from 'node:os';
import { ChannelType, Client, GatewayIntentBits, PermissionFlagsBits } from 'discord.js';
import pg from 'pg';

const ARDUINO_SERVER_ID = '420594746990526466';

const { PgSettingsRepo } = await import('../dist/src/utils/settings/repo.js').catch(() => {
  console.error('Run `npm run build` first (this script uses the compiled settings store).');
  process.exit(2);
});
const { validateEntry } = await import('../dist/src/utils/settings/values.js');

const { BOT_TOKEN, DATABASE_URL } = process.env;
if (!BOT_TOKEN || !DATABASE_URL) {
  console.error('Set BOT_TOKEN and DATABASE_URL in .env first.');
  process.exit(2);
}

const db = new pg.Client({ connectionString: DATABASE_URL });
await db.connect();
const repo = new PgSettingsRepo(db);

const flag = process.argv.indexOf('--server');
const stored = (await repo.load()).find((row) => row.key === 'core.serverId')?.value;
const SERVER_ID = flag >= 0 ? process.argv[flag + 1] : stored;
if (!SERVER_ID) {
  console.error('Pass --server <test server id> (or set core.serverId with `npm run settings -- set core.serverId <id>`).');
  await db.end();
  process.exit(2);
}
if (SERVER_ID === ARDUINO_SERVER_ID) {
  console.error('That is the real Arduino server. This script is for a test server only.');
  await db.end();
  process.exit(2);
}

/** [setting key, channel name, type, staff-only] */
const CHANNELS = [
  ['logs.modChannelId', 'automod-log', ChannelType.GuildText, true],
  ['logs.modActionChannelId', 'mod-actions', ChannelType.GuildText, true],
  ['logs.messageChannelId', 'message-log', ChannelType.GuildText, true],
  ['logs.memberChannelId', 'member-log', ChannelType.GuildText, true],
  ['logs.joinLeaveChannelId', 'join-leave', ChannelType.GuildText, true],
  ['modmail.channelId', 'modmail', ChannelType.GuildText, true],
  ['modmail.logChannelId', 'modmail-log', ChannelType.GuildText, true],
  ['core.botCommandsChannelId', 'bot-commands', ChannelType.GuildText, false],
  ['help.channelIds', 'help', ChannelType.GuildForum, false],
  [null, 'general', ChannelType.GuildText, false],
  [null, 'off-topic', ChannelType.GuildText, false],
];

const client = new Client({ intents: [GatewayIntentBits.Guilds] });
await client.login(BOT_TOKEN);
try {
  const guild = await client.guilds.fetch(SERVER_ID);
  const existing = await guild.channels.fetch();
  const find = (name, type) => existing.find((c) => c?.name === name && c.type === type);

  const category =
    find('bot-test', ChannelType.GuildCategory) ??
    (await guild.channels.create({ name: 'bot-test', type: ChannelType.GuildCategory }));

  const settings = { 'core.serverId': SERVER_ID };
  for (const [key, name, type, staffOnly] of CHANNELS) {
    let channel = find(name, type);
    if (!channel) {
      channel = await guild.channels.create({
        name,
        type,
        parent: category.id,
        // Staff channels: hidden from @everyone, visible to the bot.
        permissionOverwrites: staffOnly
          ? [
              { id: guild.roles.everyone.id, deny: [PermissionFlagsBits.ViewChannel] },
              { id: client.user.id, allow: [PermissionFlagsBits.ViewChannel] },
            ]
          : [],
      });
      console.log(`created #${name}`);
    } else console.log(`reusing #${name}`);
    if (key) settings[key] = key === 'help.channelIds' ? [channel.id] : channel.id;
  }

  // Validate everything, then write in one transaction (the running bot is notified).
  const changes = Object.entries(settings).map(([key, value]) => {
    const result = validateEntry(key, value);
    if (!result.ok) throw new Error(`${key}: ${result.error}`);
    return { key, value: result.value };
  });
  const applied = await repo.apply(changes, `cli:${userInfo().username} (setup-test-server)`, 'cli');
  console.log(`\nStored ${changes.length} settings (${applied.length} changed). Check with: npm run settings -- list (a changed core.serverId needs a bot restart)`);
} finally {
  await client.destroy();
  await db.end();
}
