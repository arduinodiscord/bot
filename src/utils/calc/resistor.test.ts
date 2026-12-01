import { test } from 'node:test';
import assert from 'node:assert/strict';
import { E_SERIES, nearestStandard, seriesValues, standardAtLeast, standardAtMost } from './eseries';
import { decodeBands, decodeReply, encodeBands, encodeReply } from './resistor';
import { CalcError } from './format';

test('E-series tables have the right sizes and are sorted', () => {
  assert.equal(E_SERIES.E12.length, 12);
  assert.equal(E_SERIES.E24.length, 24);
  assert.equal(E_SERIES.E96.length, 96);
  for (const list of Object.values(E_SERIES))
    for (let i = 1; i < list.length; i++) assert.ok(list[i] > list[i - 1]);
  // E12 is a subset of E24.
  for (const v of E_SERIES.E12) assert.ok((E_SERIES.E24 as readonly number[]).includes(v));
});

test('seriesValues has no float noise', () => {
  assert.deepEqual(seriesValues('E12', 3, 4).slice(0, 3), [1000, 1200, 1500]);
  assert.ok(seriesValues('E96', -1, 0).includes(0.475));
  assert.ok(seriesValues('E12', -1, 0).includes(0.47));
});

test('nearest / at least / at most standard values', () => {
  assert.equal(nearestStandard(4700, 'E12'), 4700);
  assert.equal(nearestStandard(4750, 'E96'), 4750);
  assert.equal(nearestStandard(5000, 'E12'), 4700);
  assert.equal(nearestStandard(5000, 'E24'), 5100);
  assert.equal(nearestStandard(9800, 'E12'), 10000);
  assert.equal(nearestStandard(15.92e-9, 'E12'), 15e-9);
  assert.equal(standardAtLeast(150, 'E12'), 150);
  assert.equal(standardAtLeast(151, 'E12'), 180);
  assert.equal(standardAtLeast(30, 'E12'), 33);
  assert.equal(standardAtLeast(30, 'E24'), 30);
  assert.equal(standardAtLeast(95000, 'E12'), 100000);
  assert.equal(standardAtMost(430, 'E12'), 390);
  assert.equal(standardAtMost(430, 'E24'), 430);
});

test('decodes 3, 4, 5 and 6 band resistors', () => {
  assert.deepEqual(decodeBands(['brown', 'black', 'orange']), { ohms: 10000, tolerance: 20, tempco: null });
  assert.deepEqual(decodeBands(['yellow', 'violet', 'red', 'gold']), { ohms: 4700, tolerance: 5, tempco: null });
  assert.deepEqual(decodeBands(['red', 'red', 'brown', 'gold']), { ohms: 220, tolerance: 5, tempco: null });
  assert.deepEqual(decodeBands(['yellow', 'violet', 'gold', 'gold']), { ohms: 4.7, tolerance: 5, tempco: null });
  assert.deepEqual(decodeBands(['brown', 'black', 'silver', 'silver']), { ohms: 0.1, tolerance: 10, tempco: null });
  assert.deepEqual(decodeBands(['brown', 'black', 'black', 'red', 'brown']), { ohms: 10000, tolerance: 1, tempco: null });
  assert.deepEqual(decodeBands(['yellow', 'violet', 'green', 'brown', 'brown']), { ohms: 4750, tolerance: 1, tempco: null });
  assert.deepEqual(decodeBands(['brown', 'black', 'black', 'red', 'brown', 'brown']), { ohms: 10000, tolerance: 1, tempco: 100 });
  assert.deepEqual(decodeBands(['Gray', 'red', 'black', 'grey']), { ohms: 82, tolerance: 0.05, tempco: null });
  assert.equal(decodeBands(['white', 'white', 'white']).ohms, 99e9);
});

test('decode rejects impossible readings with a hint', () => {
  const fails = (bands: string[], pattern: RegExp) =>
    assert.throws(() => decodeBands(bands), (e: unknown) => e instanceof CalcError && pattern.test(e.message));
  fails(['gold', 'red', 'violet', 'yellow'], /read from the other end/);
  fails(['black', 'red', 'red', 'gold'], /never black/);
  fails(['red', 'red'], /3 to 6 bands/);
  fails(['red', 'red', 'red', 'red', 'red', 'red', 'red'], /3 to 6 bands/);
  fails(['red', 'red', 'red', 'white'], /not a tolerance color/);
  fails(['red', 'red', 'red', 'red', 'brown', 'white'], /temperature coefficient/);
  fails(['red', 'pink', 'red'], /not a band color/);
});

test('decodeReply shows range and flags non-standard values', () => {
  const r = decodeReply(['yellow', 'violet', 'red', 'gold']);
  assert.equal(r.result[0], '4.7 kΩ ±5%');
  assert.equal(r.details?.[0], 'Range 4.465 kΩ to 4.935 kΩ');
  assert.deepEqual(r.notes, []);
  // 4.6k is not an E24 value: probably misread.
  assert.match(decodeReply(['yellow', 'blue', 'red', 'gold']).notes?.[0] ?? '', /not a standard E24/);
});

test('encodes values to 4 and 5 band colors', () => {
  assert.deepEqual(encodeBands(4700, 2, 'gold'), { bands: ['yellow', 'violet', 'red', 'gold'], shown: 4700, exact: true });
  assert.deepEqual(encodeBands(4700, 3, 'brown'), { bands: ['yellow', 'violet', 'black', 'brown', 'brown'], shown: 4700, exact: true });
  assert.deepEqual(encodeBands(220, 2, 'gold')?.bands, ['red', 'red', 'brown', 'gold']);
  assert.deepEqual(encodeBands(10, 2, 'gold')?.bands, ['brown', 'black', 'black', 'gold']);
  assert.deepEqual(encodeBands(4.7, 2, 'gold')?.bands, ['yellow', 'violet', 'gold', 'gold']);
  assert.deepEqual(encodeBands(0.47, 2, 'gold')?.bands, ['yellow', 'violet', 'silver', 'gold']);
  assert.deepEqual(encodeBands(1e6, 2, 'gold')?.bands, ['brown', 'black', 'green', 'gold']);
  assert.equal(encodeBands(0.47, 3, 'brown'), null); // 5-band can't go below 1 ohm
  const rounded = encodeBands(4750, 2, 'gold');
  assert.equal(rounded?.shown, 4800);
  assert.equal(rounded?.exact, false);
  assert.deepEqual(encodeBands(9960, 2, 'gold')?.bands, ['brown', 'black', 'orange', 'gold']); // rounds up a decade
});

test('encodeReply lists nearest standard values', () => {
  const r = encodeReply('4k7');
  assert.equal(r.result[0], '4-band ±5%: yellow, violet, red, gold');
  assert.equal(r.details?.[0], 'Nearest standard: E12 4.7 kΩ, E24 4.7 kΩ, E96 4.75 kΩ (+1.06%)');
  assert.throws(() => encodeReply('0.01'), /0.1 Ω to 99 GΩ/);
  assert.throws(() => encodeReply('abc'), /Example/);
});
