import {
  InteractionHandler,
  InteractionHandlerTypes,
  container,
} from '@sapphire/framework';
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
import {
  claimIncident,
  getIncident,
  isTextIncident,
  restoreIncident,
  type Incident,
} from '../utils/automod/incidents';
import { addToBlocklist, addToAllowlist, checkBlocklist, removeFromBlocklist } from '../utils/automod/blocklist';
import { config } from '../utils/config';
import { tokenizeOcr, learnKeywords, unlearnKeywordsFor } from '../utils/automod/keywords';
import {
  banMember,
  deleteIncidentMessages,
  logModerationAction,
  targetAccounts,
  timeoutMember,
} from '../utils/automod/console';
import { closeRaidAlert } from '../utils/automod/raidAlerts';
import { alertTargetProblem } from '../utils/moderation/hierarchy';
import { clearUser } from '../utils/automod/tracker';
import { clearFloodUser } from '../utils/automod/flood';
import { clearCrosspostUser } from '../utils/automod/crosspost';
import { plural } from '../utils/plural';

const REQUIRED_PERMISSION: Record<string, { flag: bigint; name: string }> = {
  confirmscam: { flag: PermissionFlagsBits.BanMembers, name: 'Ban Members' },
  ban: { flag: PermissionFlagsBits.BanMembers, name: 'Ban Members' },
  confirm: { flag: PermissionFlagsBits.ModerateMembers, name: 'Timeout Members' },
  timeout: { flag: PermissionFlagsBits.ModerateMembers, name: 'Timeout Members' },
  delete: { flag: PermissionFlagsBits.ManageMessages, name: 'Manage Messages' },
  // Not spam lifts the bot's timeouts and edits the blocklist: same bar as Time out.
  dismiss: { flag: PermissionFlagsBits.ModerateMembers, name: 'Timeout Members' },
};

/** Buttons that only make sense for an image (they blocklist it). */
const IMAGE_ONLY = new Set(['confirmscam', 'confirm']);
/** Destructive buttons that ask "are you sure?" before acting. */
const NEEDS_CONFIRM = new Set(['confirmscam', 'ban']);
/** Buttons that act on accounts: the moderator must outrank them. */
const RANKED = new Set(['timeout', 'ban', 'confirm', 'confirmscam']);
/** Prefix of the second-click button that carries out a confirmed action. */
const YES = 'yes-';

export interface ParsedButton {
  /** The alert action (confirmscam, ban, ...), or `cancel`. */
  action: string;
  incidentId: string;
  /** Set on the second click of a confirm step. */
  confirmed?: boolean;
  /** The alert message, when the click came from a confirm prompt. */
  alertMessageId?: string;
}

/**
 * Custom ids: `automod:<action>:<incident>` on the alert itself, and
 * `automod:yes-<action>:<incident>:<alert message>` / `automod:cancel:<incident>`
 * on the ephemeral confirm prompt.
 */
export function parseAutomodCustomId(customId: string): ParsedButton | null {
  if (!customId.startsWith('automod:')) return null;
  const [, raw = '', incidentId = '', alertMessageId] = customId.split(':');
  const confirmed = raw.startsWith(YES);
  return {
    action: confirmed ? raw.slice(YES.length) : raw,
    incidentId,
    ...(confirmed ? { confirmed, alertMessageId } : {}),
  };
}

