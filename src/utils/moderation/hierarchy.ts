import { DiscordAPIError, RESTJSONErrorCodes, type Guild, type GuildMember } from 'discord.js';

/** Everything the hierarchy decision needs, as plain data (unit-testable). */
export interface HierarchyInput {
  invokerId: string;
  targetId: string;
  botId: string;
  ownerId: string;
  /** Position of the invoker's highest role. */
  invokerTop: number;
  /** Position of the target's highest role, or null if they aren't a member. */
  targetTop: number | null;
  /** Position of the bot's highest role. */
  botTop: number;
  /**
   * Whether the bot itself will act on the target (timeout/kick/ban), so its
   * own role must outrank theirs. False for record-only actions like /warn.
   */
  botActs: boolean;
}

/**
 * Decide whether a moderator may act on a target. Returns a refusal message,
 * or null when the action is allowed. Refuses: yourself, the bot, the server
 * owner, anyone whose highest role is at or above yours (unless you own the
 * server), and, when the bot acts, anyone at or above the bot's highest role.
 * Non-members (e.g. a ban by ID) only get the identity checks.
 */
export function hierarchyProblem(input: HierarchyInput): string | null {
  if (input.targetId === input.invokerId)
    return "You can't use this on yourself.";
  if (input.targetId === input.botId) return "I won't act on myself.";
  if (input.targetId === input.ownerId)
    return "You can't use this on the server owner.";
  if (input.targetTop === null) return null;
  if (input.invokerId !== input.ownerId && input.targetTop >= input.invokerTop)
    return "Their highest role is equal to or above yours, so you can't act on them.";
  if (input.botActs && input.targetTop >= input.botTop)
    return "Their highest role is equal to or above mine, so I can't act on them. Move my role higher first.";
  return null;
}

/**
 * Run the hierarchy check against live guild data. `target` is null when the
 * user isn't in the server.
 */
export async function checkHierarchy(
  guild: Guild,
  invoker: GuildMember,
  targetId: string,
  target: GuildMember | null,
  botActs: boolean
): Promise<string | null> {
  const me = guild.members.me ?? (await guild.members.fetchMe());
  return hierarchyProblem({
    invokerId: invoker.id,
    targetId,
    botId: me.id,
    ownerId: guild.ownerId,
    invokerTop: invoker.roles.highest.position,
    targetTop: target ? target.roles.highest.position : null,
    botTop: me.roles.highest.position,
    botActs,
  });
}

/**
 * Split a user's warnings into the ones `revokerId` may revoke and the number
 * they may not (same rule as /delwarn, applied per warning). `issuerTops`
 * maps each issuer id to their highest role position, or null if they left.
 */
export function planRevocations(
  warnings: readonly { id: string; moderatorId: string }[],
  ctx: { revokerId: string; botId: string; ownerId: string; revokerTop: number },
  issuerTops: ReadonlyMap<string, number | null>
): { allowed: string[]; skipped: number } {
  const allowed: string[] = [];
  let skipped = 0;
  for (const warning of warnings) {
    const problem = revokeProblem({
      ...ctx,
      issuerId: warning.moderatorId,
      issuerTop: issuerTops.get(warning.moderatorId) ?? null,
    });
    if (problem) skipped++;
    else allowed.push(warning.id);
  }
  return { allowed, skipped };
}

/**
 * Whether a moderator may revoke a warning someone else issued. Refuses when
 * the issuer is still a member whose highest role is at or above the revoker's
 * (unless the revoker owns the server), so a junior moderator can't quietly
 * undo a senior's warning. Warnings issued by the bot (automod) or by
 * yourself, and issuers who have left (issuerTop null), are allowed.
 */
export function revokeProblem(input: {
  revokerId: string;
  issuerId: string;
  botId: string;
  ownerId: string;
  revokerTop: number;
  issuerTop: number | null;
}): string | null {
  if (input.revokerId === input.ownerId) return null;
  // The owner outranks everyone whatever their roles (they may have none).
  if (input.issuerId === input.ownerId)
    return "That warning was issued by the server owner, so you can't revoke it.";
  if (input.issuerId === input.revokerId || input.issuerId === input.botId) return null;
  if (input.issuerTop === null) return null;
  if (input.issuerTop >= input.revokerTop)
    return "That warning was issued by someone whose highest role is equal to or above yours, so you can't revoke it.";
  return null;
}

/**
 * Rank check for a moderator acting on a user from an alert button (automod
 * consoles), where no slash-command target resolution ran. Same rules as the
 * commands: the moderator must outrank the target (unless they own the
 * server) and the bot must too. A user who has left is fine (ban by id); a
 * failed lookup is refused rather than treated as "not a member".
 */
export async function alertTargetProblem(
  guild: Guild,
  invokerId: string,
  targetId: string
): Promise<string | null> {
  const invoker = await guild.members.fetch(invokerId).catch(() => null);
  if (!invoker) return "I couldn't check your roles. Try again.";
  let target: GuildMember | null;
  try {
    target = await guild.members.fetch(targetId);
  } catch (error) {
    if (error instanceof DiscordAPIError && error.code === RESTJSONErrorCodes.UnknownMember) target = null;
    else return "I couldn't check their roles. Try again.";
  }
  return checkHierarchy(guild, invoker, targetId, target, true);
}
