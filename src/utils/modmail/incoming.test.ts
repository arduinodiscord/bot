import { test } from 'node:test';
import assert from 'node:assert/strict';
import { FORWARDED_LABEL, toIncoming, type DmLike } from './incoming';

const file = (name: string) => ({ name, url: `https://cdn/${name}`, size: 10, contentType: 'image/png' });

const dm = (over: Partial<DmLike>): DmLike => ({
  id: '1',
  createdAt: new Date(0),
  content: '',
  attachments: [],
  stickers: [],
  ...over,
});

test('a plain DM keeps its text, files and stickers', () => {
  const incoming = toIncoming(dm({ content: 'hello', attachments: [file('a.png')], stickers: [{ name: 'wave' }] }));
  assert.equal(incoming.content, 'hello');
  assert.deepEqual(incoming.attachments, [{ name: 'a.png', url: 'https://cdn/a.png', size: 10, contentType: 'image/png' }]);
  assert.deepEqual(incoming.stickers, ['wave']);
  assert.equal(incoming.createdAt.getTime(), 0);
});

test('a forwarded DM is relayed with its text and files, labelled', () => {
  const incoming = toIncoming(
    dm({
      content: '',
      messageSnapshots: [
        { content: 'Claim your free NFT: scam.example', attachments: [file('scam.png')], stickers: [] },
      ],
    })
  );
  assert.equal(incoming.content, `${FORWARDED_LABEL}\nClaim your free NFT: scam.example`);
  assert.deepEqual(incoming.attachments.map((a) => a.name), ['scam.png']);
});

test('a forward with a comment keeps both, comment first; an image-only forward still says so', () => {
  const incoming = toIncoming(
    dm({
      content: 'this guy DMed me',
      attachments: [file('mine.png')],
      messageSnapshots: [{ content: null, attachments: [file('theirs.png')], stickers: [{ name: 's' }] }],
    })
  );
  assert.equal(incoming.content, `this guy DMed me\n\n${FORWARDED_LABEL}\n(no text)`);
  assert.deepEqual(incoming.attachments.map((a) => a.name), ['mine.png', 'theirs.png']);
  assert.deepEqual(incoming.stickers, ['s']);
});
