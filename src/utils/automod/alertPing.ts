import type { MessageMentionOptions } from 'discord.js';
import { config } from '../config';

/**
 * Add an @here ping to an alert posted in the mod log (logs.modChannelId),
 * when logs.modAlertPing is on: the alerts carry action buttons, so someone
 * should look now. Only for new alerts; edits to an open alert (more raiders
 * joining it) never ping again. Needs the bot to have "Mention @everyone,
 * @here and All Roles" in that channel, or Discord posts it without the ping.
 */
export function withAlertPing<T extends { content?: string | null; allowedMentions?: MessageMentionOptions }>(
  payload: T
): T {
  if (!config.modAlertPing) return payload;
  return {
    ...payload,
    content: payload.content ? `@here ${payload.content}` : '@here',
    allowedMentions: { ...payload.allowedMentions, parse: ['everyone'] },
  } as T;
}
