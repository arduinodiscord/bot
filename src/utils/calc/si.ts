import { CalcError } from './format';

/** SI prefixes accepted after a number (case matters: m is milli, M is mega). */
export const SI_PREFIX: Readonly<Record<string, number>> = {
  p: 1e-12,
  n: 1e-9,
  u: 1e-6,
  'µ': 1e-6, // U+00B5 micro sign
  'μ': 1e-6, // U+03BC Greek mu
  m: 1e-3,
  k: 1e3,
  K: 1e3,
  M: 1e6,
  G: 1e9,
};

/**
 * Scale a numeric literal by a power of ten without float noise
 * (4.7 * 1e3 is 4700.000000000001; Number("4.7e3") is 4700).
 */
export function scaleLiteral(literal: string, scale: number): number {
  if (scale === 1) return Number(literal);
  const exp = Math.round(Math.log10(scale));
  if (Number(`1e${exp}`) !== scale) return Number(literal) * scale;
  const [mant, e = '0'] = literal.toLowerCase().split('e');
  return Number(`${mant}e${Number(e) + exp}`);
}

export interface QuantityOptions {
  /** Unit spellings that may follow the number (case-insensitive), e.g. ['V']. */
  units?: readonly string[];
  /** Scale for a bare number with no prefix and no unit (1e-3 when the option is "in mA"). */
  bareScale?: number;
  /** Name for error messages, e.g. "Current". */
  name: string;
  /** Example input for error messages, e.g. "20m or 0.02". */
  example: string;
}

const NUMBER = /^([+-]?(?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?)(.*)$/;
const RKM = /^(\d+)([pnuµμmkKMGR])(\d+)$/;

/**
 * Parse a number with an optional SI prefix and unit: "4.7k", "100n", "2.2uF",
 * "20mA", "1meg", and the printed-on-parts style "4k7", "4R7", "2u2".
 */
export function parseQuantity(text: string, opts: QuantityOptions): number {
  const raw = text.trim();
  const fail = (): never => {
    throw new CalcError(`${opts.name}: can't read "${raw.slice(0, 40)}" as a number. Example: ${opts.example}`);
  };
  if (!raw || raw.length > 40) fail();

  let body = raw.replace(/\s+/g, '');
  let hadUnit = false;
  for (const unit of [...(opts.units ?? [])].sort((a, b) => b.length - a.length)) {
    if (body.length > unit.length && body.toLowerCase().endsWith(unit.toLowerCase())) {
      const rest = body.slice(0, -unit.length);
      // Only strip when what is left still ends like a number or a prefix.
      if (/[\d.pnuµμmkKMGg]$/.test(rest)) {
        body = rest;
        hadUnit = true;
        break;
      }
    }
  }

  let value: number;
  let hadPrefix = false;
  const rkm = RKM.exec(body);
  if (rkm) {
    value = scaleLiteral(`${rkm[1]}.${rkm[3]}`, rkm[2] === 'R' ? 1 : Object.hasOwn(SI_PREFIX, rkm[2]) ? SI_PREFIX[rkm[2]] : NaN);
    hadPrefix = true;
  } else {
    const m = NUMBER.exec(body);
    if (!m) return fail();
    const [, literal, suffix] = m;
    let scale = 1;
    if (suffix) {
      if (suffix.toLowerCase() === 'meg') scale = 1e6;
      else if (Object.hasOwn(SI_PREFIX, suffix)) scale = SI_PREFIX[suffix];
      else return fail();
      hadPrefix = true;
    }
    value = scaleLiteral(literal, scale);
  }
  if (!hadPrefix && !hadUnit && opts.bareScale !== undefined) value = scaleLiteral(String(value), opts.bareScale);
  if (!Number.isFinite(value)) fail();
  return value;
}

/** Like parseQuantity, but null when the option was left empty. */
export function parseOptional(text: string | null | undefined, opts: QuantityOptions): number | null {
  if (text === null || text === undefined || text.trim() === '') return null;
  return parseQuantity(text, opts);
}

/** Unit spellings for parseQuantity. */
export const UNITS = {
  volt: ['V', 'volt', 'volts'],
  amp: ['A', 'amp', 'amps'],
  ohm: ['Ω', 'ohm', 'ohms', 'R'],
  farad: ['F'],
  hertz: ['Hz'],
  watt: ['W'],
  second: ['s', 'sec'],
  ampHour: ['Ah'],
  percent: ['%'],
} as const;
