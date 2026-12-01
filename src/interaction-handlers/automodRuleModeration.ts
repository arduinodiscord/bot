import { requireLevel } from '../utils/interactionRoles';
import { alertTargetProblem } from '../utils/moderation/hierarchy';
import { InteractionHandler, InteractionHandlerTypes, container } from '@sapphire/framework';
import {
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
  ComponentType,
  EmbedBuilder,
  MessageFlags,
  PermissionFlagsBits,
  type ButtonComponent,
  type ButtonInteraction,
  type Message,
} from 'discord.js';
import { config } from '../utils/config';
import { banMember, logModerationAction, timeoutMember } from '../utils/automod/console';
import {
  RULE_BUTTON_PREFIX,
  claimRuleIncident,
  peekRuleIncident,
  restoreRuleIncident,
  type RuleIncident,
} from '../utils/automod/rules/alerts';
import { hitReason } from '../utils/automod/rules/evaluate';
import { clearAutomodTimeout, revokeViolation } from '../utils/automod/rules/violations';
import { clearDuplicateUser } from '../utils/automod/rules/duplicates';

const REQUIRED: Record<string, { flag: bigint; name: string }> = {
  timeout: { flag: PermissionFlagsBits.ModerateMembers, name: 'Timeout Members' },
  ban: { flag: PermissionFlagsBits.BanMembers, name: 'Ban Members' },
  banconfirm: { flag: PermissionFlagsBits.BanMembers, name: 'Ban Members' },
  // Dismissing lifts the bot's timeout and removes a spam violation that
  // counts toward the automatic kick, so it needs the same power as timing out.
  dismiss: { flag: PermissionFlagsBits.ModerateMembers, name: 'Timeout Members' },
};

interface ParsedRuleButton {
  action: string;
  incidentId: string;
  /** banconfirm only: the alert message the confirm prompt belongs to. */
  alertMessageId?: string;
}

/** Buttons on text-rule alerts: Time out / Ban (with a confirm step) / Not a violation. */
export class AutomodRuleModerationHandler extends InteractionHandler {
  public constructor(context: InteractionHandler.LoaderContext, options: InteractionHandler.Options) {
    super(context, { ...options, interactionHandlerType: InteractionHandlerTypes.Button });
  }

  public override parse(interaction: ButtonInteraction) {
    if (!interaction.customId.startsWith(`${RULE_BUTTON_PREFIX}:`)) return this.none();
    const [, action, incidentId, alertMessageId] = interaction.customId.split(':');
    return this.some<ParsedRuleButton>({ action, incidentId, alertMessageId });
  }

  public async run(interaction: ButtonInteraction, parsed: ParsedRuleButton) {
    if (!interaction.guild || interaction.guildId !== config.serverId || interaction.channelId !== config.modLogChannelId)
      return interaction.reply({ content: 'These buttons only work in the mod log channel.', flags: MessageFlags.Ephemeral });
    if (parsed.action === 'cancel')
      return interaction.update({ content: 'Cancelled. Nothing was done.', components: [] });
    const required = REQUIRED[parsed.action];
    if (!required) return interaction.reply({ content: 'Unknown action.', flags: MessageFlags.Ephemeral });
    // Every rule-alert button acts on an account: moderators only (role based).
    const refusal = requireLevel(interaction, 'moderator');
    if (refusal) return interaction.reply({ content: refusal, flags: MessageFlags.Ephemeral });

    const expired =
      'This alert was already handled, or it expired (older than 24 hours, or the bot restarted). Act by hand if needed.';

    // Ban asks first; the confirm button does the ban.
    if (parsed.action === 'ban') {
      const pending = peekRuleIncident(parsed.incidentId);
      if (!pending) return interaction.reply({ content: expired, flags: MessageFlags.Ephemeral });
      const confirm = new ActionRowBuilder<ButtonBuilder>().addComponents(
        new ButtonBuilder()
          .setCustomId(`${RULE_BUTTON_PREFIX}:banconfirm:${pending.id}:${interaction.message.id}`)
          .setLabel('Ban')
          .setStyle(ButtonStyle.Danger),
        new ButtonBuilder()
          .setCustomId(`${RULE_BUTTON_PREFIX}:cancel:${pending.id}`)
          .setLabel('Cancel')
          .setStyle(ButtonStyle.Secondary)
      );
      return interaction.reply({
        content: `Ban <@${pending.userId}>? This also deletes their messages from the last 24 hours.`,
        components: [confirm],
        allowedMentions: { parse: [] },
        flags: MessageFlags.Ephemeral,
      });
    }

    // Acting on a user needs the same rank as the slash commands: a moderator
    // can't time out or ban someone at or above their own top role.
    if (parsed.action === 'timeout' || parsed.action === 'banconfirm') {
      const target = peekRuleIncident(parsed.incidentId);
      const problem = target && (await alertTargetProblem(interaction.guild, interaction.user.id, target.userId));
      if (problem)
        return parsed.action === 'banconfirm'
          ? interaction.update({ content: problem, components: [] })
          : interaction.reply({ content: problem, flags: MessageFlags.Ephemeral });
    }

    const incident = claimRuleIncident(parsed.incidentId);
    if (!incident) {
      if (parsed.action === 'banconfirm') return interaction.update({ content: expired, components: [] });
      return interaction.reply({ content: expired, flags: MessageFlags.Ephemeral });
    }

    try {
      let alert: Message | null = interaction.message;
      if (parsed.action === 'banconfirm') {
        await interaction.update({ content: 'Banning…', components: [] });
        alert = parsed.alertMessageId
          ? await interaction.channel?.messages.fetch(parsed.alertMessageId).catch(() => null) ?? null
          : null;
      } else await interaction.deferReply({ flags: MessageFlags.Ephemeral });
      const { summary, acted } = await this.apply(interaction, parsed.action, incident);
      const logged = parsed.action === 'banconfirm' ? 'ban' : parsed.action;
      if (acted)
        await logModerationAction(interaction.user.id, incident.userId, `automod-rule-${logged}`, hitReason(incident.hit));
      if (alert) await this.resolveAlert(alert, interaction.user.id, summary);
      return interaction.editReply({ content: summary });
    } catch (error) {
      container.logger.error(`Automod rules: button "${parsed.action}" on ${incident.id} failed:`, error);
      restoreRuleIncident(incident);
      const content = 'Something went wrong, and the action may have stopped partway. Click the button again or act by hand.';
      return interaction.deferred || interaction.replied
        ? interaction.editReply({ content }).catch(() => null)
        : interaction.reply({ content, flags: MessageFlags.Ephemeral }).catch(() => null);
    }
  }

