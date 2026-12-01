import type { GuildMember, Interaction } from 'discord.js';
import {
  atLeast,
  factsOf,
  factsOfRaw,
  levelRefusal,
  type MemberFacts,
  type StaffLevel,
} from './roles';

/**
 * Role facts for whoever triggered an interaction: a cached GuildMember, or
 * the raw API member (role id array) when the guild member isn't cached.
 * Null outside a guild.
 */
export function factsOfInteraction(interaction: Interaction): MemberFacts | null {
  const member = interaction.member;
  if (!member) return null;
  const isOwner = interaction.guild?.ownerId === interaction.user.id;
  if (Array.isArray(member.roles)) return factsOfRaw(interaction.memberPermissions, member.roles, isOwner);
  return factsOf(member as GuildMember);
}

/** Whether the interaction's user is at least this level. */
export const hasLevel = (interaction: Interaction, level: StaffLevel): boolean => {
  const facts = factsOfInteraction(interaction);
  return facts ? atLeast(facts, level) : false;
};

/** A refusal message when the user is below `level`, else null. */
export const requireLevel = (interaction: Interaction, level: StaffLevel): string | null =>
  hasLevel(interaction, level) ? null : levelRefusal(level);

export const isTrustedInteraction = (interaction: Interaction): boolean => hasLevel(interaction, 'trusted');
export const isHelperInteraction = (interaction: Interaction): boolean => hasLevel(interaction, 'helper');
export const isModeratorInteraction = (interaction: Interaction): boolean => hasLevel(interaction, 'moderator');
export const isManagerInteraction = (interaction: Interaction): boolean => hasLevel(interaction, 'manager');
