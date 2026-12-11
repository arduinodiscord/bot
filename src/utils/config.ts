/**
 * The bot's configuration, read live from the settings store.
 *
 * Secrets and build stamps come from the environment (./env.ts). Everything
 * else is a setting (./settings/registry.ts) stored in the database and
 * changed with `npm run settings` (later, the dashboard). Every property below
 * is a getter that reads the store on access, so a changed setting takes
 * effect on the next read: read these at use time, never copy them into a
 * module-level constant.
 *
 * Derived values (ms conversions, fallbacks such as member log -> join/leave
 * log) live here so call sites keep their old shape.
 */
import { getSetting } from './settings/store';
import type { RuleAction } from './settings/registry';

export { BOT_TOKEN, DATABASE_URL, BUILD_SHA, BUILD_DATE } from './env';
export type { RuleAction } from './settings/registry';

const HOUR_MS = 60 * 60 * 1000;
const DAY_MS = 24 * HOUR_MS;

/** Ids, channels and switches that used to be top-level constants. */
export const config = {
  /** The server this bot runs for (Arduino Official Server by default). */
  get serverId() {
    return getSetting('core.serverId');
  },
  get botCommandsChannelId() {
    return getSetting('core.botCommandsChannelId');
  },
  get stickyEnabled() {
    return getSetting('sticky.enabled');
  },
  get stickyMinMessages() {
    return getSetting('sticky.minMessages');
  },
  get stickyMinIntervalMs() {
    return getSetting('sticky.minIntervalSeconds') * 1000;
  },
  /** Automod console. Empty disables the automod console entirely. */
  get modLogChannelId() {
    return getSetting('logs.modChannelId');
  },
  /** Ping @here with each new alert in the automod console. */
  get modAlertPing() {
    return getSetting('logs.modAlertPing');
  },
  /**
   * Moderation-command action log. Falls back to the automod console; when
   * neither is set, actions are only recorded in the database (if any).
   */
  get modActionLogChannelId() {
    return getSetting('logs.modActionChannelId') || getSetting('logs.modChannelId');
  },
  /**
   * Message edit/delete log. Empty disables message logging. Edited and
   * deleted message text is only ever held in the in-memory message cache
   * (bounded to 24 hours in src/index.ts) and posted here; it is never stored.
   */
  get messageLogChannelId() {
    return getSetting('logs.messageChannelId');
  },
  /** Member-update log; falls back to the join/leave log. */
  get memberLogChannelId() {
    return getSetting('logs.memberChannelId') || getSetting('logs.joinLeaveChannelId');
  },
  /** Member join/leave + invite-source logging. */
  get joinLeaveLogChannelId() {
    return getSetting('logs.joinLeaveChannelId');
  },
  /** Where auto-crosspost results are logged. */
  get crosspostLogChannelId() {
    return getSetting('logs.crosspostChannelId');
  },
  /** Channels (or thread parents/forums) whose message edits/deletes are never logged. */
  get logIgnoreChannelIds() {
    return getSetting('logs.ignoreChannelIds');
  },
  /** Announcement/feed channels whose messages are auto-published (crossposted). */
  get crosspostChannelIds() {
    return getSetting('crosspost.channelIds');
  },
  /** Message whose buttons toggle opt-in roles. */
  get roleSelectMessageId() {
    return getSetting('roleSelect.messageId');
  },
  get eventNotifsRoleId() {
    return getSetting('roleSelect.eventNotifsRoleId');
  },
  get serverUpdateNotifsRoleId() {
    return getSetting('roleSelect.serverUpdateNotifsRoleId');
  },
  /** Channels (and forum parents) where tag/code/ask suggestions are suppressed. */
  get suggestIgnoreChannelIds() {
    return getSetting('suggest.ignoreChannelIds');
  },
  /** Trusted roles (lowest staff-adjacent level). See src/utils/roles.ts. */
  get trustedRoleIds() {
    return getSetting('roles.trustedRoleIds');
  },
  /** Knowledgeable roles. See src/utils/roles.ts. */
  get knowledgeableRoleIds() {
    return getSetting('roles.knowledgeableRoleIds');
  },
  /** Helper roles. See src/utils/roles.ts. */
  get helperRoleIds() {
    return getSetting('roles.helperRoleIds');
  },
  /** Moderator roles: fully exempt from automod, modmail staff. */
  get moderatorRoleIds() {
    return getSetting('roles.moderatorRoleIds');
  },
  /** Community manager roles: may change settings with /settings. */
  get managerRoleIds() {
    return getSetting('roles.managerRoleIds');
  },
  /**
   * Help channels: forum channels (each post is a thread) or text channels
   * (threads opened inside them get the same treatment).
   */
  get helpChannelIds() {
    return getSetting('help.channelIds');
  },
  get tagSuggestEnabled() {
    return getSetting('suggest.tagEnabled');
  },
  get codeFormatSuggestEnabled() {
    return getSetting('suggest.codeFormatEnabled');
  },
  /** Off by default: a public bot reply to a greeting can read as condescending. */
  get askSuggestEnabled() {
    return getSetting('suggest.askEnabled');
  },
  /** Seed scam keywords for the OCR keyword signal. */
  get seedScamKeywords() {
    return getSetting('automod.scamKeywords');
  },
};