  /** Carry out a button's action; `acted` is false when it failed (then nothing is recorded). */
  private async apply(
    interaction: ButtonInteraction,
    action: string,
    incident: RuleIncident
  ): Promise<{ summary: string; acted: boolean }> {
    const guild = interaction.guild!;
    const moderator = interaction.user;
    switch (action) {
      case 'timeout': {
        const acted = await timeoutMember(guild, incident.userId, `Automod review by ${moderator.tag}`);
        return {
          acted,
          summary: acted
            ? 'Timed out the member.'
            : "Couldn't time out the member. Check the bot's Timeout Members permission and role position.",
        };
      }
      case 'banconfirm': {
        const acted = await banMember(guild, incident.userId, `Automod review by ${moderator.tag}`);
        return {
          acted,
          summary: acted
            ? 'Banned the user and deleted their messages from the last 24 hours.'
            : "Couldn't ban the user. Check the bot's Ban Members permission and role position.",
        };
      }
      case 'dismiss': {
        const parts = ['Marked as not a violation.'];
        if (incident.violationId && (await revokeViolation(incident.userId, incident.violationId)))
          parts.push('Removed the spam violation.');
        clearDuplicateUser(incident.userId);
        if (incident.autoTimedOut) {
          clearAutomodTimeout(incident.userId);
          const member = await guild.members.fetch(incident.userId).catch(() => null);
          const lifted = await member
            ?.timeout(null, `Automod false positive, marked by ${moderator.tag}`)
            .then(() => true)
            .catch(() => false);
          parts.push(lifted ? 'Lifted the timeout.' : "**Couldn't** lift the timeout. Remove it with /untimeout.");
        }
        if (incident.kicked) parts.push('They were kicked automatically and can rejoin with an invite.');
        if (incident.messageId) parts.push("Deleted messages can't be restored.");
        if (incident.hit.rule === 'words' || incident.hit.trigger === 'denylist')
          parts.push('If the list entry is wrong, remove it with `/automod filter remove`.');
        return { summary: parts.join(' '), acted: true };
      }
      default:
        return { summary: 'Unknown action.', acted: false };
    }
  }

  private async resolveAlert(alert: Message, moderatorId: string, summary: string): Promise<void> {
    const rows = alert.components
      .filter((row) => row.type === ComponentType.ActionRow)
      .map((row) => {
        const rebuilt = new ActionRowBuilder<ButtonBuilder>();
        for (const component of row.components)
          if (component.type === ComponentType.Button)
            rebuilt.addComponents(ButtonBuilder.from(component as ButtonComponent).setDisabled(true));
        return rebuilt;
      });
    const original = alert.embeds[0];
    const embed = (original ? EmbedBuilder.from(original) : new EmbedBuilder())
      .setColor(0x868e96)
      .addFields({ name: 'Resolution', value: `${summary}\nHandled by <@${moderatorId}>`.slice(0, 1024) });
    await alert.edit({ embeds: [embed], components: rows }).catch(() => null);
  }
}
