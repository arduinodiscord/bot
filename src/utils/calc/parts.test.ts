import { test } from 'node:test';
import assert from 'node:assert/strict';
import { capInUnits, capcodeReply, decodeCapCode, encodeCapCode, rkmCap } from './capcode';
import { averageCurrent, batteryHours, batteryReply, fmtDuration } from './battery';
import { awgDiameter, awgFromDiameter, awgReply, cToF, circleArea, convert, convertReply, dbmToMw, fToC, mwToDbm, parseGauge } from './units';
import { baseResistor, regulatorHeat, regulatorReply, transistorReply } from './power';
import { CalcError } from './format';

const close = (actual: number, expected: number, rel = 1e-9) =>
  assert.ok(Math.abs(actual - expected) <= Math.abs(expected) * rel, `${actual} != ${expected}`);

test('capacitor codes decode', () => {
  assert.deepEqual(decodeCapCode('104'), { farads: 1e-7, tolerance: null });
  assert.deepEqual(decodeCapCode('103'), { farads: 1e-8, tolerance: null });
  assert.deepEqual(decodeCapCode('472'), { farads: 4.7e-9, tolerance: null });
  assert.deepEqual(decodeCapCode('225'), { farads: 2.2e-6, tolerance: null });
  assert.deepEqual(decodeCapCode('220'), { farads: 22e-12, tolerance: null });
  assert.deepEqual(decodeCapCode('229'), { farads: 2.2e-12, tolerance: null });
  assert.deepEqual(decodeCapCode('478'), { farads: 0.47e-12, tolerance: null });
  assert.deepEqual(decodeCapCode('47'), { farads: 47e-12, tolerance: null });
  assert.deepEqual(decodeCapCode('104K'), { farads: 1e-7, tolerance: '±10%' });
  assert.deepEqual(decodeCapCode('105Z'), { farads: 1e-6, tolerance: '+80% / -20%' });
  assert.equal(decodeCapCode('100n'), null);
  assert.throws(() => decodeCapCode('107'), /7 is not used/);
});

test('capacitor values encode', () => {
  assert.deepEqual(encodeCapCode(1e-7), { code: '104', shown: 1e-7, exact: true });
  assert.equal(encodeCapCode(4.7e-9).code, '472');
  assert.equal(encodeCapCode(2.2e-6).code, '225');
  assert.equal(encodeCapCode(22e-12).code, '220');
  assert.equal(encodeCapCode(2.2e-12).code, '229');
  assert.equal(encodeCapCode(0.47e-12).code, '478');
  assert.equal(encodeCapCode(10e-12).code, '100');
  const rounded = encodeCapCode(4.75e-9);
  assert.equal(rounded.code, '482');
  assert.equal(rounded.exact, false);
  assert.throws(() => encodeCapCode(1e-3), /0.1 pF to 99 µF/);
  assert.throws(() => encodeCapCode(1e-14), /0.1 pF to 99 µF/);
});

test('RKM style and unit listing', () => {
  assert.equal(rkmCap(4.7e-9), '4n7');
  assert.equal(rkmCap(1e-7), '100n');
  assert.equal(rkmCap(2.2e-6), '2u2');
  assert.equal(rkmCap(2.2e-12), '2p2');
  assert.equal(rkmCap(0.47e-12), null);
  assert.equal(capInUnits(1e-7), '100000 pF = 100 nF = 0.1 µF');
  assert.equal(capInUnits(2.2e-6), '2200 nF = 2.2 µF');
});

test('capcodeReply works both ways and wants a unit on plain decimals', () => {
  assert.equal(capcodeReply('104').result[0], '100000 pF = 100 nF = 0.1 µF');
  assert.equal(capcodeReply('0.1u').result[0], 'Code 104');
  assert.equal(capcodeReply('4n7').result[0], 'Code 472');
  assert.equal(capcodeReply('2.2uF').result[0], 'Code 225');
  assert.throws(() => capcodeReply('0.1'), /unit prefix/);
  assert.throws(() => capcodeReply('hello'), /Example/);
});

test('battery life', () => {
  close(batteryHours(2, 0.015, 0.8), 106.66666666666667);
  close(batteryHours(2, 0.1, 1), 20);
  close(averageCurrent(0.02, 50e-6, 0.01), 0.0002495);
  assert.throws(() => batteryHours(2, 0), /greater than 0/);
  assert.throws(() => batteryHours(2, 1, 1.5), /Derating/);
  assert.throws(() => averageCurrent(1, 1, 2), /Duty/);
  assert.equal(fmtDuration(0.5), '30 minutes');
  assert.equal(fmtDuration(20), '20 hours');
  assert.equal(fmtDuration(106.67), '4.44 days');
  assert.equal(fmtDuration(24 * 365 * 2), '2 years');
});

