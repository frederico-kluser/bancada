import { motion } from 'motion/react';
import {
  useId,
  type ComponentPropsWithRef,
  type CSSProperties,
  type KeyboardEvent,
  type ReactNode,
} from 'react';

import { cx } from '../../lib/env';
import { keyToIndex } from '../../lib/keyboard';

/* ------------------------------------------------------------------- card */

interface CardProps extends Omit<ComponentPropsWithRef<'section'>, 'title'> {
  title?: ReactNode;
  subtitle?: ReactNode;
  actions?: ReactNode;
  /** Heading level for the title (default 2). */
  level?: 2 | 3;
  flush?: boolean;
  inset?: boolean;
}

export function Card({ title, subtitle, actions, level = 2, flush, inset, className, children, ...rest }: CardProps) {
  const id = useId();
  const Heading = level === 2 ? 'h2' : 'h3';
  return (
    <section
      className={cx('card', flush && 'card--flush', inset && 'card--inset', className)}
      aria-labelledby={title ? `${id}-title` : undefined}
      {...rest}
    >
      {title || actions ? (
        <header className={cx('card__header', flush && 'card__header--flush')}>
          <div>
            {title ? (
              <Heading className="card__title" id={`${id}-title`}>
                {title}
              </Heading>
            ) : null}
            {subtitle ? <p className="card__subtitle">{subtitle}</p> : null}
          </div>
          {actions ? <div className="card__actions">{actions}</div> : null}
        </header>
      ) : null}
      {children}
    </section>
  );
}

/* ------------------------------------------------------------------- chip */

export type ChipTone = 'neutral' | 'accent' | 'good' | 'warning' | 'danger';

export function Chip({
  tone = 'neutral',
  icon,
  strong,
  outline,
  className,
  children,
  ...rest
}: ComponentPropsWithRef<'span'> & { tone?: ChipTone; icon?: ReactNode; strong?: boolean; outline?: boolean }) {
  return (
    <span
      className={cx('chip', tone !== 'neutral' && `chip--${tone}`, strong && 'chip--strong', outline && 'chip--outline', className)}
      {...rest}
    >
      {icon}
      {children}
    </span>
  );
}

/* ------------------------------------------------------------- spinner etc */

export function Spinner({ label, className }: { label?: string; className?: string }) {
  return (
    <span className={cx('spinner', className)} role={label ? 'status' : undefined} aria-label={label} aria-hidden={label ? undefined : true} />
  );
}

export function Skeleton({ width, height = 16, radius, className }: { width?: number | string; height?: number | string; radius?: number; className?: string }) {
  const style: CSSProperties = { width: width ?? '100%', height, borderRadius: radius };
  return <span className={cx('skeleton', className)} style={style} aria-hidden="true" />;
}

/** Placeholder for a page section while its query loads. `bare` drops the card frame (for use inside a Card). */
export function SkeletonCard({ lines = 3, height, bare }: { lines?: number; height?: number; bare?: boolean }) {
  return (
    <div className={bare ? undefined : 'card'} aria-hidden="true">
      <div className="stack stack--sm">
        <Skeleton width="38%" height={18} />
        {height ? (
          <Skeleton height={height} radius={12} />
        ) : (
          Array.from({ length: lines }, (_, i) => <Skeleton key={i} width={`${92 - i * 14}%`} />)
        )}
      </div>
    </div>
  );
}

/* --------------------------------------------------------------- progress */

export function ProgressBar({
  value,
  label,
  tone,
  size,
  indeterminate,
  valueText,
}: {
  /** 0..1 */
  value: number;
  label: string;
  tone?: 'good' | 'warning' | 'danger';
  size?: 'lg';
  indeterminate?: boolean;
  valueText?: string;
}) {
  const percent = Math.round(Math.min(1, Math.max(0, value)) * 1000) / 10;
  return (
    <div
      className={cx('progress', size === 'lg' && 'progress--lg', tone && `progress--${tone}`, indeterminate && 'progress--indeterminate')}
      role="progressbar"
      aria-label={label}
      aria-valuemin={0}
      aria-valuemax={100}
      aria-valuenow={indeterminate ? undefined : percent}
      aria-valuetext={valueText}
    >
      <div className="progress__bar" style={{ width: `${percent}%` }} />
    </div>
  );
}

