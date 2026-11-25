import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  MAX_CLOSE_DELAY_MS,
  cancelScheduledClose,
  closeIsDue,
  closeTicketState,
  parseCloseRequest,
  scheduleClose,
  userMessageCancelsClose,
} from './state';

const H = 60 * 60 * 1000;
const open = { status: 'open' as const, scheduledCloseAt: null };
const closed = { status: 'closed' as const, scheduledCloseAt: null };

test('parseCloseRequest: empty/now closes immediately, words cancel, durations schedule', () => {
  assert.deepEqual(parseCloseRequest(null), { kind: 'now' });
  assert.deepEqual(parseCloseRequest(''), { kind: 'now' });
  assert.deepEqual(parseCloseRequest(' now '), { kind: 'now' });
  assert.deepEqual(parseCloseRequest('cancel'), { kind: 'cancel' });
  assert.deepEqual(parseCloseRequest('OFF'), { kind: 'cancel' });
  assert.deepEqual(parseCloseRequest('2h'), { kind: 'schedule', delayMs: 2 * H });
  assert.deepEqual(parseCloseRequest('1h30m'), { kind: 'schedule', delayMs: 1.5 * H });
});

test('parseCloseRequest rejects junk and over-long delays', () => {
  assert.equal(parseCloseRequest('soon').kind, 'error');
  assert.equal(parseCloseRequest('10').kind, 'error');
  assert.equal(parseCloseRequest('31d').kind, 'error');
  assert.equal(parseCloseRequest('30d').kind, 'schedule');
  assert.ok(30 * 24 * H <= MAX_CLOSE_DELAY_MS);
});

test('open -> scheduled close -> due -> closed', () => {
  const now = 1_000_000;
  const scheduled = scheduleClose(open, now, 2 * H);
  assert.ok(scheduled.ok);
  const ticket = { status: 'open' as const, scheduledCloseAt: scheduled.value };
  assert.equal(scheduled.value.getTime(), now + 2 * H);
  assert.equal(closeIsDue(ticket, now + H), false);
  assert.equal(closeIsDue(ticket, now + 2 * H), true);
  assert.deepEqual(closeTicketState(ticket), { ok: true, value: 'closed' });
});

test('a user message cancels a scheduled close; nothing to cancel otherwise', () => {
  const ticket = { status: 'open' as const, scheduledCloseAt: new Date(5) };
  assert.equal(userMessageCancelsClose(ticket), true);
  assert.equal(userMessageCancelsClose(open), false);
  assert.equal(userMessageCancelsClose({ status: 'closed', scheduledCloseAt: new Date(5) }), false);
});

test('staff cancel: only when a close is scheduled on an open ticket', () => {
  assert.deepEqual(cancelScheduledClose({ status: 'open', scheduledCloseAt: new Date(5) }), { ok: true, value: null });
  assert.equal(cancelScheduledClose(open).ok, false);
  assert.equal(cancelScheduledClose(closed).ok, false);
});

test('closed tickets cannot be scheduled, closed again, or come due', () => {
  assert.equal(scheduleClose(closed, 0, H).ok, false);
  assert.equal(closeTicketState(closed).ok, false);
  assert.equal(closeIsDue({ status: 'closed', scheduledCloseAt: new Date(0) }, 10), false);
  assert.equal(closeIsDue(open, 10), false);
  assert.equal(scheduleClose(open, 0, 0).ok, false);
});
