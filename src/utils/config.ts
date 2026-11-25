import 'dotenv/config';

// docker-compose passes unset variables through as empty strings
// (`FOO: ${FOO:-}`), and destructuring defaults only apply to `undefined`.
// Treat empty as unset so every default below actually takes effect.
for (const [key, value] of Object.entries(process.env))
  if (value !== undefined && value.trim() === '') delete process.env[key];

// TODO: zod validation would be nicer to have here

// const requiredEnvironment = ['BOT_TOKEN', 'DATABASE_URL'];
const requiredEnvironment = ['BOT_TOKEN'];

const missingEnv = requiredEnvironment.filter((req) => !process.env[req]);

if (missingEnv.length > 0)
  throw new Error(
    'Missing required environment variables: \n- ' + missingEnv.join('\n- ')
  );
// This should be the server and the bot commands channel id's.
export const {
  BOT_TOKEN = '',
  SERVER_ID = '420594746990526466', // Arduino Official Server
  BOT_COMMANDS_CHANNEL_ID = '451158319361556491', // Arduino Official Bot Channel
  // Channel where automod posts spam alerts for moderators to action.
  // Leave unset to disable the automod console entirely.
  MOD_LOG_CHANNEL_ID = '',
  // Optional: persistence for the spam-image blocklist. When unset the bot
  // runs fully in-memory and the blocklist resets on restart.
  DATABASE_URL = '',
  // Server-management features. Each self-disables when its id is unset.
  JOIN_LEAVE_LOG_CHANNEL_ID = '', // member join/leave + invite-source logging
  CROSSPOST_LOG_CHANNEL_ID = '', // where auto-crosspost results are logged
  ROLE_SELECT_MESSAGE_ID = '', // message whose buttons toggle opt-in roles
  EVENT_NOTIFS_ROLE_ID = '', // role toggled by the "events" button
  SERVER_UPDATE_NOTIFS_ROLE_ID = '', // role toggled by the "server_updates" button
} = process.env;

/**
 * Build identity baked into the Docker image (Dockerfile ARG -> ENV). Set by
 * the deploy step via compose build args; 'unknown' for local/dev runs.
 */
export const BUILD_SHA = process.env.GIT_SHA ?? 'unknown';
export const BUILD_DATE = process.env.BUILD_DATE ?? 'unknown';

/** Parse a positive integer from the environment, falling back to a default. */
const posInt = (value: string | undefined, fallback: number): number => {
  const parsed = Number(value);
  return Number.isFinite(parsed) && parsed > 0 ? Math.floor(parsed) : fallback;
};

/** Parse the learning-mode switch: 'on' / 'off' force it, anything else is 'auto'. */
const parseLearningMode = (value: string | undefined): 'auto' | 'on' | 'off' => {
  const raw = (value ?? 'auto').trim().toLowerCase();
  if (raw === 'on' || raw === 'true') return 'on';
  if (raw === 'off' || raw === 'false') return 'off';
  return 'auto';
};

/** Parse a comma-separated list of ids from the environment. */
const idList = (value: string | undefined): string[] =>
  (value ?? '')
    .split(',')
    .map((id) => id.trim())
    .filter((id) => id.length > 0);

/** Announcement/feed channels whose messages are auto-published (crossposted). */
export const crosspostChannelIds = idList(process.env.CROSSPOST_CHANNEL_IDS);

/**
 * Channels (and forum-channel parents) where tag/code/ask suggestions are
 * suppressed. Useful for staff channels, announcements, or any channel where
 * bot suggestions would be unwelcome. Comma-separated channel IDs.
 */
export const suggestIgnoreChannelIds = idList(process.env.SUGGEST_IGNORE_CHANNEL_IDS);

/**
 * Role IDs whose holders are never shown tag/code/ask suggestions. Set this to
 * the IDs of Trusted, Knowledgeable, Helper, and any other recognised-member
 * roles. Self-assignable notification roles and similar should NOT be listed
 * here so those members still receive suggestions as normal.
 */
export const suggestImmuneRoleIds = idList(process.env.SUGGEST_IMMUNE_ROLE_IDS);

/**
 * Role IDs allowed to use the "Request more info" message command (helpers,
 * Trusted, etc.). Staff (Manage Messages) can always use it. Unset means staff
 * only: a bot pinging someone with "how to ask" should come from a helper, not
 * from any member.
 */
