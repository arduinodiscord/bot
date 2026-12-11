import { ActivityType, type Client, type PresenceData } from 'discord.js';
import { DATABASE_URL, modmailConfig } from './config';
import { version } from '../../package.json';

/** Status line shown while modmail is on, so members know they can DM the bot. */
export const MODMAIL_STATUS = 'DM me to message the mods';

/**
 * The bot's presence: a custom status inviting DMs while modmail is on (it
 * needs the database and modmail.channelId), otherwise the /tag hint.
 */
export function botPresence(): PresenceData {
  const modmailOn = Boolean(DATABASE_URL && modmailConfig.channelId);
  return {
    activities: [
      modmailOn
        ? { name: 'Custom Status', state: `📬 ${MODMAIL_STATUS}`, type: ActivityType.Custom }
        : { name: `/tag • v${version}`, type: ActivityType.Watching },
    ],
  };
}

/**
 * Apply botPresence(). Also stored as the client's initial presence, which
 * discord.js sends again when it has to re-identify after a reconnect.
 */
export function refreshBotPresence(client: Client<true>): void {
  const presence = botPresence();
  client.options.presence = presence;
  client.user.setPresence(presence);
}
