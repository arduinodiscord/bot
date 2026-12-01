/**
 * Every bot setting, declared once. Secrets (BOT_TOKEN, DATABASE_URL) stay in
 * the environment; everything here lives in the database-backed settings
 * store (src/utils/settings/store.ts), editable with `npm run settings` and,
 * later, the dashboard.
 *
 * Each entry gives the type, the default (identical to the old env default),
 * a one-line description, the legacy env var(s) it replaces (for
 * `settings import-env`), and `restart: true` when a live change can't take
 * effect until the bot restarts.
 *
 * This module must stay dependency-free (no discord.js, no Sapphire): the CLI
 * and the future dashboard import it.
 */

export type SettingType =
  | 'string'
  | 'int'
  | 'number'
  | 'bool'
  | 'snowflake'
  | 'snowflakeList'
  | 'stringList'
  | 'enum'
  | 'enumList'
  | 'duration'
  | 'url';

export interface SettingDef<T = unknown> {
  type: SettingType;
  default: T;
  description: string;
  /** A live change only takes effect after a restart. */
  restart?: boolean;
  /**
   * Only changeable with the CLI (`npm run settings`), never from Discord:
   * a wrong value could lock everyone out or is security-sensitive.
   * Every `url` setting is treated as CLI-only too (see isCliOnly).
   */
  cliOnly?: boolean;
  /** Legacy environment variable(s) this setting replaces. Several are merged (lists only). */
  env?: readonly string[];
  /** int/number bounds (inclusive). */
  min?: number;
  max?: number;
  /** enum / enumList: allowed values. */
  values?: readonly string[];
  /** snowflake/url/string: an empty value is not allowed. */
  required?: boolean;
  /** stringList: entries are lowercased. */
  lowercase?: boolean;
  /**
   * How the old code read the env var, when it differs from the strict
   * parser (e.g. "anything but 'false' is on"). Returns undefined when the
   * old code would have ignored the value and used the default.
   */
  fromEnv?: (raw: string) => T | undefined;
}

type Common = { description: string; env?: string | readonly string[]; restart?: boolean; cliOnly?: boolean };

const envList = (env: string | readonly string[] | undefined): readonly string[] | undefined =>
  env === undefined ? undefined : typeof env === 'string' ? [env] : env;

const int = (o: Common & { default: number; min?: number; max?: number }): SettingDef<number> => ({
  ...o,
  type: 'int',
  min: o.min ?? 1,
  env: envList(o.env),
});

const num = (o: Common & { default: number; min?: number; max?: number }): SettingDef<number> => ({
  ...o,
  type: 'number',
  env: envList(o.env),
});

/**
 * Booleans read the way the old env code did: a default-on switch was only
 * turned off by exactly "false", a default-off switch only on by exactly "true".
 */
const bool = (o: Common & { default: boolean }): SettingDef<boolean> => ({
  ...o,
  type: 'bool',
  env: envList(o.env),
  fromEnv: (raw) => (o.default ? raw !== 'false' : raw === 'true'),
});

const snowflake = (o: Common & { default?: string; required?: boolean }): SettingDef<string> => ({
  ...o,
  type: 'snowflake',
  default: o.default ?? '',
  env: envList(o.env),
});

const snowflakes = (o: Common): SettingDef<string[]> => ({
  ...o,
  type: 'snowflakeList',
  default: [],
  env: envList(o.env),
});

const strings = (o: Common & { default?: string[]; lowercase?: boolean }): SettingDef<string[]> => ({
  ...o,
  type: 'stringList',
  default: o.default ?? [],
  env: envList(o.env),
});

const oneOf = <const V extends readonly string[]>(
  values: V,
  o: Common & { default: V[number]; fromEnv?: (raw: string) => V[number] | undefined }
): SettingDef<V[number]> => ({ ...o, type: 'enum', values, env: envList(o.env) });

const duration = (o: Common & { default: string }): SettingDef<string> => ({
  ...o,
  type: 'duration',
  env: envList(o.env),
});

const url = (o: Common & { default?: string }): SettingDef<string> => ({
  ...o,
  type: 'url',
  default: o.default ?? '',
  env: envList(o.env),
});

// --- Automod text-rule actions -------------------------------------------

export const RULE_ACTIONS = ['delete', 'notice', 'alert', 'dm', 'timeout', 'violation'] as const;
export type RuleAction = (typeof RULE_ACTIONS)[number];

