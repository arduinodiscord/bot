import { CalcError, fmtNum, fmtSI, type CalcReply } from './format';
import { nearestStandard } from './eseries';
import { UNITS, parseOptional } from './si';

/** Time constant tau = R × C. */
export const timeConstant = (r: number, c: number) => r * c;

/** First-order cutoff frequency fc = 1 / (2πRC). */
export const cutoff = (r: number, c: number) => 1 / (2 * Math.PI * r * c);

/** Time for an RC to charge to `percent` of the final voltage: t = -RC × ln(1 - p/100). */
export function chargeTime(r: number, c: number, percent: number): number {
  if (!(percent > 0 && percent < 100)) throw new CalcError('Charge percent must be between 0 and 100 (not 100: it never quite gets there).');
  return -r * c * Math.log(1 - percent / 100);
}

/** Percent charged after n time constants: 100 × (1 - e^-n). */
export const chargedAfter = (n: number) => 100 * (1 - Math.exp(-n));

const EXAMPLE = 'Give R and C, or fc with R or C. Example: /calc rc r:10k c:100n';

export function rcReply(input: { r?: string | null; c?: string | null; fc?: string | null; percent?: string | null }): CalcReply {
  let r = parseOptional(input.r, { name: 'R', units: UNITS.ohm, example: '10k' });
  let c = parseOptional(input.c, { name: 'C', units: UNITS.farad, example: '100n or 10u' });
  const fc = parseOptional(input.fc, { name: 'fc', units: UNITS.hertz, example: '1k' });
  const percent = parseOptional(input.percent, { name: 'Percent', units: UNITS.percent, example: '90' });
  for (const [name, v] of [['R', r], ['C', c], ['fc', fc]] as const)
    if (v !== null && !(v > 0)) throw new CalcError(`${name} must be greater than 0.`);

  const given = [r, c, fc].filter((v) => v !== null).length;
  if (given !== 2) throw new CalcError(EXAMPLE);

  const inputs = [
    r !== null ? `R ${fmtSI(r, 'Ω')}` : null,
    c !== null ? `C ${fmtSI(c, 'F')}` : null,
    fc !== null ? `fc ${fmtSI(fc, 'Hz')}` : null,
    percent !== null ? `charge to ${fmtNum(percent)}%` : null,
  ].filter((x): x is string => x !== null);

  let solved: string | null = null;
  let formula = 'tau = R × C, fc = 1 / (2π × R × C)';
  if (fc !== null) {
    if (r !== null) {
      c = 1 / (2 * Math.PI * r * fc);
      solved = `C = ${fmtSI(c, 'F')} (nearest E12 ${fmtSI(nearestStandard(c, 'E12'), 'F')})`;
      formula = 'C = 1 / (2π × R × fc)';
    } else {
      r = 1 / (2 * Math.PI * (c as number) * fc);
      solved = `R = ${fmtSI(r, 'Ω')} (nearest E24 ${fmtSI(nearestStandard(r, 'E24'), 'Ω')})`;
      formula = 'R = 1 / (2π × C × fc)';
    }
  }
  const R = r as number;
  const C = c as number;
  const tau = timeConstant(R, C);

  const result: string[] = [];
  if (solved) result.push(solved);
  else result.push(`tau = ${fmtSI(tau, 's')}, fc = ${fmtSI(cutoff(R, C), 'Hz')}`);
  if (percent !== null) result.push(`Charge to ${fmtNum(percent)}%: ${fmtSI(chargeTime(R, C, percent), 's')}`);

  const details = [
    `1 tau ${fmtSI(tau, 's')} (${fmtNum(chargedAfter(1), 3)}%), 3 tau ${fmtSI(3 * tau, 's')} (${fmtNum(chargedAfter(3), 3)}%), 5 tau ${fmtSI(5 * tau, 's')} (${fmtNum(chargedAfter(5), 3)}%)`,
  ];

  return {
    title: 'RC circuit',
    inputs: inputs.join(', '),
    result,
    details,
    formula: percent !== null ? `${formula}; t = -R × C × ln(1 - p/100)` : formula,
    notes: ['fc is the -3 dB point of a first-order RC low-pass or high-pass filter.'],
  };
}
