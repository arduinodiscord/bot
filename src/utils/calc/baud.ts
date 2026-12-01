import { CalcError, fmtNum, fmtPct, fmtSI, type CalcReply } from './format';
import { parseOptional, parseQuantity } from './si';

export interface BaudSetting {
  ubrr: number;
  actual: number;
  /** actual / target - 1 */
  error: number;
  u2x: boolean;
}

/**
 * AVR USART: UBRR = round(F_CPU / (16 × baud)) - 1, or with U2X
 * round(F_CPU / (8 × baud)) - 1; actual = F_CPU / (16 or 8 × (UBRR + 1)).
 * Null when UBRR would not fit its 12 bits.
 */
export function baudSetting(fcpu: number, baud: number, u2x: boolean): BaudSetting | null {
  if (!(fcpu > 0) || !(baud > 0)) throw new CalcError('Baud rate and F_CPU must be greater than 0.');
  const div = u2x ? 8 : 16;
  const ubrr = Math.round(fcpu / (div * baud)) - 1;
  if (ubrr < 0 || ubrr > 4095) return null;
  const actual = fcpu / (div * (ubrr + 1));
  return { ubrr, actual, error: actual / baud - 1, u2x };
}

/** Whether Arduino's HardwareSerial::begin() picks U2X for this rate (it skips it for 57600 at 16 MHz). */
export const arduinoUsesU2x = (fcpu: number, baud: number) => !(fcpu === 16e6 && baud === 57600);

export function baudReply(input: { baud: string; fcpu?: string | null }): CalcReply {
  const baud = parseQuantity(input.baud, { name: 'Baud', units: ['baud', 'bps'], example: '115200 or 9600' });
  const fcpu = parseOptional(input.fcpu, { name: 'F_CPU', units: ['Hz'], example: '16M or 8M' }) ?? 16e6;
  const normal = baudSetting(fcpu, baud, false);
  const fast = baudSetting(fcpu, baud, true);
  if (!normal && !fast) throw new CalcError(`${fmtNum(baud)} baud is out of range at F_CPU ${fmtSI(fcpu, 'Hz')}.`);

  const line = (s: BaudSetting | null, label: string) =>
    s ? `${label}: UBRR ${s.ubrr} → ${fmtNum(s.actual, 6)} baud (${fmtPct(s.error)})` : `${label}: out of range`;
  const usesU2x = arduinoUsesU2x(fcpu, baud);
  const used = usesU2x ? (fast ?? normal) : (normal ?? fast);
  const worst = used as BaudSetting;

  const notes: string[] = [];
  notes.push(`Serial.begin() uses ${usesU2x && fast ? 'U2X' : 'normal speed'} here.`);
  const err = Math.abs(worst.error);
  if (err > 0.025) notes.push('Too much error: expect garbled data. Pick a rate with less error.');
  else if (err > 0.015)
    notes.push('Risky: near the limit of about 2% combined error for both ends. It works only if the other end is accurate.');
  else if (err > 0.01) notes.push('Marginal: keep the combined error of both ends under about 2%.');
  if (err > 0.015 && fcpu === 16e6) notes.push('At 16 MHz, 38400 (+0.16%), 250000 and 500000 (exact) are safer rates.');

  return {
    title: 'AVR baud rate error',
    inputs: `${fmtNum(baud, 8)} baud, F_CPU ${fmtSI(fcpu, 'Hz')}`,
    result: [line(normal, 'Normal (U2X off)'), line(fast, 'U2X on')],
    formula: 'UBRR = round(F_CPU / (16 × baud)) - 1, U2X: / (8 × baud); actual = F_CPU / (16 or 8 × (UBRR + 1))',
    notes,
  };
}