/** Old AUTOMOD_<ID>_ACTIONS parsing: split on spaces/plus/commas, drop unknown words ("none" = []). */
export const parseLegacyRuleActions = (raw: string): RuleAction[] => [
  ...new Set(
    raw
      .toLowerCase()
      .split(/[\s+,]+/)
      .filter((a): a is RuleAction => (RULE_ACTIONS as readonly string[]).includes(a))
  ),
];

const actions = (o: Common & { default: RuleAction[] }): SettingDef<RuleAction[]> => ({
  ...o,
  type: 'enumList',
  values: RULE_ACTIONS,
  env: envList(o.env),
  fromEnv: parseLegacyRuleActions,
});

/** `automod.rules.<id>.enabled` and `.actions` for one text rule. */
const rule = <const Id extends string>(id: Id, defaultActions: RuleAction[], what: string, enabled = true) =>
  ({
    [`automod.rules.${id}.enabled`]: bool({
      default: enabled,
      description: `Whether the ${what} rule runs.`,
      env: `AUTOMOD_${id.toUpperCase()}_ENABLED`,
    }),
    [`automod.rules.${id}.actions`]: actions({
      default: defaultActions,
      description: `What the ${what} rule does when it fires (${RULE_ACTIONS.join(', ')}; empty = detect only).`,
      env: `AUTOMOD_${id.toUpperCase()}_ACTIONS`,
    }),
  }) as Record<`automod.rules.${Id}.enabled`, SettingDef<boolean>> &
    Record<`automod.rules.${Id}.actions`, SettingDef<RuleAction[]>>;

const MINUTE_MS = 60 * 1000;
const HOUR_MS = 60 * MINUTE_MS;
const DAY_MS = 24 * HOUR_MS;

/** Seed scam keywords for the OCR keyword signal. */
export const DEFAULT_SCAM_KEYWORDS = [
  'crypto', 'airdrop', 'withdraw', 'withdrawal', 'giveaway', 'free', 'gift',
  'nitro', 'elon', 'musk', 'mrbeast', 'beast games', 'claim', 'wallet',
  // 'eth' is deliberately absent: it is printed on Ethernet boards and
  // modules (e.g. WT32-ETH01) that members post photos of.
  'bonus', 'promo', 'reward', 'bitcoin', 'ethereum', 'usdt',
];

/** Old AUTOMOD_LEARNING_MODE parsing: on/true, off/false, anything else auto. */
const parseLegacyLearningMode = (raw: string): 'auto' | 'on' | 'off' => {
  const v = raw.trim().toLowerCase();
  if (v === 'on' || v === 'true') return 'on';
  if (v === 'off' || v === 'false') return 'off';
  return 'auto';
};

