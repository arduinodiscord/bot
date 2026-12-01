import { CalcError, fmtNum, fmtSI, type CalcReply } from './format';
import { UNITS, parseOptional, parseQuantity } from './si';

export const DEFAULT_DERATING = 0.8;

/** Average current of a duty-cycled load: active × d + sleep × (1 - d). */
export function averageCurrent(active: number, sleep: number, duty: number): number {
  if (!(duty >= 0 && duty <= 1)) throw new CalcError('Duty cycle must be 0 to 100%.');
  return active * duty + sleep * (1 - duty);
}

/** Runtime in hours: capacity (Ah) × derating / current (A). */
export function batteryHours(capacityAh: number, currentA: number, derating = DEFAULT_DERATING): number {
  if (!(capacityAh > 0)) throw new CalcError('Capacity must be greater than 0.');
  if (!(currentA > 0)) throw new CalcError('Current must be greater than 0.');
  if (!(derating > 0 && derating <= 1)) throw new CalcError('Derating must be above 0 and at most 1 (e.g. 0.8).');
  return (capacityAh * derating) / currentA;
}

/** "3.2 days", "5.5 hours", "12 minutes", "1.4 years". */
export function fmtDuration(hours: number): string {
  if (hours < 1) return `${fmtNum(hours * 60, 3)} minutes`;
  if (hours < 48) return `${fmtNum(hours, 3)} hours`;
  if (hours < 24 * 365) return `${fmtNum(hours / 24, 3)} days`;
  return `${fmtNum(hours / (24 * 365), 3)} years`;
}

const EXAMPLE = 'Example: /calc battery capacity:2000 current:15, or capacity:2000 active:20 sleep:50u duty:1';

export function batteryReply(input: {
  capacity: string;
  current?: string | null;
  active?: string | null;
  sleep?: string | null;
  duty?: string | null;
  derating?: string | null;
}): CalcReply {
  const capacity = parseQuantity(input.capacity, { name: 'Capacity', units: UNITS.ampHour, bareScale: 1e-3, example: '2000 (mAh) or 2.5Ah' });
  const amps = (text: string | null | undefined, name: string) =>
    parseOptional(text, { name, units: UNITS.amp, bareScale: 1e-3, example: '15 (mA) or 50u' });
  const current = amps(input.current, 'Current');
  const active = amps(input.active, 'Active current');
  const sleep = amps(input.sleep, 'Sleep current');
  const dutyPct = parseOptional(input.duty, { name: 'Duty', units: UNITS.percent, example: '1 (%)' });
  const derating = parseOptional(input.derating, { name: 'Derating', example: '0.8' }) ?? DEFAULT_DERATING;

  let avg: number;
  let inputs: string;
  let formula: string;
  if (current !== null) {
    if (active !== null || sleep !== null || dutyPct !== null)
      throw new CalcError(`Give either current, or active + sleep + duty. ${EXAMPLE}`);
    avg = current;
    inputs = `${fmtNum(capacity * 1000)} mAh, ${fmtSI(current, 'A')}`;
    formula = 'hours = capacity × derating / current';
  } else {
    if (active === null || sleep === null || dutyPct === null) throw new CalcError(`Give current, or all of active, sleep and duty. ${EXAMPLE}`);
    avg = averageCurrent(active, sleep, dutyPct / 100);
    inputs = `${fmtNum(capacity * 1000)} mAh, active ${fmtSI(active, 'A')} for ${fmtNum(dutyPct)}%, sleep ${fmtSI(sleep, 'A')}`;
    formula = 'I avg = active × duty + sleep × (1 - duty); hours = capacity × derating / I avg';
  }
  if (capacity > 1000) throw new CalcError('Capacity is in mAh: 2000 means 2000 mAh.');
  const hours = batteryHours(capacity, avg, derating);

  return {
    title: 'Battery life',
    inputs: `${inputs}, derating ${fmtNum(derating)}`,
    result: [`About ${fmtDuration(hours)}`],
    details: [
      `${fmtNum(hours, 4)} hours at an average of ${fmtSI(avg, 'A')}`,
    ],
    formula,
    notes: [
      `Estimate: uses ${fmtNum(derating * 100)}% of the rated capacity. Self-discharge, regulator quiescent current and temperature are not included.`,
    ],
  };
}
