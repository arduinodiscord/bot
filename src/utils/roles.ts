import { PermissionFlagsBits, type GuildMember } from 'discord.js';
import { config } from './config';

/**
 * Who may do what, by role. The server's hierarchy, lowest first:
 *
 *   trusted < knowledgeable < helper < moderator < manager
 *
 * Each level includes every level below it. What each level gets:
 * - trusted / knowledgeable: no tag/code suggestions; may use "Request more info".
 * - helper: message management (/purge, the alert "Delete messages" button,
 *   /solved on any thread), no cooldowns. Exempt from the text spam checks
 *   except dangerous links; their images are still checked, since a hijacked
 *   account is part of the raid pattern.
 * - moderator: member actions (warn, timeout, kick, ban, notes, alert account
 *   buttons, join-raid buttons) and modmail. Fully exempt from automod.
 * - manager: bot settings (/settings), /automod configuration, /say.
 *
 * Access is role based (roles.*RoleIds). Two safety nets:
 * - The server owner and Administrator are always managers.
 * - Until a level's role list is set, the matching Discord permission stands
 *   in for it (helper: Manage Messages, moderator: Ban Members, manager:
 *   Manage Server), so the bot is usable before the roles are configured.
 *
 * The *Facts versions take permission flags and a role lookup, so they work
 * for raw interaction members and in tests.
 */
export const LEVELS = ['member', 'trusted', 'knowledgeable', 'helper', 'moderator', 'manager'] as const;
export type Level = (typeof LEVELS)[number];
export type StaffLevel = Exclude<Level, 'member'>;

export const LEVEL_LABEL: Record<StaffLevel, string> = {
  trusted: 'Trusted members',
  knowledgeable: 'Knowledgeable members',
  helper: 'helpers',
  moderator: 'moderators',
  manager: 'community managers',
};

export interface MemberFacts {
  permissions: { has(flag: bigint): boolean } | null | undefined;
  hasRole(id: string): boolean;
  /** The member owns the server. */
  isOwner?: boolean;
}

type MemberLike = Pick<GuildMember, 'permissions' | 'roles'> & { id?: string; guild?: { ownerId: string } };

export const factsOf = (member: MemberLike): MemberFacts => ({
  permissions: member.permissions,
  hasRole: (id) => member.roles.cache.has(id),
  isOwner: Boolean(member.id && member.guild && member.guild.ownerId === member.id),
});

/** Facts for a raw API member (role ids array), e.g. an uncached interaction member. */
export const factsOfRaw = (
  permissions: { has(flag: bigint): boolean } | null | undefined,
  roleIds: readonly string[],
  isOwner = false
): MemberFacts => ({ permissions, hasRole: (id) => roleIds.includes(id), isOwner });

const ROLE_IDS: Record<StaffLevel, () => readonly string[]> = {
  trusted: () => config.trustedRoleIds,
  knowledgeable: () => config.knowledgeableRoleIds,
  helper: () => config.helperRoleIds,
  moderator: () => config.moderatorRoleIds,
  manager: () => config.managerRoleIds,
};

/** Discord permission standing in for a level while its role list is empty. */
const FALLBACK: Partial<Record<StaffLevel, bigint>> = {
  helper: PermissionFlagsBits.ManageMessages,
  moderator: PermissionFlagsBits.BanMembers,
  manager: PermissionFlagsBits.ManageGuild,
};

/** Whether the member holds this exact level (not counting higher ones). */
function holds(m: MemberFacts, level: StaffLevel): boolean {
  const ids = ROLE_IDS[level]();
  if (ids.length > 0) return ids.some((id) => m.hasRole(id));
  const flag = FALLBACK[level];
  return flag !== undefined && Boolean(m.permissions?.has(flag));
}

/** The member's level: the highest one they hold. */
export function levelOf(m: MemberFacts): Level {
  if (m.isOwner || m.permissions?.has(PermissionFlagsBits.Administrator)) return 'manager';
  for (let i = LEVELS.length - 1; i > 0; i--) {
    const level = LEVELS[i] as StaffLevel;
    if (holds(m, level)) return level;
  }
  return 'member';
}

export const atLeast = (m: MemberFacts, level: Level): boolean =>
  LEVELS.indexOf(levelOf(m)) >= LEVELS.indexOf(level);

export const isTrustedFacts = (m: MemberFacts): boolean => atLeast(m, 'trusted');
export const isHelperFacts = (m: MemberFacts): boolean => atLeast(m, 'helper');
export const isModeratorFacts = (m: MemberFacts): boolean => atLeast(m, 'moderator');
export const isManagerFacts = (m: MemberFacts): boolean => atLeast(m, 'manager');

export const isTrusted = (member: MemberLike): boolean => isTrustedFacts(factsOf(member));
export const isHelper = (member: MemberLike): boolean => isHelperFacts(factsOf(member));
export const isModerator = (member: MemberLike): boolean => isModeratorFacts(factsOf(member));
export const isManager = (member: MemberLike): boolean => isManagerFacts(factsOf(member));

/** Refusal text for someone below the required level. */
export const levelRefusal = (level: StaffLevel): string => `Only ${LEVEL_LABEL[level]} can use this.`;
