import { isModeratorInteraction } from '../interactionRoles';
import type { Interaction } from 'discord.js';

/** A role as the visibility check sees it. */
export interface RoleVisibility {
  id: string;
  name: string;
  /** Can view the channel (overwrites applied). */
  canView: boolean;
  /** Has Administrator (sees everything anyway). */
  isAdmin?: boolean;
  /**
   * Has Ban Members. Only counts while no moderator roles are configured
   * (then Ban Members stands in for the moderator level, see roles.ts).
   */
  hasBanMembers?: boolean;
  /** The bot's own managed role, which is expected to see everything. */
  isOwnBotRole?: boolean;
}

/**
 * Names of roles that can see a modmail channel but aren't moderator level
 * (src/utils/roles.ts): not a moderator or manager role, not Administrator,
 * and (only while no moderator roles are set) without Ban Members. Helpers
 * are flagged: modmail is moderator work. `everyoneId` is the guild id, the
 * id of @everyone. Empty when the channel is staff-only.
 */
export function nonStaffViewers(
  roles: readonly RoleVisibility[],
  moderatorRoleIds: readonly string[],
  everyoneId: string
): string[] {
  const isStaff = (r: RoleVisibility) =>
    r.isOwnBotRole ||
    r.isAdmin ||
    moderatorRoleIds.includes(r.id) ||
    (moderatorRoleIds.length === 0 && r.hasBanMembers);
  return roles
    .filter((r) => r.canView && !isStaff(r))
    .map((r) => (r.id === everyoneId ? '@everyone' : r.name));
}

/** Shown when a non-staff member uses a modmail command or button. */
export const NOT_STAFF_MESSAGE = 'Only staff can use modmail.';

/** Run the staff decision against a live interaction in the server. */
export function interactionIsStaff(interaction: Interaction): boolean {
  if (!interaction.inCachedGuild()) return false;
  // Modmail is moderator work (role based, src/utils/roles.ts).
  return isModeratorInteraction(interaction);
}
