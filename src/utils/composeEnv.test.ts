import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';

/**
 * Only secrets and build stamps come from the environment; every other knob
 * is a setting in the database (src/utils/settings/registry.ts). These tests
 * keep it that way: no source file may read another environment variable,
 * and docker-compose passes the bot exactly the runtime ones.
 */

// Run from the repo root (npm test).
const ROOT = process.cwd();

/** Environment variables code may read. Anything else belongs in the settings registry. */
const ALLOWED: Record<string, string> = {
  BOT_TOKEN: 'secret: Discord bot token',
  DATABASE_URL: 'secret: Postgres connection string (also where settings live)',
  GIT_SHA: 'build stamp, baked into the image',
  BUILD_DATE: 'build stamp, baked into the image',
  NODE_ENV: 'tooling',
};

/** Read by the running bot, so compose must pass them (build stamps are baked in as build args instead). */
const RUNTIME = ['BOT_TOKEN', 'DATABASE_URL'];

function files(dir: string, ext: RegExp): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) return files(path, ext);
    return ext.test(path) && !path.endsWith('.test.ts') ? [path] : [];
  });
}

/** Every env var name a source file reads: `process.env.X` and `const { X } = process.env`. */
function envReads(source: string): { names: string[]; dynamic: boolean } {
  const names = [...source.matchAll(/process\.env\.([A-Za-z_][A-Za-z0-9_]*)/g)].map((m) => m[1]);
  for (const m of source.matchAll(/\{([^}]*)\}\s*=\s*process\.env\b/g))
    names.push(...m[1].split(',').map((part) => part.split(/[:=]/)[0].trim()).filter(Boolean));
  return { names, dynamic: /process\.env\[/.test(source) };
}

const SOURCES = [
  ...files(join(ROOT, 'src'), /\.ts$/),
  ...files(join(ROOT, 'scripts'), /\.(m?js|ts)$/),
  join(ROOT, 'prisma.config.ts'),
];

test('source files read no environment variables besides secrets and build stamps', () => {
  const offenders: string[] = [];
  for (const file of SOURCES) {
    const { names, dynamic } = envReads(readFileSync(file, 'utf8'));
    for (const name of names)
      if (!(name in ALLOWED)) offenders.push(`${file.slice(ROOT.length + 1)}: ${name}`);
    if (dynamic) offenders.push(`${file.slice(ROOT.length + 1)}: process.env[...] (dynamic)`);
  }
  assert.deepEqual(
    offenders,
    [],
    'make these settings (src/utils/settings/registry.ts) instead of environment variables'
  );
});

/** The keys of the bot service's `environment:` block. */
function composeBotEnvironment(): string[] {
  const lines = readFileSync(join(ROOT, 'docker-compose.yml'), 'utf8').split('\n');
  const bot = lines.findIndex((l) => /^ {2}bot:\s*$/.test(l));
  assert.ok(bot >= 0, 'no bot service in docker-compose.yml');
  const env = lines.findIndex((l, i) => i > bot && /^ {4}environment:\s*$/.test(l));
  assert.ok(env >= 0, 'bot service has no environment block');
  const keys: string[] = [];
  for (const line of lines.slice(env + 1)) {
    if (line.trim() === '' || line.trim().startsWith('#')) continue;
    const m = /^ {6}([A-Z][A-Z0-9_]*):/.exec(line);
    if (!m) break;
    keys.push(m[1]);
  }
  return keys;
}

test('docker-compose passes the bot exactly its runtime environment variables', () => {
  assert.deepEqual(composeBotEnvironment().sort(), [...RUNTIME].sort());
});
