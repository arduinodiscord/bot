import { ENV_ONLY, ENV_TO_KEY, getDef, type SettingDef, type SettingKey } from './registry';
import { isDefaultValue, validateValue, valuesEqual, type Validated } from './values';

/**
 * Planning for `settings import-env`: turn an old .env (already parsed into
 * name -> value) into setting changes, reading each variable exactly the way
 * the old env-based config did, so importing changes nothing about how the
 * bot behaves. Pure: no I/O, so it is unit-tested directly.
 */

export interface PlannedImport {
  key: SettingKey;
  env: string[];
  value: unknown;
  /** The currently stored value, or undefined when the default applies. */
  current: unknown;
}

export interface SkippedImport {
  env: string;
  key?: SettingKey;
  reason: string;
}

export interface EnvImportPlan {
  changes: PlannedImport[];
  skipped: SkippedImport[];
  /** Secrets / build stamps that stay in the environment (not imported). */
  envOnly: string[];
  /** Variables that map to no setting. */
  unknown: string[];
  /** Imported, but with some entries dropped (e.g. a typo in one id of a list). */
  warnings: string[];
}

const split = (raw: string): string[] =>
  raw
    .split(',')
    .map((v) => v.trim())
    .filter((v) => v.length > 0);

const SNOWFLAKE = /^\d{17,20}$/;

/** A parsed env value, plus list entries that were dropped because they were invalid. */
export type LegacyParse = Validated & { dropped?: string[] };

/** Read one legacy env value the way the old config.ts did. */
export function parseLegacyEnv(def: SettingDef, raw: string): LegacyParse {
  if (def.fromEnv) {
    const value = def.fromEnv(raw);
    return value === undefined ? { ok: false, error: 'not understood' } : validateValue(def, value);
  }
  switch (def.type) {
    case 'int':
    case 'number': {
      // posInt / nonNegInt: invalid or out-of-range values fell back to the default.
      const n = Number(raw);
      if (!Number.isFinite(n)) return { ok: false, error: `"${raw}" is not a number` };
      return validateValue(def, def.type === 'int' ? Math.floor(n) : n);
    }
    case 'snowflakeList': {
      // Keep the valid ids; one typo shouldn't throw the whole list away.
      const items = split(raw);
      const dropped = items.filter((v) => !SNOWFLAKE.test(v));
      const kept = items.filter((v) => SNOWFLAKE.test(v));
      if (kept.length === 0 && dropped.length > 0)
        return { ok: false, error: `no valid Discord ids (${dropped.join(', ')})` };
      const result = validateValue(def, kept);
      return dropped.length > 0 && result.ok ? { ...result, dropped } : result;
    }
    case 'stringList':
    case 'enumList':
      return validateValue(def, split(raw));
    default:
      return validateValue(def, raw);
  }
}

const INVALID_NOTE = 'the old config ignored it and used the default';

/**
 * Plan an import. `stored` is the current `Setting` table (key -> value) so
 * values already set are reported rather than rewritten.
 */
export function planEnvImport(env: Record<string, string>, stored: ReadonlyMap<string, unknown>): EnvImportPlan {
  const plan: EnvImportPlan = { changes: [], skipped: [], envOnly: [], unknown: [], warnings: [] };
  const byKey = new Map<SettingKey, Array<[string, string]>>();

  for (const [name, raw] of Object.entries(env)) {
    if ((ENV_ONLY as readonly string[]).includes(name)) {
      plan.envOnly.push(name);
      continue;
    }
    const key = ENV_TO_KEY.get(name);
    if (!key) {
      plan.unknown.push(name);
      continue;
    }
    // docker-compose passed unset variables as "", which the old config treated as unset.
    if (raw.trim() === '') {
      plan.skipped.push({ env: name, key, reason: 'blank' });
      continue;
    }
    byKey.set(key, [...(byKey.get(key) ?? []), [name, raw]]);
  }

  for (const [key, sources] of byKey) {
    const def = getDef(key);
    const names = sources.map(([name]) => name);
    let value: unknown;
    const warnDropped = (name: string, r: LegacyParse) => {
      if (r.ok && r.dropped?.length)
        plan.warnings.push(`${name} (${key}): skipped invalid entries ${r.dropped.join(', ')}; imported the rest`);
    };
    if (sources.length > 1 && Array.isArray(def.default)) {
      // e.g. HELP_CHANNEL_IDS + legacy HELP_FORUM_CHANNEL_IDS: merged, de-duplicated.
      const parsed = sources.map(([name, raw]) => [name, parseLegacyEnv(def, raw)] as const);
      const bad = parsed.filter(([, r]) => !r.ok);
      for (const [name, r] of bad)
        if (!r.ok) plan.skipped.push({ env: name, key, reason: `invalid: ${r.error} (${INVALID_NOTE})` });
      for (const [name, r] of parsed) warnDropped(name, r);
      const merged = parsed.flatMap(([, r]) => (r.ok ? (r.value as string[]) : []));
      if (bad.length === parsed.length) continue;
      value = [...new Set(merged)];
    } else {
      const [name, raw] = sources[sources.length - 1];
      const result = parseLegacyEnv(def, raw);
      if (!result.ok) {
        plan.skipped.push({ env: name, key, reason: `invalid: ${result.error} (${INVALID_NOTE})` });
        continue;
      }
      warnDropped(name, result);
      value = result.value;
    }

    if (key.startsWith('roles.'))
      plan.warnings.push(
        `${names.join('+')} imported into ${key}. The old lists mixed Trusted and helper roles: check the Roles section in /settings menu and move helper roles to roles.helperRoleIds.`
      );
    const current = stored.get(key);
    if (current === undefined && isDefaultValue(key, value)) {
      plan.skipped.push({ env: names.join('+'), key, reason: 'same as the default' });
      continue;
    }
    if (current !== undefined && valuesEqual(current, value)) {
      plan.skipped.push({ env: names.join('+'), key, reason: 'already set to this value' });
      continue;
    }
    plan.changes.push({ key, env: names, value, current });
  }

  plan.changes.sort((a, b) => a.key.localeCompare(b.key));
  return plan;
}
