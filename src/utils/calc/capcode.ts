import { CalcError, engParts, fmtNum, type CalcReply } from './format';
import { UNITS, parseQuantity, scaleLiteral } from './si';

/** EIA tolerance letters printed after a capacitor code. */
export const CAP_TOLERANCE: Record<string, string> = {
  B: '±0.1 pF',
  C: '±0.25 pF',
  D: '±0.5 pF',
  F: '±1%',
  G: '±2%',
  J: '±5%',
  K: '±10%',
  M: '±20%',
  Z: '+80% / -20%',
};

export interface DecodedCap {
  farads: number;
  tolerance: string | null;
}

const CODE = /^(\d{1,3})([BCDFGJKMZ])?$/;

/** "104" -> 100 nF; "229" -> 2.2 pF; "47" -> 47 pF; "104K" -> 100 nF ±10%. Null when it isn't a code. */
export function decodeCapCode(text: string): DecodedCap | null {
  const m = CODE.exec(text.trim());
  if (!m) return null;
  const [, digits, tol] = m;
  let pF: number;
  if (digits.length < 3) pF = Number(digits);
  else {
    const n = Number(digits[2]);
    if (n === 7) throw new CalcError('The third digit of a capacitor code is 0-6, 8 or 9; 7 is not used.');
    const exp = n === 8 ? -2 : n === 9 ? -1 : n;
    pF = Number(`${digits.slice(0, 2)}e${exp}`);
  }
  if (pF === 0) throw new CalcError('A capacitor code of 0 means nothing. Example: 104');
  return { farads: scaleLiteral(String(pF), 1e-12), tolerance: tol ? CAP_TOLERANCE[tol] : null };
}

export interface EncodedCap {
  code: string;
  /** Value the code shows, farads (rounded to two significant digits). */
  shown: number;
  exact: boolean;
}

/** 100 nF -> "104"; 2.2 pF -> "229"; 0.47 pF -> "478". */
export function encodeCapCode(farads: number): EncodedCap {
  const pF = Number((farads * 1e12).toPrecision(12));
  if (!(pF >= 0.1) || pF >= 1e8)
    throw new CalcError('Capacitor codes cover 0.1 pF to 99 µF. Example: /calc capcode value:100n');
  const digitsAt = (e: number) => Math.round(scaleLiteral(String(pF), Number(`1e${-e}`)));
  let exp = Math.floor(Math.log10(pF)) - 1;
  let digits = digitsAt(exp);
  if (digits < 10) digits = digitsAt(--exp);
  if (digits >= 100) digits = digitsAt(++exp);
  if (exp > 6) throw new CalcError('Capacitor codes cover 0.1 pF to 99 µF.');
  const multiplier = exp === -2 ? 8 : exp === -1 ? 9 : exp;
  const shownPF = Number(`${digits}e${exp}`);
  return { code: `${digits}${multiplier}`, shown: scaleLiteral(String(shownPF), 1e-12), exact: Math.abs(shownPF - pF) <= pF * 1e-9 };
}

const RKM_PREFIX: Record<number, string> = { [-12]: 'p', [-9]: 'n', [-6]: 'u', [-3]: 'm' };

/** Printed-on-part style: 4.7 nF -> "4n7", 100 nF -> "100n", 2.2 µF -> "2u2". */
export function rkmCap(farads: number): string | null {
  const { m, e } = engParts(farads, 3);
  const prefix = RKM_PREFIX[e];
  if (prefix === undefined) return null;
  const [int, frac] = String(m).split('.');
  return frac ? `${int}${prefix}${frac}` : `${int}${prefix}`;
}

/** The value in pF, nF and µF, since parts and schematics mix all three. */
export function capInUnits(farads: number): string {
  const parts: string[] = [];
  for (const [scale, unit] of [[1e12, 'pF'], [1e9, 'nF'], [1e6, 'µF']] as const) {
    const v = scaleLiteral(String(farads), scale);
    if (v >= 0.001 && v < 1e6) parts.push(`${fmtNum(v, 4)} ${unit}`);
  }
  return parts.length ? parts.join(' = ') : `${fmtNum(farads * 1e12, 4)} pF`;
}

const alsoWritten = (farads: number) => {
  const rkm = rkmCap(farads);
  return rkm ? [`Also written ${rkm}`] : [];
};

export function capcodeReply(text: string): CalcReply {
  const input = text.trim();
  const decoded = decodeCapCode(input);
  if (decoded) {
    return {
      title: 'Capacitor code',
      inputs: `Code ${input}`,
      result: [`${capInUnits(decoded.farads)}${decoded.tolerance ? `, ${decoded.tolerance}` : ''}`],
      details: alsoWritten(decoded.farads),
      formula: 'C = first two digits × 10^third digit pF (8 means ×0.01, 9 means ×0.1)',
      notes: [],
    };
  }
  if (/^[\d.]+$/.test(input))
    throw new CalcError('Give a 1 to 3 digit code (104) or a value with a unit prefix (100n, 0.1u, 4n7).');
  const farads = parseQuantity(input, { name: 'Value', units: UNITS.farad, example: '104, 100n, 0.1u or 4n7' });
  const enc = encodeCapCode(farads);
  const notes: string[] = [];
  if (!enc.exact) notes.push(`Codes hold two digits, so this is rounded to ${capInUnits(enc.shown)}.`);
  if (enc.code.endsWith('0') && enc.code.length === 3) notes.push(`Small ceramics often print just "${enc.code.slice(0, 2)}".`);
  return {
    title: 'Capacitor code',
    inputs: capInUnits(farads),
    result: [`Code ${enc.code}`],
    details: alsoWritten(farads),
    formula: 'code = two significant digits + number of zeros, in pF',
    notes,
  };
}
