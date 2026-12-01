import { CalcError, fmtNum, fmtPct, fmtSI, type CalcReply } from './format';
import { UNITS, parseOptional, parseQuantity } from './si';

/**
 * ATmega328P (Uno, Nano) timer settings for a target frequency.
 *
 * Modes:
 * - fast-pwm: TOP set by a register so the frequency is adjustable. Timer1
 *   uses mode 14 (TOP = ICR1, PWM on OC1A/OC1B); timer0/2 use mode 7
 *   (TOP = OCRxA, so only OCxB can output PWM). f = F_CPU / (N × (1 + TOP)).
 * - ctc: compare-match interrupt rate. f = F_CPU / (N × (1 + OCRxA)).
 * - ctc-toggle: square wave on OCxA by toggling on each match, which halves
 *   it: f = F_CPU / (2 × N × (1 + OCRxA)).
 */

export type TimerId = 0 | 1 | 2;
export type TimerMode = 'fast-pwm' | 'ctc' | 'ctc-toggle';

export const PRESCALERS: Record<TimerId, number[]> = {
  0: [1, 8, 64, 256, 1024],
  1: [1, 8, 64, 256, 1024],
  2: [1, 8, 32, 64, 128, 256, 1024],
};

const MAX_TOP: Record<TimerId, number> = { 0: 255, 1: 65535, 2: 255 };

export interface TimerSetting {
  prescaler: number;
  top: number;
  actual: number;
  /** actual / target - 1 */
  error: number;
  /** PWM resolution, bits (log2 of the number of steps). */
  bits: number;
}

function minTop(timer: TimerId, mode: TimerMode): number {
  if (mode !== 'fast-pwm') return 0;
  return timer === 1 ? 3 : 1; // datasheet minimum PWM resolution: 2 bits for timer1
}

/** Smallest prescaler (best resolution) that reaches the frequency. */
export function timerSetting(fcpu: number, freq: number, timer: TimerId, mode: TimerMode): TimerSetting {
  if (!(fcpu > 0) || !(freq > 0)) throw new CalcError('Frequency and F_CPU must be greater than 0.');
  const k = mode === 'ctc-toggle' ? 2 : 1;
  const lo = minTop(timer, mode);
  const max = MAX_TOP[timer];
  const pres = PRESCALERS[timer];
  const freqAt = (n: number, top: number) => fcpu / (k * n * (1 + top));

  const highest = freqAt(1, lo);
  if (freq > highest * (1 + 1e-9))
    throw new CalcError(`Too fast: timer${timer} in this mode tops out at ${fmtSI(highest, 'Hz')} with F_CPU ${fmtSI(fcpu, 'Hz')}.`);

  for (const n of pres) {
    const top = Math.max(lo, Math.round(fcpu / (k * n * freq) - 1));
    if (top <= max) {
      const actual = freqAt(n, top);
      return { prescaler: n, top, actual, error: actual / freq - 1, bits: Math.log2(top + 1) };
    }
  }
  const lowest = freqAt(pres[pres.length - 1], max);
  throw new CalcError(`Too slow: timer${timer} in this mode goes down to ${fmtSI(lowest, 'Hz', 3)}. Count overflows in software for slower rates.`);
}

/** Fast PWM compare value for a duty cycle: high for (OCR + 1) / (TOP + 1) of the period. */
export function dutyToOcr(top: number, duty: number): { ocr: number; actual: number } | null {
  if (!(duty >= 0 && duty <= 1)) throw new CalcError('Duty cycle must be 0 to 100%.');
  const ocr = Math.round(duty * (top + 1)) - 1;
  if (ocr < 0) return null;
  const clamped = Math.min(top, ocr);
  return { ocr: clamped, actual: (clamped + 1) / (top + 1) };
}

const CS_BITS: Record<TimerId, Record<number, number[]>> = {
  0: { 1: [0], 8: [1], 64: [1, 0], 256: [2], 1024: [2, 0] },
  1: { 1: [0], 8: [1], 64: [1, 0], 256: [2], 1024: [2, 0] },
  2: { 1: [0], 8: [1], 32: [1, 0], 64: [2], 128: [2, 0], 256: [2, 1], 1024: [2, 1, 0] },
};

/** Uno/Nano pins for the compare outputs. */
const PINS: Record<TimerId, { a: string; b: string }> = {
  0: { a: 'D6', b: 'D5' },
  1: { a: 'D9', b: 'D10' },
  2: { a: 'D11', b: 'D3' },
};

