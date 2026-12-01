import { CalcError, fmtPct, fmtSI, type CalcReply } from './format';
import { nearestStandard, type ESeries } from './eseries';
import { UNITS, parseQuantity, scaleLiteral } from './si';

/** Digit colors in order 0-9. */
export const DIGIT_COLORS = ['black', 'brown', 'red', 'orange', 'yellow', 'green', 'blue', 'violet', 'grey', 'white'] as const;
export const BAND_COLORS = [...DIGIT_COLORS, 'gold', 'silver'] as const;
export type BandColor = (typeof BAND_COLORS)[number];

/** Tolerance band, percent (IEC 60062). */
export const TOLERANCE: Partial<Record<BandColor, number>> = {
  brown: 1,
  red: 2,
  green: 0.5,
  blue: 0.25,
  violet: 0.1,
  grey: 0.05,
  gold: 5,
  silver: 10,
};

/** Temperature coefficient band (6-band resistors), ppm/K. */
export const TEMPCO: Partial<Record<BandColor, number>> = {
  black: 250,
  brown: 100,
  red: 50,
  orange: 15,
  yellow: 25,
  green: 20,
  blue: 10,
  violet: 5,
  grey: 1,
};

/** Multiplier exponent for each color. */
function multiplierExp(color: BandColor): number | undefined {
  if (color === 'gold') return -1;
  if (color === 'silver') return -2;
  const i = DIGIT_COLORS.indexOf(color as (typeof DIGIT_COLORS)[number]);
  return i >= 0 ? i : undefined;
}

function normalize(color: string): BandColor {
  const c = color.trim().toLowerCase().replace(/^gray$/, 'grey').replace(/^purple$/, 'violet');
  if (!(BAND_COLORS as readonly string[]).includes(c))
    throw new CalcError(`"${color.slice(0, 20)}" is not a band color. Colors: ${BAND_COLORS.join(', ')}.`);
  return c as BandColor;
}

export interface Decoded {
  ohms: number;
  /** Percent. */
  tolerance: number;
  /** ppm/K, 6-band only. */
  tempco: number | null;
}

/** Decode 3, 4, 5 or 6 color bands, read from the end away from the tolerance band. */
export function decodeBands(input: string[]): Decoded {
  if (input.length < 3 || input.length > 6)
    throw new CalcError('Give 3 to 6 bands. Example: /calc resistor decode band1:yellow band2:violet band3:red band4:gold');
  const bands = input.map(normalize);
  const digitCount = bands.length >= 5 ? 3 : 2;

  let digits = '';
  for (let n = 0; n < digitCount; n++) {
    const i = DIGIT_COLORS.indexOf(bands[n] as (typeof DIGIT_COLORS)[number]);
    if (i < 0)
      throw new CalcError(`Band ${n + 1} is ${bands[n]}, which is not a digit color. Gold or silver is the tolerance band: read from the other end.`);
    if (n === 0 && i === 0)
      throw new CalcError('The first band is never black. You are probably reading from the wrong end.');
    digits += i;
  }

  const exp = multiplierExp(bands[digitCount]) as number;

  let tolerance = 20;
  if (bands.length > digitCount + 1) {
    const t = TOLERANCE[bands[digitCount + 1]];
    if (t === undefined)
      throw new CalcError(`Band ${digitCount + 2} is ${bands[digitCount + 1]}, which is not a tolerance color (brown, red, green, blue, violet, grey, gold, silver).`);
    tolerance = t;
  }

  let tempco: number | null = null;
  if (bands.length === 6) {
    const tc = TEMPCO[bands[5]];
    if (tc === undefined) throw new CalcError(`Band 6 is ${bands[5]}, which is not a temperature coefficient color.`);
    tempco = tc;
  }

  return { ohms: Number(`${digits}e${exp}`), tolerance, tempco };
}

export interface Encoded {
  bands: BandColor[];
  /** The value the bands show (rounded to the available digits). */
  shown: number;
  exact: boolean;
}

/**
 * Colors for `ohms` with `digitCount` significant digits (2 for 4-band,
 * 3 for 5-band), plus the tolerance band. Null when out of range.
 */
