import {
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
  EmbedBuilder,
  TimestampStyles,
  time,
  type Client,
  type Guild,
  GuildMember,
  type MessageCreateOptions,
} from 'discord.js';
import { container } from '@sapphire/framework';
import { automodConfig } from '../config';
import { getPrisma } from '../db';
import { isModerator } from '../roles';
import { isTextIncident, type Incident, type IncidentLevel } from './incidents';
import { plural } from '../plural';

/** Embed color driven by confidence tier rather than incident level. */
function tierColor(tier: Incident['tier']): number {
  switch (tier) {
    case 'critical':
    case 'high':
      return 0xe03131; // red
    case 'medium':
      return 0xf08c00; // amber
    case 'low':
    default:
      return 0x868e96; // grey
  }
}

const LEVEL_LABEL: Record<IncidentLevel, string> = {
  fanout: 'Same image in several channels',
  cluster: 'Same image from several accounts',
  blocklist: 'Known spam image',
  burst: 'Image burst',
  suspect: 'Suspicious image',
  flood: 'Message flooding',
  crosspost: 'Cross-channel question spam',
};

/** Headline shown at the top of an alert, by incident kind. */
const LEVEL_TITLE: Record<IncidentLevel, string> = {
  fanout: 'Possible image spam',
  cluster: 'Possible image spam',
  blocklist: 'Possible image spam',
  burst: 'Possible image spam',
  suspect: 'Possible image spam',
  flood: 'Possible message flooding',
  crosspost: 'Possible cross-channel question spam',
};

/** Confidence in plain words, after the tier and score. */
const CONFIDENCE_WORDS: Record<Incident['tier'], string> = {
  critical: 'known scam image',
  high: 'very likely spam',
  medium: 'unsure, check it',
  low: 'probably fine, check it',
};

/**
 * What the bot actually did automatically before a human saw the alert. Each
 * field is only present when that action was attempted, so the alert can
 * report real outcomes instead of assuming success.
 */
export interface AutoActionResult {
  /** Messages deleted (or already gone) out of `attempted`. */
  deleted?: number;
  attempted?: number;
  timedOut?: boolean;
  banned?: boolean;
  /** Grouped raid alerts: how many accounts each action worked or failed for. */
  accounts?: { timedOut: number; timeoutFailed: number; banned: number; banFailed: number };
}

/** Alert field that reports what the bot already did (tests key off this). */
export const AUTO_ACTION_FIELD = 'Already done automatically';

/** Most accounts one moderator click may ban or time out (blast-radius limit). */
export const MAX_BULK_ACCOUNTS = 25;

const tick = (ok: boolean) => (ok ? '✅' : '❌');
const accounts = (n: number) => (n === 1 ? '' : ` ${plural(n, 'account')}`);

/** Human-readable summary of an auto-action, flagging anything that failed. */
function describeAutoAction(result: AutoActionResult): string {
  const parts: string[] = [];
  if (result.attempted !== undefined)
    parts.push(
      `${tick(result.deleted === result.attempted)} Deleted ${result.deleted ?? 0}/${plural(result.attempted, 'message')}`
    );
  const a = result.accounts;
  if (a) {
    if (a.timedOut > 0) parts.push(`✅ Timed out${accounts(a.timedOut)}`);
    if (a.timeoutFailed > 0) parts.push(`❌ Timeout failed for ${plural(a.timeoutFailed, 'account')}`);
    if (a.banned > 0) parts.push(`✅ Banned${accounts(a.banned)}`);
    if (a.banFailed > 0) parts.push(`❌ Ban failed for ${plural(a.banFailed, 'account')}`);
  }
  if (result.timedOut !== undefined)
    parts.push(`${tick(result.timedOut)} ${result.timedOut ? 'Timed out' : 'Timeout failed'}`);
  if (result.banned !== undefined)
    parts.push(`${tick(result.banned)} ${result.banned ? 'Banned' : 'Ban failed'}`);
  const failed =
    (result.attempted !== undefined && result.deleted !== result.attempted) ||
    result.timedOut === false ||
    result.banned === false ||
    Boolean(a && (a.timeoutFailed > 0 || a.banFailed > 0));
  return (
    parts.join('\n') +
    (failed
      ? "\n**Some actions failed.** The bot needs Manage Messages, Timeout Members and Ban Members, and a role above theirs. Use the buttons or act by hand."
      : '')
  );
}

