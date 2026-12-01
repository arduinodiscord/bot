import { EmbedBuilder, type APIEmbed } from 'discord.js';
import universalEmbed from './embed';

/**
 * The bot-commands channel guide that the bot keeps near the bottom of the
 * channel (a "sticky" message). Moved back down once enough other messages
 * have pushed it up, but never more often than the minimum interval.
 */

/** Title that identifies the guide among the bot's messages (also after a restart). */
export const STICKY_TITLE = 'Bot commands';

export function stickyEmbed(): APIEmbed {
  return new EmbedBuilder(universalEmbed)
    .setTitle(STICKY_TITLE)
    .setDescription(
      [
        'Type `/` to see every command. The ones people use most:',
        '',
        '`/tag` posts a short guide on a common problem, e.g. `/tag name:avrdude` or `/tag name:codeblock`.',
        '`/calc` does electronics maths: Ohm\'s law, resistor colours, LED resistors, voltage dividers, RC timing, Arduino timers and more.',
        '`/openposts` lists help posts that are still waiting for an answer.',
        '`/solved` closes your help post once it is fixed (run it inside the post).',
        'Right-click a message > Apps > **Explain error** to get a breakdown of a common compiler or upload error.',
        '`/about` shows the bot version and source code.',
        '',
        'Need help with a project? Ask in a help channel, not here.',
      ].join('\n')
    )
    .toJSON();
}

export interface StickyState {
  /** Messages from others since the guide was last posted. */
  since: number;
  /** When the guide was last posted (ms). */
  postedAt: number;
}

/**
 * Whether to move the guide down now, given the state and settings. Returns
 * 'now', 'later' (enough messages, but too soon: try again when the interval
 * has passed) or 'no'.
 */
export function stickyDecision(
  state: StickyState,
  now: number,
  opts: { minMessages: number; minIntervalMs: number }
): 'now' | 'later' | 'no' {
  if (state.since < opts.minMessages) return 'no';
  return now - state.postedAt >= opts.minIntervalMs ? 'now' : 'later';
}
