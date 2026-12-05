import { useEffect, useRef, type ReactNode } from 'react';
import { useLocation } from 'react-router';

import { focusTracker } from './focusTracker';

/**
 * Page title block. Sets the document title and, after client-side navigation,
 * moves focus to the h1 so screen-reader and keyboard users land on the new page.
 */
export function PageHeader({
  title,
  subtitle,
  eyebrow,
  actions,
}: {
  title: string;
  subtitle?: ReactNode;
  eyebrow?: ReactNode;
  actions?: ReactNode;
}) {
  const ref = useRef<HTMLHeadingElement>(null);
  const { pathname } = useLocation();

  useEffect(() => {
    document.title = title ? `${title} · Bancada` : 'Bancada';
  }, [title]);

  useEffect(() => {
    if (focusTracker.shouldFocus(pathname)) ref.current?.focus({ preventScroll: true });
  }, [pathname]);

  return (
    <header className="page-header">
      <div className="page-header__text">
        {eyebrow ? <div className="page-header__eyebrow">{eyebrow}</div> : null}
        <h1 ref={ref} tabIndex={-1}>
          {title}
        </h1>
        {subtitle ? <p className="page-header__subtitle">{subtitle}</p> : null}
      </div>
      {actions ? <div className="page-header__actions">{actions}</div> : null}
    </header>
  );
}