/** Whether an auto-action result recorded any attempted action. */
export const attemptedAutoAction = (result: AutoActionResult | null): result is AutoActionResult =>
  result !== null &&
  (result.attempted !== undefined ||
    result.timedOut !== undefined ||
    result.banned !== undefined ||
    (result.accounts !== undefined &&
      Object.values(result.accounts).some((n) => n > 0)));

/** One moderation action button bound to an incident id. */
function actionButton(
  action: string,
  label: string,
  style: ButtonStyle,
  incidentId: string
): ButtonBuilder {
  return new ButtonBuilder()
    .setCustomId(`automod:${action}:${incidentId}`)
    .setLabel(label)
    .setStyle(style);
}

/**
 * Accounts the account-wide buttons (scam, spam, time out, ban) act on: the
 * alert's user plus the raid accounts (posted the image with no text or a
 * short caption), capped.
 */
export function targetAccounts(incident: Pick<Incident, 'userId' | 'raidUserIds'>): string[] {
  return [...new Set([incident.userId, ...incident.raidUserIds])].slice(0, MAX_BULK_ACCOUNTS);
}

/** Short line under every alert pointing at the guide (no per-alert button essay). */
const GUIDE_POINTER = 'Button guide: pinned in this channel (/automod guide).';
export const ALERT_FOOTER = `Scam and Ban ask before acting. ${GUIDE_POINTER}`;
const TEXT_ALERT_FOOTER = `Ban asks before acting. ${GUIDE_POINTER}`;

/** Who/when facts about the alert's user. */
function memberFields(member: GuildMember) {
  return [
    {
      name: 'Account created',
      value: time(member.user.createdAt, TimestampStyles.RelativeTime),
      inline: true,
    },
    {
      name: 'Joined server',
      value: member.joinedAt ? time(member.joinedAt, TimestampStyles.RelativeTime) : 'unknown',
      inline: true,
    },
  ];
}

