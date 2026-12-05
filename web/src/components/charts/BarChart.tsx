import { useId, useState, type KeyboardEvent, type PointerEvent } from 'react';

import { useI18n } from '../../i18n/core';
import { cx } from '../../lib/env';
import { keyToIndex } from '../../lib/keyboard';
import { ChartTooltip, LiveReadout } from './parts';
import { BAR_THICKNESS, chartColors, ROW_HEIGHT } from './palette';
import { barPath, linearScale } from './scales';
import { useElementWidth } from './useElementWidth';

export interface BarDatum {
  id: string;
  label: string;
  /** Value in domain units (0..1 for scores). */
  value: number;
  /** 95% confidence interval, drawn as a whisker. */
  ci?: [number, number];
  /** Extra tooltip line, e.g. "43 of 100 correct". */
  detail?: string;
}

const AXIS_HEIGHT = 24;

/**
 * Horizontal bars, one series (identity comes from the row labels, so one
 * color). Thin bars with a 4px rounded data end on a square baseline, CI
 * whiskers, hairline grid. Rows are real text; the SVG is decorative.
 */
export function BarChart({
  data,
  label,
  formatValue,
  formatCi,
  domain = [0, 1],
  ticks = [0, 0.25, 0.5, 0.75, 1],
  formatTick,
}: {
  data: readonly BarDatum[];
  label: string;
  formatValue: (value: number) => string;
  formatCi?: (low: number, high: number) => string;
  domain?: [number, number];
  ticks?: number[];
  formatTick?: (value: number) => string;
}) {
  const { t } = useI18n();
  const [plotRef, plotWidth] = useElementWidth<HTMLDivElement>();
  const [active, setActive] = useState<number | null>(null);
  const hintId = useId();

  const pad = 10;
  const x = linearScale(domain, [pad, Math.max(pad, plotWidth - pad)]);
  const height = data.length * ROW_HEIGHT + AXIS_HEIGHT;
  const activeDatum = active !== null ? data[active] : undefined;

  const describe = (datum: BarDatum) =>
    [
      `${datum.label}: ${formatValue(datum.value)}`,
      datum.ci && formatCi ? formatCi(datum.ci[0], datum.ci[1]) : '',
      datum.detail ?? '',
    ]
      .filter(Boolean)
      .join(', ');

  const onPointerMove = (event: PointerEvent<HTMLDivElement>) => {
    const rect = event.currentTarget.getBoundingClientRect();
    const index = Math.floor((event.clientY - rect.top) / ROW_HEIGHT);
    setActive(index >= 0 && index < data.length ? index : null);
  };

  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (event.key === 'Escape') {
      setActive(null);
      return;
    }
    const next = keyToIndex(event.key, active ?? -1, data.length);
    if (next === null) return;
    event.preventDefault();
    setActive(next);
  };

  return (
    <div
      className="barchart"
      role="group"
      aria-label={label}
      aria-describedby={hintId}
      tabIndex={0}
      onPointerMove={onPointerMove}
      onPointerLeave={() => setActive(null)}
      onKeyDown={onKeyDown}
      onFocus={() => setActive((value) => value ?? 0)}
      onBlur={() => setActive(null)}
    >
      <span id={hintId} className="sr-only">
        {t('chart.keyboardHint')}
      </span>
      <div className="barchart__labels">
        {data.map((datum, index) => (
          <div
            key={datum.id}
            className={cx('barchart__label', active === index && 'is-active')}
            style={{ height: ROW_HEIGHT }}
            title={datum.label}
          >
            {datum.label}
          </div>
        ))}
      </div>
      <div className="barchart__values">
        {data.map((datum, index) => (
          <div key={datum.id} className={cx('barchart__value tabular', active === index && 'is-active')} style={{ height: ROW_HEIGHT }}>
            {formatValue(datum.value)}
          </div>
        ))}
      </div>
      <div className="barchart__plot" ref={plotRef} style={{ height }}>
        {plotWidth > 0 ? (
          <svg width={plotWidth} height={height} aria-hidden="true">
            {ticks.map((tick) => (
              <g key={tick}>
                <line
                  x1={x(tick)}
                  x2={x(tick)}
                  y1={0}
                  y2={data.length * ROW_HEIGHT}
                  stroke={tick === domain[0] ? chartColors.axis : chartColors.grid}
                  strokeWidth={1}
                  shapeRendering="crispEdges"
                />
                <text x={x(tick)} y={height - 6} textAnchor="middle" className="chart__tick">
                  {formatTick ? formatTick(tick) : formatValue(tick)}
                </text>
              </g>
            ))}
            {data.map((datum, index) => {
              const top = index * ROW_HEIGHT;
              const barY = top + (ROW_HEIGHT - BAR_THICKNESS) / 2;
              const center = top + ROW_HEIGHT / 2;
              const value = Math.min(domain[1], Math.max(domain[0], datum.value));
              return (
                <g key={datum.id}>
                  {active === index ? (
                    <rect x={0} y={top + 2} width={plotWidth} height={ROW_HEIGHT - 4} rx={6} fill="var(--fill-2)" />
                  ) : null}
                  <path d={barPath(x(domain[0]), x(value), barY, BAR_THICKNESS)} fill={chartColors.series1} />
                  {datum.ci ? (
                    <g stroke={chartColors.ink2} strokeWidth={1.5} strokeLinecap="round">
                      <line x1={x(datum.ci[0])} x2={x(datum.ci[1])} y1={center} y2={center} />
                      <line x1={x(datum.ci[0])} x2={x(datum.ci[0])} y1={center - 5} y2={center + 5} />
                      <line x1={x(datum.ci[1])} x2={x(datum.ci[1])} y1={center - 5} y2={center + 5} />
                    </g>
                  ) : null}
                </g>
              );
            })}
          </svg>
        ) : null}
        {activeDatum && active !== null ? (
          <ChartTooltip x={x(Math.min(domain[1], activeDatum.ci?.[1] ?? activeDatum.value))} y={active * ROW_HEIGHT + ROW_HEIGHT / 2} containerWidth={plotWidth}>
            <span className="chart-tooltip__label">{activeDatum.label}</span>
            <span className="chart-tooltip__value">{formatValue(activeDatum.value)}</span>
            {activeDatum.ci && formatCi ? <span className="chart-tooltip__meta">{formatCi(activeDatum.ci[0], activeDatum.ci[1])}</span> : null}
            {activeDatum.detail ? <span className="chart-tooltip__meta">{activeDatum.detail}</span> : null}
          </ChartTooltip>
        ) : null}
      </div>
      <LiveReadout text={activeDatum ? describe(activeDatum) : ''} />
    </div>
  );
}
