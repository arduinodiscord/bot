import { automodRulesConfig, type AutomodRuleId } from '../../config';
import { getBlockedDomains, getCompiledWords } from '../filters';
import { countEmoji, countMentions, isExcessiveCaps, isZalgo, mentionsEveryone, stripCode } from './content';
import { recordForDuplicates } from './duplicates';
import { findForeignInvite, type InviteContext } from './invites';
import { isProtectedHost } from './domains';
import {
  domainMatches,
  extractHosts,
  extractInvites,
  findMaskedLinkMismatches,
  isOfficialHost,
  lookalikeReason,
  type MaskedLinkMismatch,
} from './links';
import { matchWords } from './normalize';
import { isListedPhishing } from './phishingList';

/** What tripped the composite "Spam" rule. */
export type SpamTrigger =
  | 'native'
  | 'phishing'
  | 'invites'
  | 'joinName'
  | 'duplicates'
  | 'maskedLinks'
  | 'denylist';

/** Short labels, safe to store: they never contain message text. */
export const SPAM_TRIGGER_LABEL: Record<SpamTrigger, string> = {
  native: "Discord's AutoMod",
  phishing: 'scam/phishing link',
  invites: 'invite to another server',
  joinName: 'invite in username',
  duplicates: 'repeated message',
  maskedLinks: 'disguised link',
  denylist: 'denylisted website',
};

export const RULE_LABEL: Record<AutomodRuleId, string> = {
  spam: 'Spam',
  words: 'Banned word',
  mentions: 'Mass mention',
  zalgo: 'Zalgo text',
  caps: 'Excessive caps',
  emoji: 'Excessive emoji',
};

export interface RuleHit {
  rule: AutomodRuleId;
  trigger?: SpamTrigger;
  /** Human detail for the moderator alert (shown in Discord only, never stored). */
  detail: string;
  /** Earlier copies to delete as well (duplicates). */
  extraMessageIds?: string[];
  /**
   * Only alert moderators: no delete, notice, DM, timeout or violation. For
   * hits that are likely but not certain (a masked link between two ordinary
   * sites, an invite Discord couldn't resolve right now).
   */
  alertOnly?: boolean;
}

/** Stored reason for a hit, e.g. "automod: spam (repeated message)". Never contains message text. */
export const hitReason = (hit: Pick<RuleHit, 'rule' | 'trigger'>): string =>
  hit.rule === 'spam' && hit.trigger
    ? `automod: spam (${SPAM_TRIGGER_LABEL[hit.trigger]})`
    : `automod: ${RULE_LABEL[hit.rule].toLowerCase()}`;

export interface EvaluateOptions {
  /** True for edits: only the content filters run (no duplicates, mentions, caps, emoji). */
  edited?: boolean;
  /** Whether the author may ping @everyone/@here in this channel. */
  canMentionEveryone?: boolean;
  /** Needed to record the message for duplicate detection (new messages only). */
  duplicate?: { userId: string; channelId: string; messageId: string; now: number };
  /** Built lazily, only when the message contains an invite. */
  inviteContext?: () => InviteContext;
}

const enabled = (rule: AutomodRuleId) => automodRulesConfig.rules[rule].enabled;
const spamOn = (trigger: SpamTrigger) => enabled('spam') && automodRulesConfig.spamTriggers[trigger];

const isDenylisted = (host: string): string | null => {
  if (isProtectedHost(host)) return null;
  for (const domain of getBlockedDomains()) if (domainMatches(host, domain)) return domain;
  return null;
};

/** Phishing / denylist checks for a set of hosts. Protected official domains never match a list. */
export function checkHosts(hosts: string[]): RuleHit | null {
  if (spamOn('phishing'))
    for (const host of hosts) {
      const reason = lookalikeReason(host) ?? (isListedPhishing(host) ? 'on the phishing list' : null);
      if (reason) return { rule: 'spam', trigger: 'phishing', detail: `\`${host}\`: ${reason}` };
    }
  if (spamOn('denylist'))
    for (const host of hosts) {
      const domain = isDenylisted(host);
      if (domain) return { rule: 'spam', trigger: 'denylist', detail: `\`${host}\` (listed: \`${domain}\`)` };
    }
  return null;
}

/** An invite hit; one Discord couldn't resolve right now only alerts. */
const inviteHit = (trigger: 'invites' | 'joinName', detail: string, unresolved: boolean): RuleHit =>
  unresolved
    ? { rule: 'spam', trigger, detail: `${detail}: Discord could not be asked who owns it (alert only)`, alertOnly: true }
    : { rule: 'spam', trigger, detail };

/**
 * Whether a masked link is the dangerous kind: it opens a lookalike, listed
 * or denylisted site (or an IDN dressed up as the shown domain), or its text shows a lookalike or an official
 * Discord/Steam address (the "[discord.com/gift](...)" bait). Anything else is
 * a mismatch between two ordinary sites, which is usually innocent.
 */