/** Build the alert message moderators see in the console channel. */
export function buildAlertPayload(
  incident: Incident,
  member: GuildMember | null,
  autoAction: AutoActionResult | null,
  evidence?: { image?: Buffer; previewUrl?: string }
): MessageCreateOptions {
  const text = isTextIncident(incident);
  // Capped so a wide raid can't push the field past Discord's 1024-char limit
  // (which would make the whole alert fail to send).
  const channels = [...new Set(incident.messages.map((m) => `<#${m.channelId}>`))];
  const channelMentions =
    channels.slice(0, 10).join(' ') + (channels.length > 10 ? ` +${channels.length - 10} more` : '');
  // The offending image is usually deleted by the time a moderator looks, so
  // attach our own copy; fall back to Discord's (soon dead) proxy URL.
  const previewUrl = evidence?.image ? 'attachment://evidence.png' : evidence?.previewUrl;

  const JUMP_CAP = 5;
  const jumpLinks =
    incident.messages
      .slice(0, JUMP_CAP)
      .map(
        (m, i) =>
          `[#${i + 1}](https://discord.com/channels/${incident.guildId}/${m.channelId}/${m.messageId})`
      )
      .join(' • ') +
    (incident.messages.length > JUMP_CAP ? ` +${incident.messages.length - JUMP_CAP} more` : '');

  const targets = targetAccounts(incident);
  const others = new Set([...incident.clusterUserIds, ...incident.raidUserIds]);
  others.delete(incident.userId);
  const who =
    `<@${incident.userId}> \`${incident.userId}\`` +
    (others.size > 0 ? ` and ${plural(others.size, 'other account')} (listed below)` : '');

  const embed = new EmbedBuilder()
    .setColor(tierColor(incident.tier))
    .setTitle(LEVEL_TITLE[incident.level])
    .setDescription(who)
    .addFields({ name: 'Signal', value: `**${LEVEL_LABEL[incident.level]}**: ${incident.reason}`.slice(0, 1024) });

  // Text detectors are not scored, so a confidence there would be made up.
  if (!text)
    embed.addFields({
      name: 'Confidence',
      value: `${incident.tier.toUpperCase()} (${incident.score}/100): ${CONFIDENCE_WORDS[incident.tier]}`,
      inline: true,
    });
  if (channelMentions) embed.addFields({ name: 'Channels', value: channelMentions, inline: true });
  embed.addFields({ name: 'Messages', value: String(incident.messages.length), inline: true });

  if (incident.matched.length > 0)
    embed.addFields({
      name: 'Why',
      value: incident.matched
        .slice(0, 12)
        .map((m) => `• ${m.label} (+${m.points})`)
        .join('\n')
        .slice(0, 1024),
    });

  // Every account involved (cap at 25). Accounts that posted the image with a
  // real message are marked: the account buttons leave them alone.
  if (others.size > 0) {
    const all = [incident.userId, ...others];
    const cap = 25;
    const raid = new Set([incident.userId, ...incident.raidUserIds]);
    const accountsValue =
      all
        .slice(0, cap)
        .map((id) => `<@${id}>${raid.has(id) ? '' : ' (with text)'}`)
        .join(' ') + (all.length > cap ? ` +${all.length - cap} more` : '');
    embed.addFields({ name: `Accounts (${all.length})`, value: accountsValue.slice(0, 1024) });
  }

  // OCR detected text (untrusted — hard-capped, newlines collapsed).
  if (incident.ocrText.length > 0) {
    const MAX_OCR = 180;
    let ocrDisplay = incident.ocrText.replace(/\s*\n\s*/g, ' ').replace(/`/g, "'").trim();
    if (ocrDisplay.length > MAX_OCR) {
      ocrDisplay = ocrDisplay.slice(0, MAX_OCR) + '…';
    }
    // Code block: attacker-controlled text must not render as masked links
    // or formatting in the mod channel.
    embed.addFields({ name: 'Text in the image', value: '```\n' + ocrDisplay + '\n```' });
  }

  // Thumbnail: the offending image when there is one, else the avatar.
  if (member) {
    embed.setAuthor({ name: member.user.tag, iconURL: member.displayAvatarURL() }).addFields(...memberFields(member));
    embed.setThumbnail(previewUrl ?? member.displayAvatarURL());
  } else if (previewUrl) embed.setThumbnail(previewUrl);

  if (jumpLinks) embed.addFields({ name: 'Jump to messages', value: jumpLinks });

  if (attemptedAutoAction(autoAction)) {
    embed.addFields({ name: AUTO_ACTION_FIELD, value: describeAutoAction(autoAction) });
  } else {
    embed.addFields({ name: AUTO_ACTION_FIELD, value: 'Nothing yet. Waiting for a moderator.' });
  }

  if (incident.learning) {
    embed.addFields({
      name: 'Learning mode',
      value: 'The bot is still learning, so it posts images it is unsure about. This one may be fine. Your click trains it.',
    });
  }

  embed.setFooter({ text: text ? TEXT_ALERT_FOOTER : ALERT_FOOTER });

  return {
    embeds: [embed],
    components: text ? textButtons(incident) : imageButtons(incident, targets.length),
    files: evidence?.image ? [{ attachment: evidence.image, name: 'evidence.png' }] : [],
    allowedMentions: { parse: [] },
  };
}

/**
 * Image alerts. The labels say what each button does; Scam and Ban ask for a
 * second click before acting.
 */
function imageButtons(incident: Incident, n: number): ActionRowBuilder<ButtonBuilder>[] {
  const many = n > 1 ? ` ${n} accounts` : '';
  return [
    new ActionRowBuilder<ButtonBuilder>().addComponents(
      actionButton('confirmscam', `Scam: ban${many}, blocklist image`, ButtonStyle.Danger, incident.id),
      actionButton('confirm', `Spam: time out${many}, blocklist image`, ButtonStyle.Danger, incident.id),
      actionButton('ban', `Ban${many || ' user'} only`, ButtonStyle.Danger, incident.id)
    ),
    new ActionRowBuilder<ButtonBuilder>().addComponents(
      actionButton('timeout', `Time out${many || ' user'} only`, ButtonStyle.Secondary, incident.id),
      actionButton('delete', 'Delete messages only', ButtonStyle.Secondary, incident.id),
      actionButton('dismiss', 'Not spam (undo)', ButtonStyle.Success, incident.id)
    ),
  ];
}

/** Flood and cross-post alerts: no image, so nothing to blocklist. */
function textButtons(incident: Incident): ActionRowBuilder<ButtonBuilder>[] {
  return [
    new ActionRowBuilder<ButtonBuilder>().addComponents(
      actionButton('timeout', 'Time out', ButtonStyle.Secondary, incident.id),
      actionButton('delete', 'Delete messages', ButtonStyle.Secondary, incident.id),
      actionButton('ban', 'Ban', ButtonStyle.Danger, incident.id),
      actionButton('dismiss', 'Not spam (dismiss)', ButtonStyle.Success, incident.id)
    ),
  ];
}

/** Title of the pinned button guide (used to find and refresh it). */
export const GUIDE_TITLE = 'Automod alerts: what the buttons do';

/** The one-time button guide, pinned in the mod-log channel by /automod guide. */
export function buildGuidePayload(): MessageCreateOptions {
  const embed = new EmbedBuilder()
    .setColor(0x1c7ed6)
    .setTitle(GUIDE_TITLE)
    .setDescription(
      [
        'Each alert shows who posted, the image, where, what the bot already did, and how sure it is.',
        'When several accounts post the same image, they share one alert that keeps updating. Its buttons act on all of those accounts (up to 25), except ones that posted the image with a real message.',
      ].join('\n')
    )
    .addFields(
      {
        name: 'Image alerts',
        value: [
          '**Scam**: only for real scam graphics (crypto, fake giveaways). Bans the accounts, deletes the messages and blocklists the image: later posts of it are banned automatically. Asks you to confirm.',
          '**Spam**: unwanted but not a scam (ads, junk). Times out the accounts, deletes the messages and blocklists the image: later posts of it are deleted and the poster is timed out.',
          '**Ban ... only**: bans without blocklisting. Use this when the scammer also attached an innocent image, so that image is not blocklisted. Asks you to confirm.',
          '**Time out ... only** / **Delete messages only**: just that. Nothing is blocklisted.',
          '**Not spam (undo)**: the bot got it wrong. Removes the image from the blocklist, stops flagging it, lifts timeouts the bot gave and forgets scam words it learned from it. It can\'t unban anyone or bring back deleted messages.',
        ].join('\n'),
      },
      {
        name: 'Message flooding and cross-posting alerts',
        value: '**Time out**, **Delete messages**, **Ban** (asks to confirm), or **Not spam (dismiss)**. Nothing is blocklisted.',
      },
      {
        name: 'Learning mode',
        value:
          'At first the bot knows no scam images, so it posts anything slightly suspicious. Expect noise for the first weeks. Every Scam, Spam or Not spam click teaches it, and it goes quiet once enough images are confirmed.',
      },
      {
        name: 'Learned words',
        value: 'Scam clicks teach it words from the image text. Managers can review them with `/automod keywords list`, and remove or block bad ones.',
      }
    );
  return { embeds: [embed], allowedMentions: { parse: [] } };
}

/** Apply a timeout to a member. Returns false if blocked by hierarchy/perms. */
export async function timeoutMember(
  guild: Guild,
  userId: string,
  reason: string
): Promise<boolean> {
  const member = await guild.members.fetch(userId).catch(() => null);
  if (!member) {
    container.logger.warn(`Automod: cannot time out ${userId}: not in the guild.`);
    return false;
  }
  if (!member.moderatable) {
    container.logger.warn(
      `Automod: cannot time out ${userId}: missing Moderate Members or their role is above the bot's.`
    );
    return false;
  }
  return member
    .timeout(automodConfig.timeoutMs, reason)
    .then(() => true)
    .catch((error) => {
      container.logger.warn(`Automod: timing out ${userId} failed:`, error);
      return false;
    });
}

