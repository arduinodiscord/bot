import { Events, Listener, container } from '@sapphire/framework';
import { type GuildMember, type Message } from 'discord.js';
import { config, automodConfig } from '../utils/config';
import { isHelper, isModerator } from '../utils/roles';
import { imageAttachments, imageSignatures, isRaidShaped, messageText } from '../utils/automod/signature';
import { imageFingerprints, fetchEvidence, type ImageFingerprint } from '../utils/automod/phash';
import { ocrMessage } from '../utils/automod/ocr';
import {
  recordImageMessage,
  shouldAlert,
  markAlerted,
} from '../utils/automod/tracker';
import {
  recordShortMessage,
  shouldAlertFlood,
  markFloodAlerted,
} from '../utils/automod/flood';
import {
  recordTextMessage,
  shouldAlertCrosspost,
  markCrosspostAlerted,
  tokenize,
} from '../utils/automod/crosspost';
import { checkBlocklist, isAllowlisted } from '../utils/automod/blocklist';
import { isAutomodReady } from '../utils/automod/state';
import { learningModeActive } from '../utils/automod/learning';
import { recordAndCluster } from '../utils/automod/globalIndex';
import { matchKeywords, matchSeedKeywords } from '../utils/automod/keywords';
import { scoreSignals, type Signals, type Tier } from '../utils/automod/score';
import {
  createIncident,
  type Incident,
  type IncidentLevel,
} from '../utils/automod/incidents';
import {
  buildAlertPayload,
  attemptedAutoAction,
  deleteIncidentMessages,
  type AutoActionResult,
  timeoutMember,
  banMember,
  MAX_DELETE_PER_INCIDENT,
  countAlreadyDeleted,
} from '../utils/automod/console';
import {
  mergeIntoRaidAlert,
  recordRaidAutoAction,
  reserveRaidAlert,
  type EditableAlert,
} from '../utils/automod/raidAlerts';

