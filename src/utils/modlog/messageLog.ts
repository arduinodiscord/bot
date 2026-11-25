import { EmbedBuilder, type APIEmbed } from 'discord.js';
import { EMBED_LIMITS } from '../embedLimits';
import { joinLinesWithin, truncate } from './format';

/**
 * Pure helpers for the message edit/delete log. Message text only ever passes
 * through here on its way into an embed or an in-memory .txt attachment sent
 * to the private log channel. Nothing here persists it.
 */

const EDIT_COLOR = 0xf08c00; // amber
const DELETE_COLOR = 0xe03131; // red
const BULK_COLOR = 0xa61e4d; // dark red

/** Per-section cap so before + after (+ headings) always fit one description. */
const SECTION_MAX = 1900;

/**
 * How recent an edit must be for an uncached message (old text unknown) to be
 * logged. Discord also sends MESSAGE_UPDATE for embed unfurls, which keep the
 * old `edited_timestamp`; only a fresh timestamp means a real edit just
 * happened.
 */
export const UNCACHED_EDIT_FRESH_MS = 60_000;

export interface LogScope {
  guildId: string | null;
  channelId: string;
  /** Parent channel for threads/forum posts, so ignoring a parent covers them. */
  parentId: string | null;
  /** Null when unknown (an uncached partial message). */
  authorBot: boolean | null;
  webhookId: string | null;
  /** System messages (pins, joins, thread starters). Null when unknown. */
  system: boolean | null;
}

export interface IgnoreOptions {
  homeGuildId: string;
  /** Log channels themselves plus LOG_IGNORE_CHANNEL_IDS. */
  ignoredChannelIds: ReadonlySet<string>;
}

/** Whether a message event should be skipped by the edit/delete log. */
export function isIgnoredForLogs(scope: LogScope, options: IgnoreOptions): boolean {
  if (!scope.guildId || scope.guildId !== options.homeGuildId) return true; // DMs and other guilds
  if (scope.authorBot === true) return true;
  if (scope.webhookId) return true;
  if (scope.system === true) return true;
  if (options.ignoredChannelIds.has(scope.channelId)) return true;
  if (scope.parentId && options.ignoredChannelIds.has(scope.parentId)) return true;
  return false;
}

/**
 * Whether an update is a real content edit worth logging.
 *
 * - Cached old message: log only when the text actually changed (embed
 *   unfurls and pin/flag updates leave it unchanged).
 * - Uncached old message (`before` null): the old text is unknown, so log only
 *   when Discord stamped the edit within the last minute.
 */
export function shouldLogEdit(
  before: string | null,
  after: string | null,
  editedAt: number | null,
  now: number
): boolean {
  if (after === null) return false;
  if (before !== null) return before !== after;
  return editedAt !== null && now - editedAt >= 0 && now - editedAt <= UNCACHED_EDIT_FRESH_MS;
}

export interface LogAuthor {
  id: string;
  tag: string;
  avatarUrl?: string | null;
}

export interface LogAttachment {
  name: string;
  url: string;
}

export const jumpLink = (guildId: string, channelId: string, messageId: string): string =>
  `https://discord.com/channels/${guildId}/${channelId}/${messageId}`;

const NOT_CACHED = '*Content unavailable (the message was not in the bot\'s cache).*';
const NO_TEXT = '*(no text)*';

const section = (text: string | null): string =>
  text === null ? NOT_CACHED : text.length === 0 ? NO_TEXT : truncate(text, SECTION_MAX);

function baseEmbed(author: LogAuthor | null, title: string, color: number): EmbedBuilder {
  const embed = new EmbedBuilder().setTitle(title).setColor(color).setTimestamp();
  if (author)
    embed.setAuthor({
      name: truncate(`${author.tag} (${author.id})`, EMBED_LIMITS.authorName),
      iconURL: author.avatarUrl ?? undefined,
    });
  else embed.setAuthor({ name: 'Unknown author' });
  return embed;
}

export interface EditLogInput {
  guildId: string;
  channelId: string;
  messageId: string;
  author: LogAuthor;
  /** Null when the previous version was not cached. */
  before: string | null;
  after: string;
}

