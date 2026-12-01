import { parseTimeoutDuration } from '../moderation/duration';
import { getDef, isSettingKey, type SettingDef, type SettingKey } from './registry';

/**
 * Validation, parsing and formatting of setting values. Values are stored as
 * plain JSON (number, boolean, string, string[]); these functions are the only
 * gate between the outside world (CLI input, database rows, dashboard) and
 * the typed values the bot reads.
 */

export type Validated = { ok: true; value: unknown } | { ok: false; error: string };

const ok = (value: unknown): Validated => ({ ok: true, value });
const fail = (error: string): Validated => ({ ok: false, error });

const SNOWFLAKE = /^\d{17,20}$/;

const dedupe = (values: string[]): string[] => [...new Set(values)];

/**
 * Check (and normalise: trim, dedupe, lowercase) a JSON value against a
 * setting's definition. Used for database rows and for parsed CLI input.
 */
export function validateValue(def: SettingDef, value: unknown): Validated {
  switch (def.type) {
    case 'bool':
      return typeof value === 'boolean' ? ok(value) : fail('expected true or false');

    case 'int':
    case 'number': {
      if (typeof value !== 'number' || !Number.isFinite(value)) return fail('expected a number');
      if (def.type === 'int' && !Number.isInteger(value)) return fail('expected a whole number');
      if (def.min !== undefined && value < def.min) return fail(`must be at least ${def.min}`);
      if (def.max !== undefined && value > def.max) return fail(`must be at most ${def.max}`);
      return ok(value);
    }

    case 'string':
    case 'snowflake':
    case 'duration':
    case 'url': {
      if (typeof value !== 'string') return fail('expected a string');
      const v = value.trim();
      if (v === '') return def.required ? fail('must not be empty') : ok('');
      if (def.type === 'string' && def.max !== undefined && v.length > def.max)
        return fail(`at most ${def.max} characters`);
      if (def.type === 'snowflake' && !SNOWFLAKE.test(v)) return fail(`"${v}" is not a Discord id`);
      if (def.type === 'duration') {
        const parsed = parseTimeoutDuration(v);
        if ('error' in parsed) return fail(parsed.error);
      }
      if (def.type === 'url') {
        let parsed: URL;
        try {
          parsed = new URL(v);
        } catch {
          return fail(`"${v}" is not a URL`);
        }
        if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:')
          return fail('must be an http(s) URL');
      }
      return ok(v);
    }

    case 'enum':
      return typeof value === 'string' && def.values?.includes(value)
        ? ok(value)
        : fail(`must be one of: ${def.values?.join(', ')}`);

    case 'snowflakeList':
    case 'stringList':
    case 'enumList': {
      if (!Array.isArray(value) || value.some((v) => typeof v !== 'string'))
        return fail('expected a list of strings');
      let items = (value as string[]).map((v) => v.trim()).filter((v) => v.length > 0);
      if (def.lowercase || def.type === 'enumList') items = items.map((v) => v.toLowerCase());
      items = dedupe(items);
      if (def.type === 'snowflakeList') {
        const bad = items.filter((v) => !SNOWFLAKE.test(v));
        if (bad.length > 0) return fail(`not Discord ids: ${bad.join(', ')}`);
      }
      if (def.type === 'enumList') {
        const bad = items.filter((v) => !def.values?.includes(v));
        if (bad.length > 0) return fail(`unknown: ${bad.join(', ')} (allowed: ${def.values?.join(', ')})`);
      }
      return ok(items);
    }
  }
}

const TRUE = new Set(['true', 'yes', 'on', '1']);
const FALSE = new Set(['false', 'no', 'off', '0']);

/** Split list input: commas (and, for action lists, `+` and whitespace). */
const splitList = (raw: string, def: SettingDef): string[] => {
  const trimmed = raw.trim();
  if (trimmed === '' || (def.type === 'enumList' && trimmed.toLowerCase() === 'none')) return [];
  return trimmed.split(def.type === 'enumList' ? /[\s+,]+/ : /[,\n]+/);
};

/** Parse text (CLI argument) into a value, then validate it. */
export function parseInput(def: SettingDef, raw: string): Validated {
  switch (def.type) {
    case 'bool': {
      const v = raw.trim().toLowerCase();
      if (TRUE.has(v)) return ok(true);
      if (FALSE.has(v)) return ok(false);
      return fail('expected true or false');
    }
    case 'int':
    case 'number': {
      const v = raw.trim();
      if (v === '' || !/^-?\d+(\.\d+)?$/.test(v)) return fail('expected a number');
      return validateValue(def, Number(v));
    }
    case 'snowflakeList':
    case 'stringList':
    case 'enumList':
      return validateValue(def, splitList(raw, def));
    default:
      return validateValue(def, raw);
  }
}

/** Human-readable value for CLI output. */
export function formatValue(value: unknown): string {
  if (Array.isArray(value)) return value.length === 0 ? '(empty list)' : value.join(',');
  if (value === '') return '(empty)';
  if (value === undefined || value === null) return '(default)';
  return String(value);
}

/** Structural equality for setting values (JSON scalars and string lists). */
export const valuesEqual = (a: unknown, b: unknown): boolean => JSON.stringify(a) === JSON.stringify(b);

/** Whether a value equals the setting's default. */
export const isDefaultValue = (key: SettingKey, value: unknown): boolean =>
  valuesEqual(getDef(key).default, value);

/** Validate a (key, value) pair from outside; unknown keys are rejected. */
export function validateEntry(key: string, value: unknown): Validated & { key: string } {
  if (!isSettingKey(key)) return { key, ok: false, error: `unknown setting "${key}"` };
  return { key, ...validateValue(getDef(key), value) };
}
