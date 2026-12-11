/**
 * End-to-end simulation of the image-spam automod: the real
 * MessageCreateListener.run (and SpamModerationHandler.run for moderator
 * buttons) driven with fake discord.js objects. Network is stubbed (pHash
 * fetches get real generated PNGs); OCR is off.
 */
import '../test/simEnv';
import { setSettingsForTests } from '../utils/settings/store';
import { test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { PermissionFlagsBits, type Message, type ButtonInteraction } from 'discord.js';
import { MessageCreateListener } from './messageCreate';
import { AutomodImageEditListener, imageChange } from './automodImageEdit';
import { withAlertPing } from '../utils/automod/alertPing';
import { embedImage, imageAttachments, imageCaption } from '../utils/automod/signature';
import { SpamModerationHandler } from '../interaction-handlers/spamModeration';
import { __resetTracker } from '../utils/automod/tracker';
import { __resetFlood } from '../utils/automod/flood';
import { __resetCrosspost } from '../utils/automod/crosspost';
import { __resetGlobalIndex } from '../utils/automod/globalIndex';
import { __resetBlocklist, addToBlocklist } from '../utils/automod/blocklist';
import { __resetIncidents, createIncident } from '../utils/automod/incidents';
import { __resetKeywords, listLearnedKeywords } from '../utils/automod/keywords';
import { perceptualHashes, __resetPhash } from '../utils/automod/phash';
import { AUTO_ACTION_FIELD } from '../utils/automod/console';
import { __resetRaidAlerts, __setRaidEditIntervalForTests, __flushRaidAlerts } from '../utils/automod/raidAlerts';
import { parseAutomodCustomId } from '../interaction-handlers/spamModeration';
import {
  resetWorld,
  world,
  addMember,
  addNewMember,
  makeImage,
  makeMessage,
  imageAlerts,
  alertText,
  field,
  tierOf,
  incidentIdOf,
  makeButtonInteraction,
  replyButtonIds,
  contentIdOf,
  type FakeMember,
  type PostOptions,
  type SimImage,
} from '../test/automodSim';

const listener = Object.create(MessageCreateListener.prototype) as MessageCreateListener;
const handler = Object.create(SpamModerationHandler.prototype) as SpamModerationHandler;

async function post(member: FakeMember, opts: PostOptions) {
  const message = makeMessage(member, opts);
  await listener.run(message as unknown as Message);
  return message;
}

async function click(action: string, incidentId: string, modId = 'mod-1') {
  const interaction = makeButtonInteraction(action, incidentId, modId);
  await handler.run(interaction as unknown as ButtonInteraction, parseAutomodCustomId(interaction.customId)!);
  return interaction;
}

/** Click the "Ban" on a confirm prompt. */
async function confirmPrompt(prompt: ReturnType<typeof makeButtonInteraction>, modId = 'mod-1') {
  const yes = replyButtonIds(prompt).find((id) => id.startsWith('automod:yes-'));
  assert.ok(yes, 'the button asks for confirmation first');
  const [, yesAction, id, ...extra] = yes!.split(':');
  const interaction = makeButtonInteraction(yesAction, id, modId, undefined, extra);
  await handler.run(interaction as unknown as ButtonInteraction, parseAutomodCustomId(interaction.customId)!);
  return interaction;
}

/** Click a destructive button, then the "Ban" on its confirm prompt. */
async function clickConfirmed(action: string, incidentId: string, modId = 'mod-1') {
  return confirmPrompt(await click(action, incidentId, modId), modId);
}

const deletedIds = () => world.deletes.map((d) => d.messageId).sort();
const timedOut = (id: string) => world.timeouts.filter((t) => t.userId === id && t.duration !== null);

let raidA: SimImage;
let raidB: SimImage;
let diagram: SimImage;
let screenshot: SimImage;

beforeEach(async () => {
  __resetPhash();
  __resetTracker();
  __resetFlood();
  __resetCrosspost();
  __resetGlobalIndex();
  __resetBlocklist();
  __resetIncidents();
  __resetKeywords();
  __resetRaidAlerts();
  __setRaidEditIntervalForTests(0);
  setSettingsForTests({ 'automod.learning.mode': 'auto' });
  resetWorld();
  raidA ??= await makeImage(11);
  raidB ??= await makeImage(12);
  diagram ??= await makeImage(21);
  screenshot ??= await makeImage(31);
});

const QUESTION = 'Why does my servo jitter when I power it from the 5V pin of my board?';

test('sanity: generated images carry perceptual hashes', async () => {
  const m = makeMessage(addMember('u'), { images: [raidA, raidB] });
  const hashes = await perceptualHashes(m as unknown as Message);
  assert.equal(hashes.length, 2);
  assert.notEqual(hashes[0], hashes[1]);
});

test('1: two established accounts post the identical 2-image message -> high: second is deleted + timed out, first is listed for mods', async () => {
  const a = addMember('alice');
  const b = addMember('bob');
  const m1 = await post(a, { images: [raidA, raidB], channelId: 'general' });
  const m2 = await post(b, { images: [raidA, raidB], channelId: 'projects' });

  // alice may be the victim of a repost, so her post is left for a moderator
  // (she is listed under Accounts and would be banned by Confirm scam).
  assert.deepEqual(deletedIds(), [m2.id]);
  assert.ok(!deletedIds().includes(m1.id));
  assert.equal(timedOut('bob').length, 1);
  assert.equal(timedOut('alice').length, 0);

  const last = imageAlerts().at(-1)!;
  assert.equal(tierOf(last), 'HIGH');
  assert.match(field(last, 'Signal')!, /Same image from 2 accounts/);
  const action = field(last, AUTO_ACTION_FIELD)!;
  assert.match(action, /✅ Deleted 1\/1 message$/m);
  assert.match(field(last, 'Accounts')!, /alice/);
  assert.match(action, /✅ Timed out/);
  assert.doesNotMatch(action, /FAILED/);
});

test('1b: three raid accounts post the pair concurrently -> every later raider is timed out, all copies deleted', async () => {
  const raiders = ['r-a', 'r-b', 'r-c'].map((id) => addNewMember(id));
  const messages = await Promise.all(
    raiders.map((r, i) => post(r, { images: [raidA, raidB], channelId: `ch-${i}` }))
  );
  assert.deepEqual(deletedIds(), messages.map((m) => m.id).sort());
  assert.equal(new Set(world.timeouts.map((t) => t.userId)).size, 2);
  assert.ok(imageAlerts().some((a) => tierOf(a) === 'HIGH'));
});

test('1c: re-encoded copies (different metadata, same pixels) still cluster via perceptual hash', async () => {
  const reA = { ...raidA, bytes: raidA.bytes + 137 };
  const reB = { ...raidB, bytes: raidB.bytes + 211 };
  const m1 = await post(addMember('p1'), { images: [raidA, raidB] });
  const m2 = await post(addMember('p2'), { images: [reA, reB] });
  assert.equal(tierOf(imageAlerts().at(-1)!), 'HIGH');
  assert.deepEqual(deletedIds(), [m2.id]);
  assert.ok(m1.id);
  assert.equal(timedOut('p2').length, 1);
});

test(
  '1d: concurrent raid of re-encoded copies -> every later raider is still caught',
  async () => {
    const raiders = ['q1', 'q2', 'q3'].map((id) => addNewMember(id));
    // Each copy re-encoded: distinct metadata signature, same pixels.
    const messages = await Promise.all(
      raiders.map((r, i) =>
        post(r, {
          images: [{ ...raidA, bytes: raidA.bytes + i + 1 }, { ...raidB, bytes: raidB.bytes + i + 1 }],
          channelId: `ch-${i}`,
        })
      )
    );
    assert.deepEqual(deletedIds(), messages.map((m) => m.id).sort());
    assert.equal(new Set(world.timeouts.map((t) => t.userId)).size, 2);
  }
);

test('2: identical image with text: 3 accounts -> medium; the 4th -> high, deleting only its own post', async () => {
  const [a, b, c, d] = ['u1', 'u2', 'u3', 'u4'].map((id) => addMember(id));
  await post(a, { images: [diagram], content: QUESTION, channelId: 'c1' });
  await post(b, { images: [diagram], content: 'Same problem here, any ideas how to fix this?', channelId: 'c2' });
  assert.equal(world.deletes.length, 0, 'two accounts sharing an image with text must not auto-act');
  assert.equal(world.timeouts.length, 0);
  assert.equal(tierOf(imageAlerts().at(-1)!), 'MEDIUM');

  await post(c, { images: [diagram], content: 'Has anyone seen this before? It keeps happening', channelId: 'c3' });
  assert.equal(tierOf(imageAlerts().at(-1)!), 'MEDIUM', 'three members sharing a popular image is not a raid');
  assert.equal(world.deletes.length, 0);

  const m4 = await post(d, { images: [diagram], content: 'Same here, my board does this too', channelId: 'c4' });
  const last = imageAlerts().at(-1)!;
  assert.equal(tierOf(last), 'HIGH');
  assert.match(field(last, 'Signal')!, /Same image from 4 accounts/);
  assert.equal(timedOut('u4').length, 1);
  // The others posted with text: their messages are never deleted for it.
  assert.deepEqual(deletedIds(), [m4.id]);
  assert.match(field(last, AUTO_ACTION_FIELD)!, /✅ Timed out/);
});

test('3: two regular members share an image with a text question -> medium, alert only', async () => {
  const a = addMember('r1');
  const b = addMember('r2');
  await post(a, { images: [diagram], content: QUESTION, channelId: 'help-1' });
  assert.equal(imageAlerts().length, 0, 'a lone image with a question has no signal');
  await post(b, { images: [diagram], content: 'I copied this wiring diagram and my LED stays off.', channelId: 'help-2' });

  const alerts = imageAlerts();
  assert.equal(alerts.length, 1);
  assert.equal(tierOf(alerts[0]), 'MEDIUM');
  assert.match(field(alerts[0], AUTO_ACTION_FIELD)!, /Nothing yet/, 'no auto-action on medium');
  assert.equal(world.deletes.length, 0);
  assert.equal(world.timeouts.length, 0);
  assert.equal(world.bans.length, 0);
});

test('4: new member cross-posts screenshot + text: 2-3 channels -> medium alert only; 4 channels -> high', async () => {
  const n = addNewMember('newbie');
  await post(n, { images: [screenshot], content: QUESTION, channelId: 'ch-a' });
  await post(n, { images: [screenshot], content: QUESTION, channelId: 'ch-b' });

  let last = imageAlerts().at(-1)!;
  assert.equal(tierOf(last), 'MEDIUM');
  assert.match(field(last, 'Signal')!, /several channels/i);
  assert.equal(world.deletes.length, 0, '2 channels must not delete');
  assert.equal(world.timeouts.length, 0, '2 channels must not time out');

  await post(n, { images: [screenshot], content: QUESTION, channelId: 'ch-c' });
  assert.equal(world.deletes.length, 0, '3 channels must not delete');
  assert.equal(world.timeouts.length, 0, '3 channels must not time out');

  await post(n, { images: [screenshot], content: QUESTION, channelId: 'ch-d' });
  last = imageAlerts().at(-1)!;
  assert.equal(tierOf(last), 'HIGH');
  assert.equal(world.deletes.length, 4);
  assert.equal(timedOut('newbie').length, 1);
  assert.match(field(last, AUTO_ACTION_FIELD)!, /✅ Deleted 4\/4/);
});

test('5: repeat spam is still enforced; it updates the open alert instead of posting new ones', async () => {
  const a = addMember('a5');
  const b = addMember('b5');
  await post(a, { images: [raidA, raidB] });
  await post(b, { images: [raidA, raidB] });
  const alertsAfterHigh = imageAlerts().length;
  assert.equal(tierOf(imageAlerts().at(-1)!), 'HIGH');
  assert.equal(timedOut('b5').length, 1);

  // Same user keeps going: still high each time.
  const m3 = await post(b, { images: [raidA, raidB] });
  const m4 = await post(b, { images: [raidA, raidB] });
  assert.equal(timedOut('b5').length, 3, 'each high message re-applies the timeout');
  assert.ok(deletedIds().includes(m3.id) && deletedIds().includes(m4.id), 'each repeat is deleted');
  assert.equal(imageAlerts().length, alertsAfterHigh, 'repeats update the open alert');
  assert.equal(field(imageAlerts().at(-1)!, 'Messages'), '4');

  // Escalation: the image is now a confirmed scam -> the alert turns critical.
  await addToBlocklist([contentIdOf(raidA)], [], 'mod', 'test', 'scam');
  const m5 = await post(b, { images: [raidA, raidB] });
  assert.equal(imageAlerts().length, alertsAfterHigh);
  assert.equal(tierOf(imageAlerts().at(-1)!), 'CRITICAL');
  assert.match(field(imageAlerts().at(-1)!, AUTO_ACTION_FIELD)!, /✅ Banned/);
  assert.ok(world.bans.some((x) => x.userId === 'b5'));
  assert.ok(deletedIds().includes(m5.id));
});

test('5b: a lower-tier alert for a different image from the same user is held back by the cooldown', async () => {
  await post(addMember('a5b'), { images: [raidA, raidB] });
  const b = addMember('b5b');
  await post(b, { images: [raidA, raidB] });
  const alerts = imageAlerts().length;
  await post(b, { images: [diagram, screenshot], channelId: 'elsewhere' });
  assert.equal(imageAlerts().length, alerts);
  assert.ok(world.logs.some((l) => l.level === 'info' && String(l.args[0]).includes('suppressed by cooldown')));
});

test('6: after "Confirm scam", a new account posting the same image is auto-banned (critical)', async () => {
  const a = addMember('a6');
  const b = addMember('b6');
  await post(a, { images: [raidA, raidB] });
  await post(b, { images: [raidA, raidB] });
  const incidentId = incidentIdOf(imageAlerts().at(-1)!);

  const i = await clickConfirmed('confirmscam', incidentId);
  assert.match(i.edits.at(-1)!, /Confirmed scam\. Banned 2\/2/);
  const bansBefore = world.bans.length;

  const raider = addNewMember('raider');
  const m = await post(raider, { images: [raidA, raidB], channelId: 'offtopic' });
  assert.equal(world.bans.length, bansBefore + 1);
  assert.equal(world.bans.at(-1)!.userId, 'raider');
  assert.ok(deletedIds().includes(m.id));
  const last = imageAlerts().at(-1)!;
  assert.equal(tierOf(last), 'CRITICAL');
  assert.match(alertText(last), /Known spam image/);
  assert.match(field(last, AUTO_ACTION_FIELD)!, /✅ Banned/);
});

test('7: staff posting the raid images -> nothing happens', async () => {
  const s1 = addMember('staff1', { staff: true });
  const s2 = addMember('staff2', { staff: true });
  await post(s1, { images: [raidA, raidB] });
  await post(s2, { images: [raidA, raidB] });
  assert.equal(world.alerts.length, 0);
  assert.equal(world.deletes.length, 0);
  assert.equal(world.timeouts.length, 0);
  assert.equal(world.bans.length, 0);

  // Staff posts were never recorded: a member posting it next is not clustered.
  await post(addMember('regular'), { images: [raidA, raidB] });
  assert.notEqual(tierOf(imageAlerts().at(-1)!), 'HIGH');
  assert.equal(world.timeouts.length, 0);
});

test('8: timeout fails (member not moderatable) -> alert reports "Timeout failed", no crash', async () => {
  const a = addMember('a8');
  const b = addMember('b8', { moderatable: false });
  await post(a, { images: [raidA, raidB] });
  await post(b, { images: [raidA, raidB] });
  assert.equal(world.timeouts.length, 0);
  const action = field(imageAlerts().at(-1)!, AUTO_ACTION_FIELD)!;
  assert.match(action, /❌ Timeout failed/);
  assert.match(action, /Some actions failed/);
});

test('9: mod-log send throws -> listener does not throw; error logged with the auto-action', async () => {
  const a = addMember('a9');
  const b = addMember('b9');
  world.failModLog = true;
  await post(a, { images: [raidA, raidB] });
  await assert.doesNotReject(post(b, { images: [raidA, raidB] }));
  assert.equal(timedOut('b9').length, 1, 'enforcement still happened');
  const err = world.logs.find(
    (l) => l.level === 'error' && String(l.args[0]).includes('posting alert to mod log failed') && String(l.args[0]).includes('for b9')
  );
  assert.ok(err, 'failure is logged');
  assert.match(String(err!.args[0]), /auto-action: .*"timedOut":true/);
});

test('10: "Not spam" on an auto-timed-out incident lifts the timeout and allowlists the image', async () => {
  const a = addMember('a10');
  const b = addMember('b10');
  await post(a, { images: [raidA, raidB] });
  await post(b, { images: [raidA, raidB] });
  assert.equal(timedOut('b10').length, 1);
  const incidentId = incidentIdOf(imageAlerts().at(-1)!);

  const i = await click('dismiss', incidentId);
  assert.ok(world.timeouts.some((t) => t.userId === 'b10' && t.duration === null), 'timeout(null) called');
  assert.match(i.edits.at(-1)!, /Lifted the automatic timeout/);

  const alerts = world.alerts.length;
  const deletes = world.deletes.length;
  const timeouts = world.timeouts.length;
  await post(addMember('c10'), { images: [raidA, raidB] });
  await post(addNewMember('d10'), { images: [raidA, raidB], channelId: 'other' });
  assert.equal(world.alerts.length, alerts, 'allowlisted image is skipped');
  assert.equal(world.deletes.length, deletes);
  assert.equal(world.timeouts.length, timeouts);
  assert.ok(world.logs.some((l) => String(l.args[0]).includes('marked "Not spam"; skipped')));
});

test('11: two moderators click the same button concurrently -> the action runs once', async () => {
  const a = addMember('a11');
  const b = addMember('b11');
  await post(a, { images: [raidA, raidB] });
  await post(b, { images: [raidA, raidB] });
  const incidentId = incidentIdOf(imageAlerts().at(-1)!);

  // Both open the confirm prompt, then both confirm at the same moment.
  const [p1, p2] = await Promise.all([click('ban', incidentId, 'mod-1'), click('ban', incidentId, 'mod-2')]);
  assert.equal(world.bans.length, 0, 'the first click only asks');
  const [i1, i2] = await Promise.all([confirmPrompt(p1, 'mod-1'), confirmPrompt(p2, 'mod-2')]);
  assert.equal(world.bans.filter((x) => x.userId === 'b11').length, 1);
  assert.equal(i1.edits.length + i2.edits.length, 1, 'one moderator gets the result');
  assert.match([...i1.updates, ...i2.updates].join('\n'), /already handled/, 'the other is told it was already actioned');
});

test('11b: Cancel on the confirm prompt does nothing', async () => {
  await post(addMember('a11b'), { images: [raidA, raidB] });
  await post(addMember('b11b'), { images: [raidA, raidB] });
  const incidentId = incidentIdOf(imageAlerts().at(-1)!);
  const prompt = await click('confirmscam', incidentId);
  assert.match(prompt.replies[0], /Ban 2 accounts, delete .* blocklist the image as a scam\?/);
  const cancel = replyButtonIds(prompt).find((id) => id.startsWith('automod:cancel:'))!;
  const i = makeButtonInteraction('cancel', cancel.split(':')[2]);
  await handler.run(i as unknown as ButtonInteraction, parseAutomodCustomId(i.customId)!);
  assert.match(i.updates[0], /Cancelled/);
  assert.equal(world.bans.length, 0);
  // The alert is still open: confirming later works.
  await clickConfirmed('confirmscam', incidentId);
  assert.equal(world.bans.length, 2);
});

test('12: learning mode: a single image-only 2-image post from an established account -> low learning alert, no action', async () => {
  await post(addMember('solo'), { images: [raidA, raidB] });
  const alerts = imageAlerts();
  assert.equal(alerts.length, 1);
  assert.equal(tierOf(alerts[0]), 'LOW');
  assert.ok(field(alerts[0], 'Learning mode'), 'alert explains it is a learning-mode hit');
  assert.match(field(alerts[0], AUTO_ACTION_FIELD)!, /Nothing yet/);
  assert.equal(world.deletes.length, 0);
  assert.equal(world.timeouts.length, 0);
  assert.equal(world.bans.length, 0);
});

// ------------------------------------------------------------- security review

test('S1: an image forged to match a confirmed scam image\'s metadata is NOT banned', async () => {
  // Confirm a real scam raid.
  await post(addMember('s1a'), { images: [raidA, raidB] });
  await post(addMember('s1b'), { images: [raidA, raidB] });
  await clickConfirmed('confirmscam', incidentIdOf(imageAlerts().at(-1)!));
  const bans = world.bans.length;

  // An innocent image padded to the scam file's exact type, size and dimensions.
  const forged: SimImage = { ...diagram, bytes: raidA.bytes, width: raidA.width, height: raidA.height };
  await post(addMember('innocent'), { images: [forged], content: QUESTION, channelId: 'help' });
  assert.equal(world.bans.length, bans, 'metadata is not identity: no auto-ban');
  assert.ok(!world.timeouts.some((t) => t.userId === 'innocent'));
});

test('S2: a scam image riding along with an allowlisted image is still checked', async () => {
  // A mod marks the diagram "Not spam".
  await post(addMember('s2a'), { images: [diagram, screenshot] });
  await post(addMember('s2b'), { images: [diagram, screenshot] });
  await click('dismiss', incidentIdOf(imageAlerts().at(-1)!));
  // A confirmed scam image posted together with the allowlisted diagram.
  await addToBlocklist([contentIdOf(raidA)], [], 'mod', 'test', 'scam');
  await post(addNewMember('s2c'), { images: [diagram, raidA], channelId: 'other' });
  assert.ok(world.bans.some((b) => b.userId === 's2c'), 'the scam image is not carried through');
});

test('S3: reposting a member\'s image does not delete their post or get them banned', async () => {
  const alice = addMember('alice');
  const mallory = addNewMember('mallory');
  const a = await post(alice, { images: [diagram], content: QUESTION, channelId: 'help' });
  // Mallory reposts it with @everyone: high for Mallory.
  await post(mallory, { images: [diagram], content: '@everyone look', channelId: 'general' });
  const last = imageAlerts().at(-1)!;
  assert.equal(tierOf(last), 'HIGH');
  assert.ok(!deletedIds().includes(a.id), "Alice's message is left alone");
  assert.ok(timedOut('mallory').length === 1 && timedOut('alice').length === 0);

  await clickConfirmed('confirmscam', incidentIdOf(last));
  assert.ok(world.bans.some((b) => b.userId === 'mallory'));
  assert.ok(!world.bans.some((b) => b.userId === 'alice'), 'a member who posted with text is not bulk-banned');
});

test('S4: a moderator without Ban Members cannot ban through the buttons', async () => {
  await post(addMember('s4a'), { images: [raidA, raidB] });
  await post(addMember('s4b'), { images: [raidA, raidB] });
  const id = incidentIdOf(imageAlerts().at(-1)!);
  const helper = makeButtonInteraction('confirmscam', id, 'helper', [PermissionFlagsBits.ManageMessages]);
  await handler.run(helper as unknown as ButtonInteraction, { action: 'confirmscam', incidentId: id });
  assert.equal(world.bans.length, 0);
  assert.match(helper.replies[0], /Only moderators/);
});

test('S4b: a helper (Manage Messages, no moderator role) posting raid images is still checked', async () => {
  // A hijacked helper account is part of the raid pattern.
  await post(addMember('h1', { helper: true }), { images: [raidA, raidB], channelId: 'c1' });
  await post(addMember('h2', { helper: true }), { images: [raidA, raidB], channelId: 'c2' });
  assert.equal(imageAlerts().length, 1);
});

test('S5: a tutorial link, or a URL in a diagram, is not scam evidence', async () => {
  await post(addMember('s5a'), { images: [diagram], content: 'Wiring from https://docs.arduino.cc/tutorials', channelId: 'help-1' });
  await post(addMember('s5b'), { images: [diagram], content: 'I followed https://docs.arduino.cc too', channelId: 'help-2' });
  assert.equal(tierOf(imageAlerts().at(-1)!), 'MEDIUM');
  assert.equal(world.deletes.length + world.timeouts.length, 0);
});

// ------------------------------------------------------------- rework review

test('R1: an established member reposting a known scam with a warning is flagged, not banned', async () => {
  await addToBlocklist([contentIdOf(raidA)], [], 'mod', 'test', 'scam');
  await post(addMember('veteran'), {
    images: [raidA],
    content: 'Got this in my DMs, is this a scam? Be careful everyone',
  });
  assert.equal(world.bans.length, 0);
  assert.equal(world.deletes.length, 0);
  assert.equal(tierOf(imageAlerts().at(-1)!), 'MEDIUM');
});

test('R2: "Not spam" removes a wrongly confirmed image from the blocklist', async () => {
  await addToBlocklist([contentIdOf(diagram)], [], 'mod', 'mistake', 'scam');
  await post(addNewMember('victim'), { images: [diagram] });
  assert.ok(world.bans.some((b) => b.userId === 'victim'));
  const i = await click('dismiss', incidentIdOf(imageAlerts().at(-1)!));
  assert.match(i.edits.at(-1)!, /Removed the image from the blocklist/);
  assert.match(i.edits.at(-1)!, /still banned/);

  const bans = world.bans.length;
  await post(addNewMember('next'), { images: [diagram] });
  assert.equal(world.bans.length, bans, 'the image no longer auto-bans');
});

test('R3: a 30-account raid deletes every raider message despite the per-incident cap', async () => {
  const msgs = [];
  for (let i = 0; i < 30; i++)
    msgs.push(await post(addNewMember(`big${i}`), { images: [raidA, raidB], channelId: `c${i}` }));
  // The first raider scores low (nothing to compare with yet); all others are high.
  const expected = msgs.slice(1).map((m) => m.id);
  for (const id of expected) assert.ok(deletedIds().includes(id), `message ${id} deleted`);
});

test('R4: a short caption does not hide a 3-account raid', async () => {
  const ids = ['cap1', 'cap2', 'cap3'].map((id) => addMember(id));
  for (const m of ids) await post(m, { images: [raidA, raidB], content: 'hi', channelId: `ch-${m.id}` });
  assert.equal(tierOf(imageAlerts().at(-1)!), 'HIGH');
  assert.equal(timedOut('cap3').length, 1);
});

test('R5: forwarded scam images are checked like posted ones', async () => {
  await addToBlocklist([contentIdOf(raidA)], [], 'mod', 'test', 'scam');
  const fwd = makeMessage(addNewMember('forwarder'), { channelId: 'general' }) as unknown as Record<string, unknown>;
  const inner = makeMessage(addMember('ghost'), { images: [raidA] }) as unknown as { attachments: unknown };
  fwd.messageSnapshots = new Map([['snap', { attachments: inner.attachments, content: '' }]]);
  await listener.run(fwd as unknown as Message);
  assert.ok(world.bans.some((b) => b.userId === 'forwarder'));
});

test('R6: a confirmed scam image hidden as the 5th attachment is still matched', async () => {
  await addToBlocklist([contentIdOf(raidA)], [], 'mod', 'test', 'scam');
  const fillers = await Promise.all([41, 42, 43, 44].map((seed) => makeImage(seed)));
  const m = await post(addNewMember('fifth'), { images: [...fillers, raidA], channelId: 'general' });
  assert.ok(world.bans.some((b) => b.userId === 'fifth'), 'the 5th image is fingerprinted and auto-bans');
  assert.ok(deletedIds().includes(m.id));
  assert.equal(tierOf(imageAlerts().at(-1)!), 'CRITICAL');
});

// ------------------------------------------------------------- alert console

/** Every button on an alert. */
const buttonsOf = (payload: (typeof world.alerts)[number]) =>
  (payload.components ?? []).flatMap((row) => {
    const r = row as { toJSON?: () => unknown };
    const json = (r.toJSON ? r.toJSON() : row) as { components: { custom_id: string; label: string }[] };
    return json.components;
  });

const floodAlerts = () => world.alerts.filter((a) => /flooding/.test(alertText(a)));

/** Names of an alert's embed fields, joined (for "Accounts (N)"). */
const fieldNames = (payload: (typeof world.alerts)[number]) =>
  JSON.stringify((JSON.parse(alertText(payload)) as { fields: { name: string }[] }).fields.map((f) => f.name));

test('T1: a flood alert has only text buttons and no image wording', async () => {
  const f = addMember('flooder');
  for (let i = 0; i < 5; i++) await post(f, { content: `spam ${i}`, channelId: 'general' });
  const alert = floodAlerts().at(-1)!;
  assert.ok(alert, 'flood alert posted');
  const actions = buttonsOf(alert).map((b) => b.custom_id.split(':')[1]);
  assert.deepEqual(actions, ['timeout', 'delete', 'ban', 'dismiss']);
  const text = alertText(alert) + JSON.stringify(buttonsOf(alert));
  assert.doesNotMatch(text, /scam|blocklist|image/i);
});

test('T2: forged or old image-only buttons on a text alert are refused', async () => {
  const f = addMember('flooder2');
  for (let i = 0; i < 5; i++) await post(f, { content: `spam ${i}`, channelId: 'general' });
  const id = buttonsOf(floodAlerts().at(-1)!)[0].custom_id.split(':')[2];
  for (const action of ['confirmscam', 'confirm']) {
    const i = await click(action, id);
    assert.match(i.replies[0], /only for image alerts/);
  }
  assert.equal(world.bans.length + world.timeouts.length, 0);
  // The alert is untouched and still works.
  const ban = await clickConfirmed('ban', id);
  assert.match(ban.edits.at(-1)!, /Banned the user/);
  assert.deepEqual(world.bans.map((b) => b.userId), ['flooder2']);
});

test('T3: alerts are short: no button essay, plain confidence, footer points at the guide', async () => {
  await post(addMember('t3a'), { images: [raidA, raidB] });
  await post(addMember('t3b'), { images: [raidA, raidB] });
  const alert = imageAlerts().at(-1)!;
  const text = alertText(alert);
  assert.doesNotMatch(text, /What the .*buttons do/);
  assert.match(field(alert, 'Confidence')!, /^HIGH \(\d+\/100\): very likely spam/);
  assert.match(text, /\/automod guide/);
  for (const b of buttonsOf(alert)) assert.ok(b.label.length <= 80);
});

test('G1: a 30-account raid is one alert that keeps updating; Scam bans up to 25 raiders', async () => {
  for (let i = 0; i < 30; i++) await post(addNewMember(`raid${i}`), { images: [raidA, raidB], channelId: `c${i}` });
  await __flushRaidAlerts();
  const alerts = imageAlerts();
  assert.equal(alerts.length, 1, 'one alert for the whole raid');
  assert.ok(world.alertEdits.length > 0, 'the alert was edited as raiders joined');
  const alert = alerts[0];
  assert.equal(tierOf(alert), 'HIGH');
  assert.match(fieldNames(alert), /Accounts \(30\)/);
  assert.match(field(alert, AUTO_ACTION_FIELD)!, /✅ Timed out 29 accounts/);
  assert.match(field(alert, 'Channels')!, /\+20 more/);

  // The buttons still carry the first incident's id and act on the merged raid.
  const id = incidentIdOf(alert);
  const prompt = await click('confirmscam', id);
  assert.match(prompt.replies[0], /Ban 25 accounts/);
  const done = await confirmPrompt(prompt);
  assert.match(done.edits.at(-1)!, /Banned 25\/25 accounts/);
  assert.equal(new Set(world.bans.map((b) => b.userId)).size, 25);
  assert.match(field(imageAlerts()[0], 'Resolution')!, /Confirmed scam/);

  // After a moderator acted, the next raider starts a new alert.
  await post(addNewMember('late'), { images: [raidA, raidB], channelId: 'late' });
  assert.equal(imageAlerts().length, 2);
});

test('G2: edits are rate limited and coalesced, and end up complete', async () => {
  __setRaidEditIntervalForTests(150);
  for (let i = 0; i < 6; i++) await post(addNewMember(`rl${i}`), { images: [raidA, raidB], channelId: `c${i}` });
  assert.equal(imageAlerts().length, 1);
  assert.ok(world.alertEdits.length <= 1, `at most one edit inside the interval (got ${world.alertEdits.length})`);
  await new Promise((r) => setTimeout(r, 250));
  await __flushRaidAlerts();
  assert.ok(world.alertEdits.length <= 2);
  assert.match(fieldNames(imageAlerts()[0]), /Accounts \(6\)/);
});

test('G3: members who posted the image with text are listed but never bulk-banned from a grouped alert', async () => {
  const [a, b, c, d] = ['g1', 'g2', 'g3', 'g4'].map((id) => addMember(id));
  await post(a, { images: [diagram], content: QUESTION, channelId: 'c1' });
  await post(b, { images: [diagram], content: 'Same problem here, any ideas how to fix this?', channelId: 'c2' });
  await post(c, { images: [diagram], content: 'Has anyone seen this before? It keeps happening', channelId: 'c3' });
  await post(d, { images: [diagram], content: 'Same here, my board does this too', channelId: 'c4' });
  assert.equal(imageAlerts().length, 1);
  await clickConfirmed('ban', incidentIdOf(imageAlerts()[0]));
  const banned = world.bans.map((x) => x.userId).sort();
  // g2 is the alert's own user and g4 was timed out by the bot (high); g3 only shared it.
  assert.deepEqual(banned, ['g2', 'g4']);
});

test('G3b: a member warning about a raid image keeps their message when mods clean up the raid', async () => {
  // Two raiders, then a member posts the image with a warning (medium: the
  // bot leaves their post alone; at 4+ accounts the bot itself would act).
  for (let i = 0; i < 2; i++) await post(addNewMember(`gr${i}`), { images: [raidA, raidB], channelId: `c${i}` });
  const warner = addMember('warner');
  const warning = await post(warner, {
    images: [raidA, raidB],
    content: 'Heads up everyone, this is a scam, do not click anything in it',
    channelId: 'c9',
  });
  assert.equal(imageAlerts().length, 1);
  assert.ok(!deletedIds().includes(warning.id), 'the bot itself must not delete the warning');
  await clickConfirmed('confirmscam', incidentIdOf(imageAlerts()[0]));
  assert.ok(!deletedIds().includes(warning.id), "the warning member's message must not be deleted");
  assert.ok(!world.bans.some((b) => b.userId === 'warner'));
});

test('G4: "Not spam" on a grouped alert lifts every automatic timeout', async () => {
  for (let i = 0; i < 4; i++) await post(addNewMember(`ns${i}`), { images: [raidA, raidB], channelId: `c${i}` });
  const i = await click('dismiss', incidentIdOf(imageAlerts()[0]));
  const lifted = world.timeouts.filter((t) => t.duration === null).map((t) => t.userId).sort();
  assert.deepEqual(lifted, ['ns1', 'ns2', 'ns3']);
  assert.match(i.edits.at(-1)!, /Lifted the automatic timeouts \(3\)/);
});

test('K1: "Not spam" on a wrongly confirmed scam image unlearns the words its confirmation taught', async () => {
  // An alert whose image text was read (OCR is off in the simulation).
  const incident = createIncident({
    userId: 'k1',
    guildId: world.guild.id,
    level: 'cluster',
    reason: 'test',
    messages: [],
    contentIds: [contentIdOf(diagram)],
    hashes: [],
    tier: 'high',
    ocrText: 'Claim your zzbonus reward withdraw instantly',
  });
  addMember('k1');
  const confirmed = await clickConfirmed('confirmscam', incident.id);
  assert.match(confirmed.edits.at(-1)!, /its text was added to the scam words/);
  assert.ok(listLearnedKeywords().some((k) => k.keyword === 'zzbonus'));

  // The image comes back, is auto-banned, and a moderator says it was a mistake.
  await post(addNewMember('k1b'), { images: [diagram] });
  const i = await click('dismiss', incidentIdOf(imageAlerts().at(-1)!));
  assert.match(i.edits.at(-1)!, /Removed \d+ scam words? learned from it/);
  assert.ok(!listLearnedKeywords().some((k) => k.keyword === 'zzbonus'));
});

test('G5: raiders posting at the same moment still share one alert', async () => {
  const raiders = Array.from({ length: 8 }, (_, i) => addNewMember(`sim${i}`));
  await Promise.all(raiders.map((r, i) => post(r, { images: [raidA, raidB], channelId: `c${i}` })));
  await __flushRaidAlerts();
  assert.equal(imageAlerts().length, 1);
  assert.match(fieldNames(imageAlerts()[0]), /Accounts \(8\)/);
});

// ------------------------------------------------------------- role hierarchy

test('H1: a moderator who does not outrank the alert user is refused, ephemerally, before anything happens', async () => {
  // The alert's own user has the same rank as mod-1.
  await post(addMember('h1a', { rolePosition: 10 }), { images: [raidA, raidB] });
  await post(addMember('h1b'), { images: [raidA, raidB] });
  const id = incidentIdOf(imageAlerts().at(-1)!);
  const timeoutsBefore = world.timeouts.length;
  for (const action of ['timeout', 'ban', 'confirm', 'confirmscam']) {
    const i = await click(action, id);
    assert.match(i.replies[0], /^Not done: .*equal to or above yours/, action);
    assert.equal(replyButtonIds(i).length, 0, `${action}: no confirm prompt`);
  }
  assert.equal(world.bans.length, 0);
  assert.equal(world.timeouts.length, timeoutsBefore);
  // The alert stays open for a senior moderator; Delete needs no rank.
  const del = await click('delete', id);
  assert.match(del.edits.at(-1)!, /Deleted/);
});

test('H2: Scam on a raid alert skips raid accounts the moderator does not outrank, and says so', async () => {
  await post(addNewMember('h2a'), { images: [raidA, raidB], channelId: 'c1' });
  await post(addNewMember('h2b', { rolePosition: 20 }), { images: [raidA, raidB], channelId: 'c2' });
  await post(addNewMember('h2c'), { images: [raidA, raidB], channelId: 'c3' });
  assert.equal(imageAlerts().length, 1);
  const done = await clickConfirmed('confirmscam', incidentIdOf(imageAlerts()[0]));
  assert.match(done.edits.at(-1)!, /Banned 2\/2 accounts.*Skipped 1 account/);
  assert.deepEqual(world.bans.map((b) => b.userId).sort(), ['h2a', 'h2c']);
});

test('H3: a user who already left the server can still be banned from an alert', async () => {
  await post(addMember('h3a'), { images: [raidA, raidB] });
  await post(addMember('h3b'), { images: [raidA, raidB] });
  const id = incidentIdOf(imageAlerts().at(-1)!);
  world.members.delete('h3b');
  world.members.delete('h3a');
  const done = await clickConfirmed('ban', id);
  assert.match(done.edits.at(-1)!, /Banned 2\/2 accounts/);
});

// ------------------------------------------------------- images added later

const editListener = Object.create(AutomodImageEditListener.prototype) as AutomodImageEditListener;

/** Post `content` with no images, then edit `images` into the same message. */
async function postThenEditIn(member: FakeMember, channelId: string, images: SimImage[], content = 'hi') {
  const before = { ...makeMessage(member, { channelId, content }), partial: false };
  await listener.run(before as unknown as Message);
  const withImages = makeMessage(member, { channelId, content, images });
  const after = { ...withImages, id: before.id, partial: false };
  await editListener.run(before as unknown as Message, after as unknown as Message);
  return after;
}

test('E1: text posted in 5 channels, then images edited in -> fan-out caught, flagged as added by an edit', async () => {
  const raider = addMember('e1');
  for (const channelId of ['c1', 'c2', 'c3', 'c4', 'c5']) await postThenEditIn(raider, channelId, [raidA, raidB]);
  const alerts = imageAlerts();
  assert.ok(alerts.length >= 1, 'the edited-in images raise an alert');
  const text = alertText(alerts.at(-1)!);
  assert.match(text, /images added by an edit/);
  assert.match(text, /Images added by editing the message/);
  assert.equal(tierOf(alerts.at(-1)!), 'HIGH');
  assert.ok(timedOut('e1').length >= 1, 'the raider is timed out');
});

test('E2: an edit that adds no images (text only, or the same images) is not checked again', async () => {
  const member = addMember('e2');
  const msg = makeMessage(member, { channelId: 'c1', content: 'hi', images: [diagram] });
  await listener.run(msg as unknown as Message);
  const alertsBefore = world.alerts.length;
  const logsBefore = world.logs.length;
  const edited = { ...msg, content: 'hi there', partial: false };
  await editListener.run({ ...msg, partial: false } as unknown as Message, edited as unknown as Message);
  assert.equal(world.alerts.length, alertsBefore);
  assert.ok(!world.logs.slice(logsBefore).some((l) => String(l.args[0]).includes('added images')));
});

test('E3: a message checked again after an edit is not counted twice toward a burst', async () => {
  const member = addMember('e3');
  // One message, edited three times to swap in new images: still one message.
  let msg = makeMessage(member, { channelId: 'c1', content: 'look', images: [diagram] });
  await listener.run(msg as unknown as Message);
  for (const img of [screenshot, raidA, raidB]) {
    const next = { ...makeMessage(member, { channelId: 'c1', content: 'look', images: [img] }), id: msg.id, partial: false };
    await editListener.run({ ...msg, partial: false } as unknown as Message, next as unknown as Message);
    msg = next;
  }
  assert.ok(!imageAlerts().some((a) => /image messages in/.test(alertText(a))), 'no burst from a single message');
});

test('imageChange: uploads added by an edit vs. a link Discord unfurled later', () => {
  const none = new Set<string>();
  assert.deepEqual(imageChange(none, new Set(['att-1']), false), { added: true, byEdit: true });
  assert.deepEqual(imageChange(none, new Set(['embed:https://x/a.png']), false), { added: true, byEdit: false });
  assert.deepEqual(imageChange(none, new Set(['embed:https://x/a.png']), true), { added: true, byEdit: true });
  assert.deepEqual(imageChange(new Set(['att-1']), new Set(['att-1']), true), { added: false, byEdit: false });
  assert.deepEqual(imageChange(new Set(['att-1', 'att-2']), new Set(['att-1']), false), { added: false, byEdit: false });
});

const fakeEmbed = (type: string, url: string, proxyURL: string | undefined) =>
  ({ data: { type }, url, thumbnail: { url, proxyURL, width: 100, height: 80 }, image: null }) as never;

test('embedImage: only unfurled image links, only through the media proxy', () => {
  const proxy = 'https://images-ext-1.discordapp.net/external/abc/https/x.test/scam.png';
  const ref = embedImage(fakeEmbed('image', 'https://x.test/scam.png', proxy));
  assert.ok(ref);
  assert.equal(ref.id, 'embed:https://x.test/scam.png');
  assert.equal(ref.url, proxy, 'never the origin URL');
  assert.equal(ref.name, 'scam.png');
  assert.equal(embedImage(fakeEmbed('article', 'https://x.test/', proxy)), null);
  assert.equal(embedImage(fakeEmbed('image', 'https://x.test/a.png', undefined)), null);
});

test('imageCaption: a bare image link reads as an image with no caption', () => {
  const url = 'https://x.test/scam.png';
  const message = {
    content: ` ${url} `,
    attachments: new Map(),
    embeds: [fakeEmbed('image', url, 'https://images-ext-1.discordapp.net/external/x')],
  } as unknown as Message;
  assert.equal(imageAttachments(message).length, 1);
  assert.equal(imageCaption(message), '');
});

test('alerts ping @here (and can be turned off)', async () => {
  await post(addMember('p1'), { images: [raidA, raidB] });
  await post(addMember('p2'), { images: [raidA, raidB] });
  assert.equal(imageAlerts().at(-1)!.content, '@here');
  assert.deepEqual(withAlertPing({ allowedMentions: { parse: [] } }), {
    content: '@here',
    allowedMentions: { parse: ['everyone'] },
  });

  setSettingsForTests({ 'automod.learning.mode': 'auto', 'logs.modAlertPing': false });
  resetWorld();
  __resetRaidAlerts();
  __resetGlobalIndex();
  __resetTracker();
  await post(addMember('p3'), { images: [raidA, raidB] });
  await post(addMember('p4'), { images: [raidA, raidB] });
  assert.equal(imageAlerts().at(-1)!.content, undefined);
  assert.deepEqual(withAlertPing({ allowedMentions: { parse: [] } }), { allowedMentions: { parse: [] } });
});
