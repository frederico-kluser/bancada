import { useId, useState, type KeyboardEvent, type PointerEvent } from 'react';

import { useI18n } from '../../i18n/core';
import { keyToIndex } from '../../lib/keyboard';
import { paretoFrontier } from '../../lib/pareto';
import { ChartLegend, ChartTooltip, LiveReadout } from './parts';
import { chartColors, MARKER_RADIUS } from './palette';
import { linearScale, logDomain, logScale, logTicks, niceTicks, type Scale } from './scales';
import { useElementWidth } from './useElementWidth';

export interface ScatterDatum {
  id: string;
  label: string;
  /** Speed: higher is better. */
  x: number;
  /** Accuracy 0..1: higher is better. */
  y: number;
  /** Extra tooltip line (e.g. parameter count). */
  detail?: string;
}

const MARGIN = { top: 34, right: 28, bottom: 46, left: 56 };
const HIT_RADIUS = 16;

/**
 * Accuracy vs speed. Emphasis form: models on the Pareto frontier are blue,
 * joined by a 2px line and labelled directly; the rest are gray. Log x-axis
 * when speeds span more than 10×.
 */
export function ParetoScatter({
  data,
  label,
  xLabel,
  yLabel,
  formatX,
  formatY,
  frontierLabel,
  othersLabel,
  height = 340,
}: {
  data: readonly ScatterDatum[];
  label: string;
  xLabel: string;
  yLabel: string;
  formatX: (value: number) => string;
  formatY: (value: number) => string;
  frontierLabel: string;
  othersLabel: string;
  height?: number;
}) {
  const { t } = useI18n();
  const [ref, width] = useElementWidth<HTMLDivElement>();
  const [activeId, setActiveId] = useState<string | null>(null);
  const hintId = useId();

  const points = data.filter((d) => d.x > 0 && Number.isFinite(d.x) && Number.isFinite(d.y));
  const frontier = paretoFrontier(points);
  const frontierIds = new Set(frontier.map((p) => p.id));
  const ordered = [...points].sort((a, b) => a.x - b.x);

  const xs = points.map((p) => p.x);
  const ys = points.map((p) => p.y);
  const xMin = Math.min(...xs);
  const xMax = Math.max(...xs);
  const useLog = xMin > 0 && xMax / xMin > 10;
  const innerW = Math.max(0, width - MARGIN.left - MARGIN.right);
  const innerH = height - MARGIN.top - MARGIN.bottom;
  const xRange: [number, number] = [MARGIN.left, MARGIN.left + innerW];

  let x: Scale;
  let xTicks: number[];
  if (useLog) {
    const domain = logDomain(xMin, xMax);
    x = logScale(domain, xRange);
    xTicks = logTicks(domain[0], domain[1]);
  } else {
    const hi = xMax * 1.12 || 1;
    const lo = Math.max(0, xMin - (xMax - xMin) * 0.25 - hi * 0.05);
    x = linearScale([lo, hi], xRange);
    xTicks = niceTicks(lo, hi, Math.max(2, Math.floor(innerW / 160)));
  }

  const yLo = Math.max(0, Math.floor((Math.min(...ys) - 0.06) * 10) / 10);
  const yHi = Math.min(1, Math.ceil((Math.max(...ys) + 0.06) * 10) / 10);
  const y = linearScale([yLo, yHi], [MARGIN.top + innerH, MARGIN.top]);
  const yTicks = niceTicks(yLo, yHi, 4);

  const active = points.find((p) => p.id === activeId);
  const frontierPath = frontier.map((p, i) => `${i === 0 ? 'M' : 'L'}${x(p.x).toFixed(1)},${y(p.y).toFixed(1)}`).join('');

  const onPointerMove = (event: PointerEvent<HTMLDivElement>) => {
    const rect = event.currentTarget.getBoundingClientRect();
    const px = event.clientX - rect.left;
    const py = event.clientY - rect.top;
    let best: ScatterDatum | undefined;
    let bestDist = HIT_RADIUS;
    for (const point of points) {
      const dist = Math.hypot(x(point.x) - px, y(point.y) - py);
      if (dist <= bestDist) {
        best = point;
        bestDist = dist;
      }
    }
    setActiveId(best?.id ?? null);
  };

  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (event.key === 'Escape') {
      setActiveId(null);
      return;
    }
    const next = keyToIndex(event.key, ordered.findIndex((p) => p.id === activeId), ordered.length);
    if (next === null) return;
    event.preventDefault();
    setActiveId(ordered[next]?.id ?? null);
  };

  const describe = (point: ScatterDatum) =>
    [point.label, `${yLabel}: ${formatY(point.y)}`, formatX(point.x), point.detail ?? '', frontierIds.has(point.id) ? frontierLabel : '']
      .filter(Boolean)
      .join(', ');

  return (
    <div className="scatter">
      <ChartLegend
        items={[
          { label: frontierLabel, color: chartColors.series1 },
          { label: othersLabel, color: chartColors.muted },
        ]}
      />
      <div
        ref={ref}
        className="chart chart--scatter"
        style={{ height }}
        role="group"
        aria-label={label}
        aria-describedby={hintId}
        tabIndex={0}
        onPointerMove={onPointerMove}
        onPointerLeave={() => setActiveId(null)}
        onKeyDown={onKeyDown}
        onFocus={() => setActiveId((id) => id ?? ordered[ordered.length - 1]?.id ?? null)}
        onBlur={() => setActiveId(null)}
      >
        <span id={hintId} className="sr-only">
          {t('chart.keyboardHint')}
        </span>
        {width > 0 ? (
          <svg width={width} height={height} aria-hidden="true">
            {yTicks.map((tick) => (
              <g key={`y${tick}`}>
                <line
                  x1={MARGIN.left}
                  x2={MARGIN.left + innerW}
                  y1={y(tick)}
                  y2={y(tick)}
                  stroke={chartColors.grid}
                  strokeWidth={1}
                  shapeRendering="crispEdges"
                />
                <text x={MARGIN.left - 10} y={y(tick)} dy="0.32em" textAnchor="end" className="chart__tick">
                  {formatY(tick)}
                </text>
              </g>
            ))}
            <line
              x1={MARGIN.left}
              x2={MARGIN.left + innerW}
              y1={MARGIN.top + innerH}
              y2={MARGIN.top + innerH}
              stroke={chartColors.axis}
              strokeWidth={1}
              shapeRendering="crispEdges"
            />
            {xTicks.map((tick) => (
              <text key={`x${tick}`} x={x(tick)} y={MARGIN.top + innerH + 18} textAnchor="middle" className="chart__tick">
                {formatX(tick)}
              </text>
            ))}
            <text x={MARGIN.left + innerW} y={height - 6} textAnchor="end" className="chart__axis-title">
              {useLog ? `${xLabel} · ${t('chart.logScale')}` : xLabel} →
            </text>
            <text x={MARGIN.left - 10} y={MARGIN.top - 18} textAnchor="start" className="chart__axis-title">
              ↑ {yLabel}
            </text>
            {frontier.length > 1 ? (
              <path d={frontierPath} fill="none" stroke={chartColors.series1} strokeWidth={2} strokeLinejoin="round" opacity={0.55} />
            ) : null}
            {points
              .filter((p) => !frontierIds.has(p.id))
              .map((p) => (
                <circle
                  key={p.id}
                  cx={x(p.x)}
                  cy={y(p.y)}
                  r={MARKER_RADIUS - 0.5}
                  fill={chartColors.muted}
                  stroke={chartColors.surface}
                  strokeWidth={2}
                />
              ))}
            {frontier.map((p) => {
              const px = x(p.x);
              const nearRight = px > MARGIN.left + innerW - 120;
              return (
                <g key={p.id}>
                  <circle cx={px} cy={y(p.y)} r={MARKER_RADIUS} fill={chartColors.series1} stroke={chartColors.surface} strokeWidth={2} />
                  <text
                    x={nearRight ? px - 10 : px + 10}
                    y={y(p.y) - 10}
                    textAnchor={nearRight ? 'end' : 'start'}
                    className="chart__label"
                  >
                    {p.label}
                  </text>
                </g>
              );
            })}
            {active ? (
              <circle
                cx={x(active.x)}
                cy={y(active.y)}
                r={MARKER_RADIUS + 4}
                fill="none"
                stroke={frontierIds.has(active.id) ? chartColors.series1 : chartColors.ink2}
                strokeWidth={2}
              />
            ) : null}
          </svg>
        ) : null}
        {active ? (
          <ChartTooltip x={x(active.x)} y={y(active.y)} containerWidth={width}>
            <span className="chart-tooltip__label">{active.label}</span>
            <span className="chart-tooltip__value">{formatY(active.y)}</span>
            <span className="chart-tooltip__meta">{formatX(active.x)}</span>
            {active.detail ? <span className="chart-tooltip__meta">{active.detail}</span> : null}
            {frontierIds.has(active.id) ? <span className="chart-tooltip__meta">{frontierLabel}</span> : null}
          </ChartTooltip>
        ) : null}
        <LiveReadout text={active ? describe(active) : ''} />
      </div>
    </div>
  );
}
