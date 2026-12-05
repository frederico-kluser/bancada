import type { ProgressInfo } from '../../api/liveState';
import { progressKey } from '../../api/liveState';
import type { ModelRunResult, TaskInfo, TaskResult } from '../../api/types';
import { useI18n } from '../../i18n/core';
import { formatNumber, formatPercent } from '../../lib/format';
import { formatMetric, headlineSpeedKey, speedMetricsFor } from '../../lib/metrics';
import { ProgressBar } from '../ui/primitives';
import { StatusChip, StatusIcon } from './RunStatus';

/** Models × benchmarks: every cell shows its state with an icon and words. */
export function ProgressGrid({
  models,
  taskIds,
  results,
  progress,
  tasks,
}: {
  models: ReadonlyArray<{ id: string; name: string }>;
  taskIds: readonly string[];
  results: readonly ModelRunResult[];
  progress: Readonly<Record<string, ProgressInfo>> | undefined;
  tasks: ReadonlyMap<string, TaskInfo>;
}) {
  const { t } = useI18n();
  const byModel = new Map(results.map((r) => [r.modelId, r]));

  return (
    <div className="table-wrap">
      <table className="table progress-grid">
        <caption className="sr-only">{t('runDetail.grid')}</caption>
        <thead>
          <tr>
            <th scope="col">{t('leaderboard.model')}</th>
            {taskIds.map((taskId) => (
              <th key={taskId} scope="col">
                {tasks.get(taskId)?.name ?? taskId}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {models.map((model) => {
            const result = byModel.get(model.id);
            return (
              <tr key={model.id}>
                <th scope="row" className="progress-grid__model">
                  <span className="progress-grid__name">{result?.modelName ?? model.name}</span>
                  <span className="progress-grid__meta">
                    <StatusChip status={result?.status ?? 'pending'} />
                    {result?.quant ? <span className="muted small">{result.quant}</span> : null}
                  </span>
                </th>
                {taskIds.map((taskId) => (
                  <td key={taskId}>
                    <Cell
                      task={result?.tasks.find((tr) => tr.taskId === taskId)}
                      info={progress?.[progressKey(model.id, taskId)]}
                      kind={result?.kind ?? 'llm'}
                    />
                  </td>
                ))}
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

function Cell({ task, info, kind }: { task: TaskResult | undefined; info: ProgressInfo | undefined; kind: ModelRunResult['kind'] }) {
  const { t, locale } = useI18n();
  const status = task?.status ?? 'pending';

  if (status === 'done' && task) {
    if (typeof task.score === 'number') {
      return (
        <div className="cell-result">
          <StatusIcon status="done" />
          <span className="cell-result__value tabular">{formatPercent(task.score, locale)}</span>
          {task.n ? <span className="muted small tabular">n = {formatNumber(task.n, locale)}</span> : null}
        </div>
      );
    }
    const key = headlineSpeedKey(kind);
    const def = speedMetricsFor(kind).find((m) => m.key === key);
    return (
      <div className="cell-result">
        <StatusIcon status="done" />
        <span className="cell-result__value tabular">{def ? formatMetric(def.unit, task.metrics[key], locale) : t('status.done')}</span>
      </div>
    );
  }

  if (status === 'running') {
    const fraction = info && info.total > 0 ? info.done / info.total : 0;
    const accuracy = info && info.correct !== undefined && info.done > 0 ? info.correct / info.done : undefined;
    return (
      <div className="cell-running">
        <div className="cell-result">
          <StatusIcon status="running" />
          <span className="tabular">{info ? t('runDetail.cellProgress', { done: info.done, total: info.total }) : t('status.running')}</span>
        </div>
        <ProgressBar value={fraction} label={t('runDetail.progress')} valueText={formatPercent(fraction, locale, 0)} />
        {accuracy !== undefined ? (
          <span className="muted small tabular">
            {t('runDetail.liveAccuracy')}: {formatPercent(accuracy, locale, 0)}
          </span>
        ) : null}
      </div>
    );
  }

  if (status === 'failed') {
    return (
      <div className="cell-result" title={task?.error}>
        <StatusIcon status="failed" />
        <span>{t('status.failed')}</span>
        {task?.error ? <span className="sr-only">: {task.error}</span> : null}
      </div>
    );
  }

  if (status === 'skipped') {
    return (
      <div className="cell-result cell-result--muted" title={task?.skippedReason}>
        <StatusIcon status="skipped" />
        <span>{t('status.skipped')}</span>
        {task?.skippedReason ? <span className="sr-only">: {task.skippedReason}</span> : null}
      </div>
    );
  }

  return (
    <div className="cell-result cell-result--muted">
      <StatusIcon status="pending" />
      <span>{t('status.pending')}</span>
    </div>
  );
}
