import { CalcError, fmtNum, fmtSI, type CalcReply } from './format';
import { UNITS, parseOptional } from './si';

/** Reading -> voltage at the pin: V = raw × Vref / 2^bits (AVR datasheet convention). */
export function adcToVolts(raw: number, vref: number, bits: number): number {
  const full = 2 ** bits;
  if (!Number.isInteger(raw) || raw < 0 || raw >= full)
    throw new CalcError(`A ${bits}-bit reading is a whole number from 0 to ${full - 1}.`);
  return (raw * vref) / full;
}

/** Voltage at the pin -> reading: floor(V × 2^bits / Vref), clamped to the top code. */
export function voltsToAdc(volts: number, vref: number, bits: number): number {
  if (volts < 0) throw new CalcError('The ADC cannot read negative voltages.');
  const full = 2 ** bits;
  return Math.min(full - 1, Math.floor((volts * full) / vref + 1e-9));
}

export type AdcBoard = 'avr' | 'esp32' | 'other';

export function adcReply(input: {
  raw?: string | null;
  volts?: string | null;
  vref?: string | null;
  bits?: number | null;
  board?: string | null;
  r1?: string | null;
  r2?: string | null;
}): CalcReply {
  const board = (input.board ?? 'avr') as AdcBoard;
  const bits = input.bits ?? (board === 'esp32' ? 12 : 10);
  if (![8, 10, 12, 14, 16].includes(bits)) throw new CalcError('Resolution must be 8, 10, 12, 14 or 16 bits.');
  const vref = parseOptional(input.vref, { name: 'Vref', units: UNITS.volt, example: '5, 3.3 or 1.1' }) ?? (board === 'esp32' ? 3.3 : 5);
  if (!(vref > 0)) throw new CalcError('Vref must be greater than 0.');
  const raw = parseOptional(input.raw, { name: 'Reading', example: '512' });
  const volts = parseOptional(input.volts, { name: 'Voltage', units: UNITS.volt, example: '2.5' });
  const r1 = parseOptional(input.r1, { name: 'R1', units: UNITS.ohm, example: '10k' });
  const r2 = parseOptional(input.r2, { name: 'R2', units: UNITS.ohm, example: '10k' });
  if ((raw === null) === (volts === null))
    throw new CalcError('Give a reading or a voltage. Example: /calc arduino adc raw:512, or /calc arduino adc volts:3.3');
  if ((r1 === null) !== (r2 === null)) throw new CalcError('For a divider-scaled input give both R1 (top) and R2 (to ground).');
  if ((r1 !== null && !(r1 > 0)) || (r2 !== null && !(r2 > 0))) throw new CalcError('R1 and R2 must be greater than 0.');
  const scale = r1 !== null && r2 !== null ? (r1 + r2) / r2 : 1;

  const full = 2 ** bits;
  const lsb = vref / full;
  const result: string[] = [];
  const details: string[] = [`1 step = ${fmtSI(lsb, 'V')}${scale !== 1 ? ` at the pin, ${fmtSI(lsb * scale, 'V')} at the input` : ''}`];
  const notes: string[] = [];
  let inputs: string;
  let formula: string;

  if (raw !== null) {
    const pin = adcToVolts(raw, vref, bits);
    inputs = `Reading ${raw}, Vref ${fmtSI(vref, 'V')}, ${bits}-bit`;
    if (scale !== 1) {
      result.push(`Input = ${fmtSI(pin * scale, 'V')}`);
      details.unshift(`Pin voltage ${fmtSI(pin, 'V')}`);
    } else result.push(`V = ${fmtSI(pin, 'V')}`);
    formula = `V = reading × Vref / ${full}${scale !== 1 ? ' × (R1 + R2) / R2' : ''}`;
    notes.push(`Some code divides by ${full - 1} instead; the difference is under ${fmtNum(100 / full, 2)}%.`);
  } else {
    const vin = volts as number;
    const pin = vin / scale;
    inputs = `${fmtSI(vin, 'V')}, Vref ${fmtSI(vref, 'V')}, ${bits}-bit`;
    const code = voltsToAdc(pin, vref, bits);
    result.push(`Reading = ${code}`);
    if (scale !== 1) details.unshift(`Pin voltage ${fmtSI(pin, 'V')}`);
    formula = `reading = floor(Vpin × ${full} / Vref)${scale !== 1 ? ', Vpin = V × R2 / (R1 + R2)' : ''}`;
    if (pin >= vref) notes.push(`The pin voltage is at or above Vref, so it reads the maximum (${full - 1}). Never exceed the board's supply voltage on a pin.`);
  }
  if (r1 !== null && r2 !== null) inputs += `, divider R1 ${fmtSI(r1, 'Ω')} / R2 ${fmtSI(r2, 'Ω')}`;

  if (board === 'esp32')
    notes.push('ESP32 ADC is nonlinear, worst near 0 V and above about 2.5 V. Use analogReadMilliVolts() for calibrated readings.');
  else if (board === 'avr' && Math.abs(vref - 1.1) < 0.01)
    notes.push('The internal 1.1 V reference varies from 1.0 to 1.2 V between chips; calibrate it.');
  else if (board === 'avr' && Math.abs(vref - 5) < 0.01)
    notes.push('With the default reference, Vref is the actual 5 V rail, which varies with the power source. Measure it for accuracy.');
  if (r1 !== null && r2 !== null && (r1 * r2) / (r1 + r2) > 10e3 && board === 'avr')
    notes.push('AVR ADC wants a source impedance of 10 kΩ or less; larger dividers read low or slow. Add 100 nF from the pin to ground.');

  return { title: 'ADC', inputs, result, details, formula, notes };
}
