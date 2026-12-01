import { test } from 'node:test';
import assert from 'node:assert/strict';
import { ButtonBuilder, type APIButtonComponentWithCustomId } from 'discord.js';
import { embedLimitProblems } from '../embedLimits';
import {
  JoinRaidTracker,
  MAX_WAVE_MEMBERS,
  MAX_WAVE_MS,
  accountAgeGate,
  buildRaidAlertButtons,
  buildRaidAlertEmbed,
  type JoinRecord,
  type RaidThresholds,
} from './joinRaid';

const DAY = 86_400_000;
const thresholds: RaidThresholds = {
  joinThreshold: 10,
  windowMs: 60_000,
  youngThreshold: 5,
  youngAccountMs: 7 * DAY,
  waveQuietMs: 5 * 60_000,
};
const T0 = 1_800_000_000_000;

const join = (n: number, at: number, ageMs = 365 * DAY): JoinRecord => ({
  userId: `${100000000000000000n + BigInt(n)}`,
  tag: `user${n}`,
  accountCreatedAt: at - ageMs,
  joinedAt: at,
});

const tracker = () => {
  let id = 0;
  return new JoinRaidTracker(thresholds, () => `w${id++}`);
};

test('volume trigger: alerts on the Nth join within the window', () => {
  const t = tracker();
  for (let i = 0; i < 9; i++) assert.equal(t.record(join(i, T0 + i * 1000)).action, 'none');
  const decision = t.record(join(9, T0 + 9000));
  assert.equal(decision.action, 'alert');
  if (decision.action !== 'alert') return;
  assert.equal(decision.wave.trigger, 'volume');
  assert.equal(decision.wave.joins.length, 10, 'the wave includes the joins that triggered it');
});

test('joins spread beyond the window do not trigger', () => {
  const t = tracker();
  for (let i = 0; i < 30; i++) assert.equal(t.record(join(i, T0 + i * 10_000)).action, 'none');
});

test('young-account trigger fires below the volume threshold', () => {
  const t = tracker();
  for (let i = 0; i < 4; i++) assert.equal(t.record(join(i, T0 + i, 2 * DAY)).action, 'none');
  // Old accounts in between don't count toward the young threshold.
  assert.equal(t.record(join(50, T0 + 10)).action, 'none');
  const decision = t.record(join(4, T0 + 20, 6 * DAY));
  assert.equal(decision.action, 'alert');
  if (decision.action === 'alert') assert.equal(decision.wave.trigger, 'young');
});

test('one alert per wave: later joins update it until the wave goes quiet', () => {
  const t = tracker();
  let at = T0;
  let alerts = 0;
  let waveId = '';
  for (let i = 0; i < 40; i++) {
    const d = t.record(join(i, (at += 2000)));
    if (d.action === 'alert') {
      alerts++;
      waveId = d.wave.id;
    }
    if (i >= 10) assert.equal(d.action, 'update');
  }
  assert.equal(alerts, 1);
  assert.equal(t.getWave(waveId)!.joins.length, 40);

  // After a quiet period a fresh wave alerts again.
  at += thresholds.waveQuietMs + 1;
  let second = 0;
  for (let i = 100; i < 110; i++) if (t.record(join(i, (at += 1000))).action === 'alert') second++;
  assert.equal(second, 1);
});

test('a dismissed wave ends; only a fresh burst alerts again', () => {
  const t = tracker();
  let wave;
  for (let i = 0; i < 10; i++) {
    const d = t.record(join(i, T0 + i));
    if (d.action === 'alert') wave = d.wave;
  }
  t.dismiss(wave!.id, T0 + 50);
  assert.ok(wave!.dismissed);
  assert.ok(wave!.closedAt);
  // The joins before the dismissal no longer count toward a trigger.
  for (let i = 20; i < 29; i++) assert.equal(t.record(join(i, T0 + 100 + i)).action, 'none');
  assert.equal(wave!.joins.length, 10, 'the dismissed wave takes no more joins');
  const d = t.record(join(29, T0 + 200));
  assert.equal(d.action, 'alert');
  if (d.action === 'alert') assert.notEqual(d.wave.id, wave!.id);
});