export const requestInfoRoleIds = idList(process.env.REQUEST_INFO_ROLE_IDS);

/**
 * Channels treated as "help" channels. Entries may be **forum** channels (each
 * post is a thread) or **regular text** channels (threads opened inside them get
 * the same treatment): new help threads get a "Mark Solved" button and, when
 * thin, the needinfo checklist, and the stale-post sweep / `/openposts` track
 * them. The /solved command works in any thread regardless of this list.
 *
 * Reads HELP_CHANNEL_IDS (preferred) and the legacy HELP_FORUM_CHANNEL_IDS,
 * merged and de-duplicated, so existing configs keep working.
 */
export const helpChannelIds = [
  ...new Set([
    ...idList(process.env.HELP_CHANNEL_IDS),
    ...idList(process.env.HELP_FORUM_CHANNEL_IDS),
  ]),
];

/** Whether the keyword -> tag auto-suggester is active (on unless "false"). */
export const tagSuggestEnabled = process.env.TAG_SUGGEST_ENABLED !== 'false';

/** Whether to nudge users who paste unformatted code toward the codeblock tag. */
export const codeFormatSuggestEnabled =
  process.env.CODE_FORMAT_SUGGEST_ENABLED !== 'false';

/**
 * Whether to nudge "can I ask?" / "anyone here?" non-questions toward the ask
 * tag. Off unless "true": a public bot reply to a greeting is the kind of
 * intervention most likely to read as condescending.
 */
export const askSuggestEnabled = process.env.ASK_SUGGEST_ENABLED === 'true';

/**
 * Help-channel quality-of-life knobs. The auto-needinfo and stale-post sweep
 * only do anything when `helpChannelIds` is configured.
 */
export const helpAssistConfig = {
  /** Auto-post the needinfo checklist when a new help post is too thin. */
  autoNeedinfo: process.env.HELP_AUTO_NEEDINFO === 'true',
  /**
   * Combined character threshold (forum title + post body) below which a new
   * help post counts as "thin" for auto-needinfo. Posts that also contain a
   * code block, inline code, image, or URL are never considered thin regardless
   * of length. Default 120 — conservative to minimise false positives.
   */
  needinfoMinChars: posInt(process.env.HELP_NEEDINFO_MIN_CHARS, 120),
  /** Whether the stale-post nudge/auto-archive sweep runs. */
  staleSweepEnabled: process.env.HELP_STALE_SWEEP_ENABLED !== 'false',
  /**
   * Idle time (ms) before an open help post gets a "still need help?" nudge.
   * Default 72h (3 days) — helpers often take a while to reach a post.
   */
  staleNudgeMs: posInt(process.env.HELP_STALE_NUDGE_HOURS, 72) * 60 * 60 * 1000,
  /**
   * Idle time (ms) after a nudge, with no human reply, before auto-archiving.
   * Default 168h (7 days) on top of the nudge wait, so nothing is archived from
   * under a slow-but-active conversation.
   */
  staleArchiveMs: posInt(process.env.HELP_STALE_ARCHIVE_HOURS, 168) * 60 * 60 * 1000,
};

/**
 * Tunables for the image-spam detector. Every value is overridable via the
 * environment so moderators can adjust thresholds without a redeploy.
 */
