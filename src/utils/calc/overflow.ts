import { CalcError, fmtNum, type CalcReply } from './format';
import { parseOptional } from './si';

/** Both counters are unsigned 32-bit and wrap after 2^32 ticks. */
export const WRAP = 2 ** 32;

/** "49d 17h 2m 47.296s" */
export function fmtDhms(seconds: number): string {
  const d = Math.floor(seconds / 86400);
  const h = Math.floor((seconds % 86400) / 3600);
  const m = Math.floor((seconds % 3600) / 60);
  const s = Number((seconds % 60).toFixed(3));
  return [d ? `${d}d` : '', d || h ? `${h}h` : '', `${m}m`, `${s}s`].filter(Boolean).join(' ');
}

export const MILLIS_WRAP_S = WRAP / 1000;
export const MICROS_WRAP_S = WRAP / 1e6;

export function overflowReply(input: { fcpu?: string | null }): CalcReply {
  const fcpu = parseOptional(input.fcpu, { name: 'F_CPU', units: ['Hz'], example: '16M or 8M' }) ?? 16e6;
  if (!(fcpu > 0)) throw new CalcError('F_CPU must be greater than 0.');
  // micros() on AVR counts in steps of 64 timer0 clocks (prescaler 64).
  const microsStep = (64 / fcpu) * 1e6;
  return {
    title: 'millis() and micros() rollover',
    inputs: 'unsigned long (32-bit) counters',
    result: [
      `millis(): ${fmtNum(MILLIS_WRAP_S / 86400, 4)} days (${fmtDhms(MILLIS_WRAP_S)})`,
      `micros(): ${fmtNum(MICROS_WRAP_S / 60, 4)} minutes (${fmtDhms(MICROS_WRAP_S)})`,
    ],
    details: [`On AVR at ${fmtNum(fcpu / 1e6)} MHz, micros() steps by ${fmtNum(microsStep)} µs.`],
    formula: 'wrap = 2^32 ticks = 4294967296 ms or µs',
    notes: ['Rollover is harmless if you compare durations: if (millis() - start >= interval). Never compare against start + interval.'],
  };
}
