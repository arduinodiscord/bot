import { test } from 'node:test';
import assert from 'node:assert/strict';
import { config } from './config';
import { isHomeGuild } from './homeGuild';

test('only core.serverId counts as the home guild', () => {
  assert.equal(isHomeGuild(config.serverId), true);
  assert.equal(isHomeGuild('1'), false);
  assert.equal(isHomeGuild(null), false);
  assert.equal(isHomeGuild(undefined), false);
});