export const automodConfig = {
  /** Number of image messages from one user within `burstWindowMs` to flag a burst. */
  burstThreshold: posInt(process.env.AUTOMOD_BURST_THRESHOLD, 3),
  /** Sliding window (ms) for counting an image burst. */
  burstWindowMs: posInt(process.env.AUTOMOD_BURST_WINDOW_MS, 60_000),
  /** Distinct channels the same image must appear in to flag a fan-out. */
  fanoutChannels: posInt(process.env.AUTOMOD_FANOUT_CHANNELS, 2),
  /**
   * Max Hamming distance (out of 64) for two perceptual hashes to count as the
   * same image. Higher = more lenient/near-duplicate matching. Default 6.
   */
  phashThreshold: posInt(process.env.AUTOMOD_PHASH_THRESHOLD, 6),
  /** Max concurrent pHash fetch/decode operations, to bound raid fan-out. */
  phashMaxConcurrency: posInt(process.env.AUTOMOD_PHASH_MAX_CONCURRENCY, 3),
  /** Sliding window (ms) for detecting cross-channel fan-out. */
  fanoutWindowMs: posInt(process.env.AUTOMOD_FANOUT_WINDOW_MS, 120_000),
  /** How long (ms) auto-applied/console timeouts last. Default 1 hour. */
  timeoutMs: posInt(process.env.AUTOMOD_TIMEOUT_MS, 60 * 60 * 1000),
  /** Minimum gap (ms) between alerts for the same user, to avoid alert spam. */
  alertCooldownMs: posInt(process.env.AUTOMOD_ALERT_COOLDOWN_MS, 30_000),
  /** Roles whose members are never inspected or actioned by the automod. */
  immuneRoleIds: idList(process.env.AUTOMOD_IMMUNE_ROLE_IDS),
  /**
   * How long after joining (ms) a member is treated as "new", so their image
   * posts are scrutinised harder. Default 72 hours.
   */
  newMemberWindowMs: posInt(process.env.AUTOMOD_NEW_MEMBER_WINDOW_MS, 72 * 60 * 60 * 1000),
  /**
   * Stricter burst threshold applied to new members (catches join-then-spam
   * faster). Should be <= burstThreshold. Default 2.
   */
  newMemberBurstThreshold: posInt(process.env.AUTOMOD_NEW_MEMBER_BURST_THRESHOLD, 2),

  // --- Text-flooding detector ---
  /** Whether the text-flooding detector is active (on unless "false"). */
  floodEnabled: process.env.AUTOMOD_FLOOD_ENABLED !== 'false',
  /**
   * Number of short messages from one user within `floodWindowMs` to flag
   * flooding (a user fragmenting one thought across many tiny messages).
   */
  floodThreshold: posInt(process.env.AUTOMOD_FLOOD_THRESHOLD, 5),
  /** Sliding window (ms) for counting flood messages. Default 15s. */
  floodWindowMs: posInt(process.env.AUTOMOD_FLOOD_WINDOW_MS, 15_000),
  /**
   * A message counts toward flooding only if its trimmed content length is at
   * most this. Longer messages are treated as normal conversation. Default 25.
   */
  floodMaxChars: posInt(process.env.AUTOMOD_FLOOD_MAX_CHARS, 25),
  /**
   * When true, the bot also times the user out automatically on a flood hit.
   * Off by default: flooding is usually a habit, not an attack, so by default
   * we only alert moderators and let them decide.
   */
  floodAutoTimeout: process.env.AUTOMOD_FLOOD_AUTO_TIMEOUT === 'true',

  // --- Cross-channel question-spam detector ---
  /** Whether the cross-channel question-spam detector is active (on unless "false"). */
  crosspostEnabled: process.env.AUTOMOD_CROSSPOST_ENABLED !== 'false',
  /**
   * Distinct channels the same (or near-identical) message must span within
   * `crosspostWindowMs` to flag a cross-channel repeat. Applies at any tenure.
   */
  crosspostChannels: posInt(process.env.AUTOMOD_CROSSPOST_CHANNELS, 2),
  /**
   * Distinct channels a *new* member must post substantive messages in within
   * the window to flag content-agnostic "shotgunning" (they reworded enough to
   * dodge the similarity check but are clearly asking everywhere at once).
   */
  crosspostSpreadChannels: posInt(process.env.AUTOMOD_CROSSPOST_SPREAD_CHANNELS, 3),
  /** Sliding window (ms) for cross-channel detection. Default 2 minutes. */
  crosspostWindowMs: posInt(process.env.AUTOMOD_CROSSPOST_WINDOW_MS, 120_000),
  /**
   * Minimum trimmed length for a message to be considered a "question" worth
   * tracking — keeps greetings/reactions ("hi", "ok") from tripping the
   * detector. Default 12.
   */
  crosspostMinChars: posInt(process.env.AUTOMOD_CROSSPOST_MIN_CHARS, 12),
  /**
   * Token-overlap (Jaccard) percentage at which two messages count as the
   * "same" question. Higher = stricter. Default 80%.
   */
  crosspostSimilarityPct: posInt(process.env.AUTOMOD_CROSSPOST_SIMILARITY_PCT, 80),
  /**
   * When true, a near-identical cross-channel fan-out auto-deletes the duplicate
   * copies (keeping the first). Off by default: like flooding, a false positive
   * here silently removes a legit user's message, so by default we only alert
   * moderators and let them decide from the console.
   */
  crosspostAutoDelete: process.env.AUTOMOD_CROSSPOST_AUTO_DELETE === 'true',

  // --- Cross-user cluster ---
  clusterMinUsers: posInt(process.env.AUTOMOD_CLUSTER_MIN_USERS, 2),
  clusterWindowMs: posInt(process.env.AUTOMOD_CLUSTER_WINDOW_MS, 120_000),

  // --- Confidence scoring thresholds (0-100) ---
  scoreHigh: posInt(process.env.AUTOMOD_SCORE_HIGH, 50),
  scoreMedium: posInt(process.env.AUTOMOD_SCORE_MEDIUM, 30),
  scoreLow: posInt(process.env.AUTOMOD_SCORE_LOW, 15),
  logLowConfidence: process.env.AUTOMOD_LOG_LOW_CONFIDENCE === 'true',

  // --- Learning (ramp-up) mode ---
  /**
   * While learning mode is active, EVERY image message that produces any
   * nonzero suspicion signal is posted to the mod log (alert-only below the
   * auto-action thresholds) so moderators can train the blocklist and keyword
   * corpus from a cold start. 'auto' (default) keeps it active until the
   * blocklist holds `learningCorpusTarget` confirmed fingerprints; 'on' and
   * 'off' force it regardless of corpus size.
   */
  learningMode: parseLearningMode(process.env.AUTOMOD_LEARNING_MODE),
  /** Confirmed blocklist fingerprints at which 'auto' learning mode retires. */
  learningCorpusTarget: posInt(process.env.AUTOMOD_LEARNING_CORPUS_TARGET, 20),
  /**
   * When true, learning mode posts EVERY image message — even ones with zero
   * suspicion signals — to the mod log. Off by default: in a busy server this
   * is a firehose, but it guarantees nothing slips past while the corpus
   * trains. Only applies while learning mode is active.
   */
  learningCatchAll: process.env.AUTOMOD_LEARNING_CATCH_ALL === 'true',

  // --- OCR ---
  ocrEnabled: process.env.OCR_ENABLED !== 'false',
  ocrTimeoutMs: posInt(process.env.AUTOMOD_OCR_TIMEOUT_MS, 5000),
  ocrMaxConcurrency: posInt(process.env.AUTOMOD_OCR_MAX_CONCURRENCY, 2),
  ocrImageWidth: posInt(process.env.AUTOMOD_OCR_IMAGE_WIDTH, 640),
};