/**
 * Whether a member is exempt from automod enforcement: staff (Manage Messages)
 * or any configured immune role.
 */
export function isAutomodImmune(member: GuildMember): boolean {
  return isModerator(member);
}

/**
 * Ban a member and scrub their last day of messages. Guards every ban path
 * (auto and manual): if the target is still in the guild and is either
 * automod-immune or not bannable (hierarchy/perms), the ban is skipped and
 * `false` is returned. A user who has already left the guild is banned by id
 * (departed raid accounts are intended targets).
 */
export async function banMember(
  guild: Guild,
  userId: string,
  reason: string
): Promise<boolean> {
  const member = await guild.members.fetch(userId).catch(() => null);
  if (member && isAutomodImmune(member)) {
    container.logger.warn(`Automod: refusing to ban ${userId}: member is automod-immune.`);
    return false;
  }
  if (member && !member.bannable) {
    container.logger.warn(
      `Automod: cannot ban ${userId}: missing Ban Members or their role is above the bot's.`
    );
    return false;
  }
  return guild.members
    .ban(userId, { reason, deleteMessageSeconds: 24 * 60 * 60 })
    .then(() => true)
    .catch((error) => {
      container.logger.warn(`Automod: banning ${userId} failed:`, error);
      return false;
    });
}

/** Discord error code for a message that no longer exists. */
const UNKNOWN_MESSAGE = 10008;

