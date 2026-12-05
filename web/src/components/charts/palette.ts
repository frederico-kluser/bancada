/**
 * Chart colors are CSS custom properties (see styles/tokens.css) so light and
 * dark mode each use their own validated steps. Validated with the dataviz
 * skill's `validate_palette.js`:
 *
 * - light, surface #ffffff: series-1 #257de0, series-2 #f47230 (contrast WARN →
 *   every chart also has direct labels and a data-table view)
 * - dark, surface #1c1c1e: series-1 #338ced, series-2 #e76624 (all checks pass)
 * - de-emphasis gray #8e8e93 in both modes (CVD / contrast pass; low chroma is
 *   intended for the "emphasis" form: one blue highlight + gray context)
 *
 * Status colors (good / warning / serious / critical) are reserved for state and
 * always ship with an icon and a text label.
 */
export const chartColors = {
  series1: 'var(--series-1)',
  series1Wash: 'var(--series-1-wash)',
  series2: 'var(--series-2)',
  muted: 'var(--series-muted)',
  grid: 'var(--chart-grid)',
  axis: 'var(--chart-axis)',
  ink: 'var(--chart-ink)',
  ink2: 'var(--chart-ink-2)',
  surface: 'var(--surface)',
} as const;

export const MARKER_RADIUS = 5;
export const BAR_THICKNESS = 14;
export const ROW_HEIGHT = 36;
