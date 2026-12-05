import { ArrowDown, ArrowUp, ArrowUpDown, Star } from 'lucide-react';
import { useState } from 'react';
import { Link } from 'react-router';

import type { LeaderboardEntry, ModelKind, TaskInfo } from '../../api/types';
import { useI18n } from '../../i18n/core';
import { isMessageKey, metricLabel } from '../../i18n/labels';
import { cx } from '../../lib/env';
import { formatNumber, formatParams, formatPercent } from '../../lib/format';
import { bestIndex, formatMetric, speedMetricsFor, type Better, type MetricUnit } from '../../lib/metrics';
import { averageScore, qualityTaskIds } from '../../lib/leaderboard';

interface Column {
  id: string;
  label: string;
  /** Narrow header text; `label` stays the accessible name and tooltip. */
  short?: string;
  group: 'quality' | 'average' | 'speed' | 'efficiency';
  better: Better;
  value: (entry: LeaderboardEntry) => number | undefined;
  render: (entry: LeaderboardEntry) => string;
  ci?: (entry: LeaderboardEntry) => [number, number] | undefined;
}

export function LeaderboardTable({
  entries,
  kind,
  tasks,
}: {
  entries: readonly LeaderboardEntry[];
  kind: ModelKind;
  tasks: readonly TaskInfo[];
}) {
  const { t, locale } = useI18n();
  const [sort, setSort] = useState<{ id: string; dir: 'asc' | 'desc' }>({ id: 'average', dir: 'desc' });
  const taskIds = qualityTaskIds(entries, tasks);
  const taskName = (id: string) => tasks.find((task) => task.id === id)?.name ?? id;
  const defs = speedMetricsFor(kind);
  const speedKeys = kind === 'llm' ? ['tg_tps', 'ttft_ms'] : ['items_per_sec', 'latency_p50_ms'];
  const efficiencyKeys = kind === 'llm' ? ['energy_j_per_token', 'vram_peak_bytes'] : ['energy_j_per_item', 'vram_peak_bytes'];

  const metricColumn = (key: string, group: 'speed' | 'efficiency'): Column => {
    const def = defs.find((d) => d.key === key);
    const unit: MetricUnit = def?.unit ?? 'tps';
    const shortKey = `leaderboard.short.${key}`;
    return {
      id: key,
      label: metricLabel(t, key),
      short: isMessageKey(shortKey) ? t(shortKey) : undefined,
      group,
      better: def?.better ?? 'none',
      value: (entry) => entry.speed?.[key],
      render: (entry) => formatMetric(unit, entry.speed?.[key], locale),
    };
  };

  const columns: Column[] = [
    ...taskIds.map(
      (id): Column => ({
        id,
        label: taskName(id),
        group: 'quality',
        better: 'higher',
        value: (entry) => entry.scores[id]?.value,
        render: (entry) => formatPercent(entry.scores[id]?.value, locale),
        ci: (entry) => entry.scores[id]?.ci95,
      }),
    ),
    {
      id: 'average',
      label: t('leaderboard.average'),
      group: 'average',
      better: 'higher',
      value: (entry) => averageScore(entry, taskIds),
      render: (entry) => formatPercent(averageScore(entry, taskIds), locale),
    },
    ...speedKeys.filter((key) => entries.some((e) => e.speed?.[key] !== undefined)).map((key) => metricColumn(key, 'speed')),
    ...efficiencyKeys.filter((key) => entries.some((e) => e.speed?.[key] !== undefined)).map((key) => metricColumn(key, 'efficiency')),
  ];

  const sortColumn = columns.find((c) => c.id === sort.id) ?? columns.find((c) => c.id === 'average');
  const sorted = [...entries].sort((a, b) => {
    if (sort.id === 'model') return sort.dir === 'asc' ? a.modelName.localeCompare(b.modelName) : b.modelName.localeCompare(a.modelName);
    const va = sortColumn?.value(a);
    const vb = sortColumn?.value(b);
    if (va === undefined && vb === undefined) return 0;
    if (va === undefined) return 1;
    if (vb === undefined) return -1;
    return sort.dir === 'asc' ? va - vb : vb - va;
  });

  const best = new Map(columns.map((c) => [c.id, bestIndex(sorted.map((e) => c.value(e)), c.better)]));
  const groups = (['quality', 'average', 'speed', 'efficiency'] as const)
    .map((group) => ({ group, span: columns.filter((c) => c.group === group).length }))
    .filter((g) => g.span > 0);
  const groupLabel = { quality: t('leaderboard.quality'), average: '', speed: t('leaderboard.speedGroup'), efficiency: t('leaderboard.efficiency') };

  const toggleSort = (id: string, defaultDir: 'asc' | 'desc') =>
    setSort((current) => (current.id === id ? { id, dir: current.dir === 'asc' ? 'desc' : 'asc' } : { id, dir: defaultDir }));

  const sortHeader = (id: string, label: string, defaultDir: 'asc' | 'desc', numeric = true, short?: string) => {
    const active = sort.id === id;
    const Icon = !active ? ArrowUpDown : sort.dir === 'asc' ? ArrowUp : ArrowDown;
    return (
      <th
        key={id}
        scope="col"
        className={cx(numeric && 'num')}
        aria-sort={active ? (sort.dir === 'asc' ? 'ascending' : 'descending') : undefined}
      >
        <button type="button" className="th-sort" title={short ? label : undefined} onClick={() => toggleSort(id, defaultDir)}>
          {short ? (
            <>
              <span aria-hidden="true">{short}</span>
              <span className="sr-only">{label}</span>
            </>
          ) : (
            label
          )}
          <Icon size={13} aria-hidden="true" className={cx('th-sort__icon', active && 'is-active')} />
          {!active ? <span className="sr-only">{t('leaderboard.sortBy', { column: label })}</span> : null}
        </button>
      </th>
    );
  };

  return (
    <div className="stack stack--sm">
      <div className="table-wrap">
        <table className="table leaderboard">
          <caption className="sr-only">{t('results.tabLeaderboard')}</caption>
          <thead>
            <tr>
              <th scope="col" className="th-group">
                <span className="sr-only">{t('leaderboard.model')}</span>
              </th>
              {groups.map((g) => (
                <th key={g.group} scope="colgroup" colSpan={g.span} className="th-group">
                  {groupLabel[g.group]}
                </th>
              ))}
            </tr>
            <tr>
              {sortHeader('model', t('leaderboard.model'), 'asc', false)}
              {columns.map((c) => sortHeader(c.id, c.label, c.better === 'lower' ? 'asc' : 'desc', true, c.short))}
            </tr>
          </thead>
          <tbody>
            {sorted.map((entry, rowIndex) => (
              <tr key={entry.modelId}>
                <th scope="row" className="leaderboard__model">
                  {entry.modelName}
                  <span className="leaderboard__sub">
                    {[formatParams(entry.paramsB, locale), entry.quant].filter(Boolean).join(' · ')}
                  </span>
                </th>
                {columns.map((c) => {
                  const isBest = best.get(c.id) === rowIndex;
                  const ci = c.ci?.(entry);
                  const score = c.group === 'quality' ? entry.scores[c.id] : undefined;
                  const text = c.render(entry);
                  return (
                    <td key={c.id} className={cx('num', isBest && 'cell-best', c.group === 'average' && 'cell-average')}>
                      {score ? (
                        <Link to={`/runs/${score.runId}`} className="cell-link">
                          {text}
                        </Link>
                      ) : (
                        text
                      )}
                      {ci ? (
                        <span className="cell-ci" title={t('leaderboard.ci', { low: formatPercent(ci[0], locale), high: formatPercent(ci[1], locale), n: score?.n ?? '' })}>
                          ±{formatNumber(((ci[1] - ci[0]) / 2) * 100, locale, { maxDigits: 1, minDigits: 1 })}
                        </span>
                      ) : null}
                      {isBest ? (
                        <span className="best-mark" title={t('leaderboard.bestInColumn')}>
                          <Star size={12} aria-hidden="true" fill="currentColor" />
                          <span className="sr-only">{t('common.best')}</span>
                        </span>
                      ) : null}
                    </td>
                  );
                })}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <p className="muted small">{t('leaderboard.ciNote')}</p>
    </div>
  );
}
