import { test } from 'node:test';
import assert from 'node:assert/strict';
import { evaluate, expressionReply, formatResult, MAX_EXPRESSION_LENGTH } from './expression';
import { CalcError } from './format';

const ev = (src: string) => evaluate(src).value;
const close = (actual: number, expected: number, rel = 1e-12) =>
  assert.ok(Math.abs(actual - expected) <= Math.abs(expected) * rel + 1e-15, `${actual} != ${expected}`);
const fails = (src: string, pattern: RegExp) =>
  assert.throws(() => evaluate(src), (e: unknown) => e instanceof CalcError && pattern.test(e.message), src);

test('arithmetic and precedence', () => {
  assert.equal(ev('1 + 2 * 3'), 7);
  assert.equal(ev('(1 + 2) * 3'), 9);
  assert.equal(ev('10 / 4'), 2.5);
  assert.equal(ev('10 - 2 - 3'), 5);
  assert.equal(ev('7 % 3'), 1);
  assert.equal(ev('2 ^ 10'), 1024);
  assert.equal(ev('2 ** 10'), 1024);
  assert.equal(ev('2 ^ 3 ^ 2'), 512); // right-associative
  assert.equal(ev('-2 ^ 2'), -4); // power binds tighter than unary minus
  assert.equal(ev('2 ^ -1'), 0.5);
  assert.equal(ev('--3'), 3);
  assert.equal(ev('+3'), 3);
  close(ev('0.1 + 0.2'), 0.3);
});

test('numbers: scientific notation, SI suffixes, radix literals', () => {
  assert.equal(ev('1e3'), 1000);
  assert.equal(ev('1.5E-3'), 0.0015);
  assert.equal(ev('4.7k'), 4700);
  assert.equal(ev('100n'), 1e-7);
  assert.equal(ev('2.2u'), 2.2e-6);
  assert.equal(ev('2.2µ'), 2.2e-6);
  assert.equal(ev('1meg'), 1e6);
  assert.equal(ev('5M'), 5e6);
  assert.equal(ev('10m'), 0.01);
  assert.equal(ev('3p'), 3e-12);
  assert.equal(ev('1G'), 1e9);
  assert.equal(ev('4.7k*2'), 9400);
  close(ev('5/(1k+2.2k)'), 5 / 3200);
  assert.equal(ev('0x1F'), 31);
  assert.equal(ev('0XFF'), 255);
  assert.equal(ev('0b1010'), 10);
  assert.equal(ev('0o17'), 15);
});

test('constants and functions', () => {
  close(ev('pi'), Math.PI);
  close(ev('e'), Math.E);
  close(ev('2*pi*1k*100n'), 2 * Math.PI * 1e-4);
  assert.equal(ev('sqrt(16)'), 4);
  assert.equal(ev('abs(-3)'), 3);
  assert.equal(ev('log10(1000)'), 3);
  close(ev('ln(e)'), 1);
  close(ev('log(e^2)'), 2);
  assert.equal(ev('log2(1024)'), 10);
  close(ev('exp(1)'), Math.E);
  close(ev('sin(pi/2)'), 1);
  close(ev('cos(0)'), 1);
  close(ev('atan(1)*4'), Math.PI);
  close(ev('asin(1)'), Math.PI / 2);
  close(ev('acos(0)'), Math.PI / 2);
  assert.equal(ev('sind(180)'), 0);
  assert.equal(ev('sind(90)'), 1);
  assert.equal(ev('cosd(90)'), 0);
  assert.equal(ev('cosd(-180)'), -1);
  close(ev('sind(30)'), 0.5);
  assert.equal(ev('tand(45)'), 1);
  assert.equal(ev('round(2.5)'), 3);
  assert.equal(ev('round(-2.5)'), -3);
  assert.equal(ev('round(3.14159, 2)'), 3.14);
  assert.equal(ev('floor(-1.5)'), -2);
  assert.equal(ev('ceil(1.2)'), 2);
  assert.equal(ev('min(3, 1, 2)'), 1);
  assert.equal(ev('max(3, 1, 2)'), 3);
  assert.equal(ev('SQRT(4)'), 2); // names are case-insensitive
});