export const SETTINGS = {
  // --- Core ---------------------------------------------------------------
  'core.serverId': snowflake({
    default: '420594746990526466', // Arduino Official Server
    required: true,
    description: 'The Discord server (guild) this bot runs for. Almost every feature ignores other servers.',
    env: 'SERVER_ID',
    // Startup work (invite cache, startup check, home-guild caches) targets it.
    restart: true,
    // A wrong id makes the bot ignore the server, /settings included.
    cliOnly: true,
  }),
  'core.botCommandsChannelId': snowflake({
    default: '451158319361556491', // Arduino Official Bot Channel
    required: true,
    description: 'The bot-commands channel; botCommandsOnly tags redirect here.',
    env: 'BOT_COMMANDS_CHANNEL_ID',
  }),

  // --- Roles -----------------------------------------------------------------
  // One place to say who is who; every feature reads these.
  'roles.helperRoleIds': snowflakes({
    description:
      'Helper roles (Helper, Trusted, ...). Exempt from the text spam checks (their images are still checked), never shown suggestions, can use "Request more info". Not self-assignable roles.',
    // The old automod-immune list usually held helper/Trusted roles: import it
    // as helpers. Moderator status (modmail access, full immunity) is granted
    // on purpose, not by an old env var.
    env: ['SUGGEST_IMMUNE_ROLE_IDS', 'REQUEST_INFO_ROLE_IDS', 'AUTOMOD_IMMUNE_ROLE_IDS'],
  }),
  'roles.moderatorRoleIds': snowflakes({
    description:
      'Moderator roles. Fully exempt from automod and treated as modmail staff. Members with Manage Messages count as moderators anyway.',
    env: 'MODMAIL_STAFF_ROLE_IDS',
  }),
  'roles.managerRoleIds': snowflakes({
    description: 'Community manager roles, allowed to change bot settings with /settings. Members with Manage Server always can.',
  }),

  // --- Log channels ---------------------------------------------------------
  'logs.modChannelId': snowflake({
    description: 'Automod console: spam alerts with action buttons. Empty disables ALL automod detection.',
    env: 'MOD_LOG_CHANNEL_ID',
  }),
  'logs.modActionChannelId': snowflake({
    description: 'Moderation-command action log. Empty falls back to logs.modChannelId.',
    env: 'MOD_ACTION_LOG_CHANNEL_ID',
  }),
  'logs.messageChannelId': snowflake({
    description: 'Message edit/delete log. Empty disables message logging.',
    env: 'MESSAGE_LOG_CHANNEL_ID',
  }),
  'logs.memberChannelId': snowflake({
    description: 'Member-update log (nickname, roles, timeouts). Empty falls back to logs.joinLeaveChannelId.',
    env: 'MEMBER_LOG_CHANNEL_ID',
  }),
  'logs.joinLeaveChannelId': snowflake({
    description: 'Member join/leave + invite-source log. Empty disables it.',
    env: 'JOIN_LEAVE_LOG_CHANNEL_ID',
  }),
  'logs.crosspostChannelId': snowflake({
    description: 'Where auto-crosspost (publish) results are logged.',
    env: 'CROSSPOST_LOG_CHANNEL_ID',
  }),
  'logs.ignoreChannelIds': snowflakes({
    description: 'Channels (or thread parents/forums) whose message edits/deletes are never logged.',
    env: 'LOG_IGNORE_CHANNEL_IDS',
  }),

  // --- Server management ----------------------------------------------------
  'crosspost.channelIds': snowflakes({
    description: 'Announcement channels whose messages are auto-published.',
    env: 'CROSSPOST_CHANNEL_IDS',
  }),
  'roleSelect.messageId': snowflake({
    description: 'Message whose buttons toggle the opt-in notification roles.',
    env: 'ROLE_SELECT_MESSAGE_ID',
  }),
  'roleSelect.eventNotifsRoleId': snowflake({
    description: 'Role toggled by the "events" button.',
    env: 'EVENT_NOTIFS_ROLE_ID',
  }),
  'roleSelect.serverUpdateNotifsRoleId': snowflake({
    description: 'Role toggled by the "server_updates" button.',
    env: 'SERVER_UPDATE_NOTIFS_ROLE_ID',
  }),

  // --- Suggestions ------------------------------------------------------------
  'suggest.tagEnabled': bool({
    default: true,
    description: 'Auto-suggest a relevant tag on common error messages.',
    env: 'TAG_SUGGEST_ENABLED',
  }),
  'suggest.codeFormatEnabled': bool({
    default: true,
    description: 'Nudge users who paste unformatted code toward the codeblock tag.',
    env: 'CODE_FORMAT_SUGGEST_ENABLED',
  }),
  'suggest.askEnabled': bool({
    default: false,
    description: 'Nudge "can I ask?" / "anyone here?" non-questions toward the ask tag.',
    env: 'ASK_SUGGEST_ENABLED',
  }),
  'suggest.ignoreChannelIds': snowflakes({
    description: 'Channels (or forum parents) where tag/code/ask suggestions are suppressed.',
    env: 'SUGGEST_IGNORE_CHANNEL_IDS',
  }),

  // --- Help channels ----------------------------------------------------------
  'help.channelIds': snowflakes({
    description: 'Help channels (forum or text): solve button, auto-needinfo, stale sweep, /openposts.',
    env: ['HELP_CHANNEL_IDS', 'HELP_FORUM_CHANNEL_IDS'],
  }),
  'help.autoNeedinfo': bool({
    default: false,
    description: 'Auto-post the needinfo checklist when a new help post is too thin.',
    env: 'HELP_AUTO_NEEDINFO',
  }),
  'help.needinfoMinChars': int({
    default: 120,
    max: 2000,
    description: 'Title + opening post shorter than this (and without code/image/URL) counts as thin.',
    env: 'HELP_NEEDINFO_MIN_CHARS',
  }),
  'help.staleSweepEnabled': bool({
    default: true,
    description: 'Nudge and auto-archive abandoned help posts.',
    env: 'HELP_STALE_SWEEP_ENABLED',
  }),
  'help.staleNudgeHours': int({
    default: 72,
    max: 167,
    description: 'Idle hours before a "still need help?" nudge (must stay below 168).',
    env: 'HELP_STALE_NUDGE_HOURS',
  }),
  'help.staleArchiveHours': int({
    default: 168,
    max: 168,
    description: 'Idle hours after a nudge, with no human reply, before auto-archiving (at most 168).',
    env: 'HELP_STALE_ARCHIVE_HOURS',
  }),

  // --- Automod: shared ----------------------------------------------------------
  'automod.timeoutMs': int({
    default: HOUR_MS,
    max: 28 * DAY_MS,
    description: 'How long (ms) automod/console timeouts last.',
    env: 'AUTOMOD_TIMEOUT_MS',
  }),
  'automod.alertCooldownMs': int({
    default: 30_000,
    max: DAY_MS,
    description: 'Minimum gap (ms) between alerts for the same user.',
    env: 'AUTOMOD_ALERT_COOLDOWN_MS',
  }),
  'automod.newMemberWindowMs': int({
    default: 72 * HOUR_MS,
    max: 14 * DAY_MS,
    description: 'How long after joining (ms) a member counts as "new" and is scrutinised harder.',
    env: 'AUTOMOD_NEW_MEMBER_WINDOW_MS',
  }),
  'automod.scamKeywords': strings({
    default: DEFAULT_SCAM_KEYWORDS,
    lowercase: true,
    description: 'Seed scam keywords for the OCR keyword signal (replaces the built-in list).',
    env: 'AUTOMOD_SCAM_KEYWORDS',
  }),

  // --- Automod: image spam ------------------------------------------------------
  'automod.image.burstThreshold': int({
    default: 3,
    max: 50,
    description: 'Image messages from one user within the burst window that flag a burst.',
    env: 'AUTOMOD_BURST_THRESHOLD',
  }),
  'automod.image.burstWindowMs': int({
    default: 60_000,
    max: HOUR_MS,
    description: 'Sliding window (ms) for counting an image burst.',
    env: 'AUTOMOD_BURST_WINDOW_MS',
  }),
  'automod.image.newMemberBurstThreshold': int({
    default: 2,
    max: 50,
    description: 'Stricter burst threshold for new members (should be <= burstThreshold).',
    env: 'AUTOMOD_NEW_MEMBER_BURST_THRESHOLD',
  }),
  'automod.image.fanoutChannels': int({
    default: 2,
    max: 50,
    description: 'Distinct channels the same image must appear in to flag a fan-out.',
    env: 'AUTOMOD_FANOUT_CHANNELS',
  }),
  'automod.image.fanoutWindowMs': int({
    default: 120_000,
    max: HOUR_MS,
    description: 'Sliding window (ms) for cross-channel image fan-out.',
    env: 'AUTOMOD_FANOUT_WINDOW_MS',
  }),
  'automod.image.phashThreshold': int({
    default: 6,
    max: 64,
    description: 'Max Hamming distance (of 64) for two perceptual hashes to match.',
    env: 'AUTOMOD_PHASH_THRESHOLD',
  }),
  'automod.image.phashMaxConcurrency': int({
    default: 3,
    max: 16,
    description: 'Max concurrent perceptual-hash fetch/decode operations.',
    env: 'AUTOMOD_PHASH_MAX_CONCURRENCY',
  }),

  // --- Automod: text flooding ---------------------------------------------------
  'automod.flood.enabled': bool({
    default: true,
    description: 'Whether the text-flooding detector runs.',
    env: 'AUTOMOD_FLOOD_ENABLED',
  }),
  'automod.flood.threshold': int({
    default: 5,
    max: 100,
    description: 'Short messages from one user within the window that flag flooding.',
    env: 'AUTOMOD_FLOOD_THRESHOLD',
  }),
  'automod.flood.windowMs': int({
    default: 15_000,
    max: 10 * MINUTE_MS,
    description: 'Sliding window (ms) for counting flood messages.',
    env: 'AUTOMOD_FLOOD_WINDOW_MS',
  }),
  'automod.flood.maxChars': int({
    default: 25,
    max: 2000,
    description: 'Only messages at most this long count toward flooding.',
    env: 'AUTOMOD_FLOOD_MAX_CHARS',
  }),
  'automod.flood.autoTimeout': bool({
    default: false,
    description: 'Also time the user out automatically on a flood hit (otherwise alert only).',
    env: 'AUTOMOD_FLOOD_AUTO_TIMEOUT',
  }),

  // --- Automod: cross-channel question spam -----------------------------------
  'automod.crosspost.enabled': bool({
    default: true,
    description: 'Whether the cross-channel question-spam detector runs.',
    env: 'AUTOMOD_CROSSPOST_ENABLED',
  }),
  'automod.crosspost.channels': int({
    default: 2,
    max: 50,
    description: 'Distinct channels a near-identical message must span to flag a repeat.',
    env: 'AUTOMOD_CROSSPOST_CHANNELS',
  }),
  'automod.crosspost.spreadChannels': int({
    default: 3,
    max: 50,
    description: 'Distinct channels a new member must post substantively in to flag shotgunning.',
    env: 'AUTOMOD_CROSSPOST_SPREAD_CHANNELS',
  }),
  'automod.crosspost.windowMs': int({
    default: 120_000,
    max: HOUR_MS,
    description: 'Sliding window (ms) for cross-channel detection.',
    env: 'AUTOMOD_CROSSPOST_WINDOW_MS',
  }),
  'automod.crosspost.minChars': int({
    default: 12,
    max: 2000,
    description: 'Minimum trimmed length for a message to count as a question.',
    env: 'AUTOMOD_CROSSPOST_MIN_CHARS',
  }),
  'automod.crosspost.similarityPct': int({
    default: 80,
    max: 100,
    description: 'Token-overlap (Jaccard) percentage at which two messages are the same question.',
    env: 'AUTOMOD_CROSSPOST_SIMILARITY_PCT',
  }),
  'automod.crosspost.autoDelete': bool({
    default: false,
    description: 'Auto-delete near-identical duplicates (otherwise alert only).',
    env: 'AUTOMOD_CROSSPOST_AUTO_DELETE',
  }),

  // --- Automod: cross-user cluster ------------------------------------------------
  'automod.cluster.minUsers': int({
    default: 2,
    max: 50,
    description: 'Distinct users posting the same image that count as a coordinated cluster.',
    env: 'AUTOMOD_CLUSTER_MIN_USERS',
  }),
  'automod.cluster.windowMs': int({
    default: 120_000,
    max: HOUR_MS,
    description: 'Sliding window (ms) for cross-user clusters.',
    env: 'AUTOMOD_CLUSTER_WINDOW_MS',
  }),

  // --- Automod: confidence scoring ------------------------------------------------
  'automod.score.high': int({
    default: 50,
    max: 100,
    description: 'Score (0-100) at or above which an incident is high confidence.',
    env: 'AUTOMOD_SCORE_HIGH',
  }),
  'automod.score.medium': int({
    default: 30,
    max: 100,
    description: 'Score (0-100) at or above which an incident is medium confidence.',
    env: 'AUTOMOD_SCORE_MEDIUM',
  }),
  'automod.score.low': int({
    default: 15,
    max: 100,
    description: 'Score (0-100) at or above which an incident is low confidence.',
    env: 'AUTOMOD_SCORE_LOW',
  }),
  'automod.score.logLowConfidence': bool({
    default: false,
    description: 'Post low-confidence incidents to the mod log too.',
    env: 'AUTOMOD_LOG_LOW_CONFIDENCE',
  }),

  // --- Automod: learning mode -----------------------------------------------------
  'automod.learning.mode': oneOf(['auto', 'on', 'off'] as const, {
    default: 'auto',
    description: 'Learning (ramp-up) mode: auto retires once the blocklist reaches the corpus target.',
    env: 'AUTOMOD_LEARNING_MODE',
    fromEnv: parseLegacyLearningMode,
  }),
  'automod.learning.corpusTarget': int({
    default: 20,
    max: 10_000,
    description: "Confirmed blocklist fingerprints at which 'auto' learning mode retires.",
    env: 'AUTOMOD_LEARNING_CORPUS_TARGET',
  }),
  'automod.learning.catchAll': bool({
    default: false,
    description: 'While learning, post EVERY image message to the mod log (a firehose).',
    env: 'AUTOMOD_LEARNING_CATCH_ALL',
  }),

  // --- Automod: OCR -----------------------------------------------------------------
  'automod.ocr.enabled': bool({
    default: true,
    description: 'Read text in images (scam keywords, links).',
    env: 'OCR_ENABLED',
  }),
  'automod.ocr.timeoutMs': int({
    default: 5000,
    max: 60_000,
    description: 'Per-image OCR budget (ms).',
    env: 'AUTOMOD_OCR_TIMEOUT_MS',
  }),
  'automod.ocr.maxConcurrency': int({
    default: 2,
    max: 8,
    description: 'Max concurrent OCR jobs.',
    env: 'AUTOMOD_OCR_MAX_CONCURRENCY',
  }),
  'automod.ocr.imageWidth': int({
    default: 640,
    max: 4096,
    description: 'Width (px) images are resized to before OCR.',
    env: 'AUTOMOD_OCR_IMAGE_WIDTH',
  }),

  // --- Automod text rules (YAGPDB replacement) -----------------------------------
  'automod.rules.enabled': bool({
    default: true,
    description: 'Master switch for the text rules (they also need logs.modChannelId).',
    env: 'AUTOMOD_RULES_ENABLED',
  }),
  'automod.rules.ignoreChannelIds': snowflakes({
    description: 'Channels (or thread parents) the text rules never act in.',
    env: 'AUTOMOD_RULES_IGNORE_CHANNEL_IDS',
  }),
  'automod.rules.noticeSeconds': int({
    default: 10,
    max: 3600,
    description: 'How long the in-channel rule notice stays before deleting itself.',
    env: 'AUTOMOD_NOTICE_SECONDS',
  }),
  ...rule('spam', ['delete', 'dm', 'timeout', 'violation', 'alert'], 'composite Spam'),
  ...rule('words', ['delete', 'notice', 'alert'], 'banned words'),
  ...rule('mentions', ['delete', 'notice'], 'mass mentions'),
  ...rule('zalgo', ['delete', 'notice'], 'Zalgo text'),
  ...rule('caps', ['delete', 'notice'], 'excessive caps', false),
  ...rule('emoji', ['delete', 'notice'], 'excessive emoji', false),

  'automod.rules.spam.triggers.native': bool({
    default: false,
    description: "Spam trigger: Discord's own AutoMod fired (Discord already blocked the message).",
    env: 'AUTOMOD_SPAM_NATIVE',
  }),
  'automod.rules.spam.triggers.phishing': bool({
    default: true,
    description: 'Spam trigger: lookalike Discord/Steam domains and the downloaded phishing list.',
    env: 'AUTOMOD_SPAM_PHISHING',
  }),
  'automod.rules.spam.triggers.invites': bool({
    default: true,
    description: 'Spam trigger: invites to other servers.',
    env: 'AUTOMOD_SPAM_INVITES',
  }),
  'automod.rules.spam.triggers.joinName': bool({
    default: true,
    description: "Spam trigger: an invite in a joining member's name.",
    env: 'AUTOMOD_SPAM_JOIN_NAME',
  }),
  'automod.rules.spam.triggers.duplicates': bool({
    default: true,
    description: 'Spam trigger: the same message repeated in one channel.',
    env: 'AUTOMOD_SPAM_DUPLICATES',
  }),
  'automod.rules.spam.triggers.maskedLinks': bool({
    default: true,
    description: 'Spam trigger: masked links whose text shows a different domain.',
    env: 'AUTOMOD_SPAM_MASKED_LINKS',
  }),
  'automod.rules.spam.triggers.denylist': bool({
    default: true,
    description: 'Spam trigger: staff-managed website denylist.',
    env: 'AUTOMOD_SPAM_DENYLIST',
  }),
  'automod.rules.spam.timeoutMinutes': int({
    default: 180,
    max: 28 * 24 * 60,
    description: 'Spam timeout length in minutes.',
    env: 'AUTOMOD_SPAM_TIMEOUT_MINUTES',
  }),
  'automod.rules.spam.kickThreshold': int({
    default: 3,
    max: 100,
    min: 0,
    description: 'Spam violations within the window that trigger a kick (0 disables).',
    env: 'AUTOMOD_SPAM_KICK_THRESHOLD',
  }),
  'automod.rules.spam.kickWindowMinutes': int({
    default: 2880,
    max: 14 * 24 * 60,
    description: 'Window (minutes) for counting spam violations.',
    env: 'AUTOMOD_SPAM_KICK_WINDOW_MINUTES',
  }),
  'automod.rules.spam.duplicateThreshold': int({
    default: 4,
    max: 100,
    description: 'Identical messages in one channel within the window that count as spam.',
    env: 'AUTOMOD_DUPLICATE_THRESHOLD',
  }),
  'automod.rules.spam.duplicateWindowMs': int({
    default: 30_000,
    max: HOUR_MS,
    description: 'Window (ms) for duplicate messages.',
    env: 'AUTOMOD_DUPLICATE_WINDOW_MS',
  }),
  'automod.rules.spam.inviteAllowCodes': strings({
    description: 'Invite codes always allowed (besides invites to this server).',
    env: 'AUTOMOD_INVITE_ALLOW_CODES',
  }),
  'automod.rules.spam.blockedDomains': strings({
    lowercase: true,
    description: 'Seed website denylist, merged with the staff-managed list in the database.',
    env: 'AUTOMOD_BLOCKED_DOMAINS',
  }),
  'automod.rules.spam.phishingListUrl': url({
    description: 'Optional public phishing-domain list to download (text, hosts or JSON). Empty = off.',
    env: 'AUTOMOD_PHISHING_LIST_URL',
  }),
  'automod.rules.spam.phishingListRefreshHours': int({
    default: 6,
    max: 168,
    description: 'How often (hours) to refresh the downloaded phishing list.',
    env: 'AUTOMOD_PHISHING_LIST_REFRESH_HOURS',
  }),
  'automod.rules.words.bannedWords': strings({
    description: 'Seed banned words, merged with the staff-managed list in the database.',
    env: 'AUTOMOD_BANNED_WORDS',
  }),
  'automod.rules.mentions.threshold': int({
    default: 5,
    max: 100,
    description: 'Unique user/role mentions in one message that trip the mentions rule.',
    env: 'AUTOMOD_MENTION_THRESHOLD',
  }),
  'automod.rules.mentions.everyone': oneOf(['off', 'withLink', 'always'] as const, {
    default: 'withLink',
    description:
      "When an @everyone/@here from someone who can't ping counts: 'withLink' only with a link or invite (the spam pattern), 'always', or 'off'.",
  }),
  'automod.rules.caps.minLetters': int({
    default: 20,
    max: 2000,
    description: 'Letters (outside code) a message needs before the caps ratio is judged.',
    env: 'AUTOMOD_CAPS_MIN_LETTERS',
  }),
  'automod.rules.caps.pct': int({
    default: 75,
    max: 100,
    description: 'Uppercase share (%) that trips the caps rule.',
    env: 'AUTOMOD_CAPS_PCT',
  }),
  'automod.rules.emoji.threshold': int({
    default: 15,
    max: 200,
    description: 'Emoji in one message that trip the emoji rule.',
    env: 'AUTOMOD_EMOJI_THRESHOLD',
  }),

  // --- Join-raid detection ------------------------------------------------------
  'raid.enabled': bool({
    default: true,
    description: 'Join-raid detection (alerts go to logs.modChannelId).',
    env: 'RAID_DETECTION_ENABLED',
  }),
  'raid.joinThreshold': int({
    default: 10,
    max: 1000,
    description: 'Joins within the window that trigger an alert regardless of account age.',
    env: 'RAID_JOIN_THRESHOLD',
  }),
  'raid.joinWindowMs': int({
    default: 60_000,
    max: HOUR_MS,
    description: 'Sliding window (ms) for counting joins.',
    env: 'RAID_JOIN_WINDOW_MS',
  }),
  'raid.youngThreshold': int({
    default: 5,
    max: 1000,
    description: 'Young-account joins within the window that trigger an alert.',
    env: 'RAID_YOUNG_THRESHOLD',
  }),
  'raid.youngAccountDays': int({
    default: 7,
    max: 365,
    description: 'Accounts younger than this many days count as young for the raid trigger.',
    env: 'RAID_YOUNG_ACCOUNT_DAYS',
  }),
  'raid.waveQuietMs': int({
    default: 5 * 60_000,
    max: HOUR_MS,
    description: 'A raid wave stays open until no join has arrived for this long (ms).',
    env: 'RAID_WAVE_QUIET_MS',
  }),
  'raid.minAccountAgeDays': num({
    default: 0,
    max: 90,
    min: 0,
    description: 'New-account gate: accounts younger than this many days are flagged (0 = off).',
    env: 'RAID_MIN_ACCOUNT_AGE_DAYS',
  }),
  'raid.minAccountAgeAction': oneOf(['alert', 'kick'] as const, {
    default: 'alert',
    description: "What the new-account gate does: 'alert' flags in the join log, 'kick' also kicks.",
    env: 'RAID_MIN_ACCOUNT_AGE_ACTION',
    fromEnv: (raw) => (raw === 'kick' ? 'kick' : 'alert'),
  }),

  // --- Moderation commands ------------------------------------------------------
  'moderation.warnTimeoutThreshold': int({
    default: 0,
    max: 100,
    min: 0,
    description: 'Active warnings within the window that make /warn also time out (0 = off).',
    env: 'WARN_TIMEOUT_THRESHOLD',
  }),
  'moderation.warnTimeoutDuration': duration({
    default: '1h',
    description: 'Escalation timeout length (10m, 1h, 1d; at most 28d).',
    env: 'WARN_TIMEOUT_DURATION',
  }),
  'moderation.warnTimeoutWindowDays': int({
    default: 30,
    max: 365,
    description: 'Only warnings newer than this many days count toward escalation.',
    env: 'WARN_TIMEOUT_WINDOW_DAYS',
  }),
  'moderation.banAppealText': {
    type: 'string',
    default: '',
    max: 300,
    description:
      'Line added to the ban DM telling the user how to appeal (e.g. a form link). Empty = no line. A banned user cannot DM the bot, so point to a form or email, not modmail.',
  } as SettingDef<string>,

  // --- Modmail ------------------------------------------------------------------
  'modmail.channelId': snowflake({
    description: 'Private staff channel (text or forum) for ticket threads. Empty disables modmail.',
    env: 'MODMAIL_CHANNEL_ID',
  }),
  'modmail.logChannelId': snowflake({
    description: 'Where closed tickets are logged with a transcript. Optional.',
    env: 'MODMAIL_LOG_CHANNEL_ID',
  }),
  'modmail.pingRoleId': snowflake({
    description: 'Role pinged when a new ticket opens. Optional.',
    env: 'MODMAIL_PING_ROLE_ID',
  }),
  'modmail.retentionDays': int({
    default: 365,
    min: 30,
    max: 3650,
    description: 'Closed tickets and their transcripts are deleted after this many days.',
    env: 'MODMAIL_RETENTION_DAYS',
  }),
  'modmail.ticketLimit': int({
    default: 3,
    max: 100,
    min: 0,
    description: 'Tickets one user may open within the window (0 = unlimited).',
    env: 'MODMAIL_TICKET_LIMIT',
  }),
  'modmail.ticketLimitHours': int({
    default: 24,
    max: 168,
    description: 'Window (hours) for the ticket limit.',
    env: 'MODMAIL_TICKET_LIMIT_HOURS',
  }),
  'modmail.confirmSeconds': int({
    default: 300,
    max: 3600,
    description: 'How long the "Send this to the staff?" confirmation stays clickable.',
    env: 'MODMAIL_CONFIRM_SECONDS',
  }),
} as const satisfies Record<string, SettingDef<any>>;

