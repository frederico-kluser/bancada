import { useId, useState, type KeyboardEvent, type PointerEvent } from 'react';

import { useI18n } from '../../i18n/core';
import { cx } from '../../lib/env';
import { keyToIndex } from '../../lib/keyboard';
import { ChartLegend, ChartTooltip, LiveReadout } from './parts';
import { chartColors, MARKER_RADIUS, ROW_HEIGHT } from './palette';
import { linearScale } from './scales';
import { useElementWidth } from './useElementWidth';

export interface DumbbellDatum {
  id: string;
  label: string;
  sublabel?: string;
  /** 0..1 */
  published: number;
  /** 0..1 */
  measured: number;
}

const AXIS_HEIGHT = 24;
const TICKS = [0, 0.25, 0.5, 0.75, 1];

/**
 * Published (hollow ring) vs measured (filled dot) on the same 0–100% axis.
 * Identity is carried by shape as well as color; the difference is printed.
 */
export function Dumbbell({
  data,
  label,
  publishedLabel,
  measuredLabel,
  formatValue,
  formatDelta,
}: {
  data: readonly DumbbellDatum[];
  label: string;
  publishedLabel: string;
  measuredLabel: string;
  formatValue: (value: number) => string;
  formatDelta: (delta: number) => string;
}) {
  const { t } = useI18n();
  const [plotRef, plotWidth] = useElementWidth<HTMLDivElement>();
  const [active, setActive] = useState<number | null>(null);
  const hintId = useId();
  const pad = 10;
  const x = linearScale([0, 1], [pad, Math.max(pad, plotWidth - pad)]);
  const height = data.length * ROW_HEIGHT + AXIS_HEIGHT;
  const activeDatum = active !== null ? data[active] : undefined;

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

  const describe = (d: DumbbellDatum) =>
    `${d.label}${d.sublabel ? ` · ${d.sublabel}` : ''}: ${publishedLabel} ${formatValue(d.published)}, ${measuredLabel} ${formatValue(d.measured)}, ${formatDelta(d.measured - d.published)}`;

  return (
    <div className="dumbbell">
      <ChartLegend
        items={[
          { label: publishedLabel, color: chartColors.ink2, shape: 'ring' },
          { label: measuredLabel, color: chartColors.series1 },
        ]}
      />
      <div
        className="barchart barchart--dumbbell"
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
          {data.map((d, index) => (
            <div key={d.id} className={cx('barchart__label barchart__label--two', active === index && 'is-active')} style={{ height: ROW_HEIGHT }}>
              <span>{d.label}</span>
              {d.sublabel ? <span className="barchart__sublabel">{d.sublabel}</span> : null}
            </div>
          ))}
        </div>
        <div className="barchart__plot" ref={plotRef} style={{ height }}>
          {plotWidth > 0 ? (
            <svg width={plotWidth} height={height} aria-hidden="true">
              {TICKS.map((tick) => (
                <g key={tick}>
                  <line
                    x1={x(tick)}
                    x2={x(tick)}
                    y1={0}
                    y2={data.length * ROW_HEIGHT}
                    stroke={tick === 0 ? chartColors.axis : chartColors.grid}
                    strokeWidth={1}
                    shapeRendering="crispEdges"
                  />
                  <text x={x(tick)} y={height - 6} textAnchor="middle" className="chart__tick">
                    {formatValue(tick)}
                  </text>
                </g>
              ))}
              {data.map((d, index) => {
                const cy = index * ROW_HEIGHT + ROW_HEIGHT / 2;
                return (
                  <g key={d.id}>
                    {active === index ? <rect x={0} y={index * ROW_HEIGHT + 2} width={plotWidth} height={ROW_HEIGHT - 4} rx={6} fill="var(--fill-2)" /> : null}
                    <line x1={x(d.published)} x2={x(d.measured)} y1={cy} y2={cy} stroke={chartColors.axis} strokeWidth={2} strokeLinecap="round" />
                    <circle cx={x(d.published)} cy={cy} r={MARKER_RADIUS - 0.5} fill={chartColors.surface} stroke={chartColors.ink2} strokeWidth={2} />
                    <circle cx={x(d.measured)} cy={cy} r={MARKER_RADIUS} fill={chartColors.series1} stroke={chartColors.surface} strokeWidth={2} />
                  </g>
                );
              })}
            </svg>
          ) : null}
          {activeDatum && active !== null ? (
            <ChartTooltip
              x={x(Math.max(activeDatum.measured, activeDatum.published))}
              y={active * ROW_HEIGHT + ROW_HEIGHT / 2}
              containerWidth={plotWidth}
            >
              <span className="chart-tooltip__label">
                {activeDatum.label}
                {activeDatum.sublabel ? ` · ${activeDatum.sublabel}` : ''}
              </span>
              <span className="chart-tooltip__meta">
                {publishedLabel}: {formatValue(activeDatum.published)}
              </span>
              <span className="chart-tooltip__meta">
                {measuredLabel}: {formatValue(activeDatum.measured)}
              </span>
              <span className="chart-tooltip__value">{formatDelta(activeDatum.measured - activeDatum.published)}</span>
            </ChartTooltip>
          ) : null}
        </div>
        <div className="barchart__values">
          {data.map((d, index) => (
            <div key={d.id} className={cx('barchart__value tabular', active === index && 'is-active')} style={{ height: ROW_HEIGHT }}>
              {formatDelta(d.measured - d.published)}
            </div>
          ))}
        </div>
        <LiveReadout text={activeDatum ? describe(activeDatum) : ''} />
      </div>
    </div>
  );
}
