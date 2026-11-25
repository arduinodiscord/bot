#!/usr/bin/env node
// Creates the channels every feature needs in a TEST server and writes their
// ids into .env, so a dev copy of the bot can be run with everything enabled.
//
// Usage (needs BOT_TOKEN and SERVER_ID in .env; the bot must be in that server
// with Administrator):
//   node scripts/setup-test-server.mjs
//
// Safe to re-run: channels are found by name and reused, and only the keys
// below are rewritten in .env. Refuses to run against the Arduino server.
import { readFileSync, writeFileSync } from 'node:fs';
import 'dotenv/config';
import { ChannelType, Client, GatewayIntentBits, PermissionFlagsBits } from 'discord.js';

const ARDUINO_SERVER_ID = '420594746990526466';
const { BOT_TOKEN, SERVER_ID } = process.env;
if (!BOT_TOKEN || !SERVER_ID) {
  console.error('Set BOT_TOKEN and SERVER_ID (the test server) in .env first.');
  process.exit(2);
}
if (SERVER_ID === ARDUINO_SERVER_ID) {
  console.error('SERVER_ID is the real Arduino server. This script is for a test server only.');
  process.exit(2);
}

/** [env key, channel name, type, staff-only] */
const CHANNELS = [
  ['MOD_LOG_CHANNEL_ID', 'automod-log', ChannelType.GuildText, true],
  ['MOD_ACTION_LOG_CHANNEL_ID', 'mod-actions', ChannelType.GuildText, true],
  ['MESSAGE_LOG_CHANNEL_ID', 'message-log', ChannelType.GuildText, true],
  ['MEMBER_LOG_CHANNEL_ID', 'member-log', ChannelType.GuildText, true],
  ['JOIN_LEAVE_LOG_CHANNEL_ID', 'join-leave', ChannelType.GuildText, true],
  ['MODMAIL_CHANNEL_ID', 'modmail', ChannelType.GuildText, true],
  ['MODMAIL_LOG_CHANNEL_ID', 'modmail-log', ChannelType.GuildText, true],
  ['BOT_COMMANDS_CHANNEL_ID', 'bot-commands', ChannelType.GuildText, false],
  ['HELP_CHANNEL_IDS', 'help', ChannelType.GuildForum, false],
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

  const ids = {};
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
    if (key) ids[key] = channel.id;
  }

  // Rewrite only our keys in .env; everything else (including the token) is left as is.
  const path = '.env';
  let env = readFileSync(path, 'utf8');
  for (const [key, value] of Object.entries(ids)) {
    const line = `${key}=${value}`;
    const re = new RegExp(`^#?\\s*${key}=.*$`, 'm');
    env = re.test(env) ? env.replace(re, line) : `${env.trimEnd()}\n${line}\n`;
  }
  writeFileSync(path, env);
  console.log(`\nWrote ${Object.keys(ids).length} channel ids to .env.`);
} finally {
  await client.destroy();
}