/**
 * Help-channel quality-of-life knobs. The auto-needinfo and stale-post sweep
 * only do anything when help channels are configured.
 */
export const helpAssistConfig = {
  get autoNeedinfo() {
    return getSetting('help.autoNeedinfo');
  },
  /** Title + body shorter than this (and without code/image/URL) counts as thin. */
  get needinfoMinChars() {
    return getSetting('help.needinfoMinChars');
  },
  get staleSweepEnabled() {
    return getSetting('help.staleSweepEnabled');
  },
  /** Idle time (ms) before an open help post gets a "still need help?" nudge. */
  get staleNudgeMs() {
    return getSetting('help.staleNudgeHours') * HOUR_MS;
  },
  /** Idle time (ms) after a nudge, with no human reply, before auto-archiving. */
  get staleArchiveMs() {
    return getSetting('help.staleArchiveHours') * HOUR_MS;
  },
  /** Explain recognised errors the asker posts in their help post. */
  get decoderAutoEnabled() {
    return getSetting('help.decoder.autoEnabled');
  },
  /** The "Explain error" message context menu. */
  get decoderContextMenuEnabled() {
    return getSetting('help.decoder.contextMenuEnabled');
  },
  /** Similar solved posts in the first bot message of a new help post. */
  get similarPostsEnabled() {
    return getSetting('help.similar.enabled');
  },
  /** How far back (ms) solved posts are indexed for similar-post matching. */
  get similarLookbackMs() {
    return getSetting('help.similar.lookbackDays') * DAY_MS;
  },
  get similarMinScore() {
    return getSetting('help.similar.minScore');
  },
  /** Tips for tiny error screenshots and blurry photos in help posts. */
  get imageTipsEnabled() {
    return getSetting('help.imageTips.enabled');
  },
  /** Laplacian variance below which an image counts as blurry (0 = off). */
  get imageBlurThreshold() {
    return getSetting('help.imageTips.blurThreshold');
  },
};

/** Tunables for the image-spam, flood and cross-channel detectors. */
export const automodConfig = {
  get burstThreshold() {
    return getSetting('automod.image.burstThreshold');
  },
  get burstWindowMs() {
    return getSetting('automod.image.burstWindowMs');
  },
  get fanoutChannels() {
    return getSetting('automod.image.fanoutChannels');
  },
  get phashThreshold() {
    return getSetting('automod.image.phashThreshold');
  },
  get phashMaxConcurrency() {
    return getSetting('automod.image.phashMaxConcurrency');
  },
  get fanoutWindowMs() {
    return getSetting('automod.image.fanoutWindowMs');
  },
  get timeoutMs() {
    return getSetting('automod.timeoutMs');
  },
  get alertCooldownMs() {
    return getSetting('automod.alertCooldownMs');
  },
  get newMemberWindowMs() {
    return getSetting('automod.newMemberWindowMs');
  },
  get newMemberBurstThreshold() {
    return getSetting('automod.image.newMemberBurstThreshold');
  },

  // --- Text-flooding detector ---
  get floodEnabled() {
    return getSetting('automod.flood.enabled');
  },
  get floodThreshold() {
    return getSetting('automod.flood.threshold');
  },
  get floodWindowMs() {
    return getSetting('automod.flood.windowMs');
  },
  get floodMaxChars() {
    return getSetting('automod.flood.maxChars');
  },
  get floodAutoTimeout() {
    return getSetting('automod.flood.autoTimeout');
  },

  // --- Cross-channel question-spam detector ---
  get crosspostEnabled() {
    return getSetting('automod.crosspost.enabled');
  },
  get crosspostChannels() {
    return getSetting('automod.crosspost.channels');
  },
  get crosspostSpreadChannels() {
    return getSetting('automod.crosspost.spreadChannels');
  },
  get crosspostWindowMs() {
    return getSetting('automod.crosspost.windowMs');
  },
  get crosspostMinChars() {
    return getSetting('automod.crosspost.minChars');
  },
  get crosspostSimilarityPct() {
    return getSetting('automod.crosspost.similarityPct');
  },
  get crosspostAutoDelete() {
    return getSetting('automod.crosspost.autoDelete');
  },

  // --- Cross-user cluster ---
  get clusterMinUsers() {
    return getSetting('automod.cluster.minUsers');
  },
  get clusterWindowMs() {
    return getSetting('automod.cluster.windowMs');
  },

  // --- Confidence scoring thresholds (0-100) ---
  get scoreHigh() {
    return getSetting('automod.score.high');
  },
  get scoreMedium() {
    return getSetting('automod.score.medium');
  },
  get scoreLow() {
    return getSetting('automod.score.low');
  },
  get logLowConfidence() {
    return getSetting('automod.score.logLowConfidence');
  },

  // --- Learning (ramp-up) mode ---
  get learningMode() {
    return getSetting('automod.learning.mode');
  },
  get learningCorpusTarget() {
    return getSetting('automod.learning.corpusTarget');
  },
  get learningCatchAll() {
    return getSetting('automod.learning.catchAll');
  },

  // --- OCR ---
  get ocrEnabled() {
    return getSetting('automod.ocr.enabled');
  },
  get ocrTimeoutMs() {
    return getSetting('automod.ocr.timeoutMs');
  },
  get ocrMaxConcurrency() {
    return getSetting('automod.ocr.maxConcurrency');
  },
  get ocrImageWidth() {
    return getSetting('automod.ocr.imageWidth');
  },
};

