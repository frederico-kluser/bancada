import { ChevronRight } from 'lucide-react';
import { Link, useNavigate } from 'react-router';

import { isActive } from '../../api/queries';
import type { RunSummary } from '../../api/types';
import { useI18n } from '../../i18n/core';
import { formatDuration, formatPercent, formatRelative } from '../../lib/format';
import { ProgressBar } from '../ui/primitives';
import { StatusChip } from './RunStatus';

/** Final duration, or time elapsed so far for a run that is still going. */
function runDuration(run: RunSummary, now: number): number | undefined {
  if (run.durationMs !== undefined) return run.durationMs;
  if (!isActive(run.status) || !run.startedAt) return undefined;
  const started = Date.parse(run.startedAt);
  return Number.isFinite(started) ? Math.max(0, now - started) : undefined;
}

/** Runs list. The name is a real link; the whole row is also clickable. */
export function RunsTable({ runs, now, compact }: { runs: readonly RunSummary[]; now: number; compact?: boolean }) {
  const { t, tp, locale } = useI18n();
  const navigate = useNavigate();

  return (
    <div className="table-wrap">
      <table className="table">
        <thead>
          <tr>
            <th scope="col">{t('results.colRun')}</th>
            <th scope="col">{t('results.colStatus')}</th>
            {compact ? null : (
              <th scope="col" className="col-secondary">
                {t('results.colModels')}
              </th>
            )}
            {compact ? null : (
              <th scope="col" className="col-secondary">
                {t('results.colTasks')}
              </th>
            )}
            <th scope="col" className="num col-secondary">
              {t('results.colDuration')}
            </th>
            <th scope="col" className="num">
              {t('results.colDate')}
            </th>
            <th scope="col">
              <span className="sr-only">{t('common.open')}</span>
            </th>
          </tr>
        </thead>
        <tbody>
          {runs.map((run) => {
            const active = isActive(run.status);
            return (
              <tr key={run.id} className="is-link" onClick={() => void navigate(`/runs/${run.id}`)}>
                <td>
                  <Link to={`/runs/${run.id}`} className="row-link" onClick={(event) => event.stopPropagation()}>
                    {run.name}
                  </Link>
                  {active && run.currentStep ? <div className="cell-sub">{run.currentStep}</div> : null}
                </td>
                <td>
                  {active ? (
                    <div className="cell-progress">
                      <StatusChip status={run.status} />
                      <ProgressBar value={run.progress} label={t('runDetail.progress')} valueText={formatPercent(run.progress, locale, 0)} />
                    </div>
                  ) : (
                    <StatusChip status={run.status} />
                  )}
                </td>
                {compact ? null : <td className="tabular col-secondary">{tp('common.models', run.models.length)}</td>}
                {compact ? null : <td className="tabular col-secondary">{tp('common.tasks', run.tasks.length)}</td>}
                <td className="num col-secondary">{formatDuration(runDuration(run, now), locale)}</td>
                <td className="num muted">
                  <time dateTime={run.createdAt}>{formatRelative(run.createdAt, locale, now)}</time>
                </td>
                <td className="cell-chevron" aria-hidden="true">
                  <ChevronRight size={16} />
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}
