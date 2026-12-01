import { test } from 'node:test';
import assert from 'node:assert/strict';
import { adcReply, adcToVolts, voltsToAdc } from './adc';
import { dutyToOcr, timerCode, timerReply, timerSetting } from './avrTimer';
import { arduinoUsesU2x, baudReply, baudSetting } from './baud';
import { MICROS_WRAP_S, MILLIS_WRAP_S, fmtDhms, overflowReply } from './overflow';

const close = (actual: number, expected: number, rel = 1e-9) =>
  assert.ok(Math.abs(actual - expected) <= Math.abs(expected) * rel, `${actual} != ${expected}`);

test('ADC conversions follow the datasheet formula', () => {
  assert.equal(adcToVolts(512, 5, 10), 2.5);
  assert.equal(adcToVolts(1023, 5, 10), (1023 * 5) / 1024);
  assert.equal(adcToVolts(0, 5, 10), 0);
  assert.equal(adcToVolts(2048, 3.3, 12), 1.65);
  assert.equal(voltsToAdc(2.5, 5, 10), 512);
  assert.equal(voltsToAdc(3.3, 5, 10), 675); // 3.3 * 1024 / 5 = 675.84
  assert.equal(voltsToAdc(1.1, 1.1, 10), 1023); // clamped
  assert.equal(voltsToAdc(6, 5, 10), 1023);
  assert.throws(() => adcToVolts(1024, 5, 10), /0 to 1023/);
  assert.throws(() => adcToVolts(1.5, 5, 10), /whole number/);
  assert.throws(() => voltsToAdc(-1, 5, 10), /negative/);
});

test('adcReply: divider scaling, board defaults and notes', () => {
  const div = adcReply({ volts: '12', r1: '30k', r2: '10k' });
  assert.equal(div.result[0], 'Reading = 614');
  assert.equal(div.details?.[0], 'Pin voltage 3 V');
  assert.equal(adcReply({ raw: '614', r1: '30k', r2: '10k' }).result[0], 'Input = 11.99 V');
  const esp = adcReply({ raw: '2048', board: 'esp32' });
  assert.equal(esp.result[0], 'V = 1.65 V');
  assert.ok(esp.notes?.some((n) => /nonlinear/.test(n)));
  assert.ok(adcReply({ raw: '100', vref: '1.1' }).notes?.some((n) => /1\.0 to 1\.2 V/.test(n)));
  assert.ok(adcReply({ volts: '6' }).notes?.some((n) => /maximum \(1023\)/.test(n)));
  assert.throws(() => adcReply({}), /Give a reading or a voltage/);
  assert.throws(() => adcReply({ raw: '1', volts: '1' }), /Give a reading or a voltage/);
  assert.throws(() => adcReply({ raw: '1', r1: '10k' }), /both R1/);
  assert.throws(() => adcReply({ raw: '1', bits: 11 }), /Resolution/);
});

test('timer1 fast PWM at 25 kHz (PC fan) is exact with prescaler 1', () => {
  const s = timerSetting(16e6, 25e3, 1, 'fast-pwm');
  assert.equal(s.prescaler, 1);
  assert.equal(s.top, 639);
  assert.equal(s.actual, 25e3);
  assert.equal(s.error, 0);
  assert.deepEqual(dutyToOcr(639, 0.5), { ocr: 319, actual: 0.5 });
  assert.deepEqual(dutyToOcr(639, 1), { ocr: 639, actual: 1 });
  assert.equal(dutyToOcr(639, 0), null);
  assert.throws(() => dutyToOcr(639, 1.5), /Duty/);
});

test('timer settings: CTC interrupt and toggle modes', () => {
  // 1 kHz tick on timer2: 16 MHz / 64 / 250
  assert.deepEqual(timerSetting(16e6, 1000, 2, 'ctc'), { prescaler: 64, top: 249, actual: 1000, error: 0, bits: Math.log2(250) });
  // 1 Hz on timer1: 16 MHz / 256 / 62500
  const oneHz = timerSetting(16e6, 1, 1, 'ctc');
  assert.equal(oneHz.prescaler, 256);
  assert.equal(oneHz.top, 62499);
  // Toggle halves the frequency: 440 Hz on timer2
  const a4 = timerSetting(16e6, 440, 2, 'ctc-toggle');
  assert.equal(a4.prescaler, 128);
  assert.equal(a4.top, 141);
  close(a4.actual, 16e6 / (2 * 128 * 142));
  // 8-bit timer0 fast PWM default Arduino rate (976.5625 Hz = 16 MHz / 64 / 256)
  const t0 = timerSetting(16e6, 976.5625, 0, 'fast-pwm');
  assert.equal(t0.prescaler, 64);
  assert.equal(t0.top, 255);
});