export function buildEditLogEmbed(input: EditLogInput): APIEmbed {
  return baseEmbed(input.author, 'Message edited', EDIT_COLOR)
    .setDescription(`**Before**\n${section(input.before)}\n\n**After**\n${section(input.after)}`)
    .addFields(
      { name: 'Author', value: `<@${input.author.id}>`, inline: true },
      { name: 'Channel', value: `<#${input.channelId}>`, inline: true },
      {
        name: 'Message',
        value: `[Jump to message](${jumpLink(input.guildId, input.channelId, input.messageId)})`,
        inline: true,
      }
    )
    .setFooter({ text: `User ID: ${input.author.id} • Message ID: ${input.messageId}` })
    .toJSON();
}

export interface DeleteLogInput {
  guildId: string;
  channelId: string;
  messageId: string;
  /** Null when the message was not cached and the author is unknown. */
  author: LogAuthor | null;
  /** Null when the message was not cached. */
  content: string | null;
  attachments: LogAttachment[];
  createdAt: number | null;
}

export function buildDeleteLogEmbed(input: DeleteLogInput): APIEmbed {
  const embed = baseEmbed(input.author, 'Message deleted', DELETE_COLOR)
    .setDescription(`**Content**\n${section(input.content)}`)
    .addFields(
      { name: 'Author', value: input.author ? `<@${input.author.id}>` : 'Unknown', inline: true },
      { name: 'Channel', value: `<#${input.channelId}>`, inline: true }
    );
  if (input.createdAt !== null)
    embed.addFields({ name: 'Sent', value: `<t:${Math.floor(input.createdAt / 1000)}:R>`, inline: true });
  if (input.attachments.length > 0)
    embed.addFields({
      name: `Attachments (${input.attachments.length})`,
      value: joinLinesWithin(
        input.attachments.map((a) => `[${truncate(a.name, 100)}](${a.url})`),
        EMBED_LIMITS.fieldValue
      ),
    });
  return embed
    .setFooter({
      text: `${input.author ? `User ID: ${input.author.id} • ` : ''}Message ID: ${input.messageId}`,
    })
    .toJSON();
}

export interface BulkMessage {
  id: string;
  author: LogAuthor | null;
  content: string | null;
  attachments: LogAttachment[];
  createdAt: number | null;
}

/**
 * Plain-text transcript of the cached messages in a bulk delete, oldest
 * first. Built in memory and sent as an attachment; never written to disk.
 * Returns null when no message text was cached.
 */
export function buildBulkTranscript(channelLabel: string, messages: BulkMessage[]): string | null {
  const known = messages.filter((m) => m.content !== null || m.attachments.length > 0);
  if (known.length === 0) return null;
  const sorted = [...known].sort((a, b) => (a.createdAt ?? 0) - (b.createdAt ?? 0));
  const lines = [`Bulk delete in ${channelLabel}: ${sorted.length} cached message(s)`, ''];
  for (const m of sorted) {
    const when = m.createdAt !== null ? new Date(m.createdAt).toISOString() : 'unknown time';
    const who = m.author ? `${m.author.tag} (${m.author.id})` : 'unknown author';
    lines.push(`[${when}] ${who}: ${m.content ?? ''}`);
    for (const a of m.attachments) lines.push(`    [attachment] ${a.name} ${a.url}`);
  }
  return lines.join('\n') + '\n';
}

export interface BulkLogInput {
  channelId: string;
  total: number;
  /** Messages the bot had cached (and that pass the ignore rules). */
  cached: BulkMessage[];
  hasTranscript: boolean;
}

export function buildBulkDeleteEmbed(input: BulkLogInput): APIEmbed {
  const counts = new Map<string, number>();
  for (const m of input.cached) {
    const key = m.author ? `<@${m.author.id}>` : 'Unknown author';
    counts.set(key, (counts.get(key) ?? 0) + 1);
  }
  const authors = [...counts.entries()]
    .sort((a, b) => b[1] - a[1])
    .map(([who, n]) => `${who}: ${n}`);

  const embed = new EmbedBuilder()
    .setTitle('Messages bulk deleted')
    .setColor(BULK_COLOR)
    .setTimestamp()
    .setDescription(
      `**${input.total}** message(s) deleted in <#${input.channelId}>. ` +
        `${input.cached.length} from members were in the bot's cache` +
        (input.hasTranscript ? '; their text is in the attached file.' : '.')
    );
  if (authors.length > 0)
    embed.addFields({ name: 'Authors (cached messages)', value: joinLinesWithin(authors, EMBED_LIMITS.fieldValue) });
  return embed.toJSON();
}