export type Settings = typeof SETTINGS;
export type SettingKey = keyof Settings;
export type SettingValue<K extends SettingKey> = Settings[K] extends SettingDef<infer T> ? T : never;
export type SettingValues = { [K in SettingKey]: SettingValue<K> };

export const SETTING_KEYS = Object.keys(SETTINGS) as SettingKey[];

export const isSettingKey = (key: string): key is SettingKey => Object.hasOwn(SETTINGS, key);

export const getDef = (key: SettingKey): SettingDef => SETTINGS[key] as SettingDef;

/**
 * Whether a setting can only be changed with the CLI. URL settings always
 * are: from Discord they would let anyone with /settings make the bot fetch
 * an arbitrary address.
 */
export const isCliOnly = (key: SettingKey): boolean => {
  const def = getDef(key);
  return def.cliOnly === true || def.type === 'url';
};

/** The group a key is listed under: everything before its last dot. */
export const groupOf = (key: string): string => key.slice(0, key.lastIndexOf('.'));

/** Whether `key` is `pattern` itself or inside the `pattern` group (prefix match on dots). */
export const keyMatches = (key: string, pattern: string): boolean =>
  pattern === '*' || key === pattern || key.startsWith(`${pattern}.`);

/** Environment variables that are still read from the environment (secrets and build stamps). */
export const ENV_ONLY = [
  'BOT_TOKEN',
  'DATABASE_URL',
  'GIT_SHA',
  'BUILD_DATE',
  'NODE_ENV',
  'POSTGRES_USER',
  'POSTGRES_PASSWORD',
  'POSTGRES_DB',
] as const;

/** Legacy env var name -> setting key. */
export const ENV_TO_KEY: ReadonlyMap<string, SettingKey> = new Map(
  SETTING_KEYS.flatMap((key) => (getDef(key).env ?? []).map((env) => [env, key] as const))
);

/** A JSON-serialisable description of one setting, for the dashboard and `settings describe`. */
export interface SettingDescription {
  key: string;
  group: string;
  type: SettingType;
  default: unknown;
  description: string;
  restart: boolean;
  cliOnly: boolean;
  env: string[];
  min?: number;
  max?: number;
  values?: string[];
  required?: boolean;
}

export function describeRegistry(): SettingDescription[] {
  return SETTING_KEYS.map((key) => {
    const def = getDef(key);
    return {
      key,
      group: groupOf(key),
      type: def.type,
      default: def.default,
      description: def.description,
      restart: def.restart ?? false,
      cliOnly: isCliOnly(key),
      env: [...(def.env ?? [])],
      ...(def.min !== undefined ? { min: def.min } : {}),
      ...(def.max !== undefined ? { max: def.max } : {}),
      ...(def.values ? { values: [...def.values] } : {}),
      ...(def.required ? { required: true } : {}),
    };
  });
}