const DEFAULT_SCAM_KEYWORDS = [
  'crypto', 'airdrop', 'withdraw', 'withdrawal', 'giveaway', 'free', 'gift',
  'nitro', 'elon', 'musk', 'mrbeast', 'beast games', 'claim', 'wallet',
  // 'eth' is deliberately absent: it is printed on Ethernet boards and
  // modules (e.g. WT32-ETH01) that members post photos of.
  'bonus', 'promo', 'reward', 'bitcoin', 'ethereum', 'usdt',
];

/** Seed scam keywords; AUTOMOD_SCAM_KEYWORDS (comma-separated) replaces them. */
export const seedScamKeywords = (() => {
  const override = idList(process.env.AUTOMOD_SCAM_KEYWORDS).map((k) => k.toLowerCase());
  return override.length > 0 ? override : DEFAULT_SCAM_KEYWORDS;
})();

// --- Moderation commands ---
// /warn, /warnings, /delwarn, /timeout, /untimeout, /kick, /ban, /unban, /purge.
// The commands themselves are always registered (gated by Discord permissions);
// these settings only control where actions are logged and warn escalation.

/**
 * Channel where every moderation-command action is posted as an embed. Falls
 * back to MOD_LOG_CHANNEL_ID (the automod console) when unset; when neither
 * is set, actions are only recorded in the database (if any).
 */
export const modActionLogChannelId =
  process.env.MOD_ACTION_LOG_CHANNEL_ID || MOD_LOG_CHANNEL_ID;

/**
 * Warn escalation: when a user's active (non-revoked) warnings within the
 * window reach `warnTimeoutThreshold`, /warn also times them out. Off unless
 * WARN_TIMEOUT_THRESHOLD is set. Needs a database (warnings are counted there).
 */
export const warnEscalationConfig = {
  /** Active warnings in the window that trigger a timeout; 0 = off. */
  threshold: posInt(process.env.WARN_TIMEOUT_THRESHOLD, 0),
  /** Timeout length, as a duration string (10m, 1h, 1d). Parsed by the command. */
  duration: process.env.WARN_TIMEOUT_DURATION || '1h',
  /** Only warnings newer than this many days count. Default 30. */
  windowDays: posInt(process.env.WARN_TIMEOUT_WINDOW_DAYS, 30),
};

