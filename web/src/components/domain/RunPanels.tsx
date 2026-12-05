import { ChevronRight, CircleExclamationPoint, Star, TriangleExclamationPoint } from 'lucide-react';
import { Fragment, useLayoutEffect, useRef } from 'react';

import type { LogLine, ModelRunResult, RunEnvironment } from '../../api/types';
import { useI18n } from '../../i18n/core';
import { metricLabel } from '../../i18n/labels';
import { cx } from '../../lib/env';
import { formatBytes, formatClock, formatDuration } from '../../lib/format';
import { bestIndex, formatMetric, speedMetricsFor } from '../../lib/metrics';
import { speedOf } from '../../lib/runs';

/* --------------------------------------------------------------------- log */

export function LogPanel({ lines, defaultOpen }: { lines: readonly LogLine[]; defaultOpen?: boolean }) {
  const { t, locale } = useI18n();
  const listRef = useRef<HTMLOListElement>(null);
  const stick = useRef(true);

  useLayoutEffect(() => {
    const list = listRef.current;
    if (list && stick.current) list.scrollTop = list.scrollHeight;
  }, [lines.length]);

  return (
    <details className="disclosure log-panel" open={defaultOpen}>
      <summary>
        <ChevronRight size={16} aria-hidden="true" />
        {t('runDetail.log')} <span className="muted tabular">({lines.length})</span>
      </summary>
      {lines.length === 0 ? (
        <p className="muted">{t('runDetail.noLog')}</p>
      ) : (
        <ol
          ref={listRef}
          className="log"
          tabIndex={0}
          aria-label={t('runDetail.log')}
          onScroll={(event) => {
            const el = event.currentTarget;
            stick.current = el.scrollHeight - el.scrollTop - el.clientHeight < 24;
          }}
        >
          {lines.map((line, index) => (
            <li key={`${line.t}-${index}`} className={cx('log__line', `log__line--${line.level}`)}>
              <time className="log__time tabular" dateTime={new Date(line.t).toISOString()}>
                {formatClock(line.t, locale)}
              </time>
              {line.level === 'warn' ? (
                <span className="log__level">
                  <TriangleExclamationPoint size={13} aria-hidden="true" /> warn
                </span>
              ) : line.level === 'error' ? (
                <span className="log__level">
                  <CircleExclamationPoint size={13} aria-hidden="true" /> error
                </span>
              ) : null}
              <span className="log__message">{line.message}</span>
            </li>
          ))}
        </ol>
      )}
    </details>
  );
}

/* -------------------------------------------------------------- speed table */

