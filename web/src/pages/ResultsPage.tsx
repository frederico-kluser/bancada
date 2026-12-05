import { ChartColumn, FlaskConical, Trophy } from 'lucide-react';
import { Link, useSearchParams } from 'react-router';

import { useLeaderboard, useModels, useRuns, useTasks } from '../api/queries';
import type { LeaderboardEntry, ModelEntry, ModelKind, TaskInfo } from '../api/types';
import { Dumbbell } from '../components/charts/Dumbbell';
import { ParetoScatter } from '../components/charts/ParetoScatter';
import { TableToggle } from '../components/charts/parts';
import { LeaderboardTable } from '../components/domain/LeaderboardTable';
import { RunsTable } from '../components/domain/RunsTable';
import { ButtonLink, ExternalLink } from '../components/ui/Button';
import { EmptyState, ErrorNotice } from '../components/ui/feedback';
import { PageHeader } from '../components/ui/PageHeader';
import { Card, SegmentedControl, SkeletonCard } from '../components/ui/primitives';
import { TabPanel, Tabs } from '../components/ui/Tabs';
import { useNow } from '../hooks/useNow';
import { useI18n } from '../i18n/core';
import { formatDeltaPoints, formatNumber, formatParams, formatPercent } from '../lib/format';
import { publishedVsMeasured, qualityTaskIds, scatterPoints } from '../lib/leaderboard';
import { formatMetric } from '../lib/metrics';

type Tab = 'runs' | 'leaderboard';

export default function ResultsPage() {
  const { t } = useI18n();
  const [params, setParams] = useSearchParams();
  const tab: Tab = params.get('tab') === 'leaderboard' ? 'leaderboard' : 'runs';
  const kind: ModelKind = params.get('kind') === 'decision' ? 'decision' : 'llm';
  const runs = useRuns();

  const setParam = (key: string, value: string | null) => {
    const next = new URLSearchParams(params);
    if (value === null) next.delete(key);
    else next.set(key, value);
    setParams(next, { replace: true });
  };

  return (
    <div className="stack stack--lg">
      <PageHeader title={t('results.title')} subtitle={t('results.subtitle')} />
      <div>
        <Tabs<Tab>
          idBase="results"
          label={t('results.title')}
          value={tab}
          onChange={(value) => setParam('tab', value === 'runs' ? null : value)}
          items={[
            { id: 'runs', label: t('results.tabRuns'), count: runs.data?.length },
            { id: 'leaderboard', label: t('results.tabLeaderboard') },
          ]}
        />
        <TabPanel idBase="results" id={tab}>
          {tab === 'runs' ? <RunsTab /> : <LeaderboardTab kind={kind} onKind={(value) => setParam('kind', value === 'llm' ? null : value)} />}
        </TabPanel>
      </div>
    </div>
  );
}

function RunsTab() {
  const { t } = useI18n();
  const runs = useRuns();
  const now = useNow(30_000);
  if (runs.isLoading) return <SkeletonCard lines={6} />;
  if (runs.isError) return <ErrorNotice error={runs.error} onRetry={() => void runs.refetch()} />;
  const list = runs.data ?? [];
  if (list.length === 0) {
    return (
      <div className="card">
        <EmptyState
          icon={<FlaskConical size={26} />}
          title={t('results.noRunsTitle')}
          text={t('results.noRunsText')}
          action={
            <ButtonLink to="/run" variant="primary">
              {t('results.startRun')}
            </ButtonLink>
          }
        />
      </div>
    );
  }
  return <RunsTable runs={list} now={now} />;
}

function LeaderboardTab({ kind, onKind }: { kind: ModelKind; onKind: (kind: ModelKind) => void }) {
  const { t } = useI18n();
  const leaderboard = useLeaderboard();
  const tasks = useTasks();
  const models = useModels();

  if (leaderboard.isLoading) return <SkeletonCard lines={6} />;
  if (leaderboard.isError) return <ErrorNotice error={leaderboard.error} onRetry={() => void leaderboard.refetch()} />;

  const all = leaderboard.data ?? [];
  const entries = all.filter((e) => e.kind === kind);
  const counts = { llm: all.filter((e) => e.kind === 'llm').length, decision: all.filter((e) => e.kind === 'decision').length };

  return (
    <div className="stack stack--lg">
      <SegmentedControl<ModelKind>
        label={t('models.kindLabel')}
        value={kind}
        onChange={onKind}
        options={[
          { value: 'llm', label: t('models.llms'), count: counts.llm },
          { value: 'decision', label: t('models.decision'), count: counts.decision },
        ]}
      />
      {entries.length === 0 ? (
        <div className="card">
          <EmptyState
            icon={<Trophy size={26} />}
            title={t('leaderboard.emptyTitle')}
            text={t('leaderboard.emptyText')}
            action={
              <ButtonLink to="/run" variant="primary">
                {t('results.startRun')}
              </ButtonLink>
            }
          />
        </div>
      ) : (
        <>
          <LeaderboardTable entries={entries} kind={kind} tasks={tasks.data ?? []} />
          <ScatterCard entries={entries} kind={kind} tasks={tasks.data ?? []} />
          <PublishedCard entries={entries} models={(models.data ?? []).filter((m) => m.kind === kind)} tasks={tasks.data ?? []} />
        </>
      )}
    </div>
  );
}

