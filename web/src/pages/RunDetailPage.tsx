import { FileDown, RotateCcw, SearchX, Square, Trash } from 'lucide-react';
import { useState } from 'react';
import { useNavigate, useParams } from 'react-router';

import { useLive } from '../app/live';
import { useToast } from '../app/toast';
import { downloadExport, type ExportFormat } from '../api/client';
import { mergeTelemetry } from '../api/liveState';
import { isNotFoundError } from '../api/errors';
import { isActive, useCancelRun, useDeleteRun, useRun, useTasks, useTelemetryHistory } from '../api/queries';
import type { ModelRunResult, RunDetail, TaskInfo, TelemetrySample } from '../api/types';
import { BarChart, type BarDatum } from '../components/charts/BarChart';
import { TableToggle } from '../components/charts/parts';
import { TimeSeriesChart } from '../components/charts/TimeSeriesChart';
import { ProgressGrid } from '../components/domain/ProgressGrid';
import { EnvironmentPanel, LogPanel, SpeedTable } from '../components/domain/RunPanels';
import { StatusChip } from '../components/domain/RunStatus';
import { SampleBrowser } from '../components/domain/SampleBrowser';
import { Button, ButtonLink } from '../components/ui/Button';
import { ConfirmDialog } from '../components/ui/ConfirmDialog';
import { EmptyState, ErrorNotice, Notice } from '../components/ui/feedback';
import { PageHeader } from '../components/ui/PageHeader';
import { Card, ProgressBar, SkeletonCard, Stat } from '../components/ui/primitives';
import { useNow } from '../hooks/useNow';
import { useI18n } from '../i18n/core';
import { metricLabel } from '../i18n/labels';
import { formatBytes, formatDateTime, formatDuration, formatElapsed, formatNumber, formatPercent } from '../lib/format';
import { elapsedMs, isQuality, mergeLog, mergeResults, mergeRun, remainingMs, runAgainPath } from '../lib/runs';

const GIB = 1024 ** 3;
const NO_SAMPLES: TelemetrySample[] = [];

export default function RunDetailPage() {
  const { id = '' } = useParams();
  const { t } = useI18n();
  const query = useRun(id);

  if (query.isLoading) {
    return (
      <div className="stack stack--lg">
        <PageHeader title={t('runDetail.fallbackTitle')} />
        <SkeletonCard lines={3} />
        <SkeletonCard height={180} />
      </div>
    );
  }
  if (query.isError || !query.data) {
    if (isNotFoundError(query.error)) {
      return (
        <div className="stack stack--lg">
          <PageHeader title={t('runDetail.notFoundTitle')} />
          <div className="card">
            <EmptyState
              icon={<SearchX size={26} />}
              title={t('runDetail.notFoundTitle')}
              text={t('runDetail.notFoundText')}
              action={
                <ButtonLink to="/results" variant="primary">
                  {t('nav.results')}
                </ButtonLink>
              }
            />
          </div>
        </div>
      );
    }
    return (
      <div className="stack stack--lg">
        <PageHeader title={t('runDetail.fallbackTitle')} />
        <ErrorNotice error={query.error} onRetry={() => void query.refetch()} />
      </div>
    );
  }
  return <RunView rest={query.data} />;
}

