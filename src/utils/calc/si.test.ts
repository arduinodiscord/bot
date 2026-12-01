import { test } from 'node:test';
import assert from 'node:assert/strict';
import { UNITS, parseOptional, parseQuantity, scaleLiteral } from './si';
import { CalcError, engParts, fmtNum, fmtPct, fmtSI, recommendWattage, wattageNote } from './format';

const q = (text: string, extra: Partial<Parameters<typeof parseQuantity>[1]> = {}) =>
  parseQuantity(text, { name: 'X', example: '1k', ...extra });

test('parseQuantity reads plain numbers and SI prefixes without float noise', () => {
  assert.equal(q('5'), 5);
  assert.equal(q('-3.3'), -3.3);
  assert.equal(q('1e3'), 1000);
  assert.equal(q('4.7k'), 4700);
  assert.equal(q('4.7K'), 4700);
  assert.equal(q('100n'), 1e-7);
  assert.equal(q('2.2u'), 2.2e-6);
  assert.equal(q('2.2µ'), 2.2e-6);
  assert.equal(q('2.2μ'), 2.2e-6);
  assert.equal(q('10m'), 0.01);
  assert.equal(q('1M'), 1e6);
  assert.equal(q('1meg'), 1e6);
  assert.equal(q('16G'), 16e9);
  assert.equal(q('22p'), 22e-12);
  assert.equal(q(' 4.7 k '), 4700);
});

test('parseQuantity reads RKM codes printed on parts', () => {
  assert.equal(q('4k7'), 4700);
  assert.equal(q('4R7', { units: UNITS.ohm }), 4.7);
  assert.equal(q('2u2'), 2.2e-6);
  assert.equal(q('4n7'), 4.7e-9);
  assert.equal(q('1M5'), 1.5e6);
});

test('parseQuantity strips an expected unit', () => {
  assert.equal(q('5V', { units: UNITS.volt }), 5);
  assert.equal(q('20mA', { units: UNITS.amp }), 0.02);
  assert.equal(q('4.7kΩ', { units: UNITS.ohm }), 4700);
  assert.equal(q('100R', { units: UNITS.ohm }), 100);
  assert.equal(q('4k7ohm', { units: UNITS.ohm }), 4700);
  assert.equal(q('100nF', { units: UNITS.farad }), 1e-7);
  assert.equal(q('1kHz', { units: UNITS.hertz }), 1000);
  assert.equal(q('2000mAh', { units: UNITS.ampHour }), 2);
});

test('bareScale applies only when there is no prefix and no unit', () => {
  const ma = { units: UNITS.amp, bareScale: 1e-3 };
  assert.equal(q('20', ma), 0.02);
  assert.equal(q('20m', ma), 0.02);
  assert.equal(q('20mA', ma), 0.02);
  assert.equal(q('0.5A', ma), 0.5);
  assert.equal(q('50u', ma), 50e-6);
});

test('parseQuantity rejects junk with the example', () => {
  for (const bad of ['', 'abc', '5x', '1..2', '4.7kk', 'k', '5V', '1'.repeat(41)])
    assert.throws(() => q(bad), (e: unknown) => e instanceof CalcError && /Example: 1k/.test(e.message), bad);
  assert.equal(parseOptional(null, { name: 'X', example: '1' }), null);
  assert.equal(parseOptional('  ', { name: 'X', example: '1' }), null);
});

test('scaleLiteral avoids float noise', () => {
  assert.equal(scaleLiteral('4.7', 1e3), 4700);
  assert.equal(scaleLiteral('1e-7', 1e12), 100000);
  assert.equal(scaleLiteral('0.1', 1e-6), 1e-7);
});

test('fmtSI uses engineering prefixes', () => {
  assert.equal(fmtSI(4700, 'Ω'), '4.7 kΩ');
  assert.equal(fmtSI(0.0227272, 'A'), '22.73 mA');
  assert.equal(fmtSI(1e-7, 'F'), '100 nF');
  assert.equal(fmtSI(999.96, 'V'), '1 kV');
  assert.equal(fmtSI(0, 'V'), '0 V');
  assert.equal(fmtSI(-0.0033, 'V'), '-3.3 mV');
  assert.equal(fmtSI(1.5e-6, 's'), '1.5 µs');
  assert.equal(fmtSI(5), '5');
  assert.equal(fmtSI(1e-20, 'F'), '1e-20 F');
  assert.deepEqual(engParts(0.001), { m: 1, e: -3 });
});

test('fmtNum and fmtPct', () => {
  assert.equal(fmtNum(0.1 + 0.2, 12), '0.3');
  assert.equal(fmtNum(106.666666), '106.7');
  assert.equal(fmtNum(1e20), '1e20');
  assert.equal(fmtPct(-0.035493), '-3.55%');
  assert.equal(fmtPct(0.02124), '+2.12%');
  assert.equal(fmtPct(0), '0%');
});

test('wattage recommendation keeps a 2x margin', () => {
  assert.equal(recommendWattage(0.06), '1/8 W');
  assert.equal(recommendWattage(0.0625), '1/8 W');
  assert.equal(recommendWattage(0.1136), '1/4 W');
  assert.equal(recommendWattage(0.2), '1/2 W');
  assert.equal(recommendWattage(4), '10 W');
  assert.equal(recommendWattage(6), null);
  assert.match(wattageNote(24), /at least 48 W/);
});
