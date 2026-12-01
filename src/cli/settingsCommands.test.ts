import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parse } from 'dotenv';
import { MemorySettingsRepo } from '../utils/settings/repo';
import { runCommand, type CliContext } from './settingsCommands';

function setup(files: Record<string, string> = {}, writable = true) {
  const repo = new MemorySettingsRepo();
  const out: string[] = [];
  const err: string[] = [];
  const written: Record<string, string> = {};
  const ctx: CliContext = {
    repo,
    changedBy: 'cli:tester',
    writable,
    io: {
      out: (l) => out.push(l),
      err: (l) => err.push(l),
      readFile: async (path) => {
        if (!(path in files)) throw new Error(`ENOENT ${path}`);
        return files[path];
      },
      writeFile: async (path, content) => {
        written[path] = content;
      },
      parseEnv: (content) => parse(content),
    },
  };
  const run = (...argv: string[]) => runCommand(ctx, argv);
  return { repo, out, err, written, run };
}

test('set validates, stores, records history and notifies', async () => {
  const { repo, out, run } = setup();
  assert.equal(await run('set', 'automod.flood.threshold', '8'), 0);
  assert.deepEqual(out, ['automod.flood.threshold: 5 (default) -> 8']);
  assert.equal(repo.rows.get('automod.flood.threshold')?.value, 8);
  assert.equal(repo.rows.get('automod.flood.threshold')?.updatedBy, 'cli:tester');
  assert.deepEqual(repo.notifications, ['automod.flood.threshold']);
  assert.equal(repo.changes[0].source, 'cli');
});

test('set rejects bad values and unknown keys with a non-zero exit', async () => {
  const { repo, err, run } = setup();
  assert.equal(await run('set', 'automod.flood.threshold', 'lots'), 1);
  assert.equal(await run('set', 'automod.nope', '1'), 1);
  assert.equal(await run('set', 'automod.flood.threshold'), 1);
  assert.equal(repo.rows.size, 0);
  assert.equal(err.length, 3);
});

test('setting the default value, or unset, removes the row', async () => {
  const { repo, out, run } = setup();
  await run('set', 'automod.flood.threshold', '8');
  await run('set', 'automod.flood.threshold', '5');
  assert.equal(repo.rows.size, 0);
  await run('set', 'automod.flood.threshold', '8');
  assert.equal(await run('unset', 'automod.flood.threshold'), 0);
  assert.equal(repo.rows.size, 0);
  assert.equal(out.at(-1), 'automod.flood.threshold: 8 -> 5 (default)');
  assert.equal(repo.changes.length, 4);
  assert.equal(await run('unset', 'automod.flood.threshold'), 0);
  assert.equal(out.at(-1), 'No changes (already set).');
});

test('lists are comma-separated; restart-only settings warn', async () => {
  const { repo, err, run } = setup();
  await run('set', 'help.channelIds', '123456789012345678,223456789012345678');
  assert.deepEqual(repo.rows.get('help.channelIds')?.value, ['123456789012345678', '223456789012345678']);
  await run('set', 'core.serverId', '323456789012345678');
  assert.match(err.join('\n'), /core\.serverId.*restart/);
});

test('writes need a database', async () => {
  const { run, err } = setup({}, false);
  assert.equal(await run('set', 'automod.flood.threshold', '8'), 2);
  assert.match(err[0], /DATABASE_URL/);
});

test('list and get show values, defaults and descriptions', async () => {
  const { out, run } = setup();
  await run('set', 'automod.flood.threshold', '8');
  out.length = 0;
  assert.equal(await run('list', 'automod.flood'), 0);
  const text = out.join('\n');
  assert.match(text, /\* automod\.flood\.threshold\s+8/);
  assert.match(text, /  automod\.flood\.enabled\s+true/);
  assert.match(text, /1 of 5/);
  assert.equal(await run('list', 'nope'), 1);

  out.length = 0;
  assert.equal(await run('get', 'automod.flood.windowMs'), 0);
  assert.match(out[0], /automod\.flood\.windowMs = 15000 \(default\)/);
  assert.ok(out.some((l) => l.includes('AUTOMOD_FLOOD_WINDOW_MS')));
});

