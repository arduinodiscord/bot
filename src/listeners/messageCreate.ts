import { Events, Listener, container } from '@sapphire/framework';
import { type GuildMember, type Message } from 'discord.js';
import { config, automodConfig } from '../utils/config';
import { isHelper, isModerator } from '../utils/roles';
import { recordShortMessage, shouldAlertFlood, markFloodAlerted } from '../utils/automod/flood';
import {
  recordTextMessage,
  shouldAlertCrosspost,
  markCrosspostAlerted,
  tokenize,
} from '../utils/automod/crosspost';
import { createIncident } from '../utils/automod/incidents';
import { deleteIncidentMessages, type AutoActionResult, timeoutMember } from '../utils/automod/console';
import { isNewMember, postAutomodAlert, runImageAutomod } from '../utils/automod/imagePipeline';

export class MessageCreateListener extends Listener {
  public constructor(context: Listener.Context, options: Listener.Options) {
    super(context, { ...options, event: Events.MessageCreate });
  }

  public async run(message: Message) {
    if (!message.inGuild() || message.author.bot) return;
    if (message.guildId !== config.serverId) return;
    // Without a console channel there is nowhere to surface alerts.
    if (!config.modLogChannelId) return;
    if (message.member && this.isImmune(message.member)) return;

    // Text-flooding and cross-channel question spam run independently of the
    // image automod below: they key off message text, not attachments. A
    // failure in either must not stop the image checks.
    // Helpers are exempt from the text spam checks (canned replies in several
    // help channels are their job), but their images are still checked.
    if (!(message.member && isHelper(message.member))) {
      await this.runFlood(message).catch((error) =>
        container.logger.error('Automod: flood detector failed:', error)
      );
      await this.runCrosspost(message).catch((error) =>
        container.logger.error('Automod: crosspost detector failed:', error)
      );
    }

    await runImageAutomod(message);
  }

  /**
   * Detect text flooding: many short messages from one user in quick
   * succession. Only short, non-empty text counts — pure-image messages are
   * left to the image automod above so the two detectors don't double up.
   */
  private async runFlood(message: Message<true>): Promise<void> {
    if (!automodConfig.floodEnabled) return;

    const content = message.content.trim();
    if (content.length === 0 || content.length > automodConfig.floodMaxChars)
      return;

    const now = Date.now();
    const detection = recordShortMessage(message.author.id, {
      at: now,
      channelId: message.channelId,
      messageId: message.id,
    });
    if (!detection.flooded) return;
    if (!shouldAlertFlood(message.author.id, now)) return;
    markFloodAlerted(message.author.id, now);

    const incident = createIncident({
      userId: message.author.id,
      guildId: message.guildId,
      level: 'flood',
      reason: detection.reason,
      messages: detection.messages.map((m) => ({
        channelId: m.channelId,
        messageId: m.messageId,
      })),
      // Flooding leaves no image fingerprints to blocklist.
      contentIds: [],
      hashes: [],
    });

    // Flooding is usually a habit, not an attack, so we only auto-act when a
    // server opts in; otherwise a human decides from the console.
    let autoAction: AutoActionResult | null = null;
    if (automodConfig.floodAutoTimeout)
      autoAction = {
        timedOut: await timeoutMember(
          message.guild,
          message.author.id,
          `Automod: ${incident.reason}`
        ).catch(() => false),
      };
    if (autoAction?.timedOut) incident.autoTimedOutUserIds = [message.author.id];

    await postAutomodAlert(message, incident, autoAction);
  }

  /**
   * Detect a user fanning the same question across many channels — the classic
   * new-joiner "ask everywhere at once" pattern. High-confidence near-identical
   * repeats auto-delete the duplicate copies (keeping the first); the broader
   * new-member spread signal only alerts. Tenure is read the same way as the
   * image automod: new members are scrutinised harder.
   */
  private async runCrosspost(message: Message<true>): Promise<void> {
    if (!automodConfig.crosspostEnabled) return;

    const content = message.content.trim();
    if (content.length < automodConfig.crosspostMinChars) return;

    const now = Date.now();
    const detection = recordTextMessage(
      message.author.id,
      {
        at: now,
        channelId: message.channelId,
        messageId: message.id,
        tokens: tokenize(content),
      },
      { isNewMember: isNewMember(message.member, now) }
    );
    if (!detection) return;
    if (!shouldAlertCrosspost(message.author.id, now)) return;
    markCrosspostAlerted(message.author.id, now);

    const messages = detection.messages.map((m) => ({
      channelId: m.channelId,
      messageId: m.messageId,
    }));
    const incident = createIncident({
      userId: message.author.id,
      guildId: message.guildId,
      level: 'crosspost',
      reason: detection.reason,
      messages,
      // Cross-posting leaves no image fingerprints to blocklist.
      contentIds: [],
      hashes: [],
    });

    // Auto-delete only genuine duplicates: for a near-identical fan-out, drop
    // every copy but the first. The content-agnostic spread signal isn't a set
    // of duplicates, so it only alerts and waits for a human. Gated behind an
    // opt-in flag so a false positive can't silently delete a legit message
    // until a server has watched the detector and trusts it.
    let autoAction: AutoActionResult | null = null;
    if (
      automodConfig.crosspostAutoDelete &&
      detection.kind === 'similar' &&
      messages.length > 1
    ) {
      const duplicates = messages.slice(1);
      autoAction = {
        attempted: duplicates.length,
        deleted: await deleteIncidentMessages(container.client, {
          messages: duplicates,
        }).catch(() => 0),
      };
    }

    await postAutomodAlert(message, incident, autoAction);
  }

  private isImmune(member: GuildMember): boolean {
    return isModerator(member);
  }
}
