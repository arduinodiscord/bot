/**
 * Shared output helpers for the /calc suite: number formatting, the reply
 * shape every calculator returns, and the error type for bad input.
 */

/** Bad user input. The message is shown to the user as is. */
export class CalcError extends Error {
  public constructor(message: string) {
    super(message);
    this.name = 'CalcError';
  }
}

/** What a calculator hands back; the command turns it into an embed. */
export interface CalcReply {
  title: string;
  /** The inputs as understood, one line. */
  inputs: string;
  /** Result lines, shown in bold. */
  result: string[];
  /** Extra plain lines under the result (tables, alternatives). */
  details?: string[];
  /** The formula used, one line. */
  formula: string;
  /** Short practical notes. */
  notes?: string[];
}

const PREFIXES: Record<number, string> = {
  [-15]: 'f',
  [-12]: 'p',
  [-9]: 'n',
  [-6]: 'µ',
  [-3]: 'm',
  0: '',
  3: 'k',
  6: 'M',
  9: 'G',
  12: 'T',
};

function expo(v: number, sig: number): string {
  const [m, e] = v.toExponential(sig - 1).split('e');
  return `${Number(m)}e${Number(e)}`;
}

/** Round to `sig` significant digits and drop trailing zeros. */
export function fmtNum(v: number, sig = 4): string {
  if (!Number.isFinite(v)) return String(v);
  if (v === 0) return '0';
  const abs = Math.abs(v);
  if (abs >= 1e15 || abs < 1e-6) return expo(v, sig);
  return String(Number(v.toPrecision(sig)));
}

/** Split into a rounded mantissa (1 <= |m| < 1000) and an exponent that is a multiple of 3. */
export function engParts(v: number, sig = 4): { m: number; e: number } {
  if (v === 0 || !Number.isFinite(v)) return { m: v, e: 0 };
  const scaled = (e: number) => Number((e >= 0 ? v / 10 ** e : v * 10 ** -e).toPrecision(sig));
  let e = Math.floor(Math.log10(Math.abs(v)) / 3) * 3;
  let m = scaled(e);
  if (Math.abs(m) >= 1000) m = scaled((e += 3));
  else if (Math.abs(m) < 1) m = scaled((e -= 3));
  return { m, e };
}

/**
 * Engineering notation with an SI prefix: fmtSI(4700, 'Ω') -> "4.7 kΩ".
 * Falls back to exponent notation outside f..T.
 */
export function fmtSI(v: number, unit = '', sig = 4): string {
  if (!Number.isFinite(v)) return String(v);
  if (v === 0) return unit ? `0 ${unit}` : '0';
  const { m, e } = engParts(v, sig);
  const prefix = PREFIXES[e];
  if (prefix === undefined) return unit ? `${expo(v, sig)} ${unit}` : expo(v, sig);
  return `${m} ${prefix}${unit}`.trimEnd();
}

/** Signed percentage of a fraction, e.g. 0.0212 -> "+2.12%". */
export function fmtPct(fraction: number, sig = 3): string {
  const pct = fraction * 100;
  if (Math.abs(pct) < 0.0005) return '0%';
  return `${pct > 0 ? '+' : ''}${Number(pct.toPrecision(sig))}%`;
}

const WATTAGES: Array<[number, string]> = [
  [0.125, '1/8 W'],
  [0.25, '1/4 W'],
  [0.5, '1/2 W'],
  [1, '1 W'],
  [2, '2 W'],
  [3, '3 W'],
  [5, '5 W'],
  [10, '10 W'],
];

/**
 * Smallest common resistor rating with at least 2x margin over the actual
 * dissipation. Null when even 10 W is not enough.
 */
export function recommendWattage(watts: number): string | null {
  for (const [w, label] of WATTAGES) if (w >= watts * 2) return label;
  return null;
}

/** One-line wattage advice for a resistor dissipating `watts`. */
export function wattageNote(watts: number): string {
  const rating = recommendWattage(watts);
  return rating
    ? `Use a ${rating} resistor or larger (2x margin over ${fmtSI(watts, 'W', 3)}).`
    : `That is ${fmtSI(watts, 'W', 3)}: use a power resistor rated at least ${fmtNum(watts * 2, 2)} W, with cooling.`;
}
