/**
 * Locale-aware formatters. Every number shown in the UI goes through here so
 * units, separators and precision stay consistent across pages.
 * A no-break space (U+00A0) always separates a value from its unit.
 */
export type Locale = 'en' | 'pt-BR';

export const NBSP = ' ';
export const DASH = '—';

const numberFormats = new Map<string, Intl.NumberFormat>();

function nf(locale: Locale, options: Intl.NumberFormatOptions): Intl.NumberFormat {
  const key = `${locale}|${JSON.stringify(options)}`;
  let format = numberFormats.get(key);
  if (!format) {
    format = new Intl.NumberFormat(locale, options);
    numberFormats.set(key, format);
  }
  return format;
}

function isNum(value: number | null | undefined): value is number {
  return typeof value === 'number' && Number.isFinite(value);
}

/** Auto precision: 0 decimals from 100, 1 from 10, else 2 (unless overridden). */
export function autoDigits(value: number): number {
  const abs = Math.abs(value);
  if (abs >= 100) return 0;
  if (abs >= 10) return 1;
  return 2;
}

export function formatNumber(
  value: number | null | undefined,
  locale: Locale,
  options: { maxDigits?: number; minDigits?: number } = {},
): string {
  if (!isNum(value)) return DASH;
  const max = options.maxDigits ?? autoDigits(value);
  const min = Math.min(options.minDigits ?? 0, max);
  return nf(locale, { maximumFractionDigits: max, minimumFractionDigits: min }).format(value);
}

/** 1 284 -> "1.3K" style, for axis ticks and dense tiles. */
export function formatCompact(value: number | null | undefined, locale: Locale): string {
  if (!isNum(value)) return DASH;
  if (Math.abs(value) < 10_000) return formatNumber(value, locale, { maxDigits: Math.abs(value) < 10 ? 1 : 0 });
  return nf(locale, { notation: 'compact', maximumFractionDigits: 1 }).format(value);
}

/** Fraction (0..1) -> percent string. */
export function formatPercent(fraction: number | null | undefined, locale: Locale, digits = 1): string {
  if (!isNum(fraction)) return DASH;
  return nf(locale, {
    style: 'percent',
    minimumFractionDigits: digits,
    maximumFractionDigits: digits,
  }).format(fraction);
}

/** Percentage points between two fractions, signed: "+3.1 pp". */
export function formatDeltaPoints(deltaFraction: number | null | undefined, locale: Locale): string {
  if (!isNum(deltaFraction)) return DASH;
  const points = deltaFraction * 100;
  const sign = points > 0.05 ? '+' : points < -0.05 ? '−' : '±';
  return `${sign}${formatNumber(Math.abs(points), locale, { maxDigits: 1, minDigits: 1 })}${NBSP}pp`;
}

const BYTE_UNITS = ['B', 'KB', 'MB', 'GB', 'TB'] as const;

/**
 * Bytes -> "1.8 GB". Decimal (1000) by default — matches Hugging Face file sizes.
 * Pass `binary: true` for memory (VRAM/RAM), shown with the same labels as the OS does.
 */
export function formatBytes(
  bytes: number | null | undefined,
  locale: Locale,
  options: { binary?: boolean; digits?: number } = {},
): string {
  if (!isNum(bytes) || bytes < 0) return DASH;
  const base = options.binary ? 1024 : 1000;
  let value = bytes;
  let unit = 0;
  while (value >= base && unit < BYTE_UNITS.length - 1) {
    value /= base;
    unit += 1;
  }
  const digits = options.digits ?? (unit === 0 || value >= 100 ? 0 : 1);
  return `${formatNumber(value, locale, { maxDigits: digits })}${NBSP}${BYTE_UNITS[unit]}`;
}

/** Billions of parameters -> "1.73 B" / "486 M". */
export function formatParams(paramsB: number | null | undefined, locale: Locale): string {
  if (!isNum(paramsB) || paramsB <= 0) return DASH;
  if (paramsB >= 1) return `${formatNumber(paramsB, locale, { maxDigits: 2 })}${NBSP}B`;
  return `${formatNumber(Math.round(paramsB * 1000), locale, { maxDigits: 0 })}${NBSP}M`;
}

/** Milliseconds -> "850 ms", "4.2 s", "3 min 20 s", "1 h 05 min". */
/** Elapsed time for chart axes and tooltips: whole seconds and up, so the origin reads "0 s". */
export function formatElapsed(ms: number | null | undefined, locale: Locale): string {
  if (!isNum(ms) || ms < 0) return DASH;
  const seconds = Math.round(ms / 1000);
  return seconds === 0 ? `0${NBSP}s` : formatDuration(seconds * 1000, locale);
}