// --- Logs and join-raid ---

/**
 * Message edit/delete log channel. Unset disables message logging. Edited and
 * deleted message text is only ever held in the in-memory message cache
 * (bounded to 24 hours in src/index.ts) and posted here; it is never stored.
 */
export const MESSAGE_LOG_CHANNEL_ID = process.env.MESSAGE_LOG_CHANNEL_ID ?? '';

/**
 * Member-update log channel (nickname, role, name and timeout changes). Falls
 * back to JOIN_LEAVE_LOG_CHANNEL_ID; unset both to disable member-update logs.
 */
export const MEMBER_LOG_CHANNEL_ID =
  process.env.MEMBER_LOG_CHANNEL_ID || JOIN_LEAVE_LOG_CHANNEL_ID;

/** Channels (or thread parents/forums) whose message edits/deletes are never logged. */
export const logIgnoreChannelIds = idList(process.env.LOG_IGNORE_CHANNEL_IDS);

const DAY_MS = 24 * 60 * 60 * 1000;

/** Parse a positive number of days into ms; unset or invalid means "off" (null). */
const optionalDaysMs = (value: string | undefined): number | null => {
  const parsed = Number(value);
  return value !== undefined && Number.isFinite(parsed) && parsed > 0 ? parsed * DAY_MS : null;
};

/**
 * Join-raid detection. Alerts go to MOD_LOG_CHANNEL_ID; unset that (or set
 * RAID_DETECTION_ENABLED=false) to disable.
 */
export const joinRaidConfig = {
  enabled: process.env.RAID_DETECTION_ENABLED !== 'false',
  /** Joins within the window that trigger an alert regardless of account age. */
  joinThreshold: posInt(process.env.RAID_JOIN_THRESHOLD, 10),
  /** Sliding window (ms) for counting joins. Default 60s. */
  windowMs: posInt(process.env.RAID_JOIN_WINDOW_MS, 60_000),
  /** Young-account joins within the window that trigger an alert. */
  youngThreshold: posInt(process.env.RAID_YOUNG_THRESHOLD, 5),
  /** Accounts younger than this count as "young" for the raid trigger. */
  youngAccountMs: posInt(process.env.RAID_YOUNG_ACCOUNT_DAYS, 7) * DAY_MS,
  /**
   * A wave stays open (later joins update the same alert instead of posting a
   * new one) until no join has arrived for this long. Default 5 minutes.
   */
  waveQuietMs: posInt(process.env.RAID_WAVE_QUIET_MS, 5 * 60_000),
  /** Optional new-account gate: younger accounts are flagged in the join log. Null = off. */
  minAccountAgeMs: optionalDaysMs(process.env.RAID_MIN_ACCOUNT_AGE_DAYS),
  /** 'kick' also kicks gated accounts; anything else (default) only flags them. */
  minAccountAgeAction:
    process.env.RAID_MIN_ACCOUNT_AGE_ACTION === 'kick' ? ('kick' as const) : ('alert' as const),
};

// --- Automod rules (YAGPDB replacement) ---

/**
 * Parse a non-negative integer (0 allowed, e.g. "off"), falling back to a
 * default. Blank counts as unset: docker-compose passes unset variables as ""
 * (and Number('') is 0, which would silently mean "off").
 */
export const nonNegInt = (value: string | undefined, fallback: number): number => {
  if (value === undefined || value.trim() === '') return fallback;
  const parsed = Number(value);
  return Number.isFinite(parsed) && parsed >= 0 ? Math.floor(parsed) : fallback;
};

/** What a rule does when it fires. */
export type RuleAction = 'delete' | 'notice' | 'alert' | 'dm' | 'timeout' | 'violation';
const RULE_ACTIONS: readonly RuleAction[] = ['delete', 'notice', 'alert', 'dm', 'timeout', 'violation'];

/**
 * Parse an action list such as "delete+notice" or "delete,alert,timeout".
 * Unknown words are ignored; "none" means the rule only detects (does nothing).
 */