function RunView({ rest }: { rest: RunDetail }) {
  const { t, tp, locale } = useI18n();
  const navigate = useNavigate();
  const toast = useToast();
  const tasksQuery = useTasks();
  const cancel = useCancelRun();
  const remove = useDeleteRun();
  const [confirm, setConfirm] = useState<'cancel' | 'delete' | null>(null);
  const [exportError, setExportError] = useState<unknown>(null);

  const liveRun = useLive((state) => state.runs[rest.id]);
  const liveResults = useLive((state) => state.results[rest.id]);
  const liveProgress = useLive((state) => state.progress[rest.id]);
  const liveLog = useLive((state) => state.logs[rest.id]);

  const run = mergeRun(rest, liveRun);
  const active = isActive(run.status);
  const liveTelemetry = useLive((state) => (active ? state.telemetry : NO_SAMPLES));
  const history = useTelemetryHistory();
  const now = useNow(1000, active);
  const results = mergeResults(rest.results, liveResults);
  const log = mergeLog(rest.log, liveLog);
  const tasks = new Map((tasksQuery.data ?? []).map((task) => [task.id, task]));
  const taskName = (taskId: string) => tasks.get(taskId)?.name ?? taskId;
  const taskNames = new Map(run.tasks.map((taskId) => [taskId, taskName(taskId)]));

  const start = run.startedAt ? Date.parse(run.startedAt) : Date.parse(run.createdAt);
  const end = run.finishedAt ? Date.parse(run.finishedAt) : now;
  // A run keeps every sample (no rolling cap); while it runs, the shared history and the live stream fill in the latest seconds.
  const telemetry = active
    ? mergeTelemetry(rest.telemetry, [...(history.data ?? NO_SAMPLES), ...liveTelemetry].filter((s) => s.t >= start), Number.POSITIVE_INFINITY)
    : rest.telemetry;

  const elapsed = elapsedMs(run, now);
  const remaining = remainingMs(run.progress, elapsed);
  const models = run.models.map((modelId) => ({ id: modelId, name: results.find((r) => r.modelId === modelId)?.modelName ?? modelId }));

  const onExport = (format: ExportFormat) => {
    setExportError(null);
    downloadExport(run.id, format).catch((error: unknown) => setExportError(error));
  };

  const onConfirm = () => {
    if (confirm === 'cancel') {
      cancel.mutate(run.id, { onSettled: () => setConfirm(null) });
    } else if (confirm === 'delete') {
      remove.mutate(run.id, {
        onSuccess: () => {
          setConfirm(null);
          toast.show({ tone: 'success', title: t('runDetail.deletedToast'), text: run.name });
          void navigate('/results');
        },
        onError: () => setConfirm(null),
      });
    }
  };

  const subtitle = [
    tp('common.models', run.models.length),
    tp('common.tasks', run.tasks.length),
    run.samples > 0 ? t('runDetail.samplesPer', { count: formatNumber(run.samples, locale) }) : t('runDetail.samplesFull'),
    t('runDetail.seed', { seed: run.seed }),
  ].join(' · ');

  return (
    <div className="stack stack--lg">
      <PageHeader
        title={run.name || t('runDetail.fallbackTitle')}
        eyebrow={
          <>
            <StatusChip status={run.status} />
            <span className="muted">
              <time dateTime={run.startedAt ?? run.createdAt}>{formatDateTime(run.startedAt ?? run.createdAt, locale)}</time>
              {run.durationMs !== undefined && !active ? ` · ${formatDuration(run.durationMs, locale)}` : ''}
            </span>
          </>
        }
        subtitle={subtitle}
        actions={
          active ? (
            <Button variant="danger" icon={<Square size={15} aria-hidden="true" />} onClick={() => setConfirm('cancel')}>
              {t('runDetail.cancel')}
            </Button>
          ) : (
            <>
              <div className="btn-group" role="group" aria-label={t('runDetail.export')}>
                <span className="btn-group__label" aria-hidden="true">
                  <FileDown size={15} />
                  {t('runDetail.export')}
                </span>
                {(['json', 'csv', 'md'] as const).map((format) => (
                  <Button key={format} size="sm" onClick={() => onExport(format)}>
                    {format === 'json' ? t('runDetail.exportJson') : format === 'csv' ? t('runDetail.exportCsv') : t('runDetail.exportMd')}
                  </Button>
                ))}
              </div>
              <ButtonLink to={runAgainPath(run)} icon={<RotateCcw size={15} aria-hidden="true" />}>
                {t('runDetail.runAgain')}
              </ButtonLink>
              <Button variant="danger" iconOnly aria-label={t('runDetail.delete')} title={t('runDetail.delete')} onClick={() => setConfirm('delete')}>
                <Trash size={17} aria-hidden="true" />
              </Button>
            </>
          )
        }
      />

      {exportError ? <ErrorNotice error={exportError} /> : null}
      {cancel.isError ? <ErrorNotice error={cancel.error} /> : null}
      {remove.isError ? <ErrorNotice error={remove.error} /> : null}
      {run.status === 'failed' && run.error ? <Notice tone="danger" role="alert" title={t('status.failed')}>{run.error}</Notice> : null}

      {active ? (
        <Card className="run-progress">
          <div className="run-progress__head">
            <div className="stack stack--sm run-progress__main">
              <div className="row row--between">
                <span className="field__label">{run.status === 'queued' ? t('runDetail.queuedText') : (run.currentStep ?? t('status.running'))}</span>
                <span className="run-progress__percent tabular">{formatPercent(run.progress, locale, 0)}</span>
              </div>
              <ProgressBar value={run.progress} size="lg" label={t('runDetail.progress')} valueText={formatPercent(run.progress, locale, 0)} indeterminate={run.status === 'queued'} />
            </div>
          </div>
          <div className="grid grid--3 run-progress__stats">
            <Stat size="sm" label={t('runDetail.elapsed')} value={elapsed !== undefined ? formatDuration(elapsed, locale) : '—'} />
            <Stat size="sm" label={t('runDetail.remaining')} value={remaining !== undefined ? `≈ ${formatDuration(remaining, locale)}` : '—'} />
            <Stat size="sm" label={t('runDetail.liveThroughput')} value={liveThroughput(liveProgress, locale)} />
          </div>
        </Card>
      ) : null}

      <Card title={t('runDetail.grid')} flush>
        <ProgressGrid models={models} taskIds={run.tasks} results={results} progress={liveProgress} tasks={tasks} />
      </Card>

      <ScoresSection results={results} taskIds={run.tasks} taskName={taskName} tasks={tasks} />

      {results.some((r) => r.tasks.some((task) => task.status === 'done' && Object.keys(task.metrics ?? {}).length > 0)) ? (
        <section className="stack stack--sm" aria-labelledby="speed-title">
          <div className="section-title">
            <h2 id="speed-title">{t('runDetail.speed')}</h2>
          </div>
          <SpeedTable results={results} />
        </section>
      ) : null}

      <BreakdownSection results={results} taskName={taskName} />

      {results.some((r) => r.tasks.some((task) => (task.samples?.length ?? 0) > 0)) ? (
        <Card title={t('runDetail.answers')} subtitle={t('runDetail.answersHint')}>
          <SampleBrowser results={results} taskNames={taskNames} />
        </Card>
      ) : null}

      <TelemetrySection telemetry={telemetry} start={start} end={end} />

      <Card title={t('runDetail.environment')}>
        <EnvironmentPanel env={run.environment} results={results} />
      </Card>

      <Card>
        <LogPanel lines={log} defaultOpen={active} />
      </Card>

      <ConfirmDialog
        open={confirm !== null}
        title={confirm === 'cancel' ? t('runDetail.cancelTitle') : t('runDetail.deleteTitle')}
        text={confirm === 'cancel' ? t('runDetail.cancelText') : t('runDetail.deleteText')}
        confirmLabel={confirm === 'cancel' ? t('runDetail.cancel') : t('runDetail.delete')}
        cancelLabel={confirm === 'cancel' ? t('runDetail.keepRunning') : t('common.cancel')}
        busy={cancel.isPending || remove.isPending}
        onConfirm={onConfirm}
        onCancel={() => setConfirm(null)}
      />
    </div>
  );
}

