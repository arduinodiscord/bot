import { planEnvImport } from '../utils/settings/envImport';
import {
  SETTING_KEYS,
  describeRegistry,
  getDef,
  isSettingKey,
  keyMatches,
  type SettingKey,
} from '../utils/settings/registry';
import type { AppliedChange, ChangeSource, PendingChange, SettingsRepo } from '../utils/settings/repo';
import { relationProblems } from '../utils/settings/relations';
import { formatValue, parseInput, validateEntry } from '../utils/settings/values';

/**
 * The settings CLI's commands, separate from process/database plumbing
 * (./settings.ts) so they run against an in-memory repo in tests.
 */

export interface CliIO {
  out(line: string): void;
  err(line: string): void;
  readFile(path: string): Promise<string>;
  writeFile(path: string, content: string): Promise<void>;
  /** Parse a .env file the way dotenv does. */
  parseEnv(content: string): Record<string, string>;
}

export interface CliContext {
  repo: SettingsRepo;
  io: CliIO;
  /** `cli:<os user>`, or `cli:<--by>`. */
  changedBy: string;
  /** False when there is no database: only read-only commands work, on defaults. */
  writable: boolean;
}

export const USAGE = `Usage: npm run settings -- <command> [args]

  list [group]                  every setting (* = customised), optionally one group (e.g. automod.flood)
  get <key>                     one setting, with its default and description
  set <key> <value>             change a setting (lists: comma-separated; "" clears a list)
  unset <key>                   back to the default
  history [key|group] [--limit n]  recent changes (default 20)
  export [file]                 customised settings as JSON (stdout when no file)
  import <file>                 apply a JSON export (all-or-nothing; null resets a key)
  import-env --file <path|-> [--dry-run]
                                migrate an old .env into settings (- reads stdin)
  describe                      the registry as JSON (for tooling / the dashboard)

Options: --by <name>  record changes as cli:<name> instead of your OS user name.`;

const restartNote = (key: SettingKey) =>
  getDef(key).restart ? ` (takes effect after the bot restarts: docker compose restart bot)` : '';

function printApplied(ctx: CliContext, applied: AppliedChange[]): void {
  for (const change of applied) {
    if (!isSettingKey(change.key)) continue;
    const def = getDef(change.key);
    const from = change.oldValue === undefined ? `${formatValue(def.default)} (default)` : formatValue(change.oldValue);
    const to = change.newValue === undefined ? `${formatValue(def.default)} (default)` : formatValue(change.newValue);
    ctx.io.out(`${change.key}: ${from} -> ${to}`);
    if (def.restart) ctx.io.err(`warning: ${change.key}${restartNote(change.key)}`);
  }
}

async function apply(
  ctx: CliContext,
  changes: PendingChange[],
  source: ChangeSource,
  checkRelations = true
): Promise<number> {
  if (!ctx.writable) {
    ctx.io.err('error: DATABASE_URL is not set; settings can only be changed with a database.');
    return 2;
  }
  if (checkRelations) {
    const problems = relationProblems(await storedValues(ctx), changes);
    if (problems.length > 0) {
      for (const p of problems) ctx.io.err(`error: ${p}`);
      ctx.io.err('Nothing was changed.');
      return 1;
    }
  }
  const applied = await ctx.repo.apply(changes, ctx.changedBy, source);
  if (applied.length === 0) ctx.io.out('No changes (already set).');
  printApplied(ctx, applied);
  return 0;
}

async function storedValues(ctx: CliContext): Promise<Map<string, unknown>> {
  return new Map((await ctx.repo.load()).map((r) => [r.key, r.value]));
}

function requireKey(ctx: CliContext, key: string | undefined): key is SettingKey {
  if (!key) {
    ctx.io.err('error: missing setting key.');
    return false;
  }
  if (!isSettingKey(key)) {
    const close = SETTING_KEYS.filter((k) => k.toLowerCase().includes(key.toLowerCase().split('.').pop() ?? ''));
    ctx.io.err(`error: unknown setting "${key}".${close.length ? ` Did you mean: ${close.slice(0, 5).join(', ')}?` : ''}`);
    return false;
  }
  return true;
}

