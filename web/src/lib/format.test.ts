import { describe, expect, it } from 'vitest';

import {
  DASH,
  NBSP,
  formatBytes,
  formatCompact,
  formatDate,
  formatDeltaPoints,
  formatDuration,
  formatElapsed,
  formatMonth,
  formatNumber,
  formatParams,
  formatPercent,
  formatRate,
  formatRelative,
  formatWithUnit,
} from './format';

describe('formatNumber', () => {
  it('uses automatic precision by magnitude', () => {
    expect(formatNumber(1234.5, 'en')).toBe('1,235');
    expect(formatNumber(12.345, 'en')).toBe('12.3');
    expect(formatNumber(1.2345, 'en')).toBe('1.23');
  });

  it('follows the locale separators', () => {
    expect(formatNumber(1234.5, 'pt-BR', { maxDigits: 1 })).toBe('1.234,5');
  });

  it('renders a dash for missing values', () => {
    expect(formatNumber(undefined, 'en')).toBe(DASH);
    expect(formatNumber(Number.NaN, 'en')).toBe(DASH);
  });

  it('compacts large values', () => {
    expect(formatCompact(1284, 'en')).toBe('1,284');
    expect(formatCompact(12_840, 'en')).toBe('12.8K');
  });
});

describe('percent and deltas', () => {
  it('formats fractions as percentages', () => {
    expect(formatPercent(0.431, 'en')).toBe('43.1%');
    expect(formatPercent(0.431, 'pt-BR')).toBe('43,1%');
    expect(formatPercent(0.5, 'en', 0)).toBe('50%');
  });

  it('formats signed percentage points with a typographic minus', () => {
    expect(formatDeltaPoints(0.031, 'en')).toBe(`+3.1${NBSP}pp`);
    expect(formatDeltaPoints(-0.02, 'en')).toBe(`−2.0${NBSP}pp`);
    expect(formatDeltaPoints(0.0001, 'en')).toBe(`±0.0${NBSP}pp`);
  });
});

describe('sizes and units', () => {
  it('uses decimal units by default and a no-break space', () => {
    expect(formatBytes(1_840_000_000, 'en')).toBe(`1.8${NBSP}GB`);
    expect(formatBytes(512, 'en')).toBe(`512${NBSP}B`);
    expect(formatBytes(1_840_000_000, 'pt-BR')).toBe(`1,8${NBSP}GB`);
  });

  it('supports binary units for memory', () => {
    expect(formatBytes(8 * 1024 ** 3, 'en', { binary: true, digits: 0 })).toBe(`8${NBSP}GB`);
  });

  it('formats parameter counts', () => {
    expect(formatParams(1.73, 'en')).toBe(`1.73${NBSP}B`);
    expect(formatParams(0.486, 'en')).toBe(`486${NBSP}M`);
    expect(formatParams(0, 'en')).toBe(DASH);
  });

  it('formats rates and units', () => {
    expect(formatRate(12_400_000, 'en')).toBe(`12.4${NBSP}MB/s`);
    expect(formatWithUnit(182.4, 'tok/s', 'en')).toBe(`182${NBSP}tok/s`);
  });
});

describe('durations', () => {
  it('picks a readable unit', () => {
    expect(formatDuration(850, 'en')).toBe(`850${NBSP}ms`);
    expect(formatDuration(4200, 'en')).toBe(`4.2${NBSP}s`);
    expect(formatDuration(42_000, 'en')).toBe(`42${NBSP}s`);
    expect(formatDuration(200_000, 'en')).toBe(`3${NBSP}min 20${NBSP}s`);
    expect(formatDuration(180_000, 'en')).toBe(`3${NBSP}min`);
    expect(formatDuration(3_900_000, 'en')).toBe(`1${NBSP}h 05${NBSP}min`);
  });

  it('labels elapsed time in whole seconds', () => {
    expect(formatElapsed(0, 'en')).toBe(`0${NBSP}s`);
    expect(formatElapsed(400, 'en')).toBe(`0${NBSP}s`);
    expect(formatElapsed(30_200, 'en')).toBe(`30${NBSP}s`);
    expect(formatElapsed(90_000, 'en')).toBe(`1${NBSP}min 30${NBSP}s`);
    expect(formatElapsed(-5, 'en')).toBe(DASH);
  });

  it('rejects negative or missing values', () => {
    expect(formatDuration(-1, 'en')).toBe(DASH);
    expect(formatDuration(undefined, 'en')).toBe(DASH);
  });
});

describe('dates', () => {
  it('reads date-only strings as UTC days', () => {
    expect(formatDate('2026-10-24', 'en')).toBe('Oct 24, 2026');
    expect(formatMonth('2026-10-24', 'en')).toBe('Oct 2026');
  });

  it('formats relative times and falls back to a date after a week', () => {
    const now = Date.parse('2026-12-05T12:00:00Z');
    expect(formatRelative('2026-12-05T11:57:00Z', 'en', now)).toBe('3 minutes ago');
    expect(formatRelative('2026-12-05T11:59:50Z', 'en', now)).toBe('now');
    expect(formatRelative('2026-11-01T12:00:00Z', 'en', now)).toBe(formatDate('2026-11-01T12:00:00.000Z', 'en'));
    expect(formatRelative('nonsense', 'en', now)).toBe(DASH);
  });
});
