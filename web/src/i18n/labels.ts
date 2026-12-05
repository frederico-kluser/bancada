import { en, type MessageKey } from './en';

/** True when `key` is a known message key. */
export function isMessageKey(key: string): key is MessageKey {
  return Object.prototype.hasOwnProperty.call(en, key);
}

/** Localized metric name ("metric.tg_tps" → "Generation"), or the raw key when unknown. */
export function metricLabel(t: (key: MessageKey) => string, metric: string): string {
  const key = `metric.${metric}`;
  return isMessageKey(key) ? t(key) : metric;
}
