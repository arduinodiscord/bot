/**
 * Settings CLI: `npm run settings -- <command>` (see USAGE in
 * ./settingsCommands.ts). Needs DATABASE_URL (from the environment or .env)
 * for anything but reading defaults; never needs BOT_TOKEN and never starts
 * the bot. In Docker: `docker compose exec bot npm run settings -- list`.
 */
import { readFile, writeFile } from 'node:fs/promises';
import { userInfo } from 'node:os';
import { parse as parseDotenv } from 'dotenv';
import { Client } from 'pg';
import { DATABASE_URL } from '../utils/env';
import { MemorySettingsRepo, PgSettingsRepo } from '../utils/settings/repo';
import { parseArgs, runCommand, type CliIO } from './settingsCommands';

const READ_ONLY = new Set(['list', 'get', 'describe', 'help', undefined]);

async function readInput(path: string): Promise<string> {
  if (path !== '-') return readFile(path, 'utf8');
  const chunks: Buffer[] = [];
  for await (const chunk of process.stdin) chunks.push(chunk as Buffer);
  return Buffer.concat(chunks).toString('utf8');
}

function actor(by: string | true | undefined): string {
  if (typeof by === 'string' && by.trim()) return `cli:${by.trim()}`;
  try {
    return `cli:${userInfo().username}`;
  } catch {
    return 'cli:unknown';
  }
}

async function main(argv: string[]): Promise<number> {
  const io: CliIO = {
    out: (line) => console.log(line),
    err: (line) => console.error(line),
    readFile: readInput,
    writeFile: (path, content) => writeFile(path, content, 'utf8'),
    parseEnv: (content) => parseDotenv(content),
  };
  const { positional, options } = parseArgs(argv);
  const changedBy = actor(options.get('by'));

  if (!DATABASE_URL) {
    if (!READ_ONLY.has(positional[0]) && !options.has('help')) {
      io.err('error: DATABASE_URL is not set (in the environment or .env); settings live in the database.');
      return 2;
    }
    io.err('note: DATABASE_URL is not set; showing built-in defaults.');
    return runCommand({ repo: new MemorySettingsRepo(), io, changedBy, writable: false }, argv);
  }

  const client = new Client({ connectionString: DATABASE_URL });
  try {
    await client.connect();
  } catch (error) {
    io.err(`error: could not connect to the database: ${(error as Error).message}`);
    return 2;
  }
  try {
    return await runCommand({ repo: new PgSettingsRepo(client), io, changedBy, writable: true }, argv);
  } catch (error) {
    const message = (error as Error).message;
    io.err(`error: ${message}`);
    if (/relation "Setting(Change)?" does not exist|type "SettingChangeSource" does not exist/.test(message))
      io.err('hint: apply the migrations first: npx prisma migrate deploy');
    return 1;
  } finally {
    await client.end().catch(() => undefined);
  }
}

main(process.argv.slice(2)).then(
  (code) => {
    process.exitCode = code;
  },
  (error) => {
    console.error(error);
    process.exitCode = 1;
  }
);
