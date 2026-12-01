import { container } from '@sapphire/framework';
import { PermissionFlagsBits, type Guild, type GuildMember, type Message } from 'discord.js';
import { config, automodRulesConfig } from '../../config';
import { getInviteUses } from '../../inviteCache';
import { isAutomodImmune } from '../console';
import { enforceHit } from './enforce';
import { evaluateMemberNames, evaluateMessage } from './evaluate';
import { isHelper } from '../../roles';
import type { InviteContext } from './invites';
import { loadFilters } from '../filters';
import { startPhishingListRefresh } from './phishingList';
import { loadViolations } from './violations';

/** Discord error code for an invite that doesn't exist. */
const UNKNOWN_INVITE = 10006;

/** Invite resolution against the home guild (vanity code, cached invites, then the API). */
export function homeInviteContext(guild: Guild): InviteContext {
  return {
    homeGuildId: config.serverId,
    vanityCode: guild.vanityURLCode,
    isHomeCode: (code) => getInviteUses(code) !== undefined || guild.invites.cache.has(code),
    resolve: async (code) => {
      try {
        const invite = await container.client.fetchInvite(code);
        return invite.guild?.id ?? null;
      } catch (error) {
        if ((error as { code?: number })?.code === UNKNOWN_INVITE) return null;
        throw error;
      }
    },
  };
}

/** Whether the text rules apply at all: enabled, with somewhere to send alerts. */
export const rulesActive = (): boolean => automodRulesConfig.enabled && Boolean(config.modLogChannelId);

/**
 * The member a rule acts on, or null when the rules must not run for this
 * author: moderators (Manage Messages or roles.moderatorRoleIds) are exempt.
 * Helpers are handled in runRules: only dangerous links apply to them. `undefined` member (couldn't fetch) still runs; deletes work without it.
 */
async function resolveMember(message: Message<true>): Promise<{ member: GuildMember | null } | null> {
  const member = message.member ?? (await message.guild.members.fetch(message.author.id).catch(() => null));
  if (member && isAutomodImmune(member)) return null;
  return { member };
}

/** Same gating as the image automod: home guild, humans only, not in ignored channels. */
export function shouldInspect(message: Message): message is Message<true> {
  if (!rulesActive()) return false;
  if (!message.inGuild() || message.guildId !== config.serverId) return false;
  if (message.author.bot || message.webhookId || message.system) return false;
  const ignored = automodRulesConfig.ignoreChannelIds;
  if (ignored.includes(message.channelId)) return false;
  const parentId = message.channel.isThread() ? message.channel.parentId : null;
  return !(parentId && ignored.includes(parentId));
}

/**
 * Startup: load the staff lists and recent violations from the database (both
 * no-ops without one) and start the optional phishing-list download.
 */
export async function loadAutomodRules(): Promise<void> {
  await loadFilters();
  await loadViolations();
  startPhishingListRefresh();
}

/**
 * The text the rules judge: the message plus any forwarded messages
 * (message snapshots), so a forward can't carry a link past the rules.
 */
export function ruleText(message: Pick<Message, 'content' | 'messageSnapshots'>): string {
  const forwarded = [...(message.messageSnapshots?.values() ?? [])].map((snapshot) => snapshot.content ?? '');
  return [message.content, ...forwarded].filter(Boolean).join('\n');
}

/** Evaluate a new or edited message and enforce the most severe hit. */
export async function runRulesOnMessage(message: Message<true>, edited: boolean): Promise<void> {
  const resolved = await resolveMember(message);
  if (!resolved) return;
  const { member } = resolved;
  const canMentionEveryone = Boolean(
    member?.permissionsIn(message.channelId).has(PermissionFlagsBits.MentionEveryone)
  );

  // Helpers are exempt from the text rules except dangerous links: a hijacked
  // helper account posting a phishing link must still be stopped.
  const helper = Boolean(member && isHelper(member));

  const text = ruleText(message);
  const hit = await evaluateMessage(text, {
    edited,
    canMentionEveryone,
    duplicate:
      edited || helper
        ? undefined
        : { userId: message.author.id, channelId: message.channelId, messageId: message.id, now: Date.now() },
    inviteContext: () => homeInviteContext(message.guild),
  });
  if (!hit) return;
  if (helper && !(hit.rule === 'spam' && (hit.trigger === 'phishing' || hit.trigger === 'denylist'))) return;
  await enforceHit({ guild: message.guild, userId: message.author.id, member, message, excerpt: text }, hit);
}

/**
 * Spam trigger "invite in name": check a member's username, display name and
 * nickname, on join and whenever one of them changes.
 */
export async function runNameCheck(member: GuildMember): Promise<void> {
  if (!rulesActive() || member.guild.id !== config.serverId || member.user.bot) return;
  if (isAutomodImmune(member)) return;
  const hit = await evaluateMemberNames(
    [member.user.username, member.user.globalName, member.nickname],
    () => homeInviteContext(member.guild)
  );
  if (hit) await enforceHit({ guild: member.guild, userId: member.id, member }, hit);
}
