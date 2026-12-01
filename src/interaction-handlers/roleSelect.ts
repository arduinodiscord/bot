import {
  InteractionHandler,
  InteractionHandlerTypes,
} from '@sapphire/framework';
import {
  EmbedBuilder,
  MessageFlags,
  PermissionFlagsBits,
  type ButtonInteraction,
  type GuildMember,
} from 'discord.js';
import { config } from '../utils/config';
import universalEmbed from '../utils/embed';
import { isHomeGuild } from '../utils/homeGuild';

interface RoleToggle {
  roleId: string;
  label: string;
}

/** Self-assignable opt-in roles, keyed by the button's custom id. */
function roleForButton(customId: string): RoleToggle | null {
  if (customId === 'events' && config.eventNotifsRoleId)
    return { roleId: config.eventNotifsRoleId, label: 'event notification' };
  if (customId === 'server_updates' && config.serverUpdateNotifsRoleId)
    return {
      roleId: config.serverUpdateNotifsRoleId,
      label: 'server update notification',
    };
  return null;
}

/**
 * Toggles opt-in notification roles when a member clicks a button on the
 * configured role-select message. Disabled unless roleSelect.messageId and
 * the corresponding role id are set.
 */
/** Permissions a self-assignable role must never carry. */
const DANGEROUS_PERMISSIONS = [
  PermissionFlagsBits.Administrator,
  PermissionFlagsBits.ManageGuild,
  PermissionFlagsBits.ManageRoles,
  PermissionFlagsBits.ManageChannels,
  PermissionFlagsBits.ManageMessages,
  PermissionFlagsBits.ManageThreads,
  PermissionFlagsBits.ManageWebhooks,
  PermissionFlagsBits.ManageNicknames,
  PermissionFlagsBits.ManageGuildExpressions,
  PermissionFlagsBits.ManageEvents,
  PermissionFlagsBits.KickMembers,
  PermissionFlagsBits.BanMembers,
  PermissionFlagsBits.ModerateMembers,
  PermissionFlagsBits.MentionEveryone,
  PermissionFlagsBits.ViewAuditLog,
  PermissionFlagsBits.MoveMembers,
  PermissionFlagsBits.MuteMembers,
  PermissionFlagsBits.DeafenMembers,
];

export class RoleSelectHandler extends InteractionHandler {
  public constructor(
    context: InteractionHandler.LoaderContext,
    options: InteractionHandler.Options
  ) {
    super(context, {
      ...options,
      interactionHandlerType: InteractionHandlerTypes.Button,
    });
  }

  public override parse(interaction: ButtonInteraction) {
    if (!config.roleSelectMessageId) return this.none();
    if (!isHomeGuild(interaction.guildId)) return this.none();
    if (interaction.message.id !== config.roleSelectMessageId) return this.none();
    const toggle = roleForButton(interaction.customId);
    return toggle ? this.some(toggle) : this.none();
  }

  public async run(interaction: ButtonInteraction, toggle: RoleToggle) {
    const member = interaction.member as GuildMember | null;
    if (!member)
      return interaction.reply({
        content: 'This only works inside the server.',
        flags: MessageFlags.Ephemeral,
      });

    // Never hand out a role with staff powers, whatever the settings say: a
    // wrong id here would let any member give themselves that role.
    const role = interaction.guild?.roles.cache.get(toggle.roleId);
    const privileged = [...config.helperRoleIds, ...config.moderatorRoleIds, ...config.managerRoleIds];
    if (!role || role.managed || role.permissions.any(DANGEROUS_PERMISSIONS) || privileged.includes(role.id)) {
      this.container.logger.warn(
        `Role select: refusing to toggle role ${toggle.roleId} (missing, managed, a helper/moderator/manager role, or it carries moderation/admin permissions).`
      );
      return interaction.reply({
        content: "This button isn't set up correctly. Please tell a moderator.",
        flags: MessageFlags.Ephemeral,
      });
    }

    const had = member.roles.cache.has(toggle.roleId);
    try {
      if (had) await member.roles.remove(toggle.roleId);
      else await member.roles.add(toggle.roleId);
    } catch {
      return interaction.reply({
        content: `I couldn't update your roles. Please ask a moderator.`,
        flags: MessageFlags.Ephemeral,
      });
    }

    const embed = new EmbedBuilder(universalEmbed).setTitle(
      `${had ? 'Removed' : 'Added'} the ${toggle.label} role.`
    );
    return interaction.reply({
      embeds: [embed],
      flags: MessageFlags.Ephemeral,
    });
  }
}
