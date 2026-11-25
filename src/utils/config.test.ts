import { test } from 'node:test';
import assert from 'node:assert/strict';
import { nonNegInt } from './config';

test('nonNegInt treats blank (docker-compose unset) as unset, but keeps an explicit 0', () => {
  assert.equal(nonNegInt(undefined, 3), 3);
  assert.equal(nonNegInt('', 3), 3);
  assert.equal(nonNegInt('  ', 3), 3);
  assert.equal(nonNegInt('0', 3), 0);
  assert.equal(nonNegInt('5', 3), 5);
  assert.equal(nonNegInt('-1', 3), 3);
  assert.equal(nonNegInt('abc', 3), 3);
});