export const parseRuleActions = (value: string | undefined, fallback: RuleAction[]): Set<RuleAction> => {
  if (value === undefined) return new Set(fallback);
  return new Set(
    value
      .toLowerCase()
      .split(/[\s+,]+/)
      .filter((a): a is RuleAction => (RULE_ACTIONS as readonly string[]).includes(a))
  );
};

/** Rule ids of the text automod. `spam` is the composite YAGPDB "Spam" rule. */
export type AutomodRuleId = 'spam' | 'softblock' | 'words' | 'mentions' | 'caps' | 'emoji' | 'newlines';

export interface AutomodRuleConfig {
  enabled: boolean;
  actions: Set<RuleAction>;
}

/** AUTOMOD_<ID>_ENABLED / AUTOMOD_<ID>_ACTIONS for one rule. */
const ruleEnv = (id: AutomodRuleId, actions: RuleAction[]): AutomodRuleConfig => {
  const key = id.toUpperCase();
  return {
    enabled: process.env[`AUTOMOD_${key}_ENABLED`] !== 'false',
    actions: parseRuleActions(process.env[`AUTOMOD_${key}_ACTIONS`], actions),
  };
};

/**
 * Text automod rules, replacing YAGPDB's automod. Defaults reproduce the
 * server's YAGPDB setup: the composite "Spam" rule deletes, records a "spam"
 * violation, DMs and times the user out for 3h and alerts moderators; three
 * spam violations within 48h kick. "Soft Block" silently deletes heading-only
 * messages. The extras YAGPDB didn't have (mentions, caps, emoji, newlines)
 * only delete with a short self-deleting notice. Banned words are supported
 * but the list is empty by default.
 */
export const automodRulesConfig = {
  /** Master switch for the text rules (they also need MOD_LOG_CHANNEL_ID). */
  enabled: process.env.AUTOMOD_RULES_ENABLED !== 'false',
  /** Channels (or thread parents) the text rules never act in. */
  ignoreChannelIds: idList(process.env.AUTOMOD_RULES_IGNORE_CHANNEL_IDS),

  rules: {
    spam: ruleEnv('spam', ['delete', 'dm', 'timeout', 'violation', 'alert']),
    softblock: ruleEnv('softblock', ['delete']),
    words: ruleEnv('words', ['delete', 'notice', 'alert']),
    mentions: ruleEnv('mentions', ['delete', 'notice']),
    caps: ruleEnv('caps', ['delete', 'notice']),
    emoji: ruleEnv('emoji', ['delete', 'notice']),
    newlines: ruleEnv('newlines', ['delete', 'notice']),
  } satisfies Record<AutomodRuleId, AutomodRuleConfig>,

  /** Which triggers of the composite Spam rule are active (each on unless "false"). */
  spamTriggers: {
    /** Discord's own AutoMod fired (any rule). */
    native: process.env.AUTOMOD_SPAM_NATIVE !== 'false',
    /** Lookalike Discord/Steam domains and the downloaded phishing list. */
    phishing: process.env.AUTOMOD_SPAM_PHISHING !== 'false',
    /** Invites to other servers. */
    invites: process.env.AUTOMOD_SPAM_INVITES !== 'false',
    /** An invite in a joining member's username / display name. */
    joinName: process.env.AUTOMOD_SPAM_JOIN_NAME !== 'false',
    /** The same message repeated in one channel. */
    duplicates: process.env.AUTOMOD_SPAM_DUPLICATES !== 'false',
    /** Masked links whose text shows a different domain than they open. */
    maskedLinks: process.env.AUTOMOD_SPAM_MASKED_LINKS !== 'false',
    /** Staff-managed website denylist. */
    denylist: process.env.AUTOMOD_SPAM_DENYLIST !== 'false',
  },

  /** Spam timeout length. Default 180 minutes (the YAGPDB setting). */
  spamTimeoutMs: posInt(process.env.AUTOMOD_SPAM_TIMEOUT_MINUTES, 180) * 60_000,
  /** Spam violations within the window that trigger a kick. 0 disables. Default 3. */
  spamKickThreshold: nonNegInt(process.env.AUTOMOD_SPAM_KICK_THRESHOLD, 3),
  /** Window for counting spam violations. Default 2880 minutes (48h). */
  spamKickWindowMs: posInt(process.env.AUTOMOD_SPAM_KICK_WINDOW_MINUTES, 2880) * 60_000,

  /** Identical messages (same channel) within the window that count as spam. Default 4. */
  duplicateThreshold: posInt(process.env.AUTOMOD_DUPLICATE_THRESHOLD, 4),
  /** Duplicate window. Default 30s. */
  duplicateWindowMs: posInt(process.env.AUTOMOD_DUPLICATE_WINDOW_MS, 30_000),

  /** Invite codes always allowed (besides invites that resolve to this server). */
  inviteAllowCodes: idList(process.env.AUTOMOD_INVITE_ALLOW_CODES),
  /** Optional public phishing-domain list to download (text, hosts file or JSON). Unset = off. */
  phishingListUrl: process.env.AUTOMOD_PHISHING_LIST_URL ?? '',
  /** How often to refresh the downloaded phishing list. Default 6h. */
  phishingListRefreshMs: posInt(process.env.AUTOMOD_PHISHING_LIST_REFRESH_HOURS, 6) * 60 * 60_000,

  /** Unique user/role mentions in one message that trip the mentions rule. Default 5. */
  mentionThreshold: posInt(process.env.AUTOMOD_MENTION_THRESHOLD, 5),
  /** Letters (outside code) a message needs before the caps ratio is judged. Default 20. */
  capsMinLetters: posInt(process.env.AUTOMOD_CAPS_MIN_LETTERS, 20),
  /** Uppercase share of those letters that trips the caps rule. Default 75%. */
  capsPct: posInt(process.env.AUTOMOD_CAPS_PCT, 75),
  /** Emoji in one message that trip the emoji rule. Default 15. */
  emojiThreshold: posInt(process.env.AUTOMOD_EMOJI_THRESHOLD, 15),
  /** Lines (outside code blocks) that trip the newlines rule. Default 40. */
  lineThreshold: posInt(process.env.AUTOMOD_LINE_THRESHOLD, 40),
  /** Blank lines (outside code blocks) that trip the newlines rule. Default 10. */
  blankLineThreshold: posInt(process.env.AUTOMOD_BLANK_LINE_THRESHOLD, 10),
  /** How long the in-channel notice stays before deleting itself. Default 10s. */
  noticeMs: posInt(process.env.AUTOMOD_NOTICE_SECONDS, 10) * 1000,

  /** Env seed lists, merged with the staff-managed lists from the database. */
  seedBannedWords: idList(process.env.AUTOMOD_BANNED_WORDS),
  seedBlockedDomains: idList(process.env.AUTOMOD_BLOCKED_DOMAINS),
};

