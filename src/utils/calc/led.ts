import { CalcError, fmtSI, wattageNote, type CalcReply } from './format';
import { standardAtLeast } from './eseries';
import { UNITS, parseOptional, parseQuantity } from './si';

/** Typical forward voltage by LED color (5 mm through-hole, ~20 mA). */
export const LED_VF = {
  red: 2.0,
  orange: 2.0,
  yellow: 2.1,
  green: 2.2,
  'true-green': 3.0,
  blue: 3.0,
  white: 3.0,
} as const;
export type LedColor = keyof typeof LED_VF;

export interface LedResult {
  /** Exact resistance for the target current, ohms. */
  exact: number;
  /** Power in the resistor at the target current, watts. */
  power: number;
}

/** R = (Vs - Vf) / I. */
export function ledResistor(supply: number, vf: number, current: number): LedResult {
  if (!(supply > 0) || !(vf > 0) || !(current > 0)) throw new CalcError('Supply, forward voltage and current must be greater than 0.');
  if (supply <= vf)
    throw new CalcError(`The supply (${fmtSI(supply, 'V')}) must be higher than the LED forward voltage (${fmtSI(vf, 'V')}).`);
  const drop = supply - vf;
  return { exact: drop / current, power: drop * current };
}

export function ledReply(input: { supply: string; color?: string | null; vf?: string | null; current?: string | null }): CalcReply {
  const supply = parseQuantity(input.supply, { name: 'Supply', units: UNITS.volt, example: '5 or 3.3' });
  const color = (input.color ?? null) as LedColor | null;
  if (color !== null && !(color in LED_VF)) throw new CalcError(`Unknown LED color. Colors: ${Object.keys(LED_VF).join(', ')}.`);
  const vfGiven = parseOptional(input.vf, { name: 'Forward voltage', units: UNITS.volt, example: '2.0' });
  const vf = vfGiven ?? LED_VF[color ?? 'red'];
  const current =
    parseOptional(input.current, { name: 'Current', units: UNITS.amp, bareScale: 1e-3, example: '20 (mA) or 10m' }) ?? 0.02;
  if (current > 1) throw new CalcError('Current is in mA: 20 means 20 mA. Example: /calc led supply:5 color:red current:10');

  const r = ledResistor(supply, vf, current);
  const picks = (['E12', 'E24'] as const).map((s) => {
    const std = standardAtLeast(r.exact, s);
    return `${s} ${fmtSI(std, 'Ω')} (${fmtSI((supply - vf) / std, 'A', 3)})`;
  });

  const notes: string[] = [wattageNote(r.power)];
  if (vfGiven === null) {
    if (color === 'green') notes.push('2.2 V is for classic yellow-green LEDs; pure "true green" LEDs need about 3.0 V.');
    else if (color === 'blue' || color === 'white' || color === 'true-green')
      notes.push('Vf is typically 3.0 to 3.2 V; check the datasheet.');
    else notes.push('Vf is a typical value; check the datasheet.');
  }
  if (current > 0.02) notes.push('Over 20 mA is too much for an Arduino pin; use a transistor.');
  else if (current >= 0.015) notes.push('For an indicator, 5 to 10 mA is usually bright enough.');
  if (supply - vf < 0.5) notes.push('Very little headroom: the current will vary a lot between LEDs.');

  return {
    title: 'LED series resistor',
    inputs: `Supply ${fmtSI(supply, 'V')}, Vf ${fmtSI(vf, 'V')}${color && vfGiven === null ? ` (${color})` : ''}, ${fmtSI(current, 'A')}`,
    result: [`R = ${fmtSI(r.exact, 'Ω')}`],
    details: [`Next standard value up: ${picks.join(', ')}`, `Resistor dissipation: ${fmtSI(r.power, 'W', 3)}`],
    formula: 'R = (Vsupply - Vf) / I',
    notes,
  };
}
