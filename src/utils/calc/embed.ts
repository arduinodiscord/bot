import type { APIEmbed } from 'discord.js';
import { EMBED_LIMITS } from '../embedLimits';
import type { CalcReply } from './format';

const clip = (text: string, max: number) => (text.length > max ? `${text.slice(0, max - 1)}…` : text);

/**
 * Compact calculator embed: inputs line, bold result, extra lines, the
 * formula in a code span, then notes. `base` supplies color and footer.
 */
export function calcEmbed(reply: CalcReply, base: APIEmbed = {}): APIEmbed {
  const lines = [reply.inputs, ...reply.result.map((r) => `**${r}**`), ...(reply.details ?? [])];
  lines.push(`Formula: \`${reply.formula.replace(/`/g, "'")}\``);
  lines.push(...(reply.notes ?? []));
  return {
    ...base,
    title: clip(reply.title, EMBED_LIMITS.title),
    description: clip(lines.join('\n'), EMBED_LIMITS.description),
  };
}
