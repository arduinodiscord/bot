import type { APIEmbed } from 'discord.js';
import { resolveTag } from '../resolveTag';
import tags from '../tags';

/**
 * Snippets are saved replies for /snippet. Two sources share one namespace:
 * the bot's existing tags (sent to the member as the tag's own embeds) and
 * staff-defined text snippets stored in ModmailSnippet (sent like a /reply).
 */

/** Allowed custom snippet names: lowercase, digits, - and _, max 32. */
export const SNIPPET_NAME_PATTERN = /^[a-z0-9][a-z0-9_-]{0,31}$/;

/** Longest custom snippet body (fits a reply embed's description). */
export const SNIPPET_CONTENT_MAX = 4000;

/** Validate a new custom snippet name. Returns a refusal or null. */
export function snippetNameProblem(
  name: string,
  tagNames: readonly string[] = Object.keys(tags)
): string | null {
  if (!SNIPPET_NAME_PATTERN.test(name))
    return 'Snippet names use lowercase letters, digits, - and _ (max 32 characters).';
  if (tagNames.includes(name))
    return `\`${name}\` is already a tag, and tags work as snippets already. Pick another name.`;
  return null;
}

/** Flatten an embed to text for the transcript. */
export function embedToText(embed: APIEmbed): string {
  const parts: string[] = [];
  if (embed.title) parts.push(`**${embed.title}**`);
  if (embed.description) parts.push(embed.description);
  for (const field of embed.fields ?? []) parts.push(`${field.name}\n${field.value}`);
  if (embed.image?.url) parts.push(`[image] ${embed.image.url}`);
  return parts.join('\n\n');
}

/** A tag rendered for a member's DMs. */
export interface RenderedTagSnippet {
  content?: string;
  embeds: APIEmbed[];
  /** Plain-text form stored in the transcript. */
  text: string;
}

/**
 * Render a tag as a snippet for the member. Buttons are dropped: tag buttons
 * only work inside the server. Returns null for unknown tags.
 */
export function renderTagSnippet(name: string, userId?: string): RenderedTagSnippet | null {
  const payload = resolveTag(name, userId);
  if (!payload) return null;
  const embeds = (payload.embeds ?? []).map((e) => e.toJSON());
  const text = [payload.content ?? '', ...embeds.map(embedToText)]
    .filter((s) => s.trim())
    .join('\n\n');
  return { ...(payload.content ? { content: payload.content } : {}), embeds, text: `[tag ${name}]\n${text}` };
}

export interface SnippetChoice {
  name: string;
  value: string;
}

/**
 * Autocomplete choices for /snippet send: custom snippets first, then tags,
 * filtered by what the moderator typed. At most 25 (Discord's limit).
 */
export function snippetChoices(
  typed: string,
  customNames: readonly string[],
  tagNames: readonly string[] = Object.keys(tags)
): SnippetChoice[] {
  const query = typed.trim().toLowerCase();
  const matches = (name: string) => !query || name.includes(query);
  const custom = [...customNames].sort().filter(matches).map((name) => ({ name: `${name} (snippet)`, value: name }));
  const tagChoices = [...tagNames].sort().filter(matches).map((name) => ({ name: `${name} (tag)`, value: name }));
  return [...custom, ...tagChoices].slice(0, 25);
}
