import { useId, useState, type KeyboardEvent, type PointerEvent } from 'react';

import { useI18n } from '../../i18n/core';
import { cx } from '../../lib/env';
import { keyToIndex } from '../../lib/keyboard';
import { ChartTooltip, LiveReadout } from './parts';
import { chartColors, MARKER_RADIUS } from './palette';
import { linearScale, nearestIndex, niceMax, niceTicks, timeTicks } from './scales';
import { useElementWidth } from './useElementWidth';

export interface SeriesPoint {
  t: number;
  v: number | undefined;
}

interface DefinedPoint {
  t: number;
  v: number;
}

export interface TimeSeriesChartProps {
  points: readonly SeriesPoint[];
  /** Accessible name, e.g. "GPU utilization". */
  label: string;
  formatValue: (value: number) => string;
  formatTime: (t: number) => string;
  /** Formats x-axis ticks (defaults to formatTime). */
  formatTick?: (t: number) => string;
  /** Tick alignment origin (e.g. run start for elapsed-time ticks). */
  tickOrigin?: number;
  xDomain?: [number, number];
  yDomain?: [number, number];
  height?: number;
  /** `spark`: no axes; the parent shows the hovered reading via onActiveChange. */
  variant?: 'full' | 'spark';
  onActiveChange?: (point: DefinedPoint | null) => void;
  /** Break the line where readings are further apart than this. */
  gapMs?: number;
}

/**
 * Single-series line chart (2px line, 10% area wash, hairline grid) with a
 * crosshair + tooltip on hover and the same readout from the keyboard.
 * Telemetry is drawn as small multiples, never as a dual-axis chart.
 */
