import { test } from 'node:test';
import assert from 'node:assert/strict';
import { describeDropped, planUpload, uploadLimitBytes, withUploadedUrls } from './attachments';
import type { StoredAttachment } from './types';

const MiB = 1024 * 1024;
const file = (name: string, size: number): StoredAttachment => ({ name, url: `https://dm/${name}`, size, contentType: null });

test('upload limit follows the boost tier; DMs and low tiers get 8 MiB', () => {
  assert.equal(uploadLimitBytes(null), 8 * MiB);
  assert.equal(uploadLimitBytes(0), 8 * MiB);
  assert.equal(uploadLimitBytes(1), 8 * MiB);
  assert.equal(uploadLimitBytes(2), 50 * MiB);
  assert.equal(uploadLimitBytes(3), 100 * MiB);
});

test('planUpload drops files that are too large or past the file cap, and says why', () => {
  const files = [file('a', 1), file('big', 9 * MiB), file('b', 2), file('c', 3)];
  const { upload, dropped } = planUpload(files, 8 * MiB, 2);
  assert.deepEqual(upload.map((f) => f.name), ['a', 'b']);
  assert.deepEqual(dropped, [
    { name: 'big', reason: 'too large' },
    { name: 'c', reason: 'too many files' },
  ]);
  assert.equal(describeDropped(dropped), 'big (too large), c (too many files)');
});

test('re-uploaded files take the URL of their copy; the rest keep their link', () => {
  const files = [file('a', 1), file('big', 9 * MiB), file('b', 2)];
  const { upload } = planUpload(files, 8 * MiB);
  const stored = withUploadedUrls(files, upload, [{ url: 'https://thread/a' }, { url: 'https://thread/b' }]);
  assert.deepEqual(stored.map((f) => f.url), ['https://thread/a', 'https://dm/big', 'https://thread/b']);
  // A mismatch (Discord dropped one) keeps the originals rather than mislabel.
  assert.deepEqual(withUploadedUrls(files, upload, [{ url: 'x' }]).map((f) => f.url), files.map((f) => f.url));
});
