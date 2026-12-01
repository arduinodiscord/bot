import { PermissionFlagsBits, type Interaction } from 'discord.js';
import { config } from '../config';

/** Everything the staff decision needs, as plain data (unit-testable). */
export interface StaffCheckInput {
  /** Whether the member has Moderate Members (Administrator implies it). */
  hasModerateMembers: boolean;
  /** Whether the member has Manage Messages: a moderator everywhere else too. */
  hasManageMessages?: boolean;
  /** The member's role ids. */
  roleIds: readonly string[];
  /** Roles configured as moderators (roles.moderatorRoleIds). */
  staffRoleIds: readonly string[];
}

/**
 * Whether someone may act on modmail tickets: Moderate Members always
 * qualifies, as does holding any configured staff role.
 */
export function isModmailStaff(input: StaffCheckInput): boolean {
  if (input.hasModerateMembers || input.hasManageMessages) return true;
  return input.roleIds.some((id) => input.staffRoleIds.includes(id));
}

/** A role as the visibility check sees it. */
export interface RoleVisibility {
  id: string;
  name: string;
  /** Can view the channel (overwrites applied). */
  canView: boolean;
  /** Has Moderate Members (Administrator implies it). */
  hasModerateMembers: boolean;
  /** Has Manage Messages (moderators). */
  hasManageMessages?: boolean;
  /** The bot's own managed role, which is expected to see everything. */
  isOwnBotRole?: boolean;
}

/**
 * Names of roles that can see a modmail channel but aren't staff (neither a
 * moderator role nor Moderate Members). `everyoneId` is the guild id, the
 * id of @everyone. Empty when the channel is staff-only.
 */
export function nonStaffViewers(
  roles: readonly RoleVisibility[],
  moderatorRoleIds: readonly string[],
  everyoneId: string
): string[] {
  return roles
    .filter(
      (r) =>
        r.canView &&
        !r.isOwnBotRole &&
        !r.hasModerateMembers &&
        !r.hasManageMessages &&
        !moderatorRoleIds.includes(r.id)
    )
    .map((r) => (r.id === everyoneId ? '@everyone' : r.name));
}

/** Shown when a non-staff member uses a modmail command or button. */
export const NOT_STAFF_MESSAGE = 'Only staff can use modmail.';

/** Run the staff decision against a live interaction in the server. */
export function interactionIsStaff(interaction: Interaction): boolean {
  if (!interaction.inCachedGuild()) return false;
  return isModmailStaff({
    hasModerateMembers:
      interaction.memberPermissions?.has(PermissionFlagsBits.ModerateMembers) ?? false,
    hasManageMessages:
      interaction.memberPermissions?.has(PermissionFlagsBits.ManageMessages) ?? false,
    roleIds: [...interaction.member.roles.cache.keys()],
    staffRoleIds: config.moderatorRoleIds,
  });
}