test('history lists newest first, filtered by key or group, with --limit', async () => {
  const { out, run } = setup();
  await run('set', 'automod.flood.threshold', '8');
  await run('set', 'automod.flood.threshold', '9');
  await run('set', 'help.autoNeedinfo', 'true');
  out.length = 0;
  await run('history', 'automod.flood');
  assert.equal(out.length, 2);
  assert.match(out[0], /automod\.flood\.threshold: 8 -> 9 {2}by cli:tester \(cli\)/);
  out.length = 0;
  await run('history', '--limit', '1');
  assert.equal(out.length, 1);
  assert.match(out[0], /help\.autoNeedinfo/);
  assert.equal(await run('history', '--limit', 'x'), 1);
});

test('export then import round-trips; import is all-or-nothing', async () => {
  const a = setup();
  await a.run('set', 'automod.flood.threshold', '8');
  await a.run('set', 'help.channelIds', '123456789012345678');
  await a.run('export', 'out.json');
  const exported = a.written['out.json'];
  assert.deepEqual(JSON.parse(exported), {
    'automod.flood.threshold': 8,
    'help.channelIds': ['123456789012345678'],
  });

  const b = setup({ 'in.json': exported, 'bad.json': JSON.stringify({ 'automod.flood.threshold': 3, 'nope.key': 1 }) });
  assert.equal(await b.run('import', 'bad.json'), 1);
  assert.equal(b.repo.rows.size, 0, 'nothing applied when any entry is invalid');
  assert.equal(await b.run('import', 'in.json'), 0);
  assert.deepEqual(await b.repo.load().then((rows) => rows.map((r) => [r.key, r.value])), [
    ['automod.flood.threshold', 8],
    ['help.channelIds', ['123456789012345678']],
  ]);
});

test('import-env: dry run plans without writing, then applies with source "import"', async () => {
  const env = [
    'BOT_TOKEN=secret',
    'SERVER_ID=420594746990526466',
    'MOD_LOG_CHANNEL_ID=123456789012345678',
    'AUTOMOD_FLOOD_THRESHOLD=',
    'HELP_STALE_NUDGE_HOURS=48',
    'AUTOMOD_SCORE_HIGH=lots',
  ].join('\n');
  const { repo, out, run } = setup({ '.env': env });
  assert.equal(await run('import-env', '--file', '.env', '--dry-run'), 0);
  assert.equal(repo.rows.size, 0);
  const text = out.join('\n');
  assert.match(text, /Would import 2 setting\(s\)/);
  assert.match(text, /logs\.modChannelId = 123456789012345678/);
  assert.match(text, /AUTOMOD_SCORE_HIGH \(automod\.score\.high\): invalid/);
  assert.match(text, /Stays in the environment.*BOT_TOKEN/);

  assert.equal(await run('import-env', '--file', '.env'), 0);
  assert.equal(repo.rows.size, 2);
  assert.ok(repo.changes.every((c) => c.source === 'import'));
  assert.deepEqual(repo.notifications, ['*']);

  out.length = 0;
  assert.equal(await run('import-env', '--file', '.env'), 0);
  assert.match(out.join('\n'), /Nothing to import/);
});

test('unknown command and help', async () => {
  const { run, out } = setup();
  assert.equal(await run('frobnicate'), 1);
  assert.equal(await run('help'), 0);
  assert.match(out.at(-1) ?? '', /Usage/);
  assert.equal(await run(), 1);
});

test('set refuses values out of bounds or that break a cross-setting rule', async () => {
  const { repo, err, run } = setup();
  assert.equal(await run('set', 'modmail.confirmSeconds', '99999999'), 1);
  assert.equal(await run('set', 'automod.score.medium', '70'), 1);
  assert.match(err.join('\n'), /high >= medium >= low/);
  assert.equal(repo.rows.size, 0);
});
