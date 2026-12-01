import { container } from '@sapphire/framework';
import type { GuildMember, MessageEditOptions } from 'discord.js';
import { automodConfig } from '../config';
import { hammingDistance } from './phash';
import { deleteIncident, getIncident, type Incident } from './incidents';
import { buildAlertPayload, countAlreadyDeleted, type AutoActionResult } from './console';

/**
 * One alert per raid. When an image incident shares an image with an image
 * alert posted in the last few minutes that no moderator has acted on yet,
 * it is merged into that alert (accounts, messages, channels, what the bot
 * did) and the alert is edited, instead of posting a new alert per raider.
 * A 30-account raid is then one alert that keeps updating.
 *
 * The alert keeps its first incident id, so its buttons stay valid: they act
 * on the merged incident, which grows as raiders are added. Once a moderator
 * clicks (the incident is claimed) the alert is closed, and the next raider
 * starts a new alert.
 */

/** How long after posting an alert keeps absorbing matching incidents. */
export const RAID_GROUP_WINDOW_MS = 10 * 60_000;
/** Minimum gap between two edits of one alert; changes in between are coalesced. */
let editIntervalMs = 3000;

/** The bits of a posted Discord message this module needs. */
export interface EditableAlert {
  edit(payload: MessageEditOptions): Promise<unknown>;
}

/** The evidence copy attached to an alert (see buildAlertPayload). */
const EVIDENCE_REF = 'attachment://evidence.png';

interface RaidAlert {
  /** Incident id on the alert's buttons (the merged incident's id). */
  id: string;
  /** Null while the alert is still being posted. */
  message: EditableAlert | null;
  /** Merged while still being posted: edit as soon as it is. */
  dirty: boolean;
  postedAt: number;
  contentIds: Set<string>;
  hashes: Set<string>;
  member: GuildMember | null;
  /** Thumbnail: the uploaded evidence copy, or the image's proxy URL. */
  previewUrl?: string;
  /** An evidence image not yet on the alert, to upload with the next edit. */
  pendingImage?: Buffer;
  hasImage: boolean;
  // What the bot did automatically, across every merged incident.
  deleteTargets: Set<string>;
  deleted: Set<string>;
  timedOut: Set<string>;
  timeoutFailed: Set<string>;
  banned: Set<string>;
  banFailed: Set<string>;
  timer: ReturnType<typeof setTimeout> | null;
  lastEditAt: number;
  chain: Promise<void>;
  closed: boolean;
}

const alerts = new Map<string, RaidAlert>();

/** Severity order for picking the merged alert's headline. */
const TIER_RANK: Record<Incident['tier'], number> = { low: 1, medium: 2, high: 3, critical: 4 };

/** Fold one incident's automatic actions into the alert's running totals. */
function recordAuto(alert: RaidAlert, incident: Incident, auto: AutoActionResult | null): void {
  if (!auto) return;
  if (auto.attempted !== undefined)
    for (const m of incident.messages) {
      alert.deleteTargets.add(m.messageId);
      if (countAlreadyDeleted([m]) > 0) alert.deleted.add(m.messageId);
    }
  const mark = (ok: boolean | undefined, done: Set<string>, failed: Set<string>) => {
    if (ok === undefined) return;
    if (ok) {
      done.add(incident.userId);
      failed.delete(incident.userId);
    } else if (!done.has(incident.userId)) failed.add(incident.userId);
  };
  mark(auto.timedOut, alert.timedOut, alert.timeoutFailed);
  mark(auto.banned, alert.banned, alert.banFailed);
}

/** The alert's running totals as one auto-action summary. */
function totals(alert: RaidAlert): AutoActionResult {
  return {
    ...(alert.deleteTargets.size > 0
      ? { attempted: alert.deleteTargets.size, deleted: alert.deleted.size }
      : {}),
    accounts: {
      timedOut: alert.timedOut.size,
      timeoutFailed: alert.timeoutFailed.size,
      banned: alert.banned.size,
      banFailed: alert.banFailed.size,
    },
  };
}

const sharesImage = (alert: RaidAlert, contentIds: string[], hashes: string[]): boolean =>
  contentIds.some((id) => alert.contentIds.has(id)) ||
  hashes.some((h) => [...alert.hashes].some((k) => hammingDistance(h, k) <= automodConfig.phashThreshold));

