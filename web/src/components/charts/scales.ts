/** Minimal scale + tick helpers for the hand-written SVG charts. */

export interface Scale {
  (value: number): number;
  invert: (px: number) => number;
  domain: [number, number];
  range: [number, number];
  log: boolean;
}

export function linearScale(domain: [number, number], range: [number, number]): Scale {
  const [d0, d1] = domain;
  const [r0, r1] = range;
  const span = d1 - d0 || 1;
  const scale = ((value: number) => r0 + ((value - d0) / span) * (r1 - r0)) as Scale;
  scale.invert = (px: number) => d0 + ((px - r0) / (r1 - r0 || 1)) * span;
  scale.domain = domain;
  scale.range = range;
  scale.log = false;
  return scale;
}

export function logScale(domain: [number, number], range: [number, number]): Scale {
  const d0 = Math.log10(Math.max(domain[0], Number.MIN_VALUE));
  const d1 = Math.log10(Math.max(domain[1], Number.MIN_VALUE));
  const [r0, r1] = range;
  const span = d1 - d0 || 1;
  const scale = ((value: number) => r0 + ((Math.log10(Math.max(value, Number.MIN_VALUE)) - d0) / span) * (r1 - r0)) as Scale;
  scale.invert = (px: number) => 10 ** (d0 + ((px - r0) / (r1 - r0 || 1)) * span);
  scale.domain = domain;
  scale.range = range;
  scale.log = true;
  return scale;
}

/** A "nice" step (1, 2 or 5 × 10^k) giving roughly `count` intervals over `span`. */
export function niceStep(span: number, count: number): number {
  if (!(span > 0) || !(count > 0)) return 1;
  const raw = span / count;
  const power = 10 ** Math.floor(Math.log10(raw));
  const fraction = raw / power;
  const nice = fraction <= 1 ? 1 : fraction <= 2 ? 2 : fraction <= 2.5 ? 2.5 : fraction <= 5 ? 5 : 10;
  return nice * power;
}

/** Ticks at nice round values (1, 2, 2.5 or 5 × 10^k apart) inside [min, max]. */
export function niceTicks(min: number, max: number, count = 4): number[] {
  if (!Number.isFinite(min) || !Number.isFinite(max)) return [];
  if (min === max) return [min];
  const step = niceStep(max - min, count);
  const start = Math.ceil(min / step - 1e-9) * step;
  const ticks: number[] = [];
  for (let value = start; value <= max + step * 1e-9; value += step) {
    // `+ 0` turns -0 into 0, which Intl would otherwise print as "-0".
    ticks.push(Math.round(value / step) * step + 0);
  }
  return ticks;
}

/** Extends max up to the next nice tick so the top gridline frames the data. */
export function niceMax(max: number, count = 4): number {
  if (!(max > 0)) return 1;
  const step = niceStep(max, count);
  return Math.ceil(max / step - 1e-9) * step;
}

/** Ticks for a log axis: 1, 2, 5 × 10^k inside the domain (only 1 × 10^k when dense). */
export function logTicks(min: number, max: number): number[] {
  if (!(min > 0) || !(max > min)) return min > 0 ? [min] : [];
  const lo = Math.floor(Math.log10(min));
  const hi = Math.ceil(Math.log10(max));
  const decades = hi - lo;
  const multipliers = decades > 3 ? [1] : decades > 1 ? [1, 3] : [1, 2, 5];
  const ticks: number[] = [];
  for (let power = lo; power <= hi; power += 1) {
    for (const m of multipliers) {
      const value = m * 10 ** power;
      if (value >= min * 0.999 && value <= max * 1.001) ticks.push(value);
    }
  }
  return ticks;
}

/** Padded log domain covering the data, snapped to 1/2/5 steps. */
export function logDomain(min: number, max: number): [number, number] {
  const lo = Math.max(min, Number.MIN_VALUE) / 1.4;
  const hi = max * 1.4;
  return [lo, hi];
}

const TIME_STEPS_MS = [
  1_000, 2_000, 5_000, 10_000, 15_000, 30_000, 60_000, 120_000, 300_000, 600_000, 900_000, 1_800_000, 3_600_000, 7_200_000,
];

/** Ticks at round time steps (relative to `origin`) over [start, end]. */
export function timeTicks(start: number, end: number, count = 4, origin = 0): number[] {
  const span = end - start;
  if (!(span > 0)) return [start];
  const step = TIME_STEPS_MS.find((s) => span / s <= count) ?? TIME_STEPS_MS[TIME_STEPS_MS.length - 1]!;
  const first = origin + Math.ceil((start - origin) / step) * step;
  const ticks: number[] = [];
  for (let t = first; t <= end; t += step) ticks.push(t);
  return ticks;
}

/** Index of the point whose `t` is closest to `target` (points sorted by t). */
export function nearestIndex(values: ReadonlyArray<{ t: number }>, target: number): number {
  if (values.length === 0) return -1;
  let lo = 0;
  let hi = values.length - 1;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (values[mid]!.t < target) lo = mid + 1;
    else hi = mid;
  }
  if (lo > 0 && Math.abs(values[lo - 1]!.t - target) <= Math.abs(values[lo]!.t - target)) return lo - 1;
  return lo;
}

/** Horizontal bar path with a rounded data end and a square baseline. */
export function barPath(x0: number, x1: number, y: number, height: number, radius = 4): string {
  const width = Math.max(0, x1 - x0);
  if (width === 0) return '';
  const r = Math.min(radius, width, height / 2);
  return [
    `M${x0},${y}`,
    `H${x1 - r}`,
    `Q${x1},${y} ${x1},${y + r}`,
    `V${y + height - r}`,
    `Q${x1},${y + height} ${x1 - r},${y + height}`,
    `H${x0}`,
    'Z',
  ].join('');
}