// --- Moderation commands ---

/**
 * Warn escalation: when a user's active (non-revoked) warnings within the
 * window reach `threshold`, /warn also times them out. 0 = off. Needs a
 * database (warnings are counted there).
 */
export const warnEscalationConfig = {
  get threshold() {
    return getSetting('moderation.warnTimeoutThreshold');
  },
  /** Timeout length, as a duration string (10m, 1h, 1d). Parsed by the command. */
  get duration() {
    return getSetting('moderation.warnTimeoutDuration');
  },
  get windowDays() {
    return getSetting('moderation.warnTimeoutWindowDays');
  },
  /** Appeal instructions added to the ban DM; empty = none. */
  get banAppealText() {
    return getSetting('moderation.banAppealText');
  },
};

// --- Join-raid ---

/** Join-raid detection. Alerts go to the mod log; unset that (or disable) to turn it off. */
export const joinRaidConfig = {
  get enabled() {
    return getSetting('raid.enabled');
  },
  get joinThreshold() {
    return getSetting('raid.joinThreshold');
  },
  get windowMs() {
    return getSetting('raid.joinWindowMs');
  },
  get youngThreshold() {
    return getSetting('raid.youngThreshold');
  },
  get youngAccountMs() {
    return getSetting('raid.youngAccountDays') * DAY_MS;
  },
  get waveQuietMs() {
    return getSetting('raid.waveQuietMs');
  },
  /** New-account gate: younger accounts are flagged in the join log. Null = off. */
  get minAccountAgeMs(): number | null {
    const days = getSetting('raid.minAccountAgeDays');
    return days > 0 ? days * DAY_MS : null;
  },
  /** 'kick' also kicks gated accounts; 'alert' only flags them. */
  get minAccountAgeAction() {
    return getSetting('raid.minAccountAgeAction');
  },
};

// --- Automod rules (YAGPDB replacement) ---

/** Rule ids of the text automod. `spam` is the composite YAGPDB "Spam" rule. */
export type AutomodRuleId = 'spam' | 'words' | 'mentions' | 'zalgo' | 'caps' | 'emoji';

export interface AutomodRuleConfig {
  readonly enabled: boolean;
  readonly actions: Set<RuleAction>;
}

const ruleView = (id: AutomodRuleId): AutomodRuleConfig => ({
  get enabled() {
    return getSetting(`automod.rules.${id}.enabled`);
  },
  get actions() {
    return new Set(getSetting(`automod.rules.${id}.actions`));
  },
});

/**
 * Text automod rules, replacing YAGPDB's automod. The composite "Spam" rule
 * deletes, records a "spam" violation, DMs and times the user out for 3h and
 * alerts moderators; three spam violations within 48h kick. Only Spam records
 * violations. Mass mentions and Zalgo delete with a short self-deleting
 * notice; caps and emoji do the same but are off by default. Banned words are
 * supported but the list is empty by default.
 */