// --- Modmail ---
// Members DM the bot; each conversation becomes a ticket thread that staff
// answer with /reply, /areply, /snippet and close with /close. Self-disables
// unless MODMAIL_CHANNEL_ID is set AND a database is connected (tickets,
// transcripts, blocks and snippets all live in Postgres).


export const modmailConfig = {
  /**
   * Private staff channel where ticket threads are created. A text channel
   * gets one private thread per ticket; a forum channel gets one post per
   * ticket (tagged "Open"/"Closed" when the forum has tags with those names).
   */
  channelId: process.env.MODMAIL_CHANNEL_ID ?? '',
  /** Where closed tickets are logged with a .txt transcript. Optional. */
  logChannelId: process.env.MODMAIL_LOG_CHANNEL_ID ?? '',
  /** Role pinged when a new ticket opens. Optional. */
  pingRoleId: process.env.MODMAIL_PING_ROLE_ID ?? '',
  /**
   * Roles allowed to use modmail besides members with Moderate Members. The
   * slash commands default to Moderate Members; to let these roles see them,
   * also grant the commands to the roles in Server Settings > Integrations.
   */
  staffRoleIds: idList(process.env.MODMAIL_STAFF_ROLE_IDS),
  /** Closed tickets (and their transcripts) are deleted after this many days. */
  retentionDays: posInt(process.env.MODMAIL_RETENTION_DAYS, 365),
  /** Tickets one user may open within the window below. 0 = unlimited. */
  ticketLimit: nonNegInt(process.env.MODMAIL_TICKET_LIMIT, 3),
  /** Window (ms) for the ticket limit. Default 24 hours. */
  ticketLimitWindowMs: posInt(process.env.MODMAIL_TICKET_LIMIT_HOURS, 24) * 60 * 60 * 1000,
  /** How long the "Send this to the staff?" confirmation stays clickable. */
  confirmTimeoutMs: posInt(process.env.MODMAIL_CONFIRM_SECONDS, 300) * 1000,
};