/** Pull `--name value` and `--flag` options out of argv. */
export function parseArgs(argv: string[]): { positional: string[]; options: Map<string, string | true> } {
  const positional: string[] = [];
  const options = new Map<string, string | true>();
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg.startsWith('--') && arg.length > 2) {
      const [name, inline] = arg.slice(2).split('=', 2);
      if (inline !== undefined) options.set(name, inline);
      else if (['limit', 'file', 'by'].includes(name) && i + 1 < argv.length) options.set(name, argv[++i]);
      else options.set(name, true);
    } else positional.push(arg);
  }
  return { positional, options };
}

export async function runCommand(ctx: CliContext, argv: string[]): Promise<number> {
  const { positional, options } = parseArgs(argv);
  const [command, ...args] = positional;
  const { io } = ctx;
  if (options.has('help')) {
    io.out(USAGE);
    return 0;
  }

  switch (command) {
    case 'list': {
      const group = args[0];
      const keys = SETTING_KEYS.filter((k) => !group || keyMatches(k, group));
      if (keys.length === 0) {
        io.err(`error: no settings in group "${group}".`);
        return 1;
      }
      const stored = await storedValues(ctx);
      const width = Math.max(...keys.map((k) => k.length));
      for (const key of keys) {
        const custom = stored.has(key);
        const value = custom ? stored.get(key) : getDef(key).default;
        io.out(`${custom ? '*' : ' '} ${key.padEnd(width)}  ${formatValue(value)}${getDef(key).restart ? '  [restart]' : ''}`);
        io.out(`  ${' '.repeat(width)}  ${getDef(key).description}`);
      }
      io.out(`\n* = customised (${[...stored.keys()].filter((k) => keys.includes(k as SettingKey)).length} of ${keys.length}); everything else is the default.`);
      return 0;
    }

    case 'get': {
      if (!requireKey(ctx, args[0])) return 1;
      const key = args[0];
      const def = getDef(key);
      const stored = await storedValues(ctx);
      io.out(`${key} = ${formatValue(stored.has(key) ? stored.get(key) : def.default)}${stored.has(key) ? '' : ' (default)'}`);
      io.out(`  type: ${def.type}${def.values ? ` (${def.values.join(', ')})` : ''}${def.min !== undefined ? `, min ${def.min}` : ''}${def.max !== undefined ? `, max ${def.max}` : ''}`);
      io.out(`  default: ${formatValue(def.default)}`);
      io.out(`  ${def.description}`);
      if (def.env?.length) io.out(`  was: ${def.env.join(', ')}`);
      if (def.restart) io.out('  needs a restart to take effect');
      return 0;
    }

    case 'set': {
      if (!requireKey(ctx, args[0])) return 1;
      if (args.length < 2) {
        io.err('error: usage: set <key> <value>');
        return 1;
      }
      const key = args[0];
      const parsed = parseInput(getDef(key), args.slice(1).join(' '));
      if (!parsed.ok) {
        io.err(`error: ${key}: ${parsed.error}`);
        return 1;
      }
      return apply(ctx, [{ key, value: parsed.value }], 'cli');
    }

    case 'unset': {
      if (!requireKey(ctx, args[0])) return 1;
      return apply(ctx, [{ key: args[0], value: undefined }], 'cli');
    }

    case 'history': {
      const limitRaw = options.get('limit');
      const limit = limitRaw === undefined ? 20 : Number(limitRaw);
      if (!Number.isInteger(limit) || limit < 1) {
        io.err('error: --limit must be a positive whole number.');
        return 1;
      }
      const rows = await ctx.repo.history(args[0], limit);
      if (rows.length === 0) io.out('No changes recorded.');
      for (const row of rows)
        io.out(
          `${row.changedAt.toISOString()}  ${row.key}: ${formatValue(row.oldValue)} -> ${formatValue(row.newValue)}  by ${row.changedBy} (${row.source})`
        );
      return 0;
    }

    case 'export': {
      const stored = await storedValues(ctx);
      const json = `${JSON.stringify(Object.fromEntries([...stored].sort(([a], [b]) => a.localeCompare(b))), null, 2)}\n`;
      if (args[0]) {
        await io.writeFile(args[0], json);
        io.out(`Wrote ${stored.size} customised setting(s) to ${args[0]}.`);
      } else io.out(json.trimEnd());
      return 0;
    }

    case 'import': {
      if (!args[0]) {
        io.err('error: usage: import <file>');
        return 1;
      }
      let data: unknown;
      try {
        data = JSON.parse(await io.readFile(args[0]));
      } catch (error) {
        io.err(`error: could not read ${args[0]} as JSON: ${(error as Error).message}`);
        return 1;
      }
      if (!data || typeof data !== 'object' || Array.isArray(data)) {
        io.err('error: expected a JSON object of { "key": value }.');
        return 1;
      }
      const changes: PendingChange[] = [];
      const errors: string[] = [];
      for (const [key, value] of Object.entries(data)) {
        if (value === null) {
          if (isSettingKey(key)) changes.push({ key, value: undefined });
          else errors.push(`unknown setting "${key}"`);
          continue;
        }
        const result = validateEntry(key, value);
        if (result.ok) changes.push({ key, value: result.value });
        else errors.push(`${key}: ${result.error}`);
      }
      if (errors.length > 0) {
        for (const e of errors) io.err(`error: ${e}`);
        io.err('Nothing was imported.');
        return 1;
      }
      return apply(ctx, changes, 'import');
    }

    case 'import-env': {
      const file = options.get('file') ?? args[0];
      if (typeof file !== 'string') {
        io.err('error: usage: import-env --file <path|-> [--dry-run]');
        return 1;
      }
      const env = io.parseEnv(await io.readFile(file));
      const plan = planEnvImport(env, await storedValues(ctx));
      const dryRun = options.has('dry-run');

      if (plan.envOnly.length) io.out(`Stays in the environment (secrets/build): ${plan.envOnly.join(', ')}`);
      if (plan.unknown.length) io.out(`Not a setting (ignored): ${plan.unknown.join(', ')}`);
      const notable = plan.skipped.filter((s) => s.reason !== 'blank');
      if (notable.length) {
        io.out('Skipped:');
        for (const s of notable) io.out(`  ${s.env}${s.key ? ` (${s.key})` : ''}: ${s.reason}`);
      }
      for (const w of plan.warnings) io.err(`warning: ${w}`);
      if (plan.changes.length === 0) {
        io.out('Nothing to import: every setting in the file is blank, the default, or already set.');
        return 0;
      }
      io.out(`${dryRun ? 'Would import' : 'Importing'} ${plan.changes.length} setting(s):`);
      for (const c of plan.changes)
        io.out(
          `  ${c.key} = ${formatValue(c.value)}   (from ${c.env.join(' + ')}${c.current === undefined ? '' : `; replaces ${formatValue(c.current)}`})`
        );
      if (dryRun) {
        io.out('Dry run: nothing was written. Run again without --dry-run to apply.');
        return 0;
      }
      return apply(
        ctx,
        plan.changes.map((c) => ({ key: c.key, value: c.value })),
        'import',
        // The old env config accepted these together; import it as it was.
        false
      );
    }

    case 'describe':
      io.out(JSON.stringify(describeRegistry(), null, 2));
      return 0;

    case undefined:
    case 'help':
      io.out(USAGE);
      return command === undefined ? 1 : 0;

    default:
      io.err(`error: unknown command "${command}".\n\n${USAGE}`);
      return 1;
  }
}