test('batteryReply', () => {
  assert.equal(batteryReply({ capacity: '2000', current: '15' }).result[0], 'About 4.44 days');
  assert.equal(batteryReply({ capacity: '2000', active: '20', sleep: '50u', duty: '1' }).result[0], 'About 267 days');
  assert.equal(batteryReply({ capacity: '2.5Ah', current: '100', derating: '0.7' }).result[0], 'About 17.5 hours');
  assert.throws(() => batteryReply({ capacity: '2000' }), /Example/);
  assert.throws(() => batteryReply({ capacity: '2000', current: '15', duty: '5' }), /either/);
});

test('unit conversions', () => {
  assert.deepEqual(convert(25.4, 'mm'), ['1 in', '1000 mil']);
  assert.deepEqual(convert(1, 'in'), ['25.4 mm', '1000 mil']);
  assert.deepEqual(convert(10, 'mil'), ['0.254 mm', '0.01 in']);
  assert.equal(cToF(100), 212);
  assert.equal(cToF(-40), -40);
  assert.equal(fToC(32), 0);
  assert.deepEqual(convert(0, 'C'), ['32 °F', '273.15 K']);
  assert.deepEqual(convert(98.6, 'F'), ['37 °C', '310.15 K']);
  close(dbmToMw(0), 1);
  close(dbmToMw(20), 100);
  close(dbmToMw(-30), 0.001);
  close(mwToDbm(1000), 30);
  assert.deepEqual(convert(1, 'W'), ['30 dBm']);
  assert.throws(() => mwToDbm(0), /greater than 0/);
  assert.throws(() => convert(-300, 'C'), /absolute zero/);
  assert.equal(convertReply({ value: '25.4mm', unit: 'mm' }).result[0], '1 in = 1000 mil');
  assert.throws(() => convertReply({ value: '1', unit: 'parsec' }), /Unit must be/);
});

test('AWG sizes match the standard table', () => {
  close(awgDiameter(36), 0.127);
  close(awgDiameter(22), 0.6438, 1e-3);
  close(awgDiameter(10), 2.588, 1e-3);
  close(awgDiameter(-3), 11.684, 1e-3); // 4/0
  close(circleArea(awgDiameter(22)), 0.3255, 1e-3);
  close(awgFromDiameter(awgDiameter(18)), 18);
  assert.equal(parseGauge('22'), 22);
  assert.equal(parseGauge('AWG 22'), 22);
  assert.equal(parseGauge('0'), 0);
  assert.equal(parseGauge('00'), -1);
  assert.equal(parseGauge('4/0'), -3);
  assert.equal(parseGauge('0000'), -3);
  assert.throws(() => parseGauge('41'), /Gauge/);
  assert.throws(() => parseGauge('5/0'), /Gauge/);
});

test('awgReply', () => {
  const r = awgReply({ gauge: '22' });
  assert.equal(r.result[0], '22 AWG: 0.6438 mm diameter, 0.3255 mm²');
  assert.equal(r.details?.[0], 'Copper resistance 52.96 mΩ/m at 20 °C');
  assert.match(r.notes?.[0] ?? '', /approximate/);
  assert.equal(awgReply({ mm2: '0.5' }).result[0], 'Nearest gauge 20 (exact 20.1)');
  assert.equal(awgReply({ mm: '0.64' }).result[0], 'Nearest gauge 22 (exact 22.1)');
  assert.throws(() => awgReply({}), /Give one of/);
  assert.throws(() => awgReply({ gauge: '22', mm: '1' }), /Give one of/);
});

test('transistor base resistor', () => {
  const { ib, rb } = baseResistor(0.1, 5, 0.7, 10);
  close(ib, 0.01);
  close(rb, 430);
  assert.throws(() => baseResistor(0.1, 0.5, 0.7, 10), /higher than Vbe/);
  const r = transistorReply({ load: '100' });
  assert.equal(r.result[0], 'Rb = 430 Ω (Ib = 10 mA)');
  assert.match(r.details?.[0] ?? '', /E12 390 Ω/);
  assert.ok(transistorReply({ load: '500', vdrive: '5' }).notes?.some((n) => /20 mA/.test(n)));
  assert.ok(transistorReply({ load: '100', gain: '50', hfe: '60' }).notes?.some((n) => /too close/.test(n)));
});

test('linear regulator heat', () => {
  const h = regulatorHeat(12, 5, 0.5, 50, 25);
  close(h.watts, 3.5);
  close(h.junction, 200);
  close(h.efficiency, 5 / 12);
  assert.throws(() => regulatorHeat(5, 5, 0.1, 50, 25), /higher than Vout/);
  assert.match(regulatorReply({ vin: '12', vout: '5', load: '500' }).notes?.[0] ?? '', /Needs a heatsink/);
  assert.match(regulatorReply({ vin: '9', vout: '5', load: '100' }).notes?.[0] ?? '', /OK without a heatsink/);
  assert.ok(regulatorReply({ vin: '6', vout: '5', load: '100' }).notes?.some((n) => /LDO/.test(n)));
  assert.throws(() => regulatorReply({ vin: '12', vout: '5', load: 'x' }), CalcError);
});
