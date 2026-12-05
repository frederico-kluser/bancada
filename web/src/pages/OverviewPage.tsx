import { FlaskConical, Unplug, Zap } from 'lucide-react';
import { useState } from 'react';

import { useTelemetry } from '../app/live';
import { isOfflineError } from '../api/errors';
import { useEngines, useRuns, useSystem } from '../api/queries';
import { EngineList } from '../components/domain/EngineList';
import { RunsTable } from '../components/domain/RunsTable';
import { GpuCard, SystemCard, TelemetryPanel, WarningsList } from '../components/domain/SystemCards';
import { Button, ButtonLink } from '../components/ui/Button';
import { EmptyState, ErrorNotice } from '../components/ui/feedback';
import { PageHeader } from '../components/ui/PageHeader';
import { Card, SkeletonCard } from '../components/ui/primitives';
import { useI18n } from '../i18n/core';

const QUICK_PATH = '/run?preset=quick';

export default function OverviewPage() {
  const { t } = useI18n();
  const system = useSystem();
  const engines = useEngines();
  const runs = useRuns();
  const telemetry = useTelemetry();
  const [now] = useState(() => Date.now());

  const gpu = system.data?.gpus[0];
  const latest = telemetry.samples[telemetry.samples.length - 1];
  const recentRuns = (runs.data ?? []).slice(0, 5);
  const hasRuns = recentRuns.length > 0;

  const header = (
    <PageHeader
      title={t('overview.title')}
      subtitle={t('overview.subtitle')}
      actions={
        hasRuns ? (
          <ButtonLink to={QUICK_PATH} variant="primary" icon={<Zap size={17} aria-hidden="true" />}>
            {t('overview.quickBenchmark')}
          </ButtonLink>
        ) : null
      }
    />
  );

  // Without the server nothing on this page can load: one clear explanation beats a stack of failed cards.
  if ([system.error, engines.error, runs.error].some(isOfflineError)) {
    const retry = () => {
      void system.refetch();
      void engines.refetch();
      void runs.refetch();
    };
    return (
      <div className="stack stack--lg">
        {header}
        <div className="card">
          <EmptyState
            icon={<Unplug size={26} />}
            title={t('errors.offline')}
            text={t('errors.offlineHelp')}
            action={
              <Button variant="primary" onClick={retry}>
                {t('common.retry')}
              </Button>
            }
          />
        </div>
      </div>
    );
  }

  return (
    <div className="stack stack--lg">
      {header}

      {system.isError ? <ErrorNotice error={system.error} onRetry={() => void system.refetch()} /> : null}
      {system.data ? <WarningsList warnings={system.data.warnings} /> : null}

      <div className="grid grid--sidebar grid--stretch">
        {system.isLoading ? <SkeletonCard lines={5} /> : system.data ? <GpuCard gpu={gpu} latest={latest} /> : null}
        <Card title={t('overview.engines')} subtitle={t('overview.enginesHint')}>
          {engines.isLoading ? (
            <SkeletonCard lines={3} bare />
          ) : engines.isError ? (
            <ErrorNotice error={engines.error} onRetry={() => void engines.refetch()} />
          ) : (
            <EngineList engines={engines.data ?? []} />
          )}
        </Card>
      </div>

      <section className="stack stack--sm" aria-labelledby="telemetry-title">
        <div className="section-title">
          <h2 id="telemetry-title">{t('overview.liveTelemetry')}</h2>
          <p>{t('overview.liveTelemetryHint')}</p>
        </div>
        {telemetry.isLoading ? (
          <div className="grid grid--4">
            {[0, 1, 2, 3].map((i) => (
              <SkeletonCard key={i} lines={2} />
            ))}
          </div>
        ) : (
          <TelemetryPanel samples={telemetry.samples} gpu={gpu} />
        )}
      </section>

      <section className="stack stack--sm" aria-labelledby="recent-title">
        <div className="section-title">
          <h2 id="recent-title">{t('overview.recentRuns')}</h2>
          {hasRuns ? (
            <ButtonLink to="/results" variant="ghost" size="sm">
              {t('common.viewAll')}
            </ButtonLink>
          ) : null}
        </div>
        {runs.isLoading ? (
          <SkeletonCard lines={4} />
        ) : runs.isError ? (
          <ErrorNotice error={runs.error} onRetry={() => void runs.refetch()} />
        ) : hasRuns ? (
          <RunsTable runs={recentRuns} now={now} compact />
        ) : (
          <div className="card">
            <EmptyState
              icon={<FlaskConical size={26} />}
              title={t('overview.noRunsTitle')}
              text={t('overview.noRunsText')}
              action={
                <ButtonLink to={QUICK_PATH} variant="primary" icon={<Zap size={17} aria-hidden="true" />}>
                  {t('overview.quickBenchmark')}
                </ButtonLink>
              }
            />
          </div>
        )}
      </section>

      {system.data ? <SystemCard system={system.data} /> : null}
    </div>
  );
}
