import {
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
  EmbedBuilder,
  type APIEmbed,
} from 'discord.js';
import { joinRaidConfig } from '../config';
import { EMBED_LIMITS } from '../embedLimits';
import { formatAge, joinLinesWithin, truncate } from '../modlog/format';
import { plural } from '../plural';

/**
 * Join-raid detection: an in-memory sliding window of recent joins. Nothing
 * here touches Discord or the database; the memberAdd listener feeds joins in
 * and posts/updates the alert, and the joinRaid interaction handler acts on it.
 */

export interface JoinRecord {
  userId: string;
  tag: string;
  accountCreatedAt: number;
  joinedAt: number;
}

export interface RaidThresholds {
  joinThreshold: number;
  windowMs: number;
  youngThreshold: number;
  youngAccountMs: number;
  /** A wave ends once no join has arrived for this long. */
  waveQuietMs: number;
}

export type RaidTrigger = 'volume' | 'young';

export interface RaidWave {
  id: string;
  startedAt: number;
  lastJoinAt: number;
  trigger: RaidTrigger;
  /** Accounts in the wave, oldest join first (capped at MAX_WAVE_MEMBERS). */
  joins: JoinRecord[];
  /** Joins beyond the cap, counted but not listed or kickable. */
  overflow: number;
  dismissed: boolean;
  /** When the wave ended (rate fell under the trigger, it went quiet, hit the length cap, or was dismissed). */
  closedAt: number | null;
  /** Set once a kick has started, so two moderators can't run it twice. */
  kickStarted: boolean;
  /** Alert message in the mod-log channel, once sent. */
  alertMessageId: string | null;
  /** Moderator actions taken, shown on the alert. */
  actions: string[];
}

/** `closed` is a wave this join ended, so its alert can be refreshed. */
export type JoinDecision =
  | { action: 'none'; closed?: RaidWave }
  | { action: 'alert'; wave: RaidWave; closed?: RaidWave }
  | { action: 'update'; wave: RaidWave };

/** Most accounts one wave lists and can kick, as a blast-radius limit. */
export const MAX_WAVE_MEMBERS = 500;
/** Longest one wave runs; a raid still going after this starts a new wave and alert. */
export const MAX_WAVE_MS = 15 * 60 * 1000;
/** How long a wave's buttons keep working after its last join. */
export const WAVE_RETENTION_MS = 24 * 60 * 60 * 1000;

export const isYoungAccount = (join: JoinRecord, youngAccountMs: number): boolean =>
  join.joinedAt - join.accountCreatedAt < youngAccountMs;

let waveCounter = 0;
const defaultWaveId = (now: number): string => `${now.toString(36)}${(waveCounter++).toString(36)}`;

export class JoinRaidTracker {
  private recent: JoinRecord[] = [];
  private current: RaidWave | null = null;
  private readonly waves = new Map<string, RaidWave>();
  /**
   * Verification level from before a moderator raised it through an alert,
   * or null when the bot has not raised it. Shared by all waves so a later
   * wave can still restore what an earlier one changed.
   */
  public raisedFromLevel: number | null = null;

  public constructor(
    private readonly thresholds: RaidThresholds,
    private readonly newWaveId: (now: number) => string = defaultWaveId
  ) {}

  /**
   * Record one join and decide whether to alert, update the open alert, or do
   * nothing. An open wave ends when the join rate drops back under the
   * trigger, when no join arrives for waveQuietMs, or after MAX_WAVE_MS; only
   * joins made while it was open are part of it.
   */
  public record(join: JoinRecord): JoinDecision {
    const now = join.joinedAt;
    this.prune(now);

    // A rejoin replaces the earlier entry so one account can't fake volume.
    this.recent = this.recent.filter((j) => j.userId !== join.userId);
    this.recent.push(join);

    const trigger = this.trigger();
    let closed: RaidWave | undefined;
    const open = this.current;
    if (open) {
      const ongoing =
        trigger !== null &&
        now - open.lastJoinAt <= this.thresholds.waveQuietMs &&
        now - open.startedAt < MAX_WAVE_MS;
      if (ongoing) {
        open.lastJoinAt = now;
        this.addToWave(open, join);
        return { action: 'update', wave: open };
      }
      open.closedAt = now;
      this.current = null;
      closed = open;
    }

    if (!trigger) return { action: 'none', closed };

    const wave: RaidWave = {
      id: this.newWaveId(now),
      startedAt: this.recent[0].joinedAt,
      lastJoinAt: now,
      trigger,
      joins: [],
      overflow: 0,
      dismissed: false,
      closedAt: null,
      kickStarted: false,
      alertMessageId: null,
      actions: [],
    };
    for (const j of this.recent) this.addToWave(wave, j);
    this.current = wave;
    this.waves.set(wave.id, wave);
    return { action: 'alert', wave, closed };
  }

  /**
   * A moderator dismissed the wave: it ends, and the joins so far no longer
   * count, so only a fresh burst raises a new alert.
   */
  public dismiss(id: string, now: number): void {
    const wave = this.waves.get(id);
    if (!wave) return;
    wave.dismissed = true;
    wave.closedAt ??= now;
    if (this.current === wave) {
      this.current = null;
      this.recent = [];
    }
  }

  public getWave(id: string): RaidWave | undefined {
    return this.waves.get(id);
  }

  private trigger(): RaidTrigger | null {
    if (this.recent.length >= this.thresholds.joinThreshold) return 'volume';
    const young = this.recent.filter((j) => isYoungAccount(j, this.thresholds.youngAccountMs)).length;
    return young >= this.thresholds.youngThreshold ? 'young' : null;
  }

