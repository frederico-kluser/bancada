import { ExternalLink as ExternalIcon } from 'lucide-react';
import type { AnchorHTMLAttributes, ComponentPropsWithRef, MouseEvent, ReactNode } from 'react';
import { Link, type LinkProps } from 'react-router';

import { useI18n } from '../../i18n/core';
import { cx } from '../../lib/env';

export type ButtonVariant = 'primary' | 'secondary' | 'ghost' | 'danger' | 'danger-fill';

interface StyleProps {
  variant?: ButtonVariant;
  size?: 'md' | 'sm';
  /** Square icon-only button: give it an `aria-label`. */
  iconOnly?: boolean;
  block?: boolean;
}

function buttonClass({ variant = 'secondary', size = 'md', iconOnly, block }: StyleProps, extra?: string): string {
  return cx('btn', `btn--${variant}`, size === 'sm' && 'btn--sm', iconOnly && 'btn--icon', block && 'btn--block', extra);
}

export interface ButtonProps extends ComponentPropsWithRef<'button'>, StyleProps {
  /** Shows a spinner and ignores clicks, but keeps focus (unlike `disabled`). */
  busy?: boolean;
  icon?: ReactNode;
}

export function Button({
  variant,
  size,
  iconOnly,
  block,
  busy = false,
  icon,
  className,
  children,
  type = 'button',
  onClick,
  ...rest
}: ButtonProps) {
  const handleClick = (event: MouseEvent<HTMLButtonElement>) => {
    if (busy) {
      event.preventDefault();
      return;
    }
    onClick?.(event);
  };
  return (
    <button
      type={type}
      className={buttonClass({ variant, size, iconOnly, block }, className)}
      aria-disabled={busy || undefined}
      aria-busy={busy || undefined}
      onClick={handleClick}
      {...rest}
    >
      {busy ? <span className="spinner btn__spinner" aria-hidden="true" /> : icon}
      {children}
    </button>
  );
}

export interface ButtonLinkProps extends LinkProps, StyleProps {
  icon?: ReactNode;
}

/** A router link that looks like a button. */
export function ButtonLink({ variant, size, iconOnly, block, icon, className, children, ...rest }: ButtonLinkProps) {
  return (
    <Link className={buttonClass({ variant, size, iconOnly, block }, className)} {...rest}>
      {icon}
      {children}
    </Link>
  );
}

export interface ExternalLinkProps extends AnchorHTMLAttributes<HTMLAnchorElement>, StyleProps {
  href: string;
  /** Render as a button instead of an inline text link. */
  asButton?: boolean;
  icon?: ReactNode;
}

/** Opens in a new tab, safely, and says so to screen readers. */
export function ExternalLink({ href, asButton, variant, size, iconOnly, block, icon, className, children, ...rest }: ExternalLinkProps) {
  const { t } = useI18n();
  return (
    <a
      href={href}
      target="_blank"
      rel="noopener noreferrer"
      className={asButton ? buttonClass({ variant, size, iconOnly, block }, className) : cx('ext-link', className)}
      {...rest}
    >
      {icon}
      {children}
      {asButton ? null : <ExternalIcon size={13} aria-hidden="true" className="ext-link__icon" />}
      <span className="sr-only"> {t('common.newTab')}</span>
    </a>
  );
}
