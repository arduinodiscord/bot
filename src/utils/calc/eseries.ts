/** IEC 60063 preferred values, as integer mantissas for one decade. */
export const E_SERIES = {
  E12: [10, 12, 15, 18, 22, 27, 33, 39, 47, 56, 68, 82],
  E24: [10, 11, 12, 13, 15, 16, 18, 20, 22, 24, 27, 30, 33, 36, 39, 43, 47, 51, 56, 62, 68, 75, 82, 91],
  E96: [
    100, 102, 105, 107, 110, 113, 115, 118, 121, 124, 127, 130, 133, 137, 140, 143, 147, 150, 154, 158, 162, 165,
    169, 174, 178, 182, 187, 191, 196, 200, 205, 210, 215, 221, 226, 232, 237, 243, 249, 255, 261, 267, 274, 280,
    287, 294, 301, 309, 316, 324, 332, 340, 348, 357, 365, 374, 383, 392, 402, 412, 422, 432, 442, 453, 464, 475,
    487, 499, 511, 523, 536, 549, 562, 576, 590, 604, 619, 634, 649, 665, 681, 698, 715, 732, 750, 768, 787, 806,
    825, 845, 866, 887, 909, 931, 953, 976,
  ],
} as const;

export type ESeries = keyof typeof E_SERIES;
export const E_SERIES_NAMES = Object.keys(E_SERIES) as ESeries[];

/** Every value of a series from 10^lowExp up to (not including) 10^highExp, without float noise. */
export function seriesValues(series: ESeries, lowExp: number, highExp: number): number[] {
  const mantissas = E_SERIES[series];
  const digits = String(mantissas[0]).length - 1; // 10 -> 1, 100 -> 2
  const out: number[] = [];
  for (let e = lowExp; e < highExp; e++)
    for (const m of mantissas) out.push(Number(`${m}e${e - digits}`));
  return out;
}

/** Candidates in the decades around `value`. */
function around(series: ESeries, value: number): number[] {
  const e = Math.floor(Math.log10(value));
  return seriesValues(series, e - 1, e + 2);
}

/** The standard value closest to `value` (smallest relative error). */
export function nearestStandard(value: number, series: ESeries): number {
  let best = NaN;
  let bestErr = Infinity;
  for (const c of around(series, value)) {
    const err = Math.abs(c - value) / value;
    if (err < bestErr - 1e-12) {
      best = c;
      bestErr = err;
    }
  }
  return best;
}

/** The smallest standard value >= `value` (a tiny tolerance absorbs float noise). */
export function standardAtLeast(value: number, series: ESeries): number {
  return around(series, value).find((c) => c >= value * (1 - 1e-9)) as number;
}

/** The largest standard value <= `value`. */
export function standardAtMost(value: number, series: ESeries): number {
  const list = around(series, value);
  for (let i = list.length - 1; i >= 0; i--) if (list[i] <= value * (1 + 1e-9)) return list[i];
  return list[0];
}
