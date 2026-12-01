import { CalcError, fmtPct, fmtSI, type CalcReply } from './format';
import { nearestStandard, seriesValues, type ESeries } from './eseries';
import { UNITS, parseOptional, parseQuantity } from './si';

/** Unloaded divider output: Vout = Vin × R2 / (R1 + R2). */
export function dividerOut(vin: number, r1: number, r2: number): number {
  return (vin * r2) / (r1 + r2);
}

export interface DividerPair {
  r1: number;
  r2: number;
  vout: number;
  /** Relative error of vout against the target. */
  error: number;
}

/**
 * Standard-value R1/R2 pairs for a target ratio, best first. R2 runs over one
 * decade (10k to 82k/91k) so totals land in a sensible 10k-1M range; R1 is
 * the nearest standard value to the ideal.
 */
export function dividerPairs(vin: number, vout: number, series: ESeries, count = 3): DividerPair[] {
  if (!(vin > 0) || !(vout > 0)) throw new CalcError('Vin and Vout must be greater than 0.');
  if (vout >= vin) throw new CalcError('A divider can only make a lower voltage: Vout must be below Vin.');
  const k = vout / vin;
  const pairs: DividerPair[] = [];
  for (const r2 of seriesValues(series, 4, 5)) {
    const r1 = nearestStandard((r2 * (1 - k)) / k, series);
    const out = dividerOut(vin, r1, r2);
    pairs.push({ r1, r2, vout: out, error: out / vout - 1 });
  }
  pairs.sort((a, b) => Math.abs(a.error) - Math.abs(b.error) || a.r1 + a.r2 - (b.r1 + b.r2));
  return pairs.slice(0, count);
}

const near = (a: number, b: number) => Math.abs(a - b) < 0.05;

export function dividerReply(input: {
  vin: string;
  r1?: string | null;
  r2?: string | null;
  vout?: string | null;
  series?: string | null;
}): CalcReply {
  const vin = parseQuantity(input.vin, { name: 'Vin', units: UNITS.volt, example: '5' });
  const r1 = parseOptional(input.r1, { name: 'R1', units: UNITS.ohm, example: '10k' });
  const r2 = parseOptional(input.r2, { name: 'R2', units: UNITS.ohm, example: '20k' });
  const vout = parseOptional(input.vout, { name: 'Vout', units: UNITS.volt, example: '3.3' });
  const series = (input.series ?? 'E24') as ESeries;
  if (!(vin > 0)) throw new CalcError('Vin must be greater than 0.');
  for (const [name, v] of [['R1', r1], ['R2', r2]] as const)
    if (v !== null && !(v > 0)) throw new CalcError(`${name} must be greater than 0.`);

  const loadNote = (a: number, b: number) =>
    `Draws ${fmtSI(vin / (a + b), 'A', 3)} from Vin. Output impedance is ${fmtSI((a * b) / (a + b), 'Ω', 3)}: a load pulls Vout down unless it is at least 10x that.`;
  const levelNote = (target: number) =>
    near(vin, 5) && near(target, 3.3)
      ? '5 V to 3.3 V: fine for slow inputs like a UART RX pin. Use a level shifter for fast or two-way signals (I2C), and a regulator for power.'
      : null;

  if (r1 !== null && r2 !== null && vout === null) {
    const out = dividerOut(vin, r1, r2);
    return {
      title: 'Voltage divider',
      inputs: `Vin ${fmtSI(vin, 'V')}, R1 ${fmtSI(r1, 'Ω')}, R2 ${fmtSI(r2, 'Ω')}`,
      result: [`Vout = ${fmtSI(out, 'V')}`],
      formula: 'Vout = Vin × R2 / (R1 + R2), unloaded',
      notes: [loadNote(r1, r2), levelNote(out)].filter((n): n is string => n !== null),
    };
  }

  if (vout === null)
    throw new CalcError('Give Vin with R1 and R2, or Vin with Vout. Example: /calc divider vin:5 vout:3.3');
  if (!(vout > 0) || vout >= vin) throw new CalcError('Vout must be above 0 and below Vin.');
  if (r1 !== null && r2 !== null) throw new CalcError('Give R1 and R2, or Vout, not all three.');

  if (r1 !== null || r2 !== null) {
    const solvedR2 = r1 !== null;
    const known = (r1 ?? r2) as number;
    const exact = solvedR2 ? (known * vout) / (vin - vout) : (known * (vin - vout)) / vout;
    const std = nearestStandard(exact, series);
    const [a, b] = solvedR2 ? [known, std] : [std, known];
    return {
      title: 'Voltage divider',
      inputs: `Vin ${fmtSI(vin, 'V')}, Vout ${fmtSI(vout, 'V')}, ${solvedR2 ? 'R1' : 'R2'} ${fmtSI(known, 'Ω')}`,
      result: [`${solvedR2 ? 'R2' : 'R1'} = ${fmtSI(exact, 'Ω')}`],
      details: [`Nearest ${series}: ${fmtSI(std, 'Ω')}, giving ${fmtSI(dividerOut(vin, a, b), 'V')} (${fmtPct(dividerOut(vin, a, b) / vout - 1)})`],
      formula: solvedR2 ? 'R2 = R1 × Vout / (Vin - Vout)' : 'R1 = R2 × (Vin - Vout) / Vout',
      notes: [loadNote(a, b), levelNote(vout)].filter((n): n is string => n !== null),
    };
  }

  const pairs = dividerPairs(vin, vout, series);
  const best = pairs[0];
  return {
    title: 'Voltage divider',
    inputs: `Vin ${fmtSI(vin, 'V')}, target Vout ${fmtSI(vout, 'V')}, ${series}`,
    result: [`R1 = ${fmtSI(best.r1, 'Ω')}, R2 = ${fmtSI(best.r2, 'Ω')} → ${fmtSI(best.vout, 'V')} (${fmtPct(best.error)})`],
    details: pairs.slice(1).map((p) => `or R1 = ${fmtSI(p.r1, 'Ω')}, R2 = ${fmtSI(p.r2, 'Ω')} → ${fmtSI(p.vout, 'V')} (${fmtPct(p.error)})`),
    formula: 'Vout = Vin × R2 / (R1 + R2); R1 on top, R2 to ground',
    notes: [loadNote(best.r1, best.r2), levelNote(vout)].filter((n): n is string => n !== null),
  };
}
