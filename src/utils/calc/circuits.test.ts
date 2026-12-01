import { test } from 'node:test';
import assert from 'node:assert/strict';
import { ohmReply, solveOhm } from './ohm';
import { LED_VF, ledReply, ledResistor } from './led';
import { dividerOut, dividerPairs, dividerReply } from './divider';
import { chargeTime, chargedAfter, cutoff, rcReply, timeConstant } from './rc';
import { CalcError } from './format';

const close = (actual: number, expected: number, rel = 1e-9) =>
  assert.ok(Math.abs(actual - expected) <= Math.abs(expected) * rel, `${actual} != ${expected}`);

test("Ohm's law from every pair", () => {
  const expected = { v: 12, i: 0.5, r: 24, p: 6 };
  const keys = ['v', 'i', 'r', 'p'] as const;
  for (let a = 0; a < 4; a++)
    for (let b = a + 1; b < 4; b++) {
      const s = solveOhm({ [keys[a]]: expected[keys[a]], [keys[b]]: expected[keys[b]] });
      for (const k of keys) close(s[k], expected[k]);
    }
});

test("Ohm's law rejects the wrong number of inputs and non-positive values", () => {
  assert.throws(() => solveOhm({ v: 5 }), /exactly two.*\/calc ohm v:5 r:220/);
  assert.throws(() => solveOhm({ v: 5, i: 1, r: 5 }), /exactly two/);
  assert.throws(() => solveOhm({ v: 5, r: 0 }), /R must be greater than 0/);
  assert.throws(() => solveOhm({ v: -5, r: 10 }), CalcError);
});

test('ohmReply formats with SI units and a wattage note', () => {
  const r = ohmReply({ v: '5', r: '220' });
  assert.equal(r.inputs, 'V = 5 V, R = 220 Ω');
  assert.deepEqual(r.result, ['I = 22.73 mA, P = 113.6 mW']);
  assert.match(r.notes?.[0] ?? '', /1\/4 W/);
});

test('LED resistor: textbook 5 V red at 20 mA is 150 ohm', () => {
  const r = ledResistor(5, 2, 0.02);
  close(r.exact, 150);
  close(r.power, 0.06);
  assert.throws(() => ledResistor(3, 3.2, 0.02), /must be higher/);
  assert.throws(() => ledResistor(5, 2, 0), CalcError);
});

test('ledReply picks standard values above and adds the right notes', () => {
  const r = ledReply({ supply: '5', color: 'red' });
  assert.equal(r.result[0], 'R = 150 Ω');
  assert.match(r.details?.[0] ?? '', /E12 150 Ω/);
  assert.ok(r.notes?.some((n) => /5 to 10 mA/.test(n)));

  const blue = ledReply({ supply: '5', color: 'blue', current: '10' });
  assert.equal(blue.result[0], 'R = 200 Ω');
  assert.match(blue.details?.[0] ?? '', /E12 220 Ω .*E24 200 Ω/);
  assert.ok(blue.notes?.some((n) => /3\.0 to 3\.2 V/.test(n)));

  assert.ok(ledReply({ supply: '5', color: 'green' }).notes?.some((n) => /true green/.test(n)));
  assert.ok(ledReply({ supply: '5', current: '30' }).notes?.some((n) => /Arduino pin/.test(n)));
  assert.equal(ledReply({ supply: '12', vf: '3.2', current: '20m' }).result[0], 'R = 440 Ω');
  assert.throws(() => ledReply({ supply: '5', current: '20A' }), /in mA/);
  assert.equal(LED_VF.red, 2.0);
});

test('voltage divider output and pair search', () => {
  close(dividerOut(5, 10e3, 20e3), 10 / 3);
  close(dividerOut(12, 10e3, 4.7e3), (12 * 4.7) / 14.7);
  const pairs = dividerPairs(5, 3.3, 'E24');
  assert.equal(pairs.length, 3);
  for (const p of pairs) {
    close(p.vout, dividerOut(5, p.r1, p.r2));
    assert.ok(Math.abs(p.error) < 0.01);
  }
  assert.ok(Math.abs(pairs[0].error) <= Math.abs(pairs[1].error));
  const e12 = dividerPairs(5, 2.5, 'E12');
  assert.equal(e12[0].error, 0); // equal resistors are exact
  assert.throws(() => dividerPairs(3.3, 5, 'E24'), /lower voltage/);
});

test('dividerReply modes', () => {
  assert.equal(dividerReply({ vin: '5', r1: '10k', r2: '20k' }).result[0], 'Vout = 3.333 V');
  const level = dividerReply({ vin: '5', vout: '3.3' });
  assert.ok(level.notes?.some((n) => /level shifter/.test(n)));
  assert.ok(level.notes?.some((n) => /Output impedance/.test(n)));
  const solve = dividerReply({ vin: '12', vout: '5', r1: '10k' });
  assert.equal(solve.result[0], 'R2 = 7.143 kΩ');
  assert.equal(dividerReply({ vin: '12', vout: '5', r2: '10k' }).result[0], 'R1 = 14 kΩ');
  assert.throws(() => dividerReply({ vin: '5' }), /Example: \/calc divider/);
  assert.throws(() => dividerReply({ vin: '5', vout: '6' }), /below Vin/);
  assert.throws(() => dividerReply({ vin: '5', vout: '3', r1: '1k', r2: '1k' }), /not all three/);
});

test('RC time constant, cutoff and charge time', () => {
  close(timeConstant(10e3, 100e-9), 1e-3);
  close(cutoff(10e3, 100e-9), 159.15494309189535);
  close(cutoff(1e3, 1e-6), 159.15494309189535);
  close(chargeTime(10e3, 100e-9, 63.212055882855765), 1e-3);
  close(chargeTime(1, 1, 99.32620530009145), 5);
  close(chargedAfter(1), 63.212055882855765);
  close(chargedAfter(3), 95.02129316321360);
  close(chargedAfter(5), 99.32620530009145);
  assert.throws(() => chargeTime(1, 1, 100), /between 0 and 100/);
  assert.throws(() => chargeTime(1, 1, 0), /between 0 and 100/);
});

test('rcReply solves for C or R from fc', () => {
  const c = rcReply({ r: '10k', fc: '1k' });
  assert.equal(c.result[0], 'C = 15.92 nF (nearest E12 15 nF)');
  const r = rcReply({ c: '100n', fc: '1k' });
  assert.equal(r.result[0], 'R = 1.592 kΩ (nearest E24 1.6 kΩ)');
  const t = rcReply({ r: '10k', c: '100n', percent: '90' });
  assert.deepEqual(t.result, ['tau = 1 ms, fc = 159.2 Hz', 'Charge to 90%: 2.303 ms']);
  assert.throws(() => rcReply({ r: '10k' }), /Example: \/calc rc/);
  assert.throws(() => rcReply({ r: '10k', c: '1u', fc: '1k' }), /Example/);
  assert.throws(() => rcReply({ r: '0', c: '1u' }), /greater than 0/);
});