export function isBaitMaskedLink({ shown, target, idnLookalike }: MaskedLinkMismatch): boolean {
  return Boolean(
    idnLookalike ||
      lookalikeReason(target) ||
      isListedPhishing(target) ||
      isDenylisted(target) ||
      lookalikeReason(shown) ||
      isOfficialHost(shown)
  );
}

/**
 * Run every enabled rule against a message and return the most severe hit,
 * or null. Order: Spam triggers, banned words, Zalgo, then the
 * low-severity shape rules. Only one hit is acted on per message.
 */
export async function evaluateMessage(content: string, options: EvaluateOptions = {}): Promise<RuleHit | null> {
  const { edited = false } = options;

  // Record before anything returns, so the duplicate count stays accurate.
  let duplicate: { messageIds: string[]; count: number } | null = null;
  if (!edited && options.duplicate && spamOn('duplicates')) {
    const d = options.duplicate;
    duplicate = recordForDuplicates(d.userId, d.channelId, d.messageId, content, d.now);
  }

  if (!content.trim()) return null;

  // --- Spam ---
  const hostHit = checkHosts(extractHosts(content));
  if (hostHit) return hostHit;
  if (spamOn('maskedLinks')) {
    const mismatches = findMaskedLinkMismatches(content);
    if (mismatches.length > 0) {
      // Report the worst pair: one bait link anywhere keeps the full treatment.
      const masked = mismatches.find((m) => isBaitMaskedLink(m)) ?? mismatches[0];
      const bait = isBaitMaskedLink(masked);
      return {
        rule: 'spam',
        trigger: 'maskedLinks',
        detail: `Shows \`${masked.shown}\` but opens \`${masked.target}\`${bait ? '' : ' (alert only: neither site is a known scam)'}`,
        alertOnly: !bait,
      };
    }
  }
  if (spamOn('invites') && options.inviteContext) {
    const invites = extractInvites(content);
    if (invites.length > 0) {
      const foreign = await findForeignInvite(invites, options.inviteContext());
      if (foreign) return inviteHit('invites', `Invite \`${foreign.ref.code}\` (${foreign.ref.kind})`, foreign.unresolved);
    }
  }
  if (duplicate) {
    const thisId = options.duplicate!.messageId;
    return {
      rule: 'spam',
      trigger: 'duplicates',
      detail: `${duplicate.count} identical messages in ${Math.round(automodRulesConfig.duplicateWindowMs / 1000)}s`,
      extraMessageIds: duplicate.messageIds.filter((id) => id !== thisId),
    };
  }

  // --- Banned words ---
  if (enabled('words')) {
    // Code is not judged: identifiers and numbers in a sketch aren't words.
    const word = matchWords(stripCode(content), getCompiledWords());
    if (word) return { rule: 'words', detail: `Matched \`${word.source}\` (${word.mode})` };
  }

  // --- Zalgo (an edit can turn a message into it, so edits are checked too) ---
  if (enabled('zalgo') && isZalgo(content)) return { rule: 'zalgo', detail: 'Stacked combining marks' };

  if (edited) return null;

  // --- Low-severity shape rules ---
  if (enabled('mentions')) {
    const mentions = countMentions(content);
    if (mentions >= automodRulesConfig.mentionThreshold) return { rule: 'mentions', detail: `${mentions} unique mentions` };
    // Discord doesn't ping for someone without the permission, so a bare
    // @everyone is harmless; with a link or invite it's the usual spam shape.
    const everyone = automodRulesConfig.mentionEveryone;
    if (everyone !== 'off' && !options.canMentionEveryone && mentionsEveryone(content)) {
      const withLink = extractHosts(content).length > 0 || extractInvites(content).length > 0;
      if (withLink || everyone === 'always')
        return { rule: 'mentions', detail: `Tried to ping @everyone/@here${withLink ? ' with a link' : ''}` };
    }
  }
  if (enabled('caps') && isExcessiveCaps(content, automodRulesConfig.capsMinLetters, automodRulesConfig.capsPct))
    return { rule: 'caps', detail: 'Mostly capital letters' };
  if (enabled('emoji')) {
    const emoji = countEmoji(content);
    if (emoji >= automodRulesConfig.emojiThreshold) return { rule: 'emoji', detail: `${emoji} emoji` };
  }
  return null;
}

/**
 * Check a member's names for an invite (Spam trigger "invite in username").
 * Returns a hit when any name carries an invite that isn't to this server.
 */
export async function evaluateMemberNames(names: Array<string | null | undefined>, inviteContext: () => InviteContext): Promise<RuleHit | null> {
  if (!spamOn('joinName')) return null;
  for (const name of names) {
    if (!name) continue;
    const invites = extractInvites(name);
    if (invites.length === 0) continue;
    const foreign = await findForeignInvite(invites, inviteContext());
    if (foreign) return inviteHit('joinName', `Name contains invite \`${foreign.ref.code}\``, foreign.unresolved);
  }
  return null;
}
