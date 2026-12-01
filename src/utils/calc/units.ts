import { CalcError, fmtNum, type CalcReply } from './format';
import { parseOptional, parseQuantity } from './si';

export const CONVERT_UNITS = ['mm', 'in', 'mil', 'C', 'F', 'dBm', 'mW', 'W'] as const;
export type ConvertUnit = (typeof CONVERT_UNITS)[number];

export const mmToIn = (mm: number) => mm / 25.4;
export const cToF = (c: number) => (c * 9) / 5 + 32;
export const fToC = (f: number) => ((f - 32) * 5) / 9;
export const dbmToMw = (dbm: number) => 10 ** (dbm / 10);
export const mwToDbm = (mw: number) => {
  if (!(mw > 0)) throw new CalcError('Power must be greater than 0 to convert to dBm.');
  return 10 * Math.log10(mw);
};

/** Convert a value to the related units. Returns label/value lines. */
export function convert(value: number, unit: ConvertUnit): string[] {
  switch (unit) {
    case 'mm':
      return [`${fmtNum(mmToIn(value), 5)} in`, `${fmtNum(value / 0.0254, 5)} mil`];
    case 'in':
      return [`${fmtNum(value * 25.4, 6)} mm`, `${fmtNum(value * 1000, 6)} mil`];
    case 'mil':
      return [`${fmtNum(value * 0.0254, 5)} mm`, `${fmtNum(value / 1000, 5)} in`];
    case 'C':
      if (value < -273.15) throw new CalcError('That is below absolute zero (-273.15 °C).');
      return [`${fmtNum(cToF(value), 5)} °F`, `${fmtNum(value + 273.15, 6)} K`];
    case 'F': {
      const c = fToC(value);
      if (c < -273.15) throw new CalcError('That is below absolute zero (-459.67 °F).');
      return [`${fmtNum(c, 5)} °C`, `${fmtNum(c + 273.15, 6)} K`];
    }
    case 'dBm': {
      const mw = dbmToMw(value);
      return [`${fmtNum(mw, 4)} mW`, `${fmtNum(mw / 1000, 4)} W`];
    }
    case 'mW':
      return [`${fmtNum(mwToDbm(value), 4)} dBm`];
    case 'W':
      return [`${fmtNum(mwToDbm(value * 1000), 4)} dBm`];
  }
}

const UNIT_SPELLINGS: Record<ConvertUnit, string[]> = {
  mm: ['mm'],
  in: ['in', 'inch', 'inches', '"'],
  mil: ['mil', 'mils'],
  C: ['°C', 'C'],
  F: ['°F', 'F'],
  dBm: ['dBm'],
  mW: ['mW'],
  W: ['W'],
};

const UNIT_LABEL: Record<ConvertUnit, string> = { mm: 'mm', in: 'in', mil: 'mil', C: '°C', F: '°F', dBm: 'dBm', mW: 'mW', W: 'W' };

const FORMULA: Record<ConvertUnit, string> = {
  mm: '1 in = 25.4 mm, 1 mil = 0.001 in',
  in: '1 in = 25.4 mm, 1 mil = 0.001 in',
  mil: '1 in = 25.4 mm, 1 mil = 0.001 in',
  C: '°F = °C × 9/5 + 32, K = °C + 273.15',
  F: '°C = (°F - 32) × 5/9',
  dBm: 'mW = 10^(dBm / 10)',
  mW: 'dBm = 10 × log10(mW)',
  W: 'dBm = 10 × log10(W × 1000)',
};

export function convertReply(input: { value: string; unit: string }): CalcReply {
  const unit = input.unit as ConvertUnit;
  if (!CONVERT_UNITS.includes(unit)) throw new CalcError(`Unit must be one of ${CONVERT_UNITS.join(', ')}.`);
  const value = parseQuantity(input.value, { name: 'Value', units: UNIT_SPELLINGS[unit], example: '25.4' });
  return {
    title: 'Unit conversion',
    inputs: `${fmtNum(value, 8)} ${UNIT_LABEL[unit]}`,
    result: [convert(value, unit).join(' = ')],
    formula: FORMULA[unit],
    notes: [],
  };
}