function ScatterCard({ entries, kind, tasks }: { entries: readonly LeaderboardEntry[]; kind: ModelKind; tasks: readonly TaskInfo[] }) {
  const { t, locale } = useI18n();
  const taskIds = qualityTaskIds(entries, tasks);
  const points = scatterPoints(entries, taskIds);
  const unit = kind === 'llm' ? 'tps' : 'ips';
  const xLabel = kind === 'llm' ? t('leaderboard.xLlm') : t('leaderboard.xDecision');

  return (
    <Card title={t('leaderboard.scatterTitle')} subtitle={t('leaderboard.scatterHint')}>
      {points.length === 0 ? (
        <EmptyState compact icon={<ChartColumn size={24} />} title={t('chart.noData')} text={t('leaderboard.scatterEmpty')} />
      ) : (
        <div className="stack stack--sm">
          <ParetoScatter
            data={points.map((p) => ({ id: p.id, label: p.label, x: p.x, y: p.y, detail: `${t('models.params')}: ${formatParams(p.paramsB, locale)}` }))}
            label={t('leaderboard.scatterTitle')}
            xLabel={xLabel}
            yLabel={t('leaderboard.yAxis')}
            formatX={(value) => formatMetric(unit, value, locale)}
            formatY={(value) => formatPercent(value, locale, 0)}
            frontierLabel={t('leaderboard.frontier')}
            othersLabel={t('leaderboard.others')}
          />
          <TableToggle label={t('leaderboard.scatterTitle')}>
            <div className="table-wrap">
              <table className="table table--compact">
                <thead>
                  <tr>
                    <th scope="col">{t('leaderboard.model')}</th>
                    <th scope="col" className="num">
                      {t('leaderboard.yAxis')}
                    </th>
                    <th scope="col" className="num">
                      {xLabel}
                    </th>
                    <th scope="col" className="num">
                      {t('leaderboard.params')}
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {points.map((p) => (
                    <tr key={p.id}>
                      <th scope="row">{p.label}</th>
                      <td className="num">{formatPercent(p.y, locale)}</td>
                      <td className="num">{formatMetric(unit, p.x, locale)}</td>
                      <td className="num">{formatParams(p.paramsB, locale)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </TableToggle>
        </div>
      )}
    </Card>
  );
}

function PublishedCard({ entries, models, tasks }: { entries: readonly LeaderboardEntry[]; models: readonly ModelEntry[]; tasks: readonly TaskInfo[] }) {
  const { t, locale } = useI18n();
  const rows = publishedVsMeasured(models, entries);
  const taskName = (id: string) => tasks.find((task) => task.id === id)?.name ?? id;

  return (
    <Card title={t('leaderboard.publishedTitle')} subtitle={t('leaderboard.publishedHint')}>
      {rows.length === 0 ? (
        <EmptyState compact icon={<ChartColumn size={24} />} title={t('chart.noData')} text={t('leaderboard.publishedEmpty')} />
      ) : (
        <div className="stack stack--sm">
          <Dumbbell
            data={rows.map((row) => ({ id: row.id, label: row.modelName, sublabel: row.benchmark, published: row.published, measured: row.measured }))}
            label={t('leaderboard.publishedTitle')}
            publishedLabel={t('leaderboard.published')}
            measuredLabel={t('leaderboard.measured')}
            formatValue={(value) => formatPercent(value, locale, 0)}
            formatDelta={(delta) => formatDeltaPoints(delta, locale)}
          />
          <div className="table-wrap">
            <table className="table table--compact">
              <thead>
                <tr>
                  <th scope="col">{t('leaderboard.model')}</th>
                  <th scope="col">{t('leaderboard.benchmark')}</th>
                  <th scope="col" className="num">
                    {t('leaderboard.published')}
                  </th>
                  <th scope="col" className="num">
                    {t('leaderboard.measured')}
                  </th>
                  <th scope="col" className="num">
                    {t('leaderboard.delta')}
                  </th>
                  <th scope="col">{t('leaderboard.source')}</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((row) => (
                  <tr key={row.id}>
                    <th scope="row">{row.modelName}</th>
                    <td>
                      {row.benchmark}
                      {row.benchmark !== taskName(row.taskId) ? <div className="muted small">{taskName(row.taskId)}</div> : null}
                      {row.note ? <div className="muted small">{row.note}</div> : null}
                    </td>
                    <td className="num">{formatPercent(row.published, locale)}</td>
                    <td className="num">
                      <Link to={`/runs/${row.runId}`} className="cell-link">
                        {formatPercent(row.measured, locale)}
                      </Link>
                      <div className="muted small">n = {formatNumber(row.n, locale)}</div>
                    </td>
                    <td className="num">{formatDeltaPoints(row.measured - row.published, locale)}</td>
                    <td>
                      <ExternalLink href={row.source}>{t('leaderboard.source')}</ExternalLink>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </Card>
  );
}
