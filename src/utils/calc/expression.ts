import { CalcError, fmtNum, fmtSI, type CalcReply } from './format';
import { SI_PREFIX, scaleLiteral } from './si';

/**
 * A small, safe math evaluator: tokenizer + recursive-descent parser that
 * evaluates as it parses. No eval/Function/vm; only the grammar below.
 *
 *   or      := and ('|' and)*
 *   and     := shift ('&' shift)*
 *   shift   := add (('<<' | '>>') add)*
 *   add     := mul (('+' | '-') mul)*
 *   mul     := unary (('*' | '/' | '%') unary)*
 *   unary   := ('-' | '+' | '~') unary | power
 *   power   := primary (('^' | '**') unary)?        (right-associative)
 *   primary := number | name | name '(' args ')' | '(' or ')'
 *
 * Precedence follows C/Python for the bitwise operators; ^ is power, use
 * xor(a, b) for exclusive or.
 */

export const MAX_EXPRESSION_LENGTH = 200;
const MAX_DEPTH = 32;

type Token =
  | { kind: 'num'; value: number; text: string }
  | { kind: 'name'; name: string }
  | { kind: 'op'; op: string };

const OPS = ['**', '<<', '>>', '+', '-', '*', '/', '%', '^', '&', '|', '~', '(', ')', ','];
const IDENT_CHAR = /[A-Za-z0-9_µμ]/;

