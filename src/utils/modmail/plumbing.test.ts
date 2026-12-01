import { test } from 'node:test';
import assert from 'node:assert/strict';
import { ModmailHooks } from './hooks';
import { KeyedLock } from './keyedLock';
import { MAX_PENDING_MESSAGES, PendingOpens } from './pending';
import { isUniqueViolation, parseAttachments } from './store';
import type { IncomingUserMessage, TicketRecord } from './types';

test('isUniqueViolation recognises Prisma P2002 only', () => {
  assert.equal(isUniqueViolation(Object.assign(new Error('x'), { code: 'P2002' })), true);
  assert.equal(isUniqueViolation(Object.assign(new Error('x'), { code: 'P2025' })), false);
  assert.equal(isUniqueViolation(null), false);
  assert.equal(isUniqueViolation('P2002'), false);
});

const ticket = { id: 't1' } as TicketRecord;

test('hooks: subscribers get events, unsubscribe works, a failing hook is isolated', async () => {
  const errors: string[] = [];
  const hooks = new ModmailHooks((event) => errors.push(event));
  const seen: string[] = [];
  const off = hooks.onTicketOpened(({ ticket: t, origin }) => void seen.push(`${t.id}:${origin}`));
  hooks.onTicketOpened(() => {
    throw new Error('boom');
  });
  hooks.onTicketClosed(async ({ scheduled }) => void seen.push(`closed:${scheduled}`));

  await hooks.emit('ticketOpened', { ticket, origin: 'user' });
  await hooks.emit('ticketClosed', { ticket, scheduled: true });
  off();
  await hooks.emit('ticketOpened', { ticket, origin: 'staff' });

  assert.deepEqual(seen, ['t1:user', 'closed:true']);
  assert.deepEqual(errors, ['ticketOpened', 'ticketOpened']);
});

test('keyed lock runs same-key tasks in order and other keys independently', async () => {
  const lock = new KeyedLock();
  const order: string[] = [];
  const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));
  await Promise.all([
    lock.run('a', async () => {
      await wait(20);
      order.push('a1');
    }),
    lock.run('a', async () => void order.push('a2')),
    lock.run('b', async () => void order.push('b1')),
  ]);
  assert.deepEqual(order, ['b1', 'a1', 'a2']);
  await wait(0);
  assert.equal(lock.size, 0);
});

test('keyed lock: a failed task does not block the next one', async () => {
  const lock = new KeyedLock();
  await assert.rejects(lock.run('a', async () => Promise.reject(new Error('x'))));
  assert.equal(await lock.run('a', async () => 42), 42);
});

const dm = (id: string): IncomingUserMessage => ({ id, content: id, attachments: [], createdAt: new Date(0) });

test('pending prompts hold DMs up to a cap and expire', () => {
  const pending = new PendingOpens();
  const entry = pending.start('u', dm('1'), 1000, 0);
  for (let i = 2; i <= MAX_PENDING_MESSAGES; i++) assert.equal(pending.add('u', dm(String(i)), 10), true);
  assert.equal(pending.add('u', dm('overflow'), 10), false);
  assert.equal(entry.messages.length, MAX_PENDING_MESSAGES);
  assert.equal(pending.get('u', 999), entry);
  assert.equal(pending.get('u', 1000), null);
  assert.equal(entry.settled, false);
});

test('taking a live prompt settles it; an expired one is dropped unsettled', () => {
  const pending = new PendingOpens();
  const live = pending.start('u', dm('1'), 1000, 0);
  assert.equal(pending.take('u', 500), live);
  assert.equal(live.settled, true);
  assert.equal(pending.take('u', 500), null);

  const stale = pending.start('v', dm('1'), 1000, 0);
  assert.equal(pending.take('v', 2000), null);
  assert.equal(stale.settled, false);
  assert.equal(pending.size, 0);
});

test('parseAttachments keeps well-formed entries and drops junk', () => {
  assert.deepEqual(parseAttachments(null), []);
  assert.deepEqual(parseAttachments([{ url: 'https://x', name: 'a.png', size: 3, contentType: 'image/png' }, { nope: 1 }, 'str']), [
    { url: 'https://x', name: 'a.png', size: 3, contentType: 'image/png' },
  ]);
  assert.deepEqual(parseAttachments([{ url: 'https://y' }]), [
    { url: 'https://y', name: 'file', size: 0, contentType: null },
  ]);
});
