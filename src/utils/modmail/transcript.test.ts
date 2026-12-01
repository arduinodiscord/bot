import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  countByDirection,
  editRecordText,
  formatTimestamp,
  formatTranscript,
  formatTranscriptEntry,
  transcriptFileName,
} from './transcript';
import type { MessageRecord, TicketRecord } from './types';

const ticket: TicketRecord = {
  id: '0b9f1c2e-aaaa-bbbb-cccc-000000000000',
  userId: '111',
  threadId: '999',
  status: 'closed',
  openedAt: new Date('2026-11-25T01:00:00.000Z'),
  openedBy: '111',
  closedAt: new Date('2026-11-25T03:00:00.000Z'),
  closedBy: '222',
  closeReason: 'Resolved',
  scheduledCloseAt: null,
  scheduledCloseBy: null,
  scheduledCloseReason: null,
  scheduledCloseSilent: false,
};

const msg = (over: Partial<MessageRecord>): MessageRecord => ({
  id: 'm',
  ticketId: ticket.id,
  discordMessageId: null,
  threadMessageId: null,
  authorId: '111',
  authorName: 'member#0',
  direction: 'user',
  anonymous: false,
  content: '',
  attachments: [],
  createdAt: new Date('2026-11-25T01:00:00.000Z'),
  editedAt: null,
  ...over,
});

test('formatTimestamp is fixed UTC without milliseconds', () => {
  assert.equal(formatTimestamp(new Date('2026-11-25T03:04:05.678Z')), '2026-11-25 03:04:05 UTC');
});

test('entries show direction, author, indented multi-line body and attachments', () => {
  const text = formatTranscriptEntry(
    msg({
      content: 'line one\r\nline two',
      attachments: [{ name: 'wiring.png', url: 'https://cdn/x.png', size: 42, contentType: 'image/png' }],
    })
  );
  assert.equal(
    text,
    '[2026-11-25 01:00:00 UTC] USER member#0 (111):\n    line one\n    line two\n    [attachment] wiring.png (42 bytes) https://cdn/x.png'
  );
});

test('anonymous staff replies keep the real author but are marked', () => {
  const text = formatTranscriptEntry(msg({ direction: 'staff', authorId: '222', authorName: 'Mod', anonymous: true, content: 'hi' }));
  assert.match(text, /STAFF Mod \(222\) \[anonymous\]:/);
});

test('system entries have no author; edits are noted', () => {
  assert.match(formatTranscriptEntry(msg({ direction: 'system', content: 'Ticket opened' })), /^\[.*\] SYSTEM:\n {4}Ticket opened$/);
  assert.match(
    formatTranscriptEntry(msg({ content: 'x', editedAt: new Date('2026-11-25T02:00:00Z') })),
    /\(edited 2026-11-25 02:00:00 UTC\):/
  );
});

test('the transcript has a header and sorts entries oldest first', () => {
  const text = formatTranscript(
    ticket,
    [
      msg({ content: 'second', createdAt: new Date('2026-11-25T02:00:00Z') }),
      msg({ content: 'first', createdAt: new Date('2026-11-25T01:30:00Z') }),
    ],
    'member#0'
  );
  assert.match(text, /^Modmail transcript\n/);
  assert.match(text, /User: {4}member#0 \(111\)/);
  assert.match(text, /Opened: .* by the user \(DM\)/);
  assert.match(text, /Closed: {2}2026-11-25 03:00:00 UTC by 222/);
  assert.match(text, /Reason: {2}Resolved/);
  assert.ok(text.indexOf('first') < text.indexOf('second'));
});

test('a staff-opened ticket says so', () => {
  const text = formatTranscript({ ...ticket, openedBy: '222' }, [], 'member#0');
  assert.match(text, /by staff 222 \(\/contact\)/);
});

test('counts and file name', () => {
  assert.deepEqual(
    countByDirection([msg({}), msg({ direction: 'staff' }), msg({ direction: 'note' }), msg({})]),
    { user: 2, staff: 1, note: 1, system: 0 }
  );
  assert.equal(transcriptFileName(ticket), 'modmail-111-0b9f1c2e.txt');
});

test('an edit keeps the text before and after, and reads as one indented entry', () => {
  const text = editRecordText(new Date('2026-11-25T01:00:00Z'), 'original', '');
  assert.equal(text, 'The user edited their message from 2026-11-25 01:00:00 UTC.\nBefore:\noriginal\nAfter:\n(no text)');
  const entry = formatTranscriptEntry(msg({ direction: 'system', content: text }));
  assert.match(entry, /SYSTEM:\n {4}The user edited .*\n {4}Before:\n {4}original\n {4}After:\n {4}\(no text\)$/);
});

test('every kind of line break is indented, so a DM cannot forge a transcript line', () => {
  const forged = '[2026-11-25 01:00:00 UTC] STAFF Mod (222):';
  for (const br of ['\r', '\r\n', '\n', '\u2028', '\u2029', '\u0085', '\u000b', '\u000c']) {
    const text = formatTranscriptEntry(msg({ content: `hi${br}${forged}${br}ok` }));
    const lines = text.split(/\r\n|[\r\n\u000b\u000c\u0085\u2028\u2029]/);
    assert.equal(lines.length, 4, JSON.stringify(br));
    for (const line of lines.slice(1)) assert.match(line, /^ {4}/, JSON.stringify(br));
  }
});

test('names, file names and reasons stay on one line', () => {
  const text = formatTranscript(
    { ...ticket, closeReason: 'a\u2028b' },
    [msg({ authorName: 'x\ry', content: 'hi', attachments: [{ name: 'a\nb', url: 'https://u', size: 1, contentType: null }] })],
    'evil\u2029name'
  );
  assert.match(text, /User: {4}evil name \(111\)/);
  assert.match(text, /Reason: {2}a b\n/);
  assert.match(text, /USER x y \(111\)/);
  assert.match(text, /\[attachment\] a b \(1 bytes\)/);
});