/** Handle on a reserved alert: attach the posted message, or give up. */
export interface RaidAlertReservation {
  /** The alert's (incident) id, or null when the incident is not grouped. */
  id: string | null;
  /** The alert was posted: start editing it (catching up on merges so far). */
  attach(message: EditableAlert, member: GuildMember | null): Promise<void>;
  /** Posting failed: stop grouping into it. */
  cancel(): void;
}

const NO_RESERVATION: RaidAlertReservation = { id: null, attach: async () => {}, cancel: () => {} };

/**
 * Reserve a group for an image alert about to be posted, BEFORE the (slow)
 * send, so raiders arriving while it is being posted join it instead of each
 * posting their own. Text alerts and alerts with no image fingerprint are not
 * grouped.
 */
export function reserveRaidAlert(opts: {
  incident: Incident;
  autoAction?: AutoActionResult | null;
  evidence?: { image?: Buffer; previewUrl?: string };
  now?: number;
}): RaidAlertReservation {
  const { incident } = opts;
  if (incident.contentIds.length === 0 && incident.hashes.length === 0) return NO_RESERVATION;
  const now = opts.now ?? Date.now();
  const alert: RaidAlert = {
    id: incident.id,
    message: null,
    dirty: false,
    postedAt: now,
    contentIds: new Set(incident.contentIds),
    hashes: new Set(incident.hashes),
    member: null,
    // The uploaded evidence copy outlives the deleted message; edits keep
    // pointing at it.
    previewUrl: opts.evidence?.image ? EVIDENCE_REF : opts.evidence?.previewUrl,
    hasImage: Boolean(opts.evidence?.image),
    deleteTargets: new Set(),
    deleted: new Set(),
    timedOut: new Set(),
    timeoutFailed: new Set(),
    banned: new Set(),
    banFailed: new Set(),
    timer: null,
    lastEditAt: now,
    chain: Promise.resolve(),
    closed: false,
  };
  recordAuto(alert, incident, opts.autoAction ?? null);
  alerts.set(alert.id, alert);
  return {
    id: alert.id,
    attach: async (message, member) => {
      alert.message = message;
      alert.member = member;
      if (!alert.dirty || alert.closed) return;
      alert.dirty = false;
      await requestEdit(alert, Date.now());
    },
    cancel: () => {
      closeRaidAlert(alert.id);
      if (alert.dirty)
        container.logger.warn(
          `Automod: raid alert ${alert.id} could not be posted; incidents merged into it are only in the log.`
        );
    },
  };
}

/**
 * Merge an image incident into an open alert for the same image, if there is
 * one. Returns the alert's id when merged (the caller must not post a new
 * alert), else null. Synchronous, so it runs before the slow auto-actions:
 * raiders whose checks overlap still land in one alert. Report what the bot
 * then did with recordRaidAutoAction.
 *
 * `authorIsRaider`: whether the incident's author may be acted on by the
 * alert's account buttons. A member who posted the image with a real message
 * is listed but not added, unless the bot itself was confident (high+), and
 * their message is not added either, so Delete/Scam/Spam never remove it.
 */
export function mergeIntoRaidAlert(
  incident: Incident,
  opts: { authorIsRaider: boolean; now?: number }
): string | null {
  const now = opts.now ?? Date.now();
  let alert: RaidAlert | undefined;
  let merged: Incident | undefined;
  for (const candidate of alerts.values()) {
    if (candidate.closed || now - candidate.postedAt > RAID_GROUP_WINDOW_MS) continue;
    // Claimed by a moderator (or expired): that alert is done.
    const open = getIncident(candidate.id);
    if (!open) continue;
    if (!sharesImage(candidate, incident.contentIds, incident.hashes)) continue;
    alert = candidate;
    merged = open;
    break;
  }
  if (!alert || !merged) return null;

  if (opts.authorIsRaider) {
    const seen = new Set(merged.messages.map((m) => m.messageId));
    for (const m of incident.messages) if (!seen.has(m.messageId)) merged.messages.push(m);
  }
  merged.contentIds = [...new Set([...merged.contentIds, ...incident.contentIds])];
  merged.hashes = [...new Set([...merged.hashes, ...incident.hashes])];
  for (const id of incident.contentIds) alert.contentIds.add(id);
  for (const h of incident.hashes) alert.hashes.add(h);
  merged.clusterUserIds = [...new Set([...merged.clusterUserIds, ...incident.clusterUserIds, incident.userId])];
  const raiders = incident.raidUserIds.filter((id) => id !== incident.userId || opts.authorIsRaider);
  merged.raidUserIds = [...new Set([...merged.raidUserIds, ...raiders])];
  // The headline follows the most severe detection so far.
  const rank = TIER_RANK[incident.tier] - TIER_RANK[merged.tier];
  if (rank > 0 || (rank === 0 && incident.score > merged.score)) {
    merged.tier = incident.tier;
    merged.score = incident.score;
    merged.matched = incident.matched;
    merged.reason = incident.reason;
    merged.level = incident.level;
  }
  if (incident.severity === 'scam') merged.severity = 'scam';
  merged.learning = merged.learning && incident.learning;
  if (!merged.ocrText && incident.ocrText) merged.ocrText = incident.ocrText;

  // The raider's own incident is never shown; its alert is the merged one.
  deleteIncident(incident.id);
  return alert.id;
}