export const automodRulesConfig = {
  /** Master switch for the text rules (they also need the mod log channel). */
  get enabled() {
    return getSetting('automod.rules.enabled');
  },
  /** Channels (or thread parents) the text rules never act in. */
  get ignoreChannelIds() {
    return getSetting('automod.rules.ignoreChannelIds');
  },

  rules: {
    spam: ruleView('spam'),
    words: ruleView('words'),
    mentions: ruleView('mentions'),
    zalgo: ruleView('zalgo'),
    caps: ruleView('caps'),
    emoji: ruleView('emoji'),
  } satisfies Record<AutomodRuleId, AutomodRuleConfig>,

  /** Which triggers of the composite Spam rule are active. */
  spamTriggers: {
    /** Discord's own AutoMod fired (any rule). */
    get native() {
      return getSetting('automod.rules.spam.triggers.native');
    },
    /** Lookalike Discord/Steam domains and the downloaded phishing list. */
    get phishing() {
      return getSetting('automod.rules.spam.triggers.phishing');
    },
    /** Invites to other servers. */
    get invites() {
      return getSetting('automod.rules.spam.triggers.invites');
    },
    /** An invite in a joining member's username / display name. */
    get joinName() {
      return getSetting('automod.rules.spam.triggers.joinName');
    },
    /** The same message repeated in one channel. */
    get duplicates() {
      return getSetting('automod.rules.spam.triggers.duplicates');
    },
    /** Masked links whose text shows a different domain than they open. */
    get maskedLinks() {
      return getSetting('automod.rules.spam.triggers.maskedLinks');
    },
    /** Staff-managed website denylist. */
    get denylist() {
      return getSetting('automod.rules.spam.triggers.denylist');
    },
  },

  /** Spam timeout length. Default 180 minutes (the YAGPDB setting). */
  get spamTimeoutMs() {
    return getSetting('automod.rules.spam.timeoutMinutes') * 60_000;
  },
  /** Spam violations within the window that trigger a kick. 0 disables. */
  get spamKickThreshold() {
    return getSetting('automod.rules.spam.kickThreshold');
  },
  /** Window for counting spam violations. Default 48h. */
  get spamKickWindowMs() {
    return getSetting('automod.rules.spam.kickWindowMinutes') * 60_000;
  },

  /** Identical messages (same channel) within the window that count as spam. */
  get duplicateThreshold() {
    return getSetting('automod.rules.spam.duplicateThreshold');
  },
  get duplicateWindowMs() {
    return getSetting('automod.rules.spam.duplicateWindowMs');
  },

  /** Invite codes always allowed (besides invites that resolve to this server). */
  get inviteAllowCodes() {
    return getSetting('automod.rules.spam.inviteAllowCodes');
  },
  /** Optional public phishing-domain list to download. Empty = off. */
  get phishingListUrl() {
    return getSetting('automod.rules.spam.phishingListUrl');
  },
  get phishingListRefreshMs() {
    return getSetting('automod.rules.spam.phishingListRefreshHours') * HOUR_MS;
  },

  get mentionThreshold() {
    return getSetting('automod.rules.mentions.threshold');
  },
  /** When an @everyone/@here from someone who can't ping counts: off, only with a link or invite, or always. */
  get mentionEveryone() {
    return getSetting('automod.rules.mentions.everyone');
  },
  get capsMinLetters() {
    return getSetting('automod.rules.caps.minLetters');
  },
  get capsPct() {
    return getSetting('automod.rules.caps.pct');
  },
  get emojiThreshold() {
    return getSetting('automod.rules.emoji.threshold');
  },
  /** How long the in-channel notice stays before deleting itself. */
  get noticeMs() {
    return getSetting('automod.rules.noticeSeconds') * 1000;
  },

  /** Seed lists, merged with the staff-managed lists from the database. */
  get seedBannedWords() {
    return getSetting('automod.rules.words.bannedWords');
  },
  get seedBlockedDomains() {
    return getSetting('automod.rules.spam.blockedDomains');
  },
};

// --- Modmail ---
// Members DM the bot; each conversation becomes a ticket thread that staff
// answer with /reply, /areply, /snippet and close with /close. Self-disables
// unless modmail.channelId is set AND a database is connected.

export const modmailConfig = {
  /** Private staff channel where ticket threads are created (text or forum). */
  get channelId() {
    return getSetting('modmail.channelId');
  },
  /** Where closed tickets are logged with a .txt transcript. Optional. */
  get logChannelId() {
    return getSetting('modmail.logChannelId');
  },
  /** Role pinged when a new ticket opens. Optional. */
  get pingRoleId() {
    return getSetting('modmail.pingRoleId');
  },
  /** Closed tickets (and their transcripts) are deleted after this many days. */
  get retentionDays() {
    return getSetting('modmail.retentionDays');
  },
  /** Tickets one user may open within the window below. 0 = unlimited. */
  get ticketLimit() {
    return getSetting('modmail.ticketLimit');
  },
  get ticketLimitWindowMs() {
    return getSetting('modmail.ticketLimitHours') * HOUR_MS;
  },
  /** How long the "Send this to the staff?" confirmation stays clickable. */
  get confirmTimeoutMs() {
    return getSetting('modmail.confirmSeconds') * 1000;
  },
};