export function encodeBands(ohms: number, digitCount: 2 | 3, toleranceColor: BandColor): Encoded | null {
  if (!(ohms > 0)) return null;
  let exp = Math.floor(Math.log10(ohms)) - (digitCount - 1);
  const digitsAt = (e: number) => Math.round(scaleLiteral(String(ohms), Number(`1e${-e}`)));
  let digits = digitsAt(exp);
  if (digits >= 10 ** digitCount) digits = digitsAt(++exp);
  else if (digits < 10 ** (digitCount - 1)) digits = digitsAt(--exp);
  if (digits >= 10 ** digitCount) {
    // 9.96 rounding up to 10.0: one more decade.
    exp++;
    digits = digitsAt(exp);
  }
  if (exp < -2 || exp > 9) return null;
  const shown = Number(`${digits}e${exp}`);
  const colors = String(digits)
    .split('')
    .map((d) => DIGIT_COLORS[Number(d)] as BandColor);
  const mult: BandColor = exp === -1 ? 'gold' : exp === -2 ? 'silver' : DIGIT_COLORS[exp];
  return {
    bands: [...colors, mult, toleranceColor],
    shown,
    exact: Math.abs(shown - ohms) <= ohms * 1e-9,
  };
}

const isStandard = (ohms: number, series: ESeries) =>
  Math.abs(nearestStandard(ohms, series) - ohms) <= ohms * 1e-9;

export function decodeReply(bands: string[]): CalcReply {
  const d = decodeBands(bands);
  const low = d.ohms * (1 - d.tolerance / 100);
  const high = d.ohms * (1 + d.tolerance / 100);
  const notes: string[] = [];
  const series: ESeries | null = d.tolerance >= 5 ? 'E24' : d.tolerance >= 1 ? 'E96' : null;
  if (series && !isStandard(d.ohms, series) && !(series === 'E96' && isStandard(d.ohms, 'E24')))
    notes.push(`${fmtSI(d.ohms, 'Ω')} is not a standard ${series} value. Check the reading direction.`);
  return {
    title: 'Resistor color code',
    inputs: bands.map((b) => b.toLowerCase()).join(', '),
    result: [`${fmtSI(d.ohms, 'Ω')} ±${d.tolerance}%${d.tempco !== null ? `, ${d.tempco} ppm/K` : ''}`],
    details: [`Range ${fmtSI(low, 'Ω')} to ${fmtSI(high, 'Ω')}`],
    formula: `R = digits × 10^multiplier (${bands.length}-band)`,
    notes,
  };
}

export function encodeReply(valueText: string): CalcReply {
  const ohms = parseQuantity(valueText, { name: 'Value', units: UNITS.ohm, example: '4.7k, 220, 4k7 or 1M' });
  if (ohms < 0.1 || ohms >= 1e11)
    throw new CalcError('Color codes cover 0.1 Ω to 99 GΩ. Example: /calc resistor encode value:4.7k');

  const describe = (label: string, e: Encoded | null) => {
    if (!e) return `${label}: not possible for this value`;
    const rounded = e.exact ? '' : ` (rounded to ${fmtSI(e.shown, 'Ω')})`;
    return `${label}: ${e.bands.join(', ')}${rounded}`;
  };

  const nearest = (['E12', 'E24', 'E96'] as const).map((s) => {
    const n = nearestStandard(ohms, s);
    const diff = Math.abs(n - ohms) <= ohms * 1e-9 ? '' : ` (${fmtPct(n / ohms - 1)})`;
    return `${s} ${fmtSI(n, 'Ω')}${diff}`;
  });

  return {
    title: 'Resistor color code',
    inputs: fmtSI(ohms, 'Ω', 6),
    result: [describe('4-band ±5%', encodeBands(ohms, 2, 'gold')), describe('5-band ±1%', encodeBands(ohms, 3, 'brown'))],
    details: [`Nearest standard: ${nearest.join(', ')}`],
    formula: 'R = digits × 10^multiplier; gold multiplier ×0.1, silver ×0.01',
    notes: [],
  };
}