/** Severity order, so a more severe detection can break through the alert cooldown. */
const TIER_RANK: Record<Tier, number> = { none: 0, low: 1, medium: 2, high: 3, critical: 4 };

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

    // Nothing below may run before the blocklist has loaded, or a confirmed
    // scam image reposted during startup would be scored as unknown.
    if (!isAutomodReady()) return;

    // Metadata signatures are uploader-controlled, so they only feed the
    // per-user tracker (where forging them can only hurt the forger). Identity
    // across users, the blocklist and the allowlist use content ids.
    const signatures = imageSignatures(message);
    if (signatures.length === 0) return;
    const imageCount = signatures.length;

    const now = Date.now();
    // Content ids + perceptual hashes are best-effort (network fetch + decode).
    const fp = await imageFingerprints(message);

    // An exact confirmed-scam match always wins, even over an allowlist entry.
    const vetted = (i: ImageFingerprint) => Boolean(i.contentId && isAllowlisted(i.contentId));
    const unvetted = fp.images.filter((i) => !vetted(i));
    const contentIds = unvetted.flatMap((i) => (i.contentId ? [i.contentId] : []));
    const hashes = unvetted.flatMap((i) => (i.hash ? [i.hash] : []));
    const block = checkBlocklist(fp.contentIds, hashes);
    // The image moderators should see: the one that matched the blocklist (it
    // may be any of up to 10), otherwise the first.
    const shownImage = Math.max(
      0,
      fp.images.findIndex((i) => {
        const hit = checkBlocklist(i.contentId ? [i.contentId] : [], i.hash && !vetted(i) ? [i.hash] : []);
        return hit.exact !== null || hit.near !== null;
      })
    );
    // Skip only when EVERY image is a moderator-vetted exact image: one
    // allowlisted picture must not carry a scam image through with it.
    if (fp.images.length === imageCount && unvetted.length === 0 && block.exact !== 'scam') {
      container.logger.info(
        `Automod: image(s) from ${message.author.id} in ${message.channelId} were marked "Not spam"; skipped.`
      );
      return;
    }

    // OCR text feeds the scam-keyword signal; best-effort and may be ''.
    // Skipped for an exact confirmed-scam match: the outcome is already known,
    // and waiting on OCR would only delay the ban during a raid.
    const ocrText =
      block.exact === 'scam'
        ? ''
        : await ocrMessage(
            message,
            fp.images.map((i) => i.contentId)
          );

    // New members get a stricter burst threshold so join-then-spam trips
    // faster; tenure is useless for compromised veterans, who are instead
    // caught by the fan-out/blocklist/cluster signals below.
    const isNewMember = this.isNewMember(message.member, now);
    const detection = recordImageMessage(
      message.author.id,
      {
        at: now,
        channelId: message.channelId,
        messageId: message.id,
        signatures,
        hashes,
      },
      isNewMember
        ? { burstThreshold: automodConfig.newMemberBurstThreshold }
        : {}
    );

    const content = messageText(message);
    const imageOnly = content === '';
    const raidShaped = isRaidShaped(content);

    // Cross-user clustering: the same image posted by several accounts.
    const cluster = recordAndCluster({
      userId: message.author.id,
      channelId: message.channelId,
      messageId: message.id,
      at: now,
      contentIds,
      hashes,
      raidShaped,
      newMember: isNewMember,
    });

    // Corroborating content signals.
    const imageOnlyPair = imageOnly && imageCount === 2;
    const massMention = /@(everyone|here)\b/.test(content);
    const hasLinkOrMention = /https?:\/\//i.test(content) || massMention;
    // Scam images usually carry their payload link inside the image itself,
    // where the content check above cannot see it.
    const ocrHasLink = /https?:\/\/|www\.|discord\.gg\/|t\.me\//i.test(ocrText);

    // Fold every signal into a single confidence score + tier.
    const signals: Signals = {
      scamExact: block.exact === 'scam',
      spamExact: block.exact === 'spam',
      nearBlocklist: block.near !== null,
      clusterUsers: cluster.userIds.length,
      fanoutChannels:
        detection.level === 'fanout' ? detection.channels.length : 0,
      keywordMatches: matchKeywords(ocrText).length,
      seedKeywordMatches: matchSeedKeywords(ocrText).length,
      newAccount: isNewMember,
      hasLinkOrMention,
      massMention,
      ocrHasLink,
      imageOnlyPair,
      raidShaped,
      burst: detection.level === 'burst',
    };
    const { score, tier, matched: matchedSignals, newAccountOnly } = scoreSignals(signals);
    const signalSummary =
      matchedSignals.map((m) => `${m.label} (+${m.points})`).join(', ') || 'none';
    container.logger.debug(
      `Automod: image from ${message.author.id} in ${message.channelId} scored ${score} (${tier}); signals: ${signalSummary}`
    );

    // While learning mode is active (empty/small corpus), ANY nonzero
    // suspicion signal is surfaced so moderators can train the blocklist and
    // keywords — or, with the catch-all opted in, every image message. The
    // usual tier gate takes over once the corpus has grown.
    const learning = learningModeActive();
    // Any warning sign counts for learning, except being a new member alone.
    const suspicious = tier !== 'none' || (score > 0 && !newAccountOnly);
    if (learning) {
      if (!suspicious && !automodConfig.learningCatchAll) return;
    } else {
      if (tier === 'none') return;
      if (tier === 'low' && !automodConfig.logLowConfidence) {
        // A real detection died at the gate — say so, or "why didn't this
        // alert?" requires a code audit.
        container.logger.info(
          `Automod: suppressed low-confidence image alert for ${message.author.id} (score ${score}; signals: ${signalSummary}). Set automod.score.logLowConfidence=true to post these.`
        );
        return;
      }
    }

    // Messages this incident covers. The author's own come first (so a
    // delete cap never skips them). Another account's message is included
    // only when it has the raid shape AND the raid is established: that
    // account is new, or 3+ accounts posted the image. A member whose own
    // post someone reposts, or who shared the image with a real question,
    // never loses their message over it.
    const own = new Map<string, { channelId: string; messageId: string }>();
    const others = new Map<string, { channelId: string; messageId: string }>();
    const raidUserIds = new Set<string>([message.author.id]);
    own.set(message.id, { channelId: message.channelId, messageId: message.id });
    if (detection.level !== 'none')
      for (const e of detection.events)
        own.set(e.messageId, { channelId: e.channelId, messageId: e.messageId });
    for (const e of cluster.events) {
      if (e.userId === message.author.id) {
        own.set(e.messageId, { channelId: e.channelId, messageId: e.messageId });
        continue;
      }
      if (!e.raidShaped) continue;
      raidUserIds.add(e.userId);
      if (raidShaped && (e.newMember || cluster.userIds.length >= 3))
        others.set(e.messageId, { channelId: e.channelId, messageId: e.messageId });
    }
    const messages = [...own.values(), ...others.values()];

    // Incident level drives the console title/label; the tier drives colour and
    // auto-action.
    const blocked = block.exact !== null || block.near !== null;
    const multiAccount = signals.clusterUsers >= automodConfig.clusterMinUsers;
    const level: IncidentLevel = blocked
      ? 'blocklist'
      : multiAccount
        ? 'cluster'
        : signals.fanoutChannels >= automodConfig.fanoutChannels
          ? 'fanout'
          : signals.burst
            ? 'burst'
            : 'suspect';

    const reason = block.exact
      ? `Exact copy of an image moderators confirmed as ${block.exact}`
      : block.near
        ? `Looks like an image moderators confirmed as ${block.near}`
        : multiAccount
          ? `Same image from ${signals.clusterUsers} accounts in ${new Set(cluster.events.map((e) => e.channelId)).size} channel(s)`
          : detection.reason ||
            (score > 0
              ? 'Flagged by the image checks'
              : 'No warning signs. Posted because learning mode shows every image');

    const incident = createIncident({
      userId: message.author.id,
      guildId: message.guildId,
      level,
      reason,
      messages,
      contentIds,
      hashes,
      score,
      // A learning-mode hit may score below every threshold ('none'); it is
      // still shown to moderators, as the lowest-confidence bucket.
      tier: tier === 'none' ? 'low' : tier,
      matched: matchedSignals,
      clusterUserIds: cluster.userIds,
      raidUserIds: [...raidUserIds],
      ocrText,
      severity: block.exact ?? block.near ?? 'spam',
      // Flag alerts that only exist because of learning mode, so the console
      // explains why moderators are seeing a low-confidence hit.
      learning: learning && (tier === 'none' || (tier === 'low' && !automodConfig.logLowConfidence)),
    });

    // One alert per raid: if moderators already have an open alert for this
    // image, fold this incident into it instead of posting another. Done
    // before the (slow) auto-actions so raiders posting at the same moment
    // land in one alert. The author is added to the accounts its buttons act
    // on only if the post had the raid shape or the bot is confident.
    const rank = TIER_RANK[tier];
    const mergedInto = mergeIntoRaidAlert(incident, {
      authorIsRaider: raidShaped || tier === 'high' || tier === 'critical',
      now,
    });
    let group: ReturnType<typeof reserveRaidAlert> | null = null;
    if (mergedInto) {
      // Moderators are told in the open alert: same cooldown as a new alert.
      markAlerted(message.author.id, now, rank);
    } else if (shouldAlert(message.author.id, now, rank)) {
      markAlerted(message.author.id, now, rank);
      // Reserved before sending, so raiders arriving meanwhile join this alert.
      group = reserveRaidAlert({ incident, now });
    }

    // Tiered enforcement, capped at the approved ceiling: only an exact
    // confirmed-scam match (the sole path to `critical`) auto-bans; `high`
    // times out and deletes; medium/low alert only and wait for a human.
    // Enforcement always runs — the alert cooldown below only throttles
    // mod-log posts.
    let autoAction: AutoActionResult | null = null;
    let evidence: Buffer | undefined;
    if (tier === 'critical' || tier === 'high') {
      // Grab a copy of the image first: once deleted, moderators can't see it.
      const evidenceFetch = fetchEvidence(message, shownImage);
      const attempted = Math.min(
        messages.length,
        countAlreadyDeleted(messages) + MAX_DELETE_PER_INCIDENT
      );
      if (tier === 'critical') {
        // Evidence first: a ban also purges the user's recent messages.
        evidence = await evidenceFetch;
        // Auto-ban ONLY the author. Each raider posting the blocklisted image
        // is banned as the author of their own message; the rest of the
        // cluster is listed in the alert for one-click moderator action.
        const banned = await banMember(message.guild, message.author.id, `Automod: ${reason}`).catch(
          () => false
        );
        const deleted = await deleteIncidentMessages(container.client, incident).catch(() => 0);
        autoAction = { attempted, deleted, banned };
        if (banned) incident.autoBannedUserIds = [message.author.id];
      } else {
        // Time out first so the raider stops posting while deletes run.
        const timedOut = timeoutMember(message.guild, message.author.id, `Automod: ${reason}`).catch(
          () => false
        );
        evidence = await evidenceFetch;
        const deleted = await deleteIncidentMessages(container.client, incident).catch(() => 0);
        autoAction = { attempted, deleted, timedOut: await timedOut };
        if (autoAction.timedOut) incident.autoTimedOutUserIds = [message.author.id];
      }
    }

    const evidenceRef = {
      image: evidence,
      previewUrl: imageAttachments(message)[shownImage]?.proxyURL,
    };

    if (mergedInto) {
      await recordRaidAutoAction(mergedInto, incident, autoAction, evidenceRef);
      return;
    }
    if (!group) {
      container.logger.info(
        `Automod: alert for ${message.author.id} suppressed by cooldown (score ${score}, ${tier})${
          autoAction ? `; auto-action: ${JSON.stringify(autoAction)}` : ''
        }.`
      );
      return;
    }
    if (group.id) await recordRaidAutoAction(group.id, incident, autoAction, evidenceRef);
    const sent = await this.postAlert(message, incident, autoAction, evidenceRef);
    if (sent) await group.attach(sent.message, sent.member);
    else group.cancel();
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

    await this.postAlert(message, incident, autoAction);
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
      { isNewMember: this.isNewMember(message.member, now) }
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

    await this.postAlert(message, incident, autoAction);
  }

  private isImmune(member: GuildMember): boolean {
    return isModerator(member);
  }

  /** Whether a member is still within the configured "new member" window. */
  private isNewMember(member: GuildMember | null, now: number): boolean {
    return Boolean(
      member?.joinedTimestamp &&
        now - member.joinedTimestamp < automodConfig.newMemberWindowMs
    );
  }

  private async postAlert(
    message: Message<true>,
    incident: Incident,
    autoAction: AutoActionResult | null,
    evidence?: { image?: Buffer; previewUrl?: string }
  ): Promise<{ message: EditableAlert; member: GuildMember | null } | null> {
    const channel = await container.client.channels
      .fetch(config.modLogChannelId)
      .catch(() => null);
    if (!channel || !channel.isSendable()) {
      container.logger.warn(
        `Automod: logs.modChannelId ${config.modLogChannelId} is not a sendable channel; cannot post alert.`
      );
      return null;
    }

    const member =
      message.member ??
      (await message.guild.members.fetch(message.author.id).catch(() => null));

    try {
      const sent = await channel.send(buildAlertPayload(incident, member, autoAction, evidence));
      return { message: sent, member };
    } catch (error) {
      // The auto-action (if any) already happened; make sure it is not lost.
      container.logger.error(
        `Automod: posting alert to mod log failed (missing Send Messages / Embed Links?). Incident ${incident.id} for ${incident.userId}: ${incident.reason}${
          attemptedAutoAction(autoAction) ? `; auto-action: ${JSON.stringify(autoAction)}` : ''
        }`,
        error
      );
      return null;
    }
  }
}