test('timer settings reject out-of-range frequencies', () => {
  assert.throws(() => timerSetting(16e6, 0.1, 1, 'ctc'), /Too slow.*238 mHz/);
  assert.throws(() => timerSetting(16e6, 10e6, 1, 'fast-pwm'), /Too fast/);
  assert.throws(() => timerSetting(16e6, 30, 2, 'fast-pwm'), /Too slow/);
  assert.throws(() => timerReply({ freq: '1k', mode: 'ctc', duty: '50' }), /only applies to fast-pwm/);
});

test('timer register code matches the datasheet bit names', () => {
  const s = timerSetting(16e6, 25e3, 1, 'fast-pwm');
  assert.deepEqual(timerCode(1, 'fast-pwm', s, 319), [
    'TCCR1A = _BV(COM1A1) | _BV(WGM11);',
    'TCCR1B = _BV(WGM13) | _BV(WGM12) | _BV(CS10);',
    'ICR1 = 639;',
    'OCR1A = 319;',
  ]);
  const t2 = timerSetting(16e6, 1000, 2, 'ctc');
  assert.deepEqual(timerCode(2, 'ctc', t2, null), [
    'TCCR2A = _BV(WGM21);',
    'TCCR2B = _BV(CS22);',
    'OCR2A = 249;',
    'TIMSK2 |= _BV(OCIE2A); // ISR(TIMER2_COMPA_vect)',
  ]);
  const t0 = timerSetting(16e6, 10e3, 0, 'fast-pwm');
  assert.equal(timerCode(0, 'fast-pwm', t0, 9)[0], 'TCCR0A = _BV(COM0B1) | _BV(WGM01) | _BV(WGM00);');
  assert.ok(timerReply({ freq: '1k', timer: 0 }).notes?.some((n) => /millis/.test(n)));
});

test('baud error: the classic 115200 at 16 MHz', () => {
  const normal = baudSetting(16e6, 115200, false);
  const fast = baudSetting(16e6, 115200, true);
  assert.equal(normal?.ubrr, 8);
  assert.equal(fast?.ubrr, 16);
  close(normal?.actual ?? 0, 111111.11111111111);
  close(fast?.actual ?? 0, 117647.05882352941);
  close(normal?.error ?? 0, -0.035493827160493);
  close(fast?.error ?? 0, 0.0212418300653594);
  assert.equal(baudSetting(16e6, 9600, false)?.ubrr, 103);
  assert.equal(baudSetting(16e6, 9600, true)?.ubrr, 207);
  assert.equal(baudSetting(16e6, 250000, true)?.error, 0);
  assert.equal(baudSetting(16e6, 10, false), null); // UBRR over 4095
  assert.equal(arduinoUsesU2x(16e6, 57600), false);
  assert.equal(arduinoUsesU2x(16e6, 115200), true);
});

test('baudReply warnings', () => {
  const r = baudReply({ baud: '115200' });
  assert.deepEqual(r.result, ['Normal (U2X off): UBRR 8 → 111111 baud (-3.55%)', 'U2X on: UBRR 16 → 117647 baud (+2.12%)']);
  assert.ok(r.notes?.some((n) => /Risky/.test(n)));
  assert.ok(r.notes?.some((n) => /250000 and 500000/.test(n)));
  assert.equal(baudReply({ baud: '9600' }).notes?.length, 1);
  assert.throws(() => baudReply({ baud: '1' }), /out of range/);
});

test('millis and micros rollover', () => {
  assert.equal(MILLIS_WRAP_S, 4294967.296);
  close(MILLIS_WRAP_S / 86400, 49.71026962962963);
  close(MICROS_WRAP_S / 60, 71.58278826666667);
  assert.equal(fmtDhms(MILLIS_WRAP_S), '49d 17h 2m 47.296s');
  assert.equal(fmtDhms(MICROS_WRAP_S), '1h 11m 34.967s');
  const r = overflowReply({});
  assert.equal(r.result[0], 'millis(): 49.71 days (49d 17h 2m 47.296s)');
  assert.equal(r.details?.[0], 'On AVR at 16 MHz, micros() steps by 4 µs.');
  assert.equal(overflowReply({ fcpu: '8M' }).details?.[0], 'On AVR at 8 MHz, micros() steps by 8 µs.');
});
