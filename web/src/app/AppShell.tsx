import { Boxes, ChartColumn, CircleCheck, FlaskConical, Gauge, Settings, Sparkles, TriangleExclamationPoint, Unplug } from 'lucide-react';
import { useEffect, type ReactNode } from 'react';
import { Link, useLocation } from 'react-router';

import { eventHub } from '../api/events';
import { useSystem } from '../api/queries';
import { Button } from '../components/ui/Button';
import { useI18n, type MessageKey } from '../i18n/core';
import { cx, MOCK } from '../lib/env';
import { formatBytes } from '../lib/format';
import { latestSample, useConnectionStatus, useLive } from './live';

interface NavEntry {
  to: string;
  label: MessageKey;
  icon: ReactNode;
  /** Extra path prefixes that belong to this section. */
  also?: string[];
}

const NAV: NavEntry[] = [
  { to: '/', label: 'nav.overview', icon: <Gauge size={20} aria-hidden="true" /> },
  { to: '/models', label: 'nav.models', icon: <Boxes size={20} aria-hidden="true" /> },
  { to: '/run', label: 'nav.run', icon: <FlaskConical size={20} aria-hidden="true" /> },
  { to: '/results', label: 'nav.results', icon: <ChartColumn size={20} aria-hidden="true" />, also: ['/runs'] },
  { to: '/settings', label: 'nav.settings', icon: <Settings size={20} aria-hidden="true" /> },
];

function isCurrent(entry: NavEntry, pathname: string): boolean {
  const prefixes = [entry.to, ...(entry.also ?? [])];
  return prefixes.some((prefix) => (prefix === '/' ? pathname === '/' : pathname === prefix || pathname.startsWith(`${prefix}/`)));
}

export function AppShell({ children }: { children: ReactNode }) {
  const { t } = useI18n();
  const { pathname } = useLocation();

  useEffect(() => {
    window.scrollTo(0, 0);
  }, [pathname]);

  return (
    <div className="app">
      <a className="skip-link" href="#main">
        {t('nav.skip')}
      </a>
      <Sidebar pathname={pathname} />
      <div className="main">
        <OfflineBanner />
        <main id="main" className="main__inner" tabIndex={-1}>
          {children}
        </main>
      </div>
    </div>
  );
}

function Sidebar({ pathname }: { pathname: string }) {
  const { t } = useI18n();
  return (
    <aside className="sidebar">
      <Link to="/" className="sidebar__brand" aria-label={`${t('app.name')} — ${t('nav.overview')}`}>
        <img className="sidebar__logo" src="/favicon.svg" alt="" width={30} height={30} />
        <span className="sidebar__name">{t('app.name')}</span>
      </Link>
      <nav className="sidebar__nav" aria-label={t('nav.label')}>
        {NAV.map((entry) => {
          const current = isCurrent(entry, pathname);
          return (
            <Link key={entry.to} to={entry.to} className="nav-item" aria-current={current ? 'page' : undefined} title={t(entry.label)}>
              {entry.icon}
              <span className="nav-item__label">{t(entry.label)}</span>
            </Link>
          );
        })}
      </nav>
      <SidebarFooter />
    </aside>
  );
}

function shortGpuName(name: string): string {
  return name.replace(/^NVIDIA\s+/i, '').replace(/^GeForce\s+/i, '');
}

function SidebarFooter() {
  const { t, locale } = useI18n();
  const system = useSystem();
  const status = useConnectionStatus();
  const latest = useLive((state) => latestSample(state.telemetry));
  const gpu = system.data?.gpus[0];
  const used = latest?.vramUsedBytes ?? gpu?.vramUsedBytes;
  const total = latest?.vramTotalBytes ?? gpu?.vramTotalBytes;

  return (
    <div className="sidebar__footer">
      {MOCK ? (
        <span className="chip chip--accent sidebar__demo" title={t('settings.mock')}>
          <Sparkles size={13} aria-hidden="true" />
          <span className="sidebar__footer-text">{t('sidebar.demo')}</span>
        </span>
      ) : null}
      {system.data ? (
        <div className="sidebar__gpu" title={gpu?.name ?? t('sidebar.noGpu')}>
          <span className="sidebar__footer-text sidebar__gpu-text">
            <strong>{gpu ? shortGpuName(gpu.name) : t('sidebar.noGpu')}</strong>
            {gpu && used !== undefined && total ? (
              <span className="tabular">
                {formatBytes(used, locale, { binary: true, digits: 1 })} / {formatBytes(total, locale, { binary: true, digits: 0 })}
              </span>
            ) : null}
          </span>
        </div>
      ) : null}
      <span className={cx('conn', `conn--${status}`)} role="status" title={t(`conn.${status}`)}>
        {status === 'open' ? (
          <CircleCheck size={15} aria-hidden="true" />
        ) : status === 'offline' ? (
          <Unplug size={15} aria-hidden="true" />
        ) : (
          <span className="spinner conn__spinner" aria-hidden="true" />
        )}
        <span className="sidebar__footer-text">{t(`conn.${status}`)}</span>
      </span>
    </div>
  );
}

function OfflineBanner() {
  const { t } = useI18n();
  const status = useConnectionStatus();
  return (
    <div className="offline-region" aria-live="polite">
      {status === 'offline' && !MOCK ? (
        <div className="offline-banner">
          <TriangleExclamationPoint size={18} aria-hidden="true" />
          <div className="offline-banner__text">
            <strong>{t('conn.bannerTitle')}</strong> <span>{t('conn.bannerText')}</span>
          </div>
          <Button size="sm" onClick={() => eventHub.reconnectNow()}>
            {t('conn.retryNow')}
          </Button>
        </div>
      ) : null}
    </div>
  );
}