/** AWG diameter in mm: 0.127 × 92^((36 - n) / 39). 0000 (4/0) is n = -3. */
export const awgDiameter = (n: number) => 0.127 * 92 ** ((36 - n) / 39);
/** The (fractional) gauge for a diameter in mm. */
export const awgFromDiameter = (mm: number) => 36 - (39 * Math.log(mm / 0.127)) / Math.log(92);
export const circleArea = (d: number) => (Math.PI / 4) * d * d;

/** Copper resistivity at 20 °C (IACS annealed), ohm·m. */
export const COPPER_RESISTIVITY = 1.724e-8;
/** Conservative current density for the rough capacity guide, A/mm². */
export const ROUGH_CURRENT_DENSITY = 3;

/** "22", "0", "00", "2/0", "0000", "4/0" -> gauge number (4/0 = -3). */
export function parseGauge(text: string): number {
  const t = text.trim().replace(/^awg\s*/i, '').replace(/\s*awg$/i, '');
  const slash = /^([1-4])\/0$/.exec(t);
  if (slash) return 1 - Number(slash[1]);
  if (/^0{1,4}$/.test(t)) return 1 - t.length;
  if (/^\d{1,2}$/.test(t)) {
    const n = Number(t);
    if (n <= 40) return n;
  }
  throw new CalcError('Gauge must be 0000 (4/0) to 40. Example: /calc awg gauge:22');
}

export const gaugeLabel = (n: number) => (n > 0 ? String(n) : n === 0 ? '0 (1/0)' : `${'0'.repeat(1 - n)} (${1 - n}/0)`);

export function awgReply(input: { gauge?: string | null; mm?: string | null; mm2?: string | null }): CalcReply {
  const given = [input.gauge, input.mm, input.mm2].filter((x) => x !== null && x !== undefined && x.trim() !== '');
  if (given.length !== 1) throw new CalcError('Give one of gauge, mm (diameter) or mm2 (area). Example: /calc awg gauge:22');

  let n: number;
  let inputs: string;
  let fromSize: number | null = null;
  if (input.gauge && input.gauge.trim()) {
    n = parseGauge(input.gauge);
    inputs = `${gaugeLabel(n)} AWG`;
  } else {
    const mm = parseOptional(input.mm, { name: 'Diameter', units: ['mm'], example: '0.64' });
    const mm2 = parseOptional(input.mm2, { name: 'Area', units: ['mm2', 'mm²'], example: '0.5' });
    const d = mm ?? Math.sqrt((4 * (mm2 as number)) / Math.PI);
    if (!(d > 0)) throw new CalcError('Size must be greater than 0.');
    fromSize = awgFromDiameter(d);
    n = Math.round(fromSize);
    if (n < -3 || n > 40) throw new CalcError('That size is outside the AWG table (4/0 to 40).');
    inputs = mm !== null ? `${fmtNum(mm)} mm diameter` : `${fmtNum(mm2 as number)} mm² area`;
  }

  const d = awgDiameter(n);
  const area = circleArea(d);
  const ohmPerM = COPPER_RESISTIVITY / (area * 1e-6);
  const result = [`${gaugeLabel(n)} AWG: ${fmtNum(d, 4)} mm diameter, ${fmtNum(area, 4)} mm²`];
  if (fromSize !== null) result.unshift(`Nearest gauge ${gaugeLabel(n)} (exact ${fmtNum(fromSize, 3)})`);
  return {
    title: 'Wire gauge',
    inputs,
    result,
    details: [
      `Copper resistance ${fmtNum(ohmPerM * 1000, 4)} mΩ/m at 20 °C`,
      `Rough capacity about ${fmtNum(area * ROUGH_CURRENT_DENSITY, 2)} A (${ROUGH_CURRENT_DENSITY} A/mm²)`,
    ],
    formula: 'd = 0.127 mm × 92^((36 - AWG) / 39), A = π/4 × d²',
    notes: ['Current capacity is approximate and conservative for bundled wire; short runs in open air carry more. Check the wire rating.'],
  };
}
