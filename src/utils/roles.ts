import { PermissionFlagsBits, type GuildMember } from 'discord.js';
import { config } from './config';

/**
 * Who is who, in one place. Every feature asks these instead of keeping its
 * own role list:
 * - moderator: Manage Messages, or a role in roles.moderatorRoleIds. Fully
 *   exempt from automod; modmail staff (as is anyone with Moderate Members).
 * - helper: a moderator, or a role in roles.helperRoleIds. Exempt from the
 *   text spam checks (images are still checked, since a hijacked helper
 *   account is part of the raid pattern); never shown suggestions.
 * - manager: Manage Server, or a role in roles.managerRoleIds. May change
 *   settings with /settings.
 *
 * The *Facts versions take permission flags and a role lookup, so they work
 * for raw interaction members and in tests.
 */
export interface MemberFacts {
  permissions: { has(flag: bigint): boolean } | null | undefined;
  hasRole(id: string): boolean;
}

const hasAny = (m: MemberFacts, wanted: readonly string[]): boolean => wanted.some((id) => m.hasRole(id));

export const factsOf = (member: Pick<GuildMember, 'permissions' | 'roles'>): MemberFacts => ({
  permissions: member.permissions,
  hasRole: (id) => member.roles.cache.has(id),
});

/** Facts for a raw API member (role ids array), e.g. an uncached interaction member. */
export const factsOfRaw = (
  permissions: { has(flag: bigint): boolean } | null | undefined,
  roleIds: readonly string[]
): MemberFacts => ({ permissions, hasRole: (id) => roleIds.includes(id) });

export function isModeratorFacts(m: MemberFacts): boolean {
  if (m.permissions?.has(PermissionFlagsBits.ManageMessages)) return true;
  return hasAny(m, config.moderatorRoleIds);
}

export function isHelperFacts(m: MemberFacts): boolean {
  if (isModeratorFacts(m)) return true;
  return hasAny(m, config.helperRoleIds);
}

export function isManagerFacts(m: MemberFacts): boolean {
  if (m.permissions?.has(PermissionFlagsBits.ManageGuild)) return true;
  return hasAny(m, config.managerRoleIds);
}

export const isModerator = (member: GuildMember): boolean => isModeratorFacts(factsOf(member));
export const isHelper = (member: GuildMember): boolean => isHelperFacts(factsOf(member));
export const isManager = (member: GuildMember): boolean => isManagerFacts(factsOf(member));