function liveThroughput(progress: Record<string, { at: number; itemsPerSec?: number; tokensPerSec?: number }> | undefined, locale: 'en' | 'pt-BR'): string {
  if (!progress) return '—';
  const latest = Object.values(progress).sort((a, b) => b.at - a.at)[0];
  if (!latest) return '—';
  if (latest.tokensPerSec) return `${formatNumber(latest.tokensPerSec, locale, { maxDigits: 0 })} tok/s`;
  if (latest.itemsPerSec) return `${formatNumber(latest.itemsPerSec, locale, { maxDigits: 1 })} ${locale === 'pt-BR' ? 'itens/s' : 'items/s'}`;
  return '—';
}

/* ------------------------------------------------------------------ scores */

function ScoresSection({
  results,
  taskIds,
  taskName,
  tasks,
}: {
  results: readonly ModelRunResult[];
  taskIds: readonly string[];
  taskName: (id: string) => string;
  tasks: ReadonlyMap<string, TaskInfo>;
}) {
  const { t, locale } = useI18n();
  const formatCi = (low: number, high: number) => `95% CI ${formatPercent(low, locale)}–${formatPercent(high, locale)}`;
  const charts = taskIds
    .map((taskId) => {
      const rows: BarDatum[] = results.flatMap((result) => {
        const task = result.tasks.find((tr) => tr.taskId === taskId);
        if (!task || !isQuality(task)) return [];
        return [
          {
            id: result.modelId,
            label: result.modelName,
            value: task.score!,
            ci: task.ci95,
            detail: task.correct !== undefined && task.n ? t('runDetail.correctOf', { correct: formatNumber(task.correct, locale), n: formatNumber(task.n, locale) }) : undefined,
          },
        ];
      });
      const metric = results.flatMap((r) => r.tasks).find((tr) => tr.taskId === taskId)?.metric ?? tasks.get(taskId)?.metric ?? 'accuracy';
      return { taskId, rows, metric };
    })
    .filter((chart) => chart.rows.length > 0);

  if (charts.length === 0) return null;

  return (
    <section className="stack stack--sm" aria-labelledby="scores-title">
      <div className="section-title">
        <h2 id="scores-title">{t('runDetail.scores')}</h2>
        <p>{t('runDetail.scoresHint')}</p>
      </div>
      <div className="grid grid--2">
        {charts.map((chart) => (
          <Card key={chart.taskId} title={taskName(chart.taskId)} subtitle={metricLabel(t, chart.metric)} level={3}>
            <BarChart
              data={chart.rows}
              label={`${taskName(chart.taskId)} · ${metricLabel(t, chart.metric)}`}
              formatValue={(value) => formatPercent(value, locale)}
              formatTick={(value) => formatPercent(value, locale, 0)}
              formatCi={formatCi}
            />
          </Card>
        ))}
      </div>
      <TableToggle label={t('runDetail.scores')}>
        <div className="table-wrap">
          <table className="table table--compact">
            <thead>
              <tr>
                <th scope="col">{t('leaderboard.benchmark')}</th>
                <th scope="col">{t('leaderboard.model')}</th>
                <th scope="col" className="num">
                  {t('runDetail.score')}
                </th>
                <th scope="col" className="num">
                  95% CI
                </th>
                <th scope="col" className="num">
                  {t('runDetail.correctColumn')}
                </th>
              </tr>
            </thead>
            <tbody>
              {charts.flatMap((chart) =>
                chart.rows.map((row) => (
                  <tr key={`${chart.taskId}-${row.id}`}>
                    <td>{taskName(chart.taskId)}</td>
                    <th scope="row">{row.label}</th>
                    <td className="num">{formatPercent(row.value, locale)}</td>
                    <td className="num">{row.ci ? `${formatPercent(row.ci[0], locale)}–${formatPercent(row.ci[1], locale)}` : '—'}</td>
                    <td className="num">{row.detail ?? '—'}</td>
                  </tr>
                )),
              )}
            </tbody>
          </table>
        </div>
      </TableToggle>
    </section>
  );
}

