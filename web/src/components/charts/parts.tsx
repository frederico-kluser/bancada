import { ChevronRight } from 'lucide-react';
import { useId, useState, type CSSProperties, type ReactNode } from 'react';

import { useI18n } from '../../i18n/core';

/**
 * Tooltip anchored at (x, y) inside a `position: relative` chart container.
 * It flips to the left of the anchor near the right edge.
 */
export function ChartTooltip({
  x,
  y,
  containerWidth,
  children,
}: {
  x: number;
  y: number;
  containerWidth: number;
  children: ReactNode;
}) {
  const flip = x > containerWidth * 0.62;
  const style: CSSProperties = {
    left: x,
    top: y,
    transform: `translate(${flip ? 'calc(-100% - 12px)' : '12px'}, -50%)`,
  };
  return (
    <div className="chart-tooltip" style={style} aria-hidden="true">
      {children}
    </div>
  );
}

export interface LegendItem {
  label: string;
  /** CSS color. */
  color: string;
  shape?: 'dot' | 'ring' | 'line' | 'bar';
}

/** Legend for charts with two or more series; text stays in ink colors. */
export function ChartLegend({ items }: { items: ReadonlyArray<LegendItem> }) {
  return (
    <ul className="chart-legend">
      {items.map((item) => (
        <li key={item.label}>
          <svg width="16" height="12" viewBox="0 0 16 12" aria-hidden="true">
            {item.shape === 'ring' ? (
              <circle cx="8" cy="6" r="4" fill="var(--surface)" stroke={item.color} strokeWidth="2" />
            ) : item.shape === 'line' ? (
              <line x1="1" y1="6" x2="15" y2="6" stroke={item.color} strokeWidth="2" strokeLinecap="round" />
            ) : item.shape === 'bar' ? (
              <rect x="2" y="2" width="12" height="8" rx="2" fill={item.color} />
            ) : (
              <circle cx="8" cy="6" r="5" fill={item.color} />
            )}
          </svg>
          {item.label}
        </li>
      ))}
    </ul>
  );
}

/** "Show data table" disclosure: every chart has an accessible table twin. */
export function TableToggle({ children, label }: { children: ReactNode; label?: string }) {
  const { t } = useI18n();
  const [open, setOpen] = useState(false);
  const id = useId();
  return (
    <div className="table-toggle">
      <button
        type="button"
        className="table-toggle__button"
        aria-expanded={open}
        aria-controls={id}
        onClick={() => setOpen((value) => !value)}
      >
        <ChevronRight size={16} aria-hidden="true" className="table-toggle__chevron" />
        {open ? t('common.hideTable') : t('common.showTable')}
        {label ? <span className="sr-only">: {label}</span> : null}
      </button>
      <div id={id} hidden={!open} className="table-toggle__content">
        {open ? children : null}
      </div>
    </div>
  );
}

/** Polite live region that announces the reading under the cursor/focus. */
export function LiveReadout({ text }: { text: string }) {
  return (
    <div className="sr-only" aria-live="polite" aria-atomic="true">
      {text}
    </div>
  );
}
