import type { ModelKind } from '../api/types';
import { DASH, formatBytes, formatNumber, formatWithUnit, type Locale } from './format';

export type MetricUnit = 'tps' | 'ips' | 'ms' | 's' | 'joule' | 'watt' | 'percent' | 'bytes' | 'count';
export type Better = 'higher' | 'lower' | 'none';

export interface SpeedMetricDef {
  key: string;
  unit: MetricUnit;
  better: Better;
  group: 'speed' | 'efficiency';
}

/** Speed-task metric keys for LLMs, in display order. */
export const LLM_SPEED_METRICS: readonly SpeedMetricDef[] = [
  { key: 'tg_tps', unit: 'tps', better: 'higher', group: 'speed' },
  { key: 'pp_tps', unit: 'tps', better: 'higher', group: 'speed' },
  { key: 'ttft_ms', unit: 'ms', better: 'lower', group: 'speed' },
  { key: 'e2e_ms', unit: 'ms', better: 'lower', group: 'speed' },
  { key: 'concurrent_tps', unit: 'tps', better: 'higher', group: 'speed' },
  { key: 'load_s', unit: 's', better: 'lower', group: 'speed' },
  { key: 'energy_j_per_token', unit: 'joule', better: 'lower', group: 'efficiency' },
  { key: 'avg_power_w', unit: 'watt', better: 'none', group: 'efficiency' },
  { key: 'gpu_util_avg', unit: 'percent', better: 'none', group: 'efficiency' },
  { key: 'vram_peak_bytes', unit: 'bytes', better: 'lower', group: 'efficiency' },
];

/** Speed-task metric keys for decision models, in display order. */
export const DECISION_SPEED_METRICS: readonly SpeedMetricDef[] = [
  { key: 'items_per_sec', unit: 'ips', better: 'higher', group: 'speed' },
  { key: 'best_batch_size', unit: 'count', better: 'none', group: 'speed' },
  { key: 'best_concurrency', unit: 'count', better: 'none', group: 'speed' },
  { key: 'items_per_sec_b1', unit: 'ips', better: 'higher', group: 'speed' },
  { key: 'items_per_sec_b4', unit: 'ips', better: 'higher', group: 'speed' },
  { key: 'items_per_sec_b8', unit: 'ips', better: 'higher', group: 'speed' },
  { key: 'items_per_sec_b16', unit: 'ips', better: 'higher', group: 'speed' },
  { key: 'items_per_sec_b32', unit: 'ips', better: 'higher', group: 'speed' },
  { key: 'latency_p50_ms', unit: 'ms', better: 'lower', group: 'speed' },
  { key: 'latency_p95_ms', unit: 'ms', better: 'lower', group: 'speed' },
  { key: 'energy_j_per_item', unit: 'joule', better: 'lower', group: 'efficiency' },
  { key: 'avg_power_w', unit: 'watt', better: 'none', group: 'efficiency' },
  { key: 'gpu_util_avg', unit: 'percent', better: 'none', group: 'efficiency' },
  { key: 'vram_peak_bytes', unit: 'bytes', better: 'lower', group: 'efficiency' },
];

export function speedMetricsFor(kind: ModelKind): readonly SpeedMetricDef[] {
  return kind === 'llm' ? LLM_SPEED_METRICS : DECISION_SPEED_METRICS;
}

/** The headline speed metric used on the leaderboard x-axis. */
export function headlineSpeedKey(kind: ModelKind): string {
  return kind === 'llm' ? 'tg_tps' : 'items_per_sec';
}

const UNIT_LABEL: Record<Exclude<MetricUnit, 'bytes' | 'percent' | 'count'>, string> = {
  tps: 'tok/s',
  ips: 'items/s',
  ms: 'ms',
  s: 's',
  joule: 'J',
  watt: 'W',
};

export function formatMetric(unit: MetricUnit, value: number | undefined, locale: Locale): string {
  if (value === undefined || !Number.isFinite(value)) return DASH;
  switch (unit) {
    case 'bytes':
      return formatBytes(value, locale, { binary: true, digits: 1 });
    case 'percent': {
      const percent = value <= 1 ? value * 100 : value;
      return `${formatNumber(percent, locale, { maxDigits: 0 })}%`;
    }
    case 'count':
      return formatNumber(value, locale, { maxDigits: 0 });
    case 'ips':
      return formatWithUnit(value, locale === 'pt-BR' ? 'itens/s' : 'items/s', locale);
    case 'joule':
      return formatWithUnit(value, UNIT_LABEL.joule, locale, value < 1 ? 3 : 2);
    default:
      return formatWithUnit(value, UNIT_LABEL[unit], locale);
  }
}

/** Index of the best value (ties: first), or -1 when there is no "better" direction or < 2 values. */
export function bestIndex(values: ReadonlyArray<number | undefined>, better: Better): number {
  if (better === 'none') return -1;
  let best = -1;
  let count = 0;
  values.forEach((value, index) => {
    if (value === undefined || !Number.isFinite(value)) return;
    count += 1;
    if (best === -1) {
      best = index;
      return;
    }
    const current = values[best]!;
    if (better === 'higher' ? value > current : value < current) best = index;
  });
  return count >= 2 ? best : -1;
}
