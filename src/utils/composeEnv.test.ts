import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';

/**
 * docker-compose.yml passes environment variables to the bot one by one (no
 * env_file), so a variable the code reads but compose doesn't list is silently
 * unset in production and its feature stays off. Every variable read in src/
 * must appear in the bot service's environment block.
 */

// Run from the repo root (npm test).
const ROOT = process.cwd();

/** Names built at runtime (`AUTOMOD_${key}_...`) that a regex over the source can't see. */
const DYNAMIC = ['SPAM', 'SOFTBLOCK', 'WORDS', 'MENTIONS', 'CAPS', 'EMOJI', 'NEWLINES'].flatMap(
  (key) => [`AUTOMOD_${key}_ENABLED`, `AUTOMOD_${key}_ACTIONS`]
);

/** Read at build time or by tooling, never by the running bot. */
const NOT_RUNTIME = new Set(['NODE_ENV', 'GIT_SHA', 'BUILD_DATE']);

function sourceFiles(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) return sourceFiles(path);
    return path.endsWith('.ts') && !path.endsWith('.test.ts') ? [path] : [];
  });
}

test('every env var the bot reads is passed through by docker-compose', () => {
  const read = new Set(DYNAMIC);
  for (const file of sourceFiles(join(ROOT, 'src')))
    for (const m of readFileSync(file, 'utf8').matchAll(/process\.env\.([A-Z][A-Z0-9_]*)/g))
      read.add(m[1]);
  const compose = readFileSync(join(ROOT, 'docker-compose.yml'), 'utf8');
  const missing = [...read]
    .filter((name) => !NOT_RUNTIME.has(name))
    .filter((name) => !new RegExp(`^\\s+${name}:`, 'm').test(compose))
    .sort();
  assert.deepEqual(missing, [], `add these to docker-compose.yml: ${missing.join(', ')}`);
});