/* --------------------------------------------------------------- breakdown */

function BreakdownSection({ results, taskName }: { results: readonly ModelRunResult[]; taskName: (id: string) => string }) {
  const { t, locale } = useI18n();
  const options = results.flatMap((result) =>
    result.tasks
      .filter((task) => (task.breakdown?.length ?? 0) > 0)
      .map((task) => ({ key: `${result.modelId}::${task.taskId}`, result, task })),
  );
  const [choice, setChoice] = useState<string | null>(null);
  const selected = options.find((option) => option.key === choice) ?? options[0];
  if (!selected) return null;

  const rows: BarDatum[] = [...(selected.task.breakdown ?? [])]
    .sort((a, b) => b.score - a.score)
    .map((b) => ({ id: b.key, label: b.label, value: b.score, detail: `n = ${formatNumber(b.n, locale)}` }));

  return (
    <Card
      title={t('runDetail.breakdown')}
      actions={
        <div className="field field--inline">
          <label className="sr-only" htmlFor="breakdown-select">
            {t('runDetail.breakdownFor')}
          </label>
          <select id="breakdown-select" className="select select--sm" value={selected.key} onChange={(event) => setChoice(event.target.value)}>
            {options.map((option) => (
              <option key={option.key} value={option.key}>
                {taskName(option.task.taskId)} · {option.result.modelName}
              </option>
            ))}
          </select>
        </div>
      }
    >
      <BarChart
        data={rows}
        label={`${t('runDetail.breakdown')}: ${taskName(selected.task.taskId)} · ${selected.result.modelName}`}
        formatValue={(value) => formatPercent(value, locale)}
        formatTick={(value) => formatPercent(value, locale, 0)}
      />
    </Card>
  );
}

