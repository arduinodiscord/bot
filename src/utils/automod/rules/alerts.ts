import { randomUUID } from 'node:crypto';
import {
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
  EmbedBuilder,
  TimestampStyles,
  time,
  type GuildMember,
  type MessageCreateOptions,
} from 'discord.js';
import type { AutomodRuleId } from '../../config';
import { RULE_LABEL, SPAM_TRIGGER_LABEL, type RuleHit } from './evaluate';

/**
 * Moderator alerts for the text rules: a compact embed in the same style as
 * the image console, with Time out / Ban / Not a violation buttons. Open
 * incidents live in memory for 24h (buttons on older alerts report expiry).
 */
export const RULE_BUTTON_PREFIX = 'amrule';

export interface RuleOutcome {
  deleted?: { done: number; attempted: number };
  violation?: { count: number; threshold: number; windowHours: number };
  timedOutMs?: number;
  timeoutFailed?: boolean;
  kicked?: boolean;
  kickFailed?: boolean;
  dmFailed?: boolean;
}

export interface RuleIncident {
  id: string;
  userId: string;
  guildId: string;
  rule: AutomodRuleId;
  hit: RuleHit;
  channelId?: string;
  messageId?: string;
  /** Message text excerpt shown to moderators in Discord. In memory only, never stored. */
  excerpt?: string;
  violationId?: string;
  autoTimedOut: boolean;
  kicked: boolean;
  createdAt: number;
}

const incidents = new Map<string, RuleIncident>();
const TTL_MS = 24 * 60 * 60_000;
const MAX_INCIDENTS = 2000;

export function createRuleIncident(data: Omit<RuleIncident, 'id' | 'createdAt'>): RuleIncident {
  const incident: RuleIncident = { ...data, id: randomUUID().slice(0, 8), createdAt: Date.now() };
  if (incidents.size >= MAX_INCIDENTS) {
    const oldest = incidents.keys().next().value;
    if (oldest !== undefined) incidents.delete(oldest);
  }
  incidents.set(incident.id, incident);
  return incident;
}

/** Look at an open incident without taking it (for a confirm step). */
export const peekRuleIncident = (id: string): RuleIncident | undefined => incidents.get(id);

/** Take an incident for handling (a second click gets nothing). */
export function claimRuleIncident(id: string): RuleIncident | undefined {
  const incident = incidents.get(id);
  if (incident) incidents.delete(id);
  return incident;
}

export function restoreRuleIncident(incident: RuleIncident): void {
  incidents.set(incident.id, incident);
}

/** Test-only reset. */
export function __resetRuleIncidents(): void {
  incidents.clear();
}

const sweep = setInterval(() => {
  const horizon = Date.now() - TTL_MS;
  for (const [id, incident] of incidents) if (incident.createdAt < horizon) incidents.delete(id);
}, 10 * 60_000);
sweep.unref();

const formatDuration = (ms: number): string => {
  const minutes = Math.round(ms / 60_000);
  if (minutes % 60 === 0) return `${minutes / 60}h`;
  return minutes >= 60 ? `${Math.floor(minutes / 60)}h ${minutes % 60}m` : `${minutes}m`;
};

/** "Message deleted, violation added, and user timed out for 3h." */
export function describeOutcome(outcome: RuleOutcome): string {
  const parts: string[] = [];
  if (outcome.deleted)
    parts.push(
      outcome.deleted.done === outcome.deleted.attempted
        ? outcome.deleted.attempted > 1
          ? `${outcome.deleted.attempted} messages deleted`
          : 'message deleted'
        : `deleted ${outcome.deleted.done}/${outcome.deleted.attempted} messages (some failed)`
    );
  if (outcome.violation)
    parts.push(
      `violation added (${outcome.violation.count}${outcome.violation.threshold > 0 ? `/${outcome.violation.threshold}` : ''} in ${outcome.violation.windowHours}h)`
    );
  if (outcome.timedOutMs) parts.push(`member timed out for ${formatDuration(outcome.timedOutMs)}`);
  if (outcome.timeoutFailed) parts.push('timeout failed');
  if (outcome.kicked) parts.push('member kicked for reaching the violation limit');
  if (outcome.kickFailed) parts.push('kick failed');
  if (outcome.dmFailed) parts.push("couldn't DM them");
  if (parts.length === 0) return 'Nothing was done automatically.';
  const sentence = parts.length === 1 ? parts[0] : `${parts.slice(0, -1).join(', ')}, and ${parts[parts.length - 1]}`;
  return sentence[0].toUpperCase() + sentence.slice(1) + '.';
}

const COLORS: Partial<Record<AutomodRuleId, number>> = { spam: 0xe03131, words: 0xf08c00 };

export function buildRuleAlertPayload(
  incident: RuleIncident,
  member: GuildMember | null,
  outcome: RuleOutcome
): MessageCreateOptions {
  const { hit } = incident;
  const title = hit.rule === 'spam' ? 'Spam detected' : `${RULE_LABEL[hit.rule]} detected`;
  const ruleText =
    hit.rule === 'spam' && hit.trigger ? `**Spam**: ${SPAM_TRIGGER_LABEL[hit.trigger]}` : `**${RULE_LABEL[hit.rule]}**`;

  const embed = new EmbedBuilder()
    .setColor(COLORS[hit.rule] ?? 0x868e96)
    .setTitle(title)
    .setDescription(`<@${incident.userId}> \`${incident.userId}\``)
    .addFields({ name: 'Rule', value: ruleText, inline: true });
  if (incident.channelId) embed.addFields({ name: 'Channel', value: `<#${incident.channelId}>`, inline: true });
  if (hit.detail) embed.addFields({ name: 'Detail', value: hit.detail.slice(0, 1024) });

  if (incident.excerpt) {
    const MAX = 300;
    let text = incident.excerpt.replace(/`/g, "'").trim();
    if (text.length > MAX) text = text.slice(0, MAX) + '…';
    // Code block: attacker-controlled text must not render as links or pings.
    if (text) embed.addFields({ name: 'Message', value: '```\n' + text + '\n```' });
  }

  if (member)
    embed
      .setAuthor({ name: member.user.tag, iconURL: member.displayAvatarURL() })
      .setThumbnail(member.displayAvatarURL())
      .addFields(
        { name: 'Account created', value: time(member.user.createdAt, TimestampStyles.RelativeTime), inline: true },
        {
          name: 'Joined server',
          value: member.joinedAt ? time(member.joinedAt, TimestampStyles.RelativeTime) : 'unknown',
          inline: true,
        }
      );

  embed.addFields({ name: 'Already done automatically', value: describeOutcome(outcome) });
  embed.setFooter({ text: 'Ban asks before acting.' });

  const button = (action: string, label: string, style: ButtonStyle) =>
    new ButtonBuilder().setCustomId(`${RULE_BUTTON_PREFIX}:${action}:${incident.id}`).setLabel(label).setStyle(style);
  const row = new ActionRowBuilder<ButtonBuilder>();
  if (!incident.autoTimedOut && !incident.kicked) row.addComponents(button('timeout', 'Time out', ButtonStyle.Secondary));
  row.addComponents(
    button('ban', 'Ban', ButtonStyle.Danger),
    button('dismiss', 'Not a violation', ButtonStyle.Success)
  );

  return { embeds: [embed], components: [row], allowedMentions: { parse: [] } };
}
