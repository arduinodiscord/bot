import { CalcError, fmtSI, wattageNote, type CalcReply } from './format';
import { UNITS, parseOptional } from './si';

export interface OhmValues {
  v: number;
  i: number;
  r: number;
  p: number;
}

export interface OhmSolution extends OhmValues {
  formula: string;
}

const EXAMPLE = 'Give exactly two of V, I, R, P. Example: /calc ohm v:5 r:220';

/** Solve Ohm's law and the power law from any two of V, I, R, P. */
export function solveOhm(given: Partial<OhmValues>): OhmSolution {
  const keys = (['v', 'i', 'r', 'p'] as const).filter((k) => given[k] !== undefined && given[k] !== null);
  if (keys.length !== 2) throw new CalcError(EXAMPLE);
  for (const k of keys)
    if (!((given[k] as number) > 0))
      throw new CalcError(`${k.toUpperCase()} must be greater than 0. ${EXAMPLE}`);
  const { v, i, r, p } = given as OhmValues;
  switch (keys.join('')) {
    case 'vi':
      return { v, i, r: v / i, p: v * i, formula: 'R = V / I, P = V × I' };
    case 'vr':
      return { v, r, i: v / r, p: (v * v) / r, formula: 'I = V / R, P = V² / R' };
    case 'vp':
      return { v, p, i: p / v, r: (v * v) / p, formula: 'I = P / V, R = V² / P' };
    case 'ir':
      return { i, r, v: i * r, p: i * i * r, formula: 'V = I × R, P = I² × R' };
    case 'ip':
      return { i, p, v: p / i, r: p / (i * i), formula: 'V = P / I, R = P / I²' };
    default: // 'rp'
      return { r, p, v: Math.sqrt(p * r), i: Math.sqrt(p / r), formula: 'V = √(P × R), I = √(P / R)' };
  }
}

export function ohmReply(input: { v?: string | null; i?: string | null; r?: string | null; p?: string | null }): CalcReply {
  const given: Partial<OhmValues> = {};
  const v = parseOptional(input.v, { name: 'V', units: UNITS.volt, example: '5 or 3.3V' });
  const i = parseOptional(input.i, { name: 'I', units: UNITS.amp, example: '20m or 0.02A' });
  const r = parseOptional(input.r, { name: 'R', units: UNITS.ohm, example: '220 or 4.7k' });
  const p = parseOptional(input.p, { name: 'P', units: UNITS.watt, example: '0.25 or 250m' });
  if (v !== null) given.v = v;
  if (i !== null) given.i = i;
  if (r !== null) given.r = r;
  if (p !== null) given.p = p;
  const s = solveOhm(given);

  const unit = { v: 'V', i: 'A', r: 'Ω', p: 'W' };
  const label = (k: keyof OhmValues, x: number) => `${k.toUpperCase()} = ${fmtSI(x, unit[k])}`;
  const keys = ['v', 'i', 'r', 'p'] as const;
  const givenKeys = keys.filter((k) => given[k] !== undefined);
  const solved = keys.filter((k) => given[k] === undefined);
  return {
    title: "Ohm's law",
    inputs: givenKeys.map((k) => label(k, s[k])).join(', '),
    result: [solved.map((k) => label(k, s[k])).join(', ')],
    formula: s.formula,
    notes: [wattageNote(s.p)],
  };
}