test('a wave closes when the join rate drops under the trigger', () => {
  const t = tracker();
  let wave;
  for (let i = 0; i < 10; i++) {
    const d = t.record(join(i, T0 + i * 1000));
    if (d.action === 'alert') wave = d.wave;
  }
  // Background joins every 20s: the window falls back under 10 joins.
  let closed;
  for (let i = 0; i < 10 && !closed; i++) {
    const d = t.record(join(100 + i, T0 + 10_000 + (i + 1) * 20_000));
    if (d.action !== 'update') closed = d.closed;
  }
  assert.equal(closed, wave);
  assert.ok(wave!.closedAt);
  assert.ok(wave!.joins.length < 15, 'background joiners are not added to the wave');
});

test('a wave is capped in length; a raid still going starts a new wave', () => {
  const t = tracker();
  let at = T0;
  const alerts: string[] = [];
  let n = 0;
  while (at < T0 + MAX_WAVE_MS + 60_000) {
    const d = t.record(join(n++, (at += 2000)));
    if (d.action === 'alert') alerts.push(d.wave.id);
  }
  assert.equal(alerts.length, 2);
  const first = t.getWave(alerts[0])!;
  assert.ok(first.closedAt);
  assert.ok(first.lastJoinAt - first.startedAt < MAX_WAVE_MS);
  // The new wave starts from the joins in the current window only.
  assert.ok(t.getWave(alerts[1])!.startedAt >= first.lastJoinAt - thresholds.windowMs);
});

test('rejoins do not inflate the count', () => {
  const t = tracker();
  for (let i = 0; i < 20; i++) assert.equal(t.record(join(1, T0 + i)).action, 'none');
});

test('wave membership is capped', () => {
  const t = tracker();
  let wave;
  for (let i = 0; i < MAX_WAVE_MEMBERS + 20; i++) {
    const d = t.record(join(i, T0 + i));
    if (d.action === 'alert') wave = d.wave;
  }
  assert.equal(wave!.joins.length, MAX_WAVE_MEMBERS);
  assert.equal(wave!.overflow, 20);
});

test('new-account gate is off unless configured, and alert-only by default', () => {
  assert.equal(accountAgeGate(DAY, null, 'kick'), 'ok');
  assert.equal(accountAgeGate(DAY, 3 * DAY, 'alert'), 'flag');
  assert.equal(accountAgeGate(DAY, 3 * DAY, 'kick'), 'kick');
  assert.equal(accountAgeGate(4 * DAY, 3 * DAY, 'kick'), 'ok');
});

test('alert embed fits limits for a huge wave and buttons reflect state', () => {
  const t = tracker();
  let wave;
  for (let i = 0; i < MAX_WAVE_MEMBERS + 5; i++) {
    const d = t.record(join(i, T0 + i, i % 2 ? DAY : 400 * DAY));
    if (d.action === 'alert') wave = d.wave;
  }
  wave!.actions.push('Verification raised to High (was Low) by <@1>');
  const embed = buildRaidAlertEmbed(wave!, thresholds, T0 + 10_000);
  assert.deepEqual(embedLimitProblems(embed), []);
  assert.match(embed.description!, /…and \d+ more/);
  assert.ok(embed.fields!.some((f) => f.name === 'Actions'));

  const ids = (raised: boolean) =>
    buildRaidAlertButtons(wave!, { raised }).components.map((b: ButtonBuilder) => {
      const data = b.toJSON() as APIButtonComponentWithCustomId;
      return [data.custom_id.split(':')[1], !!data.disabled];
    });
  assert.deepEqual(ids(false), [
    ['raise', false],
    ['restore', true],
    ['kick', false],
    ['dismiss', false],
  ]);
  assert.deepEqual(ids(true).slice(0, 2), [
    ['raise', true],
    ['restore', false],
  ]);
  wave!.dismissed = true;
  // Restore stays usable after a dismiss so a raised level can be undone.
  assert.deepEqual(ids(true), [
    ['raise', true],
    ['restore', false],
    ['kick', true],
    ['dismiss', true],
  ]);
});