/**
 * Record what the bot did automatically for an incident that was merged into
 * (or reserved) an alert, and refresh the alert. No-op once a moderator has
 * acted on it.
 */
export function recordRaidAutoAction(
  alertId: string,
  incident: Incident,
  autoAction: AutoActionResult | null,
  evidence?: { image?: Buffer; previewUrl?: string },
  now = Date.now()
): Promise<void> {
  const alert = alerts.get(alertId);
  const merged = getIncident(alertId);
  if (!alert || alert.closed || !merged) return Promise.resolve();
  recordAuto(alert, incident, autoAction);
  merged.autoTimedOutUserIds = [...alert.timedOut];
  merged.autoBannedUserIds = [...alert.banned];
  if (!alert.hasImage && evidence?.image) alert.pendingImage = evidence.image;
  else if (!alert.previewUrl && evidence?.previewUrl) alert.previewUrl = evidence.previewUrl;
  // A reserved alert still being posted is sent with this already included.
  if (!alert.message) return Promise.resolve();
  return requestEdit(alert, now);
}

/** Edit now, or (within the edit interval) once the interval has passed. */
function requestEdit(alert: RaidAlert, now: number): Promise<void> {
  if (alert.timer) return Promise.resolve(); // coalesced into the scheduled edit
  const wait = alert.lastEditAt + editIntervalMs - now;
  if (wait > 0) {
    alert.timer = setTimeout(() => {
      alert.timer = null;
      void flush(alert);
    }, wait);
    alert.timer.unref?.();
    return Promise.resolve();
  }
  return flush(alert);
}

function flush(alert: RaidAlert): Promise<void> {
  alert.lastEditAt = Date.now();
  alert.chain = alert.chain.then(() => editAlert(alert)).catch((error) => {
    container.logger.warn(`Automod: updating raid alert ${alert.id} failed:`, error);
  });
  return alert.chain;
}

async function editAlert(alert: RaidAlert): Promise<void> {
  // A moderator acted meanwhile: their resolution must not be overwritten.
  const incident = getIncident(alert.id);
  if (alert.closed || !incident) return;
  if (!alert.message) {
    alert.dirty = true;
    return;
  }
  const image = alert.pendingImage;
  const payload = buildAlertPayload(incident, alert.member, totals(alert), {
    image,
    previewUrl: alert.previewUrl,
  });
  await alert.message.edit({
    embeds: payload.embeds,
    components: payload.components,
    allowedMentions: payload.allowedMentions,
    // Replace the attachments only when adding the evidence copy.
    ...(image ? { files: payload.files, attachments: [] } : {}),
  } as MessageEditOptions);
  if (image) {
    alert.pendingImage = undefined;
    alert.hasImage = true;
    alert.previewUrl = EVIDENCE_REF;
  }
}

/** Stop updating an alert (a moderator acted on it). */
export function closeRaidAlert(id: string): void {
  const alert = alerts.get(id);
  if (!alert) return;
  alert.closed = true;
  if (alert.timer) clearTimeout(alert.timer);
  alerts.delete(id);
}

/** Wait for every pending edit (tests). */
export async function __flushRaidAlerts(): Promise<void> {
  for (const alert of alerts.values()) {
    if (alert.timer) {
      clearTimeout(alert.timer);
      alert.timer = null;
      void flush(alert);
    }
    await alert.chain;
  }
}

export function __setRaidEditIntervalForTests(ms: number): void {
  editIntervalMs = ms;
}

export function __resetRaidAlerts(): void {
  for (const alert of alerts.values()) if (alert.timer) clearTimeout(alert.timer);
  alerts.clear();
}

const sweep = setInterval(() => {
  const horizon = Date.now() - RAID_GROUP_WINDOW_MS;
  for (const [id, alert] of alerts) if (alert.postedAt < horizon && !alert.timer) alerts.delete(id);
}, 60_000);
sweep.unref();
