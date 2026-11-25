import { PermissionFlagsBits, type Interaction } from 'discord.js';
import { modmailConfig } from '../config';

/** Everything the staff decision needs, as plain data (unit-testable). */
export interface StaffCheckInput {
  /** Whether the member has Moderate Members (Administrator implies it). */
  hasModerateMembers: boolean;
  /** The member's role ids. */
  roleIds: readonly string[];
  /** Roles configured as modmail staff (MODMAIL_STAFF_ROLE_IDS). */
  staffRoleIds: readonly string[];
}

/**
 * Whether someone may act on modmail tickets: Moderate Members always
 * qualifies, as does holding any configured staff role.
 */
export function isModmailStaff(input: StaffCheckInput): boolean {
  if (input.hasModerateMembers) return true;
  return input.roleIds.some((id) => input.staffRoleIds.includes(id));
}

/** Shown when a non-staff member uses a modmail command or button. */
export const NOT_STAFF_MESSAGE = 'Only staff can use modmail.';

/** Run the staff decision against a live interaction in the server. */
export function interactionIsStaff(interaction: Interaction): boolean {
  if (!interaction.inCachedGuild()) return false;
  return isModmailStaff({
    hasModerateMembers:
      interaction.memberPermissions?.has(PermissionFlagsBits.ModerateMembers) ?? false,
    roleIds: [...interaction.member.roles.cache.keys()],
    staffRoleIds: modmailConfig.staffRoleIds,
  });
}
