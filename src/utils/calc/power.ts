import { CalcError, fmtNum, fmtSI, type CalcReply } from './format';
import { standardAtMost } from './eseries';
import { UNITS, parseOptional, parseQuantity } from './si';

/**
 * BJT switch base resistor. Uses a forced gain (Ic / Ib) well below hFE so the
 * transistor saturates: Rb = (Vdrive - Vbe) / (Ic / gain).
 */
export function baseResistor(ic: number, vdrive: number, vbe: number, gain: number): { ib: number; rb: number } {
  if (!(ic > 0) || !(gain > 0)) throw new CalcError('Load current and gain must be greater than 0.');
  if (!(vdrive > vbe)) throw new CalcError('The drive voltage must be higher than Vbe.');
  const ib = ic / gain;
  return { ib, rb: (vdrive - vbe) / ib };
}

export function transistorReply(input: {
  load: string;
  vdrive?: string | null;
  vbe?: string | null;
  gain?: string | null;
  hfe?: string | null;
}): CalcReply {
  const ic = parseQuantity(input.load, { name: 'Load current', units: UNITS.amp, bareScale: 1e-3, example: '100 (mA) or 0.5A' });
  const vdrive = parseOptional(input.vdrive, { name: 'Drive voltage', units: UNITS.volt, example: '5 or 3.3' }) ?? 5;
  const vbe = parseOptional(input.vbe, { name: 'Vbe', units: UNITS.volt, example: '0.7' }) ?? 0.7;
  const gain = parseOptional(input.gain, { name: 'Forced gain', example: '10' }) ?? 10;
  const hfe = parseOptional(input.hfe, { name: 'hFE', example: '100' });

  const { ib, rb } = baseResistor(ic, vdrive, vbe, gain);
  const std = standardAtMost(rb, 'E12');
  const ibStd = (vdrive - vbe) / std;
  const notes: string[] = [];
  if (hfe !== null && gain > hfe / 2) notes.push(`A forced gain of ${fmtNum(gain)} is too close to hFE ${fmtNum(hfe)} to saturate reliably; use 10 or less than hFE / 2.`);
  if (ibStd > 0.02) notes.push('That base current is more than an Arduino pin should supply (20 mA). Use a logic-level MOSFET or a Darlington.');
  else if (ic > 0.5) notes.push('For loads over about 0.5 A, a logic-level MOSFET usually runs cooler.');
  notes.push('Add a flyback diode across inductive loads (relays, motors, solenoids).');

  return {
    title: 'Transistor base resistor',
    inputs: `Load ${fmtSI(ic, 'A')}, drive ${fmtSI(vdrive, 'V')}, Vbe ${fmtSI(vbe, 'V')}, forced gain ${fmtNum(gain)}`,
    result: [`Rb = ${fmtSI(rb, 'Ω')} (Ib = ${fmtSI(ib, 'A')})`],
    details: [`Next standard value down: E12 ${fmtSI(std, 'Ω')} (Ib = ${fmtSI(ibStd, 'A', 3)})`],
    formula: 'Rb = (Vdrive - Vbe) / (Ic / gain); gain 10 is the usual rule for hard saturation',
    notes,
  };
}

/** Linear regulator: P = (Vin - Vout) × I, Tj = Ta + P × θJA. */
export function regulatorHeat(vin: number, vout: number, iload: number, thetaJa: number, ambient: number) {
  if (!(vin > vout)) throw new CalcError('Vin must be higher than Vout.');
  if (!(vout > 0) || !(iload > 0)) throw new CalcError('Vout and load current must be greater than 0.');
  const watts = (vin - vout) * iload;
  return { watts, junction: ambient + watts * thetaJa, efficiency: vout / vin };
}

export const TJ_MAX = 125;

export function regulatorReply(input: {
  vin: string;
  vout: string;
  load: string;
  theta?: string | null;
  ambient?: string | null;
}): CalcReply {
  const vin = parseQuantity(input.vin, { name: 'Vin', units: UNITS.volt, example: '12' });
  const vout = parseQuantity(input.vout, { name: 'Vout', units: UNITS.volt, example: '5' });
  const iload = parseQuantity(input.load, { name: 'Load current', units: UNITS.amp, bareScale: 1e-3, example: '500 (mA)' });
  const theta = parseOptional(input.theta, { name: 'θJA', example: '50' }) ?? 50;
  const ambient = parseOptional(input.ambient, { name: 'Ambient', units: ['C', '°C'], example: '25' }) ?? 25;
  if (!(theta > 0)) throw new CalcError('θJA must be greater than 0.');

  const h = regulatorHeat(vin, vout, iload, theta, ambient);
  const notes: string[] = [];
  if (h.junction > TJ_MAX)
    notes.push(`Needs a heatsink: the junction would reach about ${fmtNum(h.junction, 3)} °C (max is typically ${TJ_MAX} °C). Or use a buck converter.`);
  else if (h.junction > 100) notes.push('Runs hot without a heatsink; add one or reduce the voltage drop.');
  else notes.push('OK without a heatsink at this load, though it will be warm.');
  if (vin - vout < 2) notes.push('Classic 78xx regulators need about 2 V of headroom; use an LDO for less.');

  return {
    title: 'Linear regulator dissipation',
    inputs: `Vin ${fmtSI(vin, 'V')}, Vout ${fmtSI(vout, 'V')}, load ${fmtSI(iload, 'A')}, θJA ${fmtNum(theta)} °C/W, ambient ${fmtNum(ambient)} °C`,
    result: [`P = ${fmtSI(h.watts, 'W', 3)}, junction about ${fmtNum(h.junction, 3)} °C`],
    details: [`Efficiency ${fmtNum(h.efficiency * 100, 3)}%`],
    formula: 'P = (Vin - Vout) × I; Tj = Ta + P × θJA (θJA 50 °C/W is a rough TO-220 figure without heatsink)',
    notes,
  };
}