/** Speed & efficiency per model; best value per row is bold and marked. */
export function SpeedTable({ results }: { results: readonly ModelRunResult[] }) {
  const { t, locale } = useI18n();
  const groups = (['llm', 'decision'] as const)
    .map((kind) => ({
      kind,
      rows: results.filter((r) => r.kind === kind).map((r) => ({ result: r, speed: speedOf(r) })).filter((r) => r.speed),
    }))
    .filter((group) => group.rows.length > 0);

  if (groups.length === 0) return null;

  return (
    <div className="stack">
      {groups.map(({ kind, rows }) => (
        <div key={kind} className="table-wrap">
          <table className="table table--compact speed-table">
            <caption className="table-caption">{kind === 'llm' ? t('models.llms') : t('models.decision')}</caption>
            <thead>
              <tr>
                <th scope="col">{t('runDetail.metric')}</th>
                {rows.map(({ result }) => (
                  <th key={result.modelId} scope="col" className="num">
                    {result.modelName}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {speedMetricsFor(kind)
                .filter((def) => rows.some(({ speed }) => speed?.metrics[def.key] !== undefined))
                .map((def) => {
                  const values = rows.map(({ speed }) => speed?.metrics[def.key]);
                  const best = bestIndex(values, def.better);
                  return (
                    <tr key={def.key}>
                      <th scope="row">{metricLabel(t, def.key)}</th>
                      {values.map((value, index) => (
                        <td key={rows[index]!.result.modelId} className={cx('num', index === best && 'cell-best')}>
                          {formatMetric(def.unit, value, locale)}
                          {index === best ? (
                            <span className="best-mark" title={t('leaderboard.bestInColumn')}>
                              <Star size={12} aria-hidden="true" fill="currentColor" />
                              <span className="sr-only">{t('common.best')}</span>
                            </span>
                          ) : null}
                        </td>
                      ))}
                    </tr>
                  );
                })}
            </tbody>
          </table>
        </div>
      ))}
    </div>
  );
}

/* ------------------------------------------------------------- environment */

export function EnvironmentPanel({ env, results }: { env: RunEnvironment; results: readonly ModelRunResult[] }) {
  const { t, locale } = useI18n();
  return (
    <div className="grid grid--2">
      <dl className="kv">
        <dt>{t('runDetail.env.app')}</dt>
        <dd className="tabular">{env.appVersion}</dd>
        <dt>{t('runDetail.env.os')}</dt>
        <dd>{env.os}</dd>
        <dt>{t('runDetail.env.cpu')}</dt>
        <dd>{env.cpu}</dd>
        <dt>{t('runDetail.env.ram')}</dt>
        <dd className="tabular">{formatBytes(env.ramBytes, locale, { binary: true, digits: 0 })}</dd>
        {env.gpu ? (
          <>
            <dt>{t('runDetail.env.gpu')}</dt>
            <dd>
              {env.gpu}
              {env.vramBytes ? <span className="muted tabular"> · {formatBytes(env.vramBytes, locale, { binary: true, digits: 0 })}</span> : null}
            </dd>
          </>
        ) : null}
        {env.driver ? (
          <>
            <dt>{t('runDetail.env.driver')}</dt>
            <dd className="tabular">{env.driver}</dd>
          </>
        ) : null}
        {env.cuda ? (
          <>
            <dt>{t('runDetail.env.cuda')}</dt>
            <dd className="tabular">{env.cuda}</dd>
          </>
        ) : null}
        <dt>{t('runDetail.env.power')}</dt>
        <dd>{env.powerSource}</dd>
        {Object.entries(env.engines).map(([name, version]) => (
          <Fragment key={name}>
            <dt>{name}</dt>
            <dd className="tabular">{version}</dd>
          </Fragment>
        ))}
      </dl>
      <div className="stack stack--sm">
        <h3 className="detail-title">{t('runDetail.engineConfig')}</h3>
        {results.map((result) => (
          <div key={result.modelId} className="engine-config">
            <p className="engine-config__model">
              {result.modelName}
              {result.quant ? <span className="muted"> · {result.quant}</span> : null}
            </p>
            <dl className="kv kv--compact">
              <dt>{t('models.runsOn')}</dt>
              <dd>
                {result.engine.id === 'lmstudio' ? 'LM Studio' : 'GLiNER2 · PyTorch'}
                {result.engine.version ? <span className="tabular"> {result.engine.version}</span> : null}
                {result.engine.backend ? <span className="muted"> · {result.engine.backend}</span> : null}
              </dd>
              {result.load ? (
                <>
                  <dt>{t('runDetail.loadTime')}</dt>
                  <dd className="tabular">{formatDuration(result.load.ms, locale)}</dd>
                  {result.load.placement ? (
                    <>
                      <dt>{t('runDetail.placement')}</dt>
                      <dd>{result.load.placement}</dd>
                    </>
                  ) : null}
                  {result.load.vramBytes ? (
                    <>
                      <dt>{t('runDetail.vram')}</dt>
                      <dd className="tabular">{formatBytes(result.load.vramBytes, locale, { binary: true, digits: 1 })}</dd>
                    </>
                  ) : null}
                </>
              ) : null}
              {Object.entries(result.engine.config ?? {}).map(([key, value]) => (
                <Fragment key={key}>
                  <dt className="mono">{key}</dt>
                  <dd className="tabular">{String(value)}</dd>
                </Fragment>
              ))}
            </dl>
          </div>
        ))}
      </div>
    </div>
  );
}

