import type { GuildMember, Interaction } from 'discord.js';
import { factsOf, factsOfRaw, isHelperFacts, isModeratorFacts, type MemberFacts } from './roles';

/**
 * Role facts for whoever triggered an interaction: a cached GuildMember, or
 * the raw API member (role id array) when the guild member isn't cached.
 * Null outside a guild.
 */
export function factsOfInteraction(interaction: Interaction): MemberFacts | null {
  const member = interaction.member;
  if (!member) return null;
  if (Array.isArray(member.roles)) return factsOfRaw(interaction.memberPermissions, member.roles);
  return factsOf(member as GuildMember);
}

export const isHelperInteraction = (interaction: Interaction): boolean => {
  const facts = factsOfInteraction(interaction);
  return facts ? isHelperFacts(facts) : false;
};

export const isModeratorInteraction = (interaction: Interaction): boolean => {
  const facts = factsOfInteraction(interaction);
  return facts ? isModeratorFacts(facts) : false;
};