  private addToWave(wave: RaidWave, join: JoinRecord): void {
    const existing = wave.joins.findIndex((j) => j.userId === join.userId);
    if (existing >= 0) wave.joins[existing] = join;
    else if (wave.joins.length < MAX_WAVE_MEMBERS) wave.joins.push(join);
    else wave.overflow++;
  }

  private prune(now: number): void {
    this.recent = this.recent.filter((j) => now - j.joinedAt < this.thresholds.windowMs);
    for (const [id, wave] of this.waves)
      if (now - wave.lastJoinAt > WAVE_RETENTION_MS) this.waves.delete(id);
  }
}

/** Shared tracker for the running bot. Tests construct their own. */
export const joinRaidTracker = new JoinRaidTracker(joinRaidConfig);

export type AgeGateResult = 'ok' | 'flag' | 'kick';

/** The optional new-account gate (raid.minAccountAgeDays / raid.minAccountAgeAction). */
export function accountAgeGate(
  accountAgeMs: number,
  minAccountAgeMs: number | null,
  action: 'alert' | 'kick'
): AgeGateResult {
  if (minAccountAgeMs === null || accountAgeMs >= minAccountAgeMs) return 'ok';
  return action === 'kick' ? 'kick' : 'flag';
}

const DAY_MS = 24 * 60 * 60 * 1000;
const days = (ms: number): string => {
  const d = ms / DAY_MS;
  return Number.isInteger(d) ? `${d}` : d.toFixed(1);
};

export type RaidButton = 'raise' | 'restore' | 'kick' | 'kickconfirm' | 'dismiss' | 'cancel';
export const raidCustomId = (action: RaidButton, waveId: string): string => `joinraid:${action}:${waveId}`;

export interface RaidAlertState {
  /** Whether the bot currently has the verification level raised. */
  raised: boolean;
}

export function buildRaidAlertEmbed(
  wave: RaidWave,
  thresholds: RaidThresholds,
  now: number
): APIEmbed {
  const total = wave.joins.length + wave.overflow;
  const young = wave.joins.filter((j) => isYoungAccount(j, thresholds.youngAccountMs)).length;
  const windowSeconds = Math.round(thresholds.windowMs / 1000);
  const triggerText =
    wave.trigger === 'volume'
      ? `${thresholds.joinThreshold}+ joins within ${windowSeconds}s`
      : `${thresholds.youngThreshold}+ accounts younger than ${days(thresholds.youngAccountMs)} days joined within ${windowSeconds}s`;

  const until = wave.closedAt ? ` until <t:${Math.floor(wave.lastJoinAt / 1000)}:T>` : '';
  const header =
    `**${plural(total, 'account')}** joined from <t:${Math.floor(wave.startedAt / 1000)}:T>${until}, ` +
    `${young} younger than ${days(thresholds.youngAccountMs)} days.` +
    (wave.closedAt ? '' : ' This alert updates as more accounts join.') +
    '\n\n';
  const lines = wave.joins.map(
    (j) =>
      `<@${j.userId}> · ${truncate(j.tag, 40)} · account ${formatAge(now - j.accountCreatedAt)} old` +
      (isYoungAccount(j, thresholds.youngAccountMs) ? ' ⚠' : '')
  );
  const list = joinLinesWithin(lines, EMBED_LIMITS.description - header.length - 40);
  const overflowNote = wave.overflow > 0 ? `\n(${wave.overflow} more not tracked)` : '';

  const embed = new EmbedBuilder()
    .setTitle(wave.dismissed ? 'Join raid alert (dismissed)' : wave.closedAt ? 'Possible join raid (ended)' : 'Possible join raid')
    .setColor(wave.dismissed ? 0x868e96 : 0xe03131)
    .setDescription(header + list + overflowNote)
    .addFields({ name: 'Trigger', value: triggerText })
    .setFooter({ text: `Wave ${wave.id}` })
    .setTimestamp(wave.lastJoinAt);
  if (wave.actions.length > 0)
    embed.addFields({
      name: 'Actions',
      value: joinLinesWithin(wave.actions.map((a) => truncate(a, 300)), EMBED_LIMITS.fieldValue),
    });
  return embed.toJSON();
}

export function buildRaidAlertButtons(wave: RaidWave, state: RaidAlertState): ActionRowBuilder<ButtonBuilder> {
  const active = !wave.dismissed;
  return new ActionRowBuilder<ButtonBuilder>().addComponents(
    new ButtonBuilder()
      .setCustomId(raidCustomId('raise', wave.id))
      .setLabel('Raise verification level')
      .setStyle(ButtonStyle.Danger)
      .setDisabled(!active || state.raised),
    new ButtonBuilder()
      .setCustomId(raidCustomId('restore', wave.id))
      .setLabel('Restore verification level')
      .setStyle(ButtonStyle.Secondary)
      .setDisabled(!state.raised),
    new ButtonBuilder()
      .setCustomId(raidCustomId('kick', wave.id))
      .setLabel('Kick listed accounts')
      .setStyle(ButtonStyle.Danger)
      .setDisabled(!active || wave.kickStarted),
    new ButtonBuilder()
      .setCustomId(raidCustomId('dismiss', wave.id))
      .setLabel('Dismiss')
      .setStyle(ButtonStyle.Secondary)
      .setDisabled(!active)
  );
}

/** The full alert message (embed + buttons), with no pings. */
export function buildRaidAlertPayload(
  wave: RaidWave,
  thresholds: RaidThresholds,
  state: RaidAlertState,
  now: number
) {
  return {
    embeds: [buildRaidAlertEmbed(wave, thresholds, now)],
    components: [buildRaidAlertButtons(wave, state)],
    allowedMentions: { parse: [] as never[] },
  };
}