export function TimeSeriesChart({
  points,
  label,
  formatValue,
  formatTime,
  formatTick,
  tickOrigin = 0,
  xDomain,
  yDomain,
  height,
  variant = 'full',
  onActiveChange,
  gapMs = 5_000,
}: TimeSeriesChartProps) {
  const { t } = useI18n();
  const [ref, width] = useElementWidth<HTMLDivElement>();
  const [activeT, setActiveT] = useState<number | null>(null);
  const hintId = useId();
  const spark = variant === 'spark';
  const h = height ?? (spark ? 56 : 168);
  const margin = spark ? { top: 6, right: 6, bottom: 6, left: 6 } : { top: 12, right: 16, bottom: 26, left: 52 };

  const defined = points
    .filter((p): p is DefinedPoint => typeof p.v === 'number' && Number.isFinite(p.v))
    .filter((p) => !xDomain || (p.t >= xDomain[0] && p.t <= xDomain[1]))
    .sort((a, b) => a.t - b.t);

  const first = defined[0];
  const last = defined[defined.length - 1];
  const x0 = xDomain?.[0] ?? first?.t ?? 0;
  const x1Raw = xDomain?.[1] ?? last?.t ?? 1;
  const x1 = x1Raw > x0 ? x1Raw : x0 + 1000;
  const maxV = defined.reduce((m, p) => Math.max(m, p.v), 0);
  const yDom: [number, number] = yDomain ?? [0, niceMax(maxV * 1.1 || 1)];

  const innerW = Math.max(0, width - margin.left - margin.right);
  const innerH = Math.max(0, h - margin.top - margin.bottom);
  const x = linearScale([x0, x1], [margin.left, margin.left + innerW]);
  const y = linearScale(yDom, [margin.top + innerH, margin.top]);
  const baseline = y(yDom[0]);

  const { line, area } = buildPaths(defined, gapMs, (p) => [x(p.t), y(p.v)], baseline);

  const activeIndex = activeT === null ? -1 : nearestIndex(defined, activeT);
  const active = activeIndex >= 0 ? defined[activeIndex] : undefined;

  const setActive = (point: DefinedPoint | undefined | null) => {
    setActiveT(point ? point.t : null);
    onActiveChange?.(point ?? null);
  };

  const onPointerMove = (event: PointerEvent<HTMLDivElement>) => {
    if (defined.length === 0 || innerW <= 0) return;
    const rect = event.currentTarget.getBoundingClientRect();
    const px = Math.min(Math.max(event.clientX - rect.left, margin.left), margin.left + innerW);
    const index = nearestIndex(defined, x.invert(px));
    setActive(defined[index]);
  };

  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (event.key === 'Escape') {
      setActive(null);
      return;
    }
    const current = activeIndex >= 0 ? activeIndex : defined.length - 1;
    const next = keyToIndex(event.key, current, defined.length, { axis: 'horizontal' });
    if (next === null) return;
    event.preventDefault();
    setActive(defined[next]);
  };

  const yTicks = spark ? [] : niceTicks(yDom[0], yDom[1], 4);
  const xTicks = spark || innerW <= 0 ? [] : timeTicks(x0, x1, Math.max(2, Math.floor(innerW / 110)), tickOrigin);
  const readout = active ? `${formatTime(active.t)}: ${formatValue(active.v)}` : '';

  return (
    <div
      ref={ref}
      className={cx('chart', spark && 'chart--spark')}
      style={{ height: h }}
      role="group"
      aria-label={label}
      aria-describedby={hintId}
      tabIndex={defined.length > 0 ? 0 : -1}
      onPointerMove={onPointerMove}
      onPointerLeave={() => setActive(null)}
      onKeyDown={onKeyDown}
      onFocus={() => {
        if (!active && last) setActive(last);
      }}
      onBlur={() => setActive(null)}
    >
      <span id={hintId} className="sr-only">
        {defined.length > 0 ? t('chart.keyboardHint') : t('chart.noData')}
      </span>
      {width > 0 ? (
        <svg width={width} height={h} aria-hidden="true" className="chart__svg">
          {yTicks.map((tick) => (
            <g key={`y${tick}`}>
              <line
                x1={margin.left}
                x2={margin.left + innerW}
                y1={y(tick)}
                y2={y(tick)}
                stroke={tick === yDom[0] ? chartColors.axis : chartColors.grid}
                strokeWidth={1}
                shapeRendering="crispEdges"
              />
              <text x={margin.left - 8} y={y(tick)} dy="0.32em" textAnchor="end" className="chart__tick">
                {formatValue(tick)}
              </text>
            </g>
          ))}
          {xTicks.map((tick) => (
            <text key={`x${tick}`} x={x(tick)} y={h - 6} textAnchor="middle" className="chart__tick">
              {(formatTick ?? formatTime)(tick)}
            </text>
          ))}
          {spark ? (
            <line
              x1={margin.left}
              x2={margin.left + innerW}
              y1={baseline}
              y2={baseline}
              stroke={chartColors.grid}
              strokeWidth={1}
              shapeRendering="crispEdges"
            />
          ) : null}
          <path d={area} fill={chartColors.series1Wash} />
          <path d={line} fill="none" stroke={chartColors.series1} strokeWidth={2} strokeLinejoin="round" strokeLinecap="round" />
          {active ? (
            <g>
              <line
                x1={x(active.t)}
                x2={x(active.t)}
                y1={margin.top}
                y2={margin.top + innerH}
                stroke={chartColors.axis}
                strokeWidth={1}
                shapeRendering="crispEdges"
              />
              <circle
                cx={x(active.t)}
                cy={y(active.v)}
                r={MARKER_RADIUS - 1}
                fill={chartColors.series1}
                stroke={chartColors.surface}
                strokeWidth={2}
              />
            </g>
          ) : null}
        </svg>
      ) : null}
      {active && !spark ? (
        <ChartTooltip x={x(active.t)} y={y(active.v)} containerWidth={width}>
          <span className="chart-tooltip__label">{formatTime(active.t)}</span>
          <span className="chart-tooltip__value">{formatValue(active.v)}</span>
        </ChartTooltip>
      ) : null}
      {defined.length === 0 && !spark ? <div className="chart__empty">{t('chart.noData')}</div> : null}
      <LiveReadout text={readout} />
    </div>
  );
}

/** Line + area paths, broken into segments where readings are missing. */
function buildPaths(
  points: readonly DefinedPoint[],
  gapMs: number,
  project: (point: DefinedPoint) => [number, number],
  baseline: number,
): { line: string; area: string } {
  let line = '';
  let area = '';
  let segment: DefinedPoint[] = [];
  const flush = () => {
    if (segment.length === 0) return;
    const coords = segment.map((p) => {
      const [px, py] = project(p);
      return `${px.toFixed(1)},${py.toFixed(1)}`;
    });
    const firstX = project(segment[0]!)[0].toFixed(1);
    const lastX = project(segment[segment.length - 1]!)[0].toFixed(1);
    line += `M${coords.join('L')}`;
    area += `M${firstX},${baseline.toFixed(1)}L${coords.join('L')}L${lastX},${baseline.toFixed(1)}Z`;
    segment = [];
  };
  let prev: DefinedPoint | undefined;
  for (const point of points) {
    if (prev && point.t - prev.t > gapMs) flush();
    segment.push(point);
    prev = point;
  }
  flush();
  return { line, area };
}
