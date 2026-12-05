import { CircleCheck, CircleExclamationPoint, Info, TriangleExclamationPoint } from 'lucide-react';
import type { ReactNode } from 'react';

import { ApiClientError } from '../../api/errors';
import { useI18n } from '../../i18n/core';
import { cx } from '../../lib/env';
import { Button } from './Button';

export type NoticeTone = 'info' | 'warning' | 'danger' | 'good';

const NOTICE_ICONS: Record<NoticeTone, ReactNode> = {
  info: <Info size={18} aria-hidden="true" />,
  warning: <TriangleExclamationPoint size={18} aria-hidden="true" />,
  danger: <CircleExclamationPoint size={18} aria-hidden="true" />,
  good: <CircleCheck size={18} aria-hidden="true" />,
};

/** Inline message with an icon (status is never conveyed by color alone). */
export function Notice({
  tone = 'info',
  title,
  children,
  action,
  role,
  className,
}: {
  tone?: NoticeTone;
  title: ReactNode;
  children?: ReactNode;
  action?: ReactNode;
  role?: 'alert' | 'status';
  className?: string;
}) {
  return (
    <div className={cx('notice', `notice--${tone}`, className)} role={role}>
      {NOTICE_ICONS[tone]}
      <div className="notice__body">
        <p className="notice__title">{title}</p>
        {children ? <div className="notice__text">{children}</div> : null}
      </div>
      {action ? <div className="notice__action">{action}</div> : null}
    </div>
  );
}

/** Renders an API error with the server's hint and an optional retry. */
export function ErrorNotice({ error, title, onRetry }: { error: unknown; title?: string; onRetry?: () => void }) {
  const { t } = useI18n();
  const apiError = error instanceof ApiClientError ? error : null;
  const message = apiError?.isOffline
    ? t('errors.offline')
    : apiError?.message || (error instanceof Error ? error.message : t('errors.generic'));
  const hint = apiError?.isOffline ? t('conn.bannerText') : apiError?.hint;
  return (
    <Notice
      tone="danger"
      role="alert"
      title={title ?? message}
      action={
        onRetry ? (
          <Button size="sm" onClick={onRetry}>
            {t('common.retry')}
          </Button>
        ) : undefined
      }
    >
      {title ? <p>{message}</p> : null}
      {hint ? <p>{hint}</p> : null}
    </Notice>
  );
}

/** Empty state: one icon, one sentence, at most one primary action. */
export function EmptyState({
  icon,
  title,
  text,
  action,
  compact,
}: {
  icon: ReactNode;
  title: ReactNode;
  text?: ReactNode;
  action?: ReactNode;
  compact?: boolean;
}) {
  return (
    <div className={cx('empty', compact && 'empty--compact')}>
      <div className="empty__icon" aria-hidden="true">
        {icon}
      </div>
      <h3 className="empty__title">{title}</h3>
      {text ? <p className="empty__text">{text}</p> : null}
      {action}
    </div>
  );
}