export class SpamModerationHandler extends InteractionHandler {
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
    const parsed = parseAutomodCustomId(interaction.customId);
    return parsed ? this.some(parsed) : this.none();
  }

  public async run(interaction: ButtonInteraction, parsed: ParsedButton) {
    if (!interaction.guild || interaction.guildId !== config.serverId || interaction.channelId !== config.modLogChannelId)
      return interaction.reply({ content: 'These buttons only work in the mod log channel.', flags: MessageFlags.Ephemeral });

    if (parsed.action === 'cancel')
      return interaction.update({ content: 'Cancelled. Nothing was done.', components: [] });

    // Each button needs the Discord permission for what it does, so a role
    // that can only manage messages (e.g. via a channel overwrite on the
    // mod-log channel) cannot ban through the bot.
    const required = REQUIRED_PERMISSION[parsed.action];
    if (!required) return interaction.reply({ content: 'Unknown action.', flags: MessageFlags.Ephemeral });
    if (!interaction.memberPermissions?.has([PermissionFlagsBits.ManageMessages, required.flag]))
      return interaction.reply({
        content: `You need the ${required.name} and Manage Messages permissions to use this button.`,
        flags: MessageFlags.Ephemeral,
      });

    const gone =
      'This alert was already handled, or it expired (older than 24 hours, or the bot restarted). Act by hand if needed.';
    const peek = getIncident(parsed.incidentId);
    if (!peek)
      return parsed.confirmed
        ? interaction.update({ content: gone, components: [] })
        : interaction.reply({ content: gone, flags: MessageFlags.Ephemeral });

    // An old or forged button must not blocklist "the image" of a text alert.
    if (IMAGE_ONLY.has(parsed.action) && isTextIncident(peek))
      return interaction.reply({
        content: 'That button is only for image alerts. Use Time out, Delete messages or Ban.',
        flags: MessageFlags.Ephemeral,
      });

    // Same rank rules as the slash commands: the moderator (and the bot) must
    // outrank the alert's user. Checked again on the confirm click.
    if (RANKED.has(parsed.action)) {
      const problem = await alertTargetProblem(interaction.guild, interaction.user.id, peek.userId);
      if (problem) {
        const content = `Not done: ${problem}`;
        return parsed.confirmed
          ? interaction.update({ content, components: [] })
          : interaction.reply({ content, flags: MessageFlags.Ephemeral });
      }
    }

    if (NEEDS_CONFIRM.has(parsed.action) && !parsed.confirmed) return this.askToConfirm(interaction, parsed, peek);

    // Claim before any await so two moderators can't both run the action.
    const incident = claimIncident(parsed.incidentId);
    if (!incident)
      return parsed.confirmed
        ? interaction.update({ content: gone, components: [] })
        : interaction.reply({ content: gone, flags: MessageFlags.Ephemeral });

    try {
      if (parsed.confirmed) await interaction.update({ content: 'Working on it…', components: [] });
      else await interaction.deferReply({ flags: MessageFlags.Ephemeral });
      const { summary, targets } = await this.apply(interaction, parsed.action, incident);
      for (const target of targets)
        await logModerationAction(interaction.user.id, target, parsed.action, incident.reason);
      closeRaidAlert(incident.id);
      await this.resolveAlert(interaction, summary, parsed.alertMessageId);
      return interaction.editReply({ content: summary });
    } catch (error) {
      container.logger.error(
        `Automod: moderation action "${parsed.action}" on incident ${incident.id} failed:`,
        error
      );
      // Let another click retry; actions are safe to repeat.
      restoreIncident(incident);
      const content =
        'Something went wrong, and the action may have stopped partway. Click the button again or act by hand.';
      return interaction.deferred || interaction.replied
        ? interaction.editReply({ content }).catch(() => null)
        : interaction.reply({ content, flags: MessageFlags.Ephemeral }).catch(() => null);
    }
  }

  /** Second click for destructive actions, so one misclick can't ban. */
  private askToConfirm(interaction: ButtonInteraction, parsed: ParsedButton, incident: Incident) {
    const n = targetAccounts(incident).length;
    const accounts = n === 1 ? `<@${incident.userId}>` : plural(n, 'account');
    const question =
      parsed.action === 'confirmscam'
        ? `Ban ${accounts}, delete ${plural(incident.messages.length, 'message')} and blocklist the image as a scam? Only for real scam graphics.`
        : `Ban ${accounts} and delete their messages from the last 24 hours? The image is not blocklisted.`;
    const id = `${parsed.action}:${incident.id}:${interaction.message.id}`;
    return interaction.reply({
      content: question,
      components: [
        new ActionRowBuilder<ButtonBuilder>().addComponents(
          new ButtonBuilder().setCustomId(`automod:${YES}${id}`).setLabel(n === 1 ? 'Ban' : `Ban ${n}`).setStyle(ButtonStyle.Danger),
          new ButtonBuilder().setCustomId(`automod:cancel:${incident.id}`).setLabel('Cancel').setStyle(ButtonStyle.Secondary)
        ),
      ],
      flags: MessageFlags.Ephemeral,
      allowedMentions: { parse: [] },
    });
  }

  /** Clear every detector's state for these accounts after a decision. */
  private forget(userIds: string[]): void {
    for (const id of userIds) {
      clearUser(id);
      clearFloodUser(id);
      clearCrosspostUser(id);
    }
  }

  /**
   * Perform a moderation action. Returns a summary for the moderator and the
   * accounts acted on (for the audit log).
   */
  private async apply(
    interaction: ButtonInteraction,
    action: string,
    incident: Incident
  ): Promise<{ summary: string; targets: string[] }> {
    const guild = interaction.guild!;
    const moderator = interaction.user;
    // Account-wide buttons act on the alert's user (rank-checked in run())
    // plus the raid accounts the moderator outranks; the rest are skipped.
    const targets: string[] = [];
    let skipped = 0;
    if (RANKED.has(action))
      for (const id of targetAccounts(incident)) {
        if (id === incident.userId || (await alertTargetProblem(guild, moderator.id, id)) === null) targets.push(id);
        else skipped++;
      }
    // Accounts the action actually succeeded on: only these are recorded.
    const succeeded: string[] = [];
    const count = async (fn: (id: string) => Promise<boolean>) => {
      let ok = 0;
      for (const id of targets)
        if (await fn(id)) {
          ok++;
          succeeded.push(id);
        }
      return ok;
    };
    const many = targets.length > 1;
    const who = (ok: number, one = 'the member') => (many ? `${ok}/${plural(targets.length, 'account')}` : one);
    const skippedNote =
      skipped > 0 ? ` Skipped ${plural(skipped, 'account')} whose highest role is equal to or above yours (or the bot's).` : '';

    switch (action) {
      case 'confirm': {
        const deleted = await deleteIncidentMessages(container.client, incident);
        const timedOut = await count((id) => timeoutMember(guild, id, `Confirmed image spam by ${moderator.tag}`));
        await addToBlocklist(incident.contentIds, incident.hashes, moderator.id, 'confirmed image spam', 'spam');
        this.forget(targets);
        const fingerprints = incident.contentIds.length + incident.hashes.length;
        const blocklisted = fingerprints ? ' Blocklisted the image as spam.' : '';
        return {
          summary: `Confirmed spam. Deleted ${plural(deleted, 'message')}. ${
            timedOut > 0 ? `Timed out ${who(timedOut)}.` : "**Couldn't** time anyone out."
          }${blocklisted}${skippedNote}`,
          targets: succeeded,
        };
      }
      case 'timeout': {
        const ok = await count((id) => timeoutMember(guild, id, `Automod review by ${moderator.tag}`));
        return {
          summary:
            ok > 0
              ? `Timed out ${who(ok)}.${skippedNote}`
              : `Couldn't time out ${many ? 'the accounts' : 'the member'}. Check the bot's Timeout Members permission and role position.${skippedNote}`,
          targets: succeeded,
        };
      }
      case 'ban': {
        const ok = await count((id) => banMember(guild, id, `Automod review by ${moderator.tag}`));
        this.forget(targets);
        return {
          summary:
            ok > 0
              ? `Banned ${who(ok, 'the user')} and deleted their messages from the last 24 hours.${skippedNote}`
              : `Couldn't ban ${many ? 'the accounts' : 'the user'}. Check the bot's Ban Members permission and role position.${skippedNote}`,
          targets: succeeded,
        };
      }
      case 'delete': {
        const deleted = await deleteIncidentMessages(container.client, incident);
        return { summary: `Deleted ${plural(deleted, 'message')}.`, targets: [incident.userId] };
      }
      case 'confirmscam': {
        const deleted = await deleteIncidentMessages(container.client, incident);
        // Only accounts that posted in the raid shape (images, no text); a
        // member who shared the same image with a normal message is listed in
        // the alert but not banned in bulk.
        const banned = await count((id) => banMember(guild, id, `Confirmed scam by ${moderator.tag}`));
        // Learn words once per distinct image: confirming several alerts from
        // the same raid must not count as independent confirmations.
        const newImage =
          incident.contentIds.length > 0 && checkBlocklist(incident.contentIds, []).exact !== 'scam';
        await addToBlocklist(incident.contentIds, incident.hashes, moderator.id, 'confirmed scam', 'scam');
        const learned = newImage && incident.ocrText.length > 0;
        if (learned) await learnKeywords(tokenizeOcr(incident.ocrText), moderator.id, incident.contentIds);
        this.forget(targets);
        return {
          summary: `Confirmed scam. Banned ${banned}/${plural(targets.length, 'account')} and deleted ${plural(deleted, 'message')}. ${
            incident.contentIds.length > 0
              ? `The image is blocklisted as a scam${learned ? ', and its text was added to the scam words' : ''}.`
              : "The image couldn't be fingerprinted, so it was not blocklisted."
          }${skippedNote}`,
          targets: succeeded,
        };
      }
      case 'dismiss': {
        const text = isTextIncident(incident);
        // Undo any earlier "Confirm scam/spam" on these images, then allowlist.
        const unblocked = text ? 0 : await removeFromBlocklist(incident.contentIds, incident.hashes);
        if (!text) await addToAllowlist(incident.contentIds, moderator.id, 'marked not spam');
        // Take back the words a wrong "Confirm scam" of this image taught.
        const unlearned = text ? [] : await unlearnKeywordsFor(incident.contentIds);
        this.forget([...new Set([incident.userId, ...incident.raidUserIds])]);
        // Undo the bot's own automatic timeouts. Deleted messages cannot be
        // restored, so say so.
        let undo = '';
        const timedOut = incident.autoTimedOutUserIds ?? [];
        if (timedOut.length > 0) {
          let lifted = 0;
          for (const id of timedOut) {
            const member = await guild.members.fetch(id).catch(() => null);
            const ok = await member
              ?.timeout(null, `Automod false positive: marked not spam by ${moderator.tag}`)
              .then(() => true)
              .catch(() => false);
            if (ok) lifted++;
          }
          undo =
            lifted === timedOut.length
              ? ` Lifted the automatic timeout${timedOut.length > 1 ? `s (${lifted})` : ''}.`
              : ` **Couldn't** lift ${plural(timedOut.length - lifted, 'automatic timeout')}. Remove ${timedOut.length - lifted === 1 ? 'it' : 'them'} with /untimeout.`;
          if (incident.messages.length > 0)
            undo += " Deleted messages can't be restored; let the member know if needed.";
        }
        const banned = incident.autoBannedUserIds ?? [];
        if (banned.length > 0)
          undo += ` ${
            banned.length > 1 ? `${banned.length} accounts were banned automatically and are` : 'The user was banned automatically and is'
          } still banned. Use /unban if that was wrong.`;
        const images = incident.contentIds.length === 1 ? 'the image' : 'the images';
        return {
          summary: `${text ? 'Dismissed.' : 'Marked as not spam.'}${
            unblocked > 0 ? ` Removed ${images} from the blocklist.` : ''
          }${!text && incident.contentIds.length > 0 ? ` The bot won't flag ${images} again.` : ''}${
            unlearned.length > 0 ? ` Removed ${plural(unlearned.length, 'scam word')} learned from it.` : ''
          }${undo}`,
          targets: [incident.userId],
        };
      }
      default:
        return { summary: 'Unknown action.', targets: [] };
    }
  }

  /** Disable the alert's buttons and stamp it with the resolution. */
  private async resolveAlert(
    interaction: ButtonInteraction,
    summary: string,
    alertMessageId?: string
  ): Promise<void> {
    // From a confirm prompt, interaction.message is the prompt: fetch the alert.
    const message: Message | null = alertMessageId
      ? await container.client.channels
          .fetch(config.modLogChannelId)
          .then((c) => (c && c.isTextBased() ? c.messages.fetch(alertMessageId) : null))
          .catch(() => null)
      : interaction.message;
    if (!message) return;

    const disabledRows = message.components
      .filter((row) => row.type === ComponentType.ActionRow)
      .map((row) => {
        const rebuilt = new ActionRowBuilder<ButtonBuilder>();
        for (const component of row.components)
          if (component.type === ComponentType.Button)
            rebuilt.addComponents(
              ButtonBuilder.from(component as ButtonComponent).setDisabled(true)
            );
        return rebuilt;
      });

    const original = message.embeds[0];
    const embed = (original ? EmbedBuilder.from(original) : new EmbedBuilder())
      .setColor(0x868e96)
      .addFields({
        name: 'Resolution',
        value: `${summary}\nHandled by <@${interaction.user.id}>`.slice(0, 1024),
      });

    await message.edit({ embeds: [embed], components: disabledRows }).catch(() => null);
  }
}