/* --------------------------------------------------------------- telemetry */

function TelemetrySection({ telemetry, start, end }: { telemetry: readonly TelemetrySample[]; start: number; end: number }) {
  const { t, locale } = useI18n();
  if (telemetry.length < 2) return null;
  const last = telemetry[telemetry.length - 1]!;
  const vramTotal = last.vramTotalBytes ? last.vramTotalBytes / GIB : undefined;
  const powerLimit = last.powerLimitW;
  const xDomain: [number, number] = [start, Math.max(end, last.t)];
  const elapsedLabel = (time: number) => formatElapsed(Math.max(0, time - start), locale);
  const num = (value: number, digits = 0) => formatNumber(value, locale, { maxDigits: digits, minDigits: digits });

  const charts = [
    { key: 'gpu', label: t('overview.gpuUtil'), points: telemetry.map((s) => ({ t: s.t, v: s.gpuUtil })), domain: [0, 100] as [number, number], format: (v: number) => `${num(v)}%` },
    {
      key: 'vram',
      label: t('overview.vramUsed'),
      points: telemetry.map((s) => ({ t: s.t, v: s.vramUsedBytes !== undefined ? s.vramUsedBytes / GIB : undefined })),
      domain: vramTotal ? ([0, vramTotal] as [number, number]) : undefined,
      format: (v: number) => `${num(v, 1)} GB`,
    },
    {
      key: 'power',
      label: t('overview.power'),
      points: telemetry.map((s) => ({ t: s.t, v: s.powerW })),
      domain: powerLimit ? ([0, powerLimit] as [number, number]) : undefined,
      format: (v: number) => `${num(v)} W`,
    },
    { key: 'temp', label: t('overview.temperature'), points: telemetry.map((s) => ({ t: s.t, v: s.tempC })), domain: [0, 100] as [number, number], format: (v: number) => `${num(v)} °C` },
  ];

  return (
    <section className="stack stack--sm" aria-labelledby="run-telemetry-title">
      <div className="section-title">
        <h2 id="run-telemetry-title">{t('runDetail.telemetry')}</h2>
      </div>
      <div className="grid grid--2">
        {charts.map((chart) => (
          <Card key={chart.key} title={chart.label} level={3}>
            <TimeSeriesChart
              points={chart.points}
              label={chart.label}
              formatValue={chart.format}
              formatTime={elapsedLabel}
              tickOrigin={start}
              xDomain={xDomain}
              yDomain={chart.domain}
              gapMs={30_000}
            />
          </Card>
        ))}
      </div>
      <TableToggle label={t('runDetail.telemetry')}>
        <div className="table-wrap">
          <table className="table table--compact">
            <thead>
              <tr>
                <th scope="col">{t('runDetail.elapsed')}</th>
                {charts.map((chart) => (
                  <th key={chart.key} scope="col" className="num">
                    {chart.label}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {telemetry
                .filter((_, index) => index % Math.max(1, Math.ceil(telemetry.length / 40)) === 0)
                .map((sample) => (
                  <tr key={sample.t}>
                    <th scope="row" className="tabular">
                      {elapsedLabel(sample.t)}
                    </th>
                    <td className="num">{sample.gpuUtil !== undefined ? `${num(sample.gpuUtil)}%` : '—'}</td>
                    <td className="num">{sample.vramUsedBytes !== undefined ? formatBytes(sample.vramUsedBytes, locale, { binary: true, digits: 1 }) : '—'}</td>
                    <td className="num">{sample.powerW !== undefined ? `${num(sample.powerW)} W` : '—'}</td>
                    <td className="num">{sample.tempC !== undefined ? `${num(sample.tempC)} °C` : '—'}</td>
                  </tr>
                ))}
            </tbody>
          </table>
        </div>
      </TableToggle>
    </section>
  );
}