/* ------------------------------------------------------------------ meter */

export function Meter({
  value,
  label,
  start,
  end,
  valueText,
}: {
  /** 0..1 */
  value: number;
  label: string;
  start?: ReactNode;
  end?: ReactNode;
  valueText?: string;
}) {
  const fraction = Math.min(1, Math.max(0, value));
  const tone = fraction >= 0.95 ? 'meter--danger' : fraction >= 0.85 ? 'meter--warning' : undefined;
  return (
    <div className={cx('meter', tone)}>
      <div
        className="meter__track"
        role="meter"
        aria-label={label}
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={Math.round(fraction * 100)}
        aria-valuetext={valueText}
      >
        <div className="meter__fill" style={{ width: `${fraction * 100}%` }} />
      </div>
      {start || end ? (
        <div className="meter__legend tabular">
          <span>{start}</span>
          <span>{end}</span>
        </div>
      ) : null}
    </div>
  );
}

/* --------------------------------------------------------------- stat tile */

export function Stat({
  label,
  value,
  unit,
  sub,
  icon,
  size,
}: {
  label: ReactNode;
  value: ReactNode;
  unit?: ReactNode;
  sub?: ReactNode;
  icon?: ReactNode;
  size?: 'sm';
}) {
  return (
    <div className={cx('stat', size === 'sm' && 'stat--sm')}>
      <div className="stat__label">
        {icon}
        {label}
      </div>
      <div className="stat__value tabular">
        {value}
        {unit ? <span className="stat__unit">{unit}</span> : null}
      </div>
      {sub ? <div className="stat__sub">{sub}</div> : null}
    </div>
  );
}

/* ----------------------------------------------------------------- switch */

export function Switch({
  checked,
  onChange,
  id,
  disabled,
  ...aria
}: {
  checked: boolean;
  onChange: (checked: boolean) => void;
  id?: string;
  disabled?: boolean;
  'aria-label'?: string;
  'aria-labelledby'?: string;
  'aria-describedby'?: string;
}) {
  return (
    <button
      type="button"
      role="switch"
      id={id}
      className="switch"
      aria-checked={checked}
      disabled={disabled}
      onClick={() => onChange(!checked)}
      {...aria}
    />
  );
}

/* ------------------------------------------------------- segmented control */

export interface SegmentOption<T extends string> {
  value: T;
  label: ReactNode;
  count?: number;
}

/**
 * Apple-style segmented control. Semantically a radio group with roving focus:
 * Tab enters the group, arrow keys move and select.
 */
export function SegmentedControl<T extends string>({
  options,
  value,
  onChange,
  label,
  className,
}: {
  options: ReadonlyArray<SegmentOption<T>>;
  value: T;
  onChange: (value: T) => void;
  label: string;
  className?: string;
}) {
  const layoutId = useId();
  const index = Math.max(
    0,
    options.findIndex((o) => o.value === value),
  );

  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    const next = keyToIndex(event.key, index, options.length, { wrap: true });
    if (next === null) return;
    event.preventDefault();
    const option = options[next];
    if (!option) return;
    onChange(option.value);
    const buttons = event.currentTarget.querySelectorAll<HTMLButtonElement>('[role="radio"]');
    buttons[next]?.focus();
  };

  return (
    <div className={cx('seg', className)} role="radiogroup" aria-label={label} onKeyDown={onKeyDown}>
      {options.map((option) => {
        const selected = option.value === value;
        return (
          <button
            key={option.value}
            type="button"
            role="radio"
            aria-checked={selected}
            tabIndex={selected ? 0 : -1}
            className="seg__option"
            onClick={() => onChange(option.value)}
          >
            {selected ? (
              <motion.span
                className="seg__thumb"
                layoutId={layoutId}
                transition={{ type: 'spring', stiffness: 520, damping: 40 }}
                aria-hidden="true"
              />
            ) : null}
            {option.label}
            {option.count !== undefined ? <span className="seg__count tabular">{option.count}</span> : null}
          </button>
        );
      })}
    </div>
  );
}