/** Register writes for the chosen setting (plain = so the Arduino core's setup is replaced). */
export function timerCode(timer: TimerId, mode: TimerMode, s: TimerSetting, ocr: number | null): string[] {
  const t = timer;
  const cs = CS_BITS[t][s.prescaler].map((b) => `_BV(CS${t}${b})`).join(' | ');
  if (mode === 'fast-pwm') {
    if (t === 1)
      return [
        'TCCR1A = _BV(COM1A1) | _BV(WGM11);',
        `TCCR1B = _BV(WGM13) | _BV(WGM12) | ${cs};`,
        `ICR1 = ${s.top};`,
        `OCR1A = ${ocr ?? 0};`,
      ];
    return [
      `TCCR${t}A = _BV(COM${t}B1) | _BV(WGM${t}1) | _BV(WGM${t}0);`,
      `TCCR${t}B = _BV(WGM${t}2) | ${cs};`,
      `OCR${t}A = ${s.top};`,
      `OCR${t}B = ${ocr ?? 0};`,
    ];
  }
  const toggle = mode === 'ctc-toggle';
  const lines =
    t === 1
      ? [`TCCR1A = ${toggle ? '_BV(COM1A0)' : '0'};`, `TCCR1B = _BV(WGM12) | ${cs};`]
      : [`TCCR${t}A = ${toggle ? `_BV(COM${t}A0) | ` : ''}_BV(WGM${t}1);`, `TCCR${t}B = ${cs};`];
  lines.push(`OCR${t}A = ${s.top};`);
  if (!toggle) lines.push(`TIMSK${t} |= _BV(OCIE${t}A); // ISR(TIMER${t}_COMPA_vect)`);
  return lines;
}

export function timerReply(input: {
  freq: string;
  timer?: number | null;
  mode?: string | null;
  duty?: string | null;
  fcpu?: string | null;
}): CalcReply {
  const freq = parseQuantity(input.freq, { name: 'Frequency', units: UNITS.hertz, example: '1k or 50' });
  const fcpu = parseOptional(input.fcpu, { name: 'F_CPU', units: UNITS.hertz, example: '16M or 8M' }) ?? 16e6;
  const timer = (input.timer ?? 1) as TimerId;
  if (![0, 1, 2].includes(timer)) throw new CalcError('Timer must be 0, 1 or 2.');
  const mode = (input.mode ?? 'fast-pwm') as TimerMode;
  if (!['fast-pwm', 'ctc', 'ctc-toggle'].includes(mode)) throw new CalcError('Mode must be fast-pwm, ctc or ctc-toggle.');
  const dutyPct = parseOptional(input.duty, { name: 'Duty', units: UNITS.percent, example: '25 (%)' });
  if (dutyPct !== null && mode !== 'fast-pwm') throw new CalcError('Duty cycle only applies to fast-pwm mode.');

  const s = timerSetting(fcpu, freq, timer, mode);
  const topReg = mode === 'fast-pwm' && timer === 1 ? 'ICR1' : `OCR${timer}A`;
  const result = [`Prescaler ${s.prescaler}, ${topReg} = ${s.top} → ${fmtSI(s.actual, 'Hz', 6)} (${fmtPct(s.error)})`];
  const details: string[] = [];
  const notes: string[] = [];

  let ocr: number | null = null;
  if (mode === 'fast-pwm') {
    details.push(`Resolution ${fmtNum(s.bits, 3)} bits (${s.top + 1} steps)`);
    const dutyReg = timer === 1 ? 'OCR1A' : `OCR${timer}B`;
    if (dutyPct !== null) {
      const d = dutyToOcr(s.top, dutyPct / 100);
      if (d) {
        ocr = d.ocr;
        result.push(`${dutyReg} = ${d.ocr} → ${fmtNum(d.actual * 100, 4)}% duty`);
      } else details.push('0% duty: turn the output off instead (digitalWrite LOW).');
    }
    const pin = timer === 1 ? `${PINS[1].a} (OC1A; OC1B on ${PINS[1].b} works too)` : `${PINS[timer].b} (OC${timer}B; OC${timer}A is used as TOP)`;
    details.push(`PWM output on ${pin}`);
  } else if (mode === 'ctc-toggle') details.push(`Square wave on ${PINS[timer].a} (OC${timer}A)`);

  details.push('```c', ...timerCode(timer, mode, s, ocr), '```');

  if (timer === 0) notes.push('Timer0 runs millis(), micros() and delay(); changing it breaks them.');
  if (timer === 1) notes.push('Timer1 is also used by the Servo library.');
  if (timer === 2) notes.push('Timer2 is also used by tone().');
  notes.push('Set the output pin to OUTPUT with pinMode(). ATmega328P only (Uno, Nano).');

  const formula =
    mode === 'fast-pwm'
      ? `f = F_CPU / (N × (1 + TOP)), fast PWM, F_CPU ${fmtSI(fcpu, 'Hz')}`
      : mode === 'ctc'
        ? `f = F_CPU / (N × (1 + OCR${timer}A)), CTC interrupt rate, F_CPU ${fmtSI(fcpu, 'Hz')}`
        : `f = F_CPU / (2 × N × (1 + OCR${timer}A)), CTC toggle, F_CPU ${fmtSI(fcpu, 'Hz')}`;

  return {
    title: `Timer${timer} ${mode}`,
    inputs: `Target ${fmtSI(freq, 'Hz')}${dutyPct !== null ? `, duty ${fmtNum(dutyPct)}%` : ''}`,
    result,
    details,
    formula,
    notes,
  };
}