export function tokenize(src: string): Token[] {
  const tokens: Token[] = [];
  let i = 0;
  while (i < src.length) {
    const ch = src[i];
    if (/\s/.test(ch)) {
      i++;
      continue;
    }
    const rest = src.slice(i);

    const radix = /^0([xXbBoO])([0-9A-Za-z]+)/.exec(rest);
    if (radix) {
      const kind = radix[1].toLowerCase() as 'x' | 'b' | 'o';
      const base = { x: 16, b: 2, o: 8 }[kind];
      const digits = radix[2];
      const valid = { x: /^[0-9a-fA-F]+$/, b: /^[01]+$/, o: /^[0-7]+$/ }[kind];
      if (!valid.test(digits)) throw new CalcError(`"${radix[0]}" is not a valid base-${base} number.`);
      const value = Number(BigInt(`0${radix[1].toLowerCase()}${digits}`));
      if (!Number.isSafeInteger(value)) throw new CalcError(`"${radix[0]}" is too large (max 2^53).`);
      tokens.push({ kind: 'num', value, text: radix[0] });
      i += radix[0].length;
      continue;
    }

    const dec = /^(?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?/.exec(rest);
    if (dec) {
      let literal = dec[0];
      let scale = 1;
      let len = literal.length;
      const after = src.slice(i + len);
      if (/^meg/i.test(after) && !IDENT_CHAR.test(after[3] ?? '')) {
        scale = 1e6;
        len += 3;
      } else if (SI_PREFIX[after[0]] !== undefined && !IDENT_CHAR.test(after[1] ?? '')) {
        scale = SI_PREFIX[after[0]];
        len += 1;
      }
      const value = scaleLiteral(literal, scale);
      literal = src.slice(i, i + len);
      if (!Number.isFinite(value)) throw new CalcError(`"${literal}" is out of range.`);
      tokens.push({ kind: 'num', value, text: literal });
      i += len;
      continue;
    }

    const ident = /^[A-Za-z_][A-Za-z0-9_]*/.exec(rest);
    if (ident) {
      tokens.push({ kind: 'name', name: ident[0].toLowerCase() });
      i += ident[0].length;
      continue;
    }

    const op = OPS.find((o) => rest.startsWith(o));
    if (op) {
      tokens.push({ kind: 'op', op });
      i += op.length;
      continue;
    }

    throw new CalcError(`Unexpected character ${JSON.stringify(ch)} at position ${i + 1}.`);
  }
  return tokens;
}

const CONSTANTS: Record<string, number> = { pi: Math.PI, e: Math.E };

const DEG = Math.PI / 180;

/** sin/cos of an angle in degrees, exact at multiples of 90. */
function sinDeg(x: number): number {
  const r = ((x % 360) + 360) % 360;
  if (r === 0 || r === 180) return 0;
  if (r === 90) return 1;
  if (r === 270) return -1;
  return Math.sin(r * DEG);
}
const cosDeg = (x: number) => sinDeg(x + 90);
function tanDeg(x: number): number {
  const r = ((x % 180) + 180) % 180;
  if (r === 90) throw new CalcError(`tand(${fmtNum(x, 12)}) is undefined.`);
  if (r === 0) return 0;
  if (r === 45) return 1;
  if (r === 135) return -1;
  return Math.tan(r * DEG);
}

/** C-style round: halves away from zero. */
function roundTo(x: number, digits = 0): number {
  if (!Number.isInteger(digits) || digits < 0 || digits > 12)
    throw new CalcError('round(x, n): n must be a whole number from 0 to 12.');
  const f = 10 ** digits;
  return (Math.sign(x) * Math.round(Math.abs(x) * f)) / f;
}

function toInt(x: number, what: string): bigint {
  if (!Number.isSafeInteger(x)) throw new CalcError(`${what} needs whole numbers up to 2^53 (got ${fmtNum(x, 12)}).`);
  return BigInt(x);
}

function fromInt(x: bigint): number {
  const n = Number(x);
  if (!Number.isSafeInteger(n)) throw new CalcError('Bitwise result is too large (over 2^53).');
  return n;
}

interface Fn {
  min: number;
  max: number;
  run: (...args: number[]) => number;
}

const domain = (ok: boolean, msg: string) => {
  if (!ok) throw new CalcError(msg);
};

const FUNCTIONS: Record<string, Fn> = {
  sqrt: { min: 1, max: 1, run: (x) => (domain(x >= 0, "sqrt() of a negative number isn't real."), Math.sqrt(x)) },
  abs: { min: 1, max: 1, run: Math.abs },
  log10: { min: 1, max: 1, run: (x) => (domain(x > 0, 'log10() needs a positive number.'), Math.log10(x)) },
  ln: { min: 1, max: 1, run: (x) => (domain(x > 0, 'ln() needs a positive number.'), Math.log(x)) },
  log: { min: 1, max: 1, run: (x) => (domain(x > 0, 'log() needs a positive number.'), Math.log(x)) },
  log2: { min: 1, max: 1, run: (x) => (domain(x > 0, 'log2() needs a positive number.'), Math.log2(x)) },
  exp: { min: 1, max: 1, run: Math.exp },
  sin: { min: 1, max: 1, run: Math.sin },
  cos: { min: 1, max: 1, run: Math.cos },
  tan: { min: 1, max: 1, run: Math.tan },
  asin: { min: 1, max: 1, run: (x) => (domain(Math.abs(x) <= 1, 'asin() needs a value from -1 to 1.'), Math.asin(x)) },
  acos: { min: 1, max: 1, run: (x) => (domain(Math.abs(x) <= 1, 'acos() needs a value from -1 to 1.'), Math.acos(x)) },
  atan: { min: 1, max: 1, run: Math.atan },
  sind: { min: 1, max: 1, run: sinDeg },
  cosd: { min: 1, max: 1, run: cosDeg },
  tand: { min: 1, max: 1, run: tanDeg },
  round: { min: 1, max: 2, run: (x, n) => roundTo(x, n) },
  floor: { min: 1, max: 1, run: Math.floor },
  ceil: { min: 1, max: 1, run: Math.ceil },
  min: { min: 1, max: 20, run: Math.min },
  max: { min: 1, max: 20, run: Math.max },
  xor: { min: 2, max: 2, run: (a, b) => fromInt(toInt(a, 'xor()') ^ toInt(b, 'xor()')) },
};

export const FUNCTION_NAMES = Object.keys(FUNCTIONS);

class Parser {
  private pos = 0;
  private depth = 0;
  public usedLog = false;
  /** Bitwise operators or hex/binary/octal literals were used. */
  public usedBits = false;

  public constructor(private readonly tokens: Token[]) {
    this.usedBits = tokens.some(
      (t) => (t.kind === 'num' && /^0[xbo]/i.test(t.text)) || (t.kind === 'op' && ['&', '|', '~', '<<', '>>'].includes(t.op)) || (t.kind === 'name' && t.name === 'xor')
    );
  }

  private peek(): Token | undefined {
    return this.tokens[this.pos];
  }

  private isOp(...ops: string[]): string | null {
    const t = this.peek();
    return t?.kind === 'op' && ops.includes(t.op) ? t.op : null;
  }

  private expect(op: string): void {
    if (!this.isOp(op)) throw new CalcError(`Expected "${op}" ${this.where()}.`);
    this.pos++;
  }

  private where(): string {
    const t = this.peek();
    if (!t) return 'at the end';
    return `before ${describe(t)}`;
  }

  private enter(): void {
    if (++this.depth > MAX_DEPTH) throw new CalcError(`Too deeply nested (max ${MAX_DEPTH} levels).`);
  }

  public parse(): number {
    if (this.tokens.length === 0) throw new CalcError('The expression is empty.');
    const value = this.or();
    const t = this.peek();
    if (t) {
      if (t.kind !== 'op' || t.op === '(')
        throw new CalcError(`Missing operator ${this.where()}. Write 2*pi, not 2pi.`);
      throw new CalcError(`Unexpected ${describe(t)}.`);
    }
    return value;
  }

  private binary(next: () => number, ops: string[], apply: (op: string, a: number, b: number) => number): number {
    let left = next();
    let op: string | null;
    while ((op = this.isOp(...ops))) {
      this.pos++;
      left = apply(op, left, next());
    }
    return left;
  }

  private or(): number {
    return this.binary(() => this.and(), ['|'], (_, a, b) => fromInt(toInt(a, '|') | toInt(b, '|')));
  }

  private and(): number {
    return this.binary(() => this.shift(), ['&'], (_, a, b) => fromInt(toInt(a, '&') & toInt(b, '&')));
  }

  private shift(): number {
    return this.binary(() => this.add(), ['<<', '>>'], (op, a, b) => {
      const n = toInt(b, op);
      if (n < 0n || n > 63n) throw new CalcError(`Shift amount must be 0 to 63 (got ${n}).`);
      return fromInt(op === '<<' ? toInt(a, op) << n : toInt(a, op) >> n);
    });
  }

  private add(): number {
    return this.binary(() => this.mul(), ['+', '-'], (op, a, b) => (op === '+' ? a + b : a - b));
  }

  private mul(): number {
    return this.binary(() => this.unary(), ['*', '/', '%'], (op, a, b) => {
      if (op === '*') return a * b;
      if (b === 0) throw new CalcError(op === '/' ? 'Division by zero.' : 'Modulo by zero.');
      return op === '/' ? a / b : a % b;
    });
  }

  private unary(): number {
    const op = this.isOp('-', '+', '~');
    if (op) {
      this.pos++;
      this.enter();
      const v = this.unary();
      this.depth--;
      if (op === '-') return -v;
      if (op === '~') return fromInt(~toInt(v, '~'));
      return v;
    }
    return this.power();
  }

  private power(): number {
    const base = this.primary();
    if (this.isOp('^', '**')) {
      this.pos++;
      this.enter();
      const exp = this.unary();
      this.depth--;
      const v = base ** exp;
      if (Number.isNaN(v)) throw new CalcError("A negative number to a fractional power isn't real.");
      return v;
    }
    return base;
  }

  private primary(): number {
    const t = this.peek();
    if (!t) throw new CalcError('The expression ends too early.');
    this.pos++;
    if (t.kind === 'num') return t.value;
    if (t.kind === 'name') {
      if (this.isOp('(')) return this.call(t.name);
      if (Object.hasOwn(CONSTANTS, t.name)) return CONSTANTS[t.name];
      if (Object.hasOwn(FUNCTIONS, t.name)) throw new CalcError(`${t.name} is a function: write ${t.name}(x).`);
      throw new CalcError(`Unknown name "${t.name.slice(0, 20)}". Constants: pi, e.`);
    }
    if (t.op === '(') {
      this.enter();
      const v = this.or();
      this.expect(')');
      this.depth--;
      return v;
    }
    throw new CalcError(`Unexpected ${describe(t)}${t.op === ')' ? '' : ' (missing a number?)'}.`);
  }

  private call(name: string): number {
    const fn = Object.hasOwn(FUNCTIONS, name) ? FUNCTIONS[name] : undefined;
    if (!fn) throw new CalcError(`Unknown function "${name.slice(0, 20)}".`);
    if (name === 'log') this.usedLog = true;
    this.expect('(');
    this.enter();
    const args: number[] = [];
    if (!this.isOp(')')) {
      args.push(this.or());
      while (this.isOp(',')) {
        this.pos++;
        args.push(this.or());
      }
    }
    this.expect(')');
    this.depth--;
    if (args.length < fn.min || args.length > fn.max) {
      const want = fn.min === fn.max ? `${fn.min}` : `${fn.min} to ${fn.max}`;
      throw new CalcError(`${name}() takes ${want} argument${fn.max === 1 ? '' : 's'}, got ${args.length}.`);
    }
    return fn.run(...args);
  }
}

function describe(t: Token): string {
  if (t.kind === 'num') return `"${t.text}"`;
  if (t.kind === 'name') return `"${t.name.slice(0, 20)}"`;
  return `"${t.op}"`;
}

export interface Evaluation {
  value: number;
  /** log() was used; it is the natural log, which surprises some people. */
  usedLog: boolean;
  /** Bitwise operators or radix literals were used (show two's complement for negatives). */
  usedBits: boolean;
}

/** Evaluate an expression. Throws CalcError on any invalid input. */
export function evaluate(src: string): Evaluation {
  if (src.length > MAX_EXPRESSION_LENGTH)
    throw new CalcError(`The expression is too long (max ${MAX_EXPRESSION_LENGTH} characters).`);
  const parser = new Parser(tokenize(src));
  const value = parser.parse();
  if (Number.isNaN(value)) throw new CalcError('The result is not a number.');
  if (!Number.isFinite(value)) throw new CalcError('The result is too large.');
  return { value: Object.is(value, -0) ? 0 : value, usedLog: parser.usedLog, usedBits: parser.usedBits };
}

/** Result lines: decimal, SI form when it helps, hex and binary for integers. */
export function formatResult(value: number, bitwise = false): string[] {
  const lines = [Number.isSafeInteger(value) ? String(value) : fmtNum(value, 12)];
  const abs = Math.abs(value);
  if (value !== 0 && (abs >= 1e4 || abs < 0.1)) {
    const eng = fmtSI(value, '', 6).replace(' ', '');
    if (eng !== lines[0]) lines[0] += ` (${eng})`;
  }
  if (Number.isSafeInteger(value)) {
    if (value >= 0) {
      lines.push(`hex 0x${value.toString(16).toUpperCase()}`);
      if (value < 2 ** 32) lines.push(`bin 0b${value.toString(2)}`);
    } else if (bitwise && value >= -(2 ** 31)) {
      lines.push(`hex 0x${(value >>> 0).toString(16).toUpperCase()} (32-bit two's complement)`);
    }
  }
  return lines;
}

export function expressionReply(src: string): CalcReply {
  const expr = src.trim();
  const { value, usedLog, usedBits } = evaluate(expr);
  const notes: string[] = [];
  if (usedLog) notes.push('log() is the natural log, as in C. Use log10() for base 10.');
  return {
    title: 'Expression',
    inputs: `\`${expr}\``,
    result: formatResult(value, usedBits),
    formula: 'Standard precedence; ^ is power, xor(a, b) is exclusive or; trig in radians (sind/cosd/tand for degrees).',
    notes,
  };
}