export function formatDuration(ms: number | null | undefined, locale: Locale): string {
  if (!isNum(ms) || ms < 0) return DASH;
  if (ms < 1000) return `${formatNumber(Math.round(ms), locale, { maxDigits: 0 })}${NBSP}ms`;
  const totalSeconds = ms / 1000;
  if (totalSeconds < 60) {
    return `${formatNumber(totalSeconds, locale, { maxDigits: totalSeconds < 10 ? 1 : 0 })}${NBSP}s`;
  }
  const rounded = Math.round(totalSeconds);
  const hours = Math.floor(rounded / 3600);
  const minutes = Math.floor((rounded % 3600) / 60);
  const seconds = rounded % 60;
  if (hours > 0) return `${hours}${NBSP}h ${String(minutes).padStart(2, '0')}${NBSP}min`;
  return seconds > 0 ? `${minutes}${NBSP}min ${seconds}${NBSP}s` : `${minutes}${NBSP}min`;
}

/** Value with a unit suffix: formatWithUnit(182.4, "tok/s") -> "182 tok/s". */
export function formatWithUnit(
  value: number | null | undefined,
  unit: string,
  locale: Locale,
  digits?: number,
): string {
  if (!isNum(value)) return DASH;
  return `${formatNumber(value, locale, digits === undefined ? {} : { maxDigits: digits })}${NBSP}${unit}`;
}

const dateFormats = new Map<string, Intl.DateTimeFormat>();

function df(locale: Locale, options: Intl.DateTimeFormatOptions): Intl.DateTimeFormat {
  const key = `${locale}|${JSON.stringify(options)}`;
  let format = dateFormats.get(key);
  if (!format) {
    format = new Intl.DateTimeFormat(locale, options);
    dateFormats.set(key, format);
  }
  return format;
}

function toDate(iso: string | number | null | undefined): Date | null {
  if (iso === null || iso === undefined || iso === '') return null;
  const date = new Date(iso);
  return Number.isNaN(date.getTime()) ? null : date;
}

/** ISO date -> "Oct 24, 2026" / "24 de out. de 2026". Date-only strings are read as UTC. */
export function formatDate(iso: string | null | undefined, locale: Locale): string {
  const date = toDate(iso);
  if (!date) return DASH;
  const dateOnly = typeof iso === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(iso);
  return df(locale, { dateStyle: 'medium', ...(dateOnly ? { timeZone: 'UTC' } : {}) }).format(date);
}

/** ISO date -> "Oct 2026" / "out. de 2026". */
export function formatMonth(iso: string | null | undefined, locale: Locale): string {
  const date = toDate(iso);
  if (!date) return DASH;
  return df(locale, { month: 'short', year: 'numeric', timeZone: 'UTC' }).format(date);
}

export function formatDateTime(iso: string | number | null | undefined, locale: Locale): string {
  const date = toDate(iso);
  if (!date) return DASH;
  return df(locale, { dateStyle: 'medium', timeStyle: 'short' }).format(date);
}

export function formatClock(epochMs: number | null | undefined, locale: Locale): string {
  const date = toDate(epochMs);
  if (!date) return DASH;
  return df(locale, { hour: '2-digit', minute: '2-digit', second: '2-digit' }).format(date);
}

const relativeFormats = new Map<Locale, Intl.RelativeTimeFormat>();

/** "3 minutes ago" / "há 3 minutos"; falls back to a date after a week. */
export function formatRelative(iso: string | null | undefined, locale: Locale, now = Date.now()): string {
  const date = toDate(iso);
  if (!date) return DASH;
  let rtf = relativeFormats.get(locale);
  if (!rtf) {
    rtf = new Intl.RelativeTimeFormat(locale, { numeric: 'auto' });
    relativeFormats.set(locale, rtf);
  }
  const diffSeconds = Math.round((date.getTime() - now) / 1000);
  const abs = Math.abs(diffSeconds);
  if (abs < 45) return rtf.format(0, 'second');
  if (abs < 45 * 60) return rtf.format(Math.round(diffSeconds / 60), 'minute');
  if (abs < 22 * 3600) return rtf.format(Math.round(diffSeconds / 3600), 'hour');
  if (abs < 7 * 86400) return rtf.format(Math.round(diffSeconds / 86400), 'day');
  return formatDate(date.toISOString(), locale);
}

/** Bytes per second -> "12.4 MB/s". */
export function formatRate(bytesPerSec: number | null | undefined, locale: Locale): string {
  if (!isNum(bytesPerSec) || bytesPerSec <= 0) return DASH;
  return `${formatBytes(bytesPerSec, locale)}/s`;
}