/**
 * Messages already deleted or being deleted, shared across handlers. In a raid
 * every new detection includes the earlier raiders' messages; without this,
 * each handler re-deleted all of them (quadratic API calls under rate limits).
 */
const deletedRecently = new Map<string, Promise<boolean>>();
/** Messages confirmed gone (subset of deletedRecently that resolved true). */
const deletedDone = new Set<string>();

/** How many of these messages are already confirmed deleted. */
export const countAlreadyDeleted = (messages: Pick<Incident, 'messages'>['messages']): number =>
  messages.filter((m) => deletedDone.has(m.messageId)).length;
const DELETED_TTL_MS = 10 * 60_000;
/** Most messages one incident may delete, as a blast-radius limit. */
export const MAX_DELETE_PER_INCIDENT = 25;

/**
 * Delete every message recorded on an incident. Returns how many are gone —
 * a message that was already deleted (by its author, a mod, or an earlier
 * pass) counts as gone, since the goal is achieved.
 */
/** Test-only reset. */
export function __resetDeletes(): void {
  deletedRecently.clear();
  deletedDone.clear();
}

export async function deleteIncidentMessages(
  client: Client,
  incident: Pick<Incident, 'messages'>
): Promise<number> {
  // Messages already gone don't use up the cap: in a big raid every incident
  // lists the earlier raiders' (already deleted) messages first.
  const done = countAlreadyDeleted(incident.messages);
  const todo = incident.messages.filter((m) => !deletedDone.has(m.messageId));
  const results = await Promise.all(
    todo.slice(0, MAX_DELETE_PER_INCIDENT).map(({ channelId, messageId }) => {
      const pending = deletedRecently.get(messageId);
      if (pending) return pending;
      const attempt = (async () => {
        const channel = await client.channels.fetch(channelId).catch(() => null);
        if (!channel || !channel.isTextBased() || channel.isDMBased()) {
          container.logger.warn(`Automod: cannot delete ${messageId}: channel ${channelId} unavailable.`);
          return false;
        }
        return channel.messages
          .delete(messageId)
          .then(() => true)
          .catch((error: { code?: number }) => {
            if (error?.code === UNKNOWN_MESSAGE) return true;
            container.logger.warn(`Automod: deleting ${messageId} in ${channelId} failed:`, error);
            return false;
          });
      })();
      deletedRecently.set(messageId, attempt);
      // Forget failures immediately (so a mod retry works) and successes later.
      void attempt.then((ok) => {
        if (!ok) {
          deletedRecently.delete(messageId);
          return;
        }
        deletedDone.add(messageId);
        setTimeout(() => {
          deletedRecently.delete(messageId);
          deletedDone.delete(messageId);
        }, DELETED_TTL_MS).unref();
      });
      return attempt;
    })
  );
  return done + results.filter(Boolean).length;
}

/**
 * Best-effort audit log of a moderation action (no-op without a database).
 * Resolves to the new row's id, or null when nothing was stored.
 */
export async function logModerationAction(
  moderatorId: string,
  targetId: string,
  action: string,
  reason: string
): Promise<string | null> {
  const prisma = getPrisma();
  if (!prisma) return null;
  try {
    const row = await prisma.moderationAction.create({
      data: { moderatorId, targetId, action, reason },
      select: { id: true },
    });
    return row.id;
  } catch (error) {
    container.logger.error('Logging moderation action failed:', error);
    return null;
  }
}