test('bitwise operators for register work', () => {
  assert.equal(ev('0x0F & 0x3C'), 0x0c);
  assert.equal(ev('0x0F | 0x30'), 0x3f);
  assert.equal(ev('xor(0b1010, 0b0110)'), 0b1100);
  assert.equal(ev('~0x0F & 0xFF'), 0xf0);
  assert.equal(ev('1 << 5'), 32);
  assert.equal(ev('0x80 >> 7'), 1);
  assert.equal(ev('1<<5 | 0x0F'), 0x2f);
  assert.equal(ev('1 << 3 | 1 << 1'), 10);
  assert.equal(ev('1 + 1 << 2'), 8); // shift is below addition, as in C
  assert.equal(ev('6 & 3 | 8'), 10);
  assert.equal(ev('~0'), -1);
});

test('invalid input gives clear errors', () => {
  fails('', /empty/);
  fails('2pi', /Missing operator.*2\*pi/);
  fails('1 2', /Missing operator/);
  fails('(1', /Expected "\)"/);
  fails('1)', /Unexpected "\)"/);
  fails('1 +', /ends too early/);
  fails('* 2', /Unexpected "\*"/);
  fails('1/0', /Division by zero/);
  fails('5 % 0', /Modulo by zero/);
  fails('sqrt(-1)', /negative/);
  fails('ln(0)', /positive/);
  fails('asin(2)', /-1 to 1/);
  fails('(-8)^(1/3)', /fractional power/);
  fails('tand(90)', /undefined/);
  fails('foo', /Unknown name/);
  fails('foo(1)', /Unknown function/);
  fails('sqrt', /function: write sqrt\(x\)/);
  fails('sqrt(1, 2)', /takes 1 argument, got 2/);
  fails('min()', /takes 1 to 20 arguments, got 0/);
  fails('round(1, 0.5)', /whole number/);
  fails('1.5 & 1', /whole numbers/);
  fails('1 << -1', /Shift amount/);
  fails('1 << 60', /too large/);
  fails('0b102', /base-2/);
  fails('0xFFFFFFFFFFFFFFFF', /too large/);
  fails('10^400', /too large/);
  fails('`rm -rf`', /Unexpected character "`"/);
  fails('a = 1', /Unknown name|Unexpected character/);
  fails('constructor', /Unknown name/);
  fails('__proto__', /Unknown name/);
  fails('constructor(1)', /Unknown function/);
  fails('toString()', /Unknown function/);
  fails('hasOwnProperty', /Unknown name/);
  fails('process.exit()', /Unexpected character|Unknown name/);
});

test('limits length and nesting depth', () => {
  fails('1+'.repeat(MAX_EXPRESSION_LENGTH), /too long/);
  fails('('.repeat(40) + '1' + ')'.repeat(40), /nested/);
  fails('-'.repeat(40) + '1', /nested/);
  assert.equal(ev('('.repeat(20) + '1' + ')'.repeat(20)), 1);
});

test('formatResult shows SI form, and hex/binary for integers', () => {
  assert.deepEqual(formatResult(9400), ['9400', 'hex 0x24B8', 'bin 0b10010010111000']);
  assert.deepEqual(formatResult(0.00322265625), ['0.00322265625 (3.22266m)']);
  assert.deepEqual(formatResult(2.5), ['2.5']);
  assert.deepEqual(formatResult(-4), ['-4']);
  assert.deepEqual(formatResult(-16, true), ['-16', "hex 0xFFFFFFF0 (32-bit two's complement)"]);
  assert.deepEqual(formatResult(2 ** 40), ['1099511627776 (1.09951T)', 'hex 0x10000000000']);
});

test('expressionReply notes that log() is natural', () => {
  const reply = expressionReply(' log(100) ');
  assert.equal(reply.inputs, '`log(100)`');
  assert.equal(reply.result[0], '4.60517018599');
  assert.ok(reply.notes?.some((n) => /natural log/.test(n)));
  assert.deepEqual(expressionReply('log10(100)').notes, []);
});
