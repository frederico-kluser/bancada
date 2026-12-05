import { CircleCheck, CircleX } from 'lucide-react';
import { useState } from 'react';

import type { ModelRunResult } from '../../api/types';
import { useI18n } from '../../i18n/core';
import { formatDuration } from '../../lib/format';
import { Button } from '../ui/Button';
import { Chip, SegmentedControl } from '../ui/primitives';

type Filter = 'all' | 'correct' | 'incorrect';
const PAGE = 8;

/** What each model answered, question by question. */
export function SampleBrowser({ results, taskNames }: { results: readonly ModelRunResult[]; taskNames: ReadonlyMap<string, string> }) {
  const { t, locale } = useI18n();
  const withSamples = results
    .map((r) => ({ result: r, tasks: r.tasks.filter((task) => (task.samples?.length ?? 0) > 0) }))
    .filter((entry) => entry.tasks.length > 0);

  const taskIds = [...new Set(withSamples.flatMap((entry) => entry.tasks.map((task) => task.taskId)))];
  const [taskChoice, setTaskChoice] = useState<string | null>(null);
  const [modelChoice, setModelChoice] = useState<string | null>(null);
  const [filter, setFilter] = useState<Filter>('all');
  const [visible, setVisible] = useState(PAGE);

  const taskId = taskChoice && taskIds.includes(taskChoice) ? taskChoice : taskIds[0];
  const modelsForTask = withSamples.filter((entry) => entry.tasks.some((task) => task.taskId === taskId));
  const modelId =
    modelChoice && modelsForTask.some((entry) => entry.result.modelId === modelChoice) ? modelChoice : modelsForTask[0]?.result.modelId;
  const samples = modelsForTask.find((entry) => entry.result.modelId === modelId)?.tasks.find((task) => task.taskId === taskId)?.samples ?? [];

  if (!taskId || !modelId) return <p className="muted">{t('runDetail.noAnswers')}</p>;

  const correctCount = samples.filter((s) => s.correct).length;
  const filtered = samples.filter((s) => (filter === 'all' ? true : filter === 'correct' ? s.correct : !s.correct));
  const shown = filtered.slice(0, visible);

  return (
    <div className="stack">
      <div className="sample-controls">
        <div className="field">
          <label className="field__label" htmlFor="sample-task">
            {t('runDetail.breakdownFor')}
          </label>
          <select
            id="sample-task"
            className="select select--sm"
            value={taskId}
            onChange={(event) => {
              setTaskChoice(event.target.value);
              setVisible(PAGE);
            }}
          >
            {taskIds.map((id) => (
              <option key={id} value={id}>
                {taskNames.get(id) ?? id}
              </option>
            ))}
          </select>
        </div>
        <div className="field">
          <label className="field__label" htmlFor="sample-model">
            {t('runDetail.breakdownModel')}
          </label>
          <select
            id="sample-model"
            className="select select--sm"
            value={modelId}
            onChange={(event) => {
              setModelChoice(event.target.value);
              setVisible(PAGE);
            }}
          >
            {modelsForTask.map((entry) => (
              <option key={entry.result.modelId} value={entry.result.modelId}>
                {entry.result.modelName}
              </option>
            ))}
          </select>
        </div>
        <SegmentedControl<Filter>
          label={t('runDetail.answers')}
          value={filter}
          onChange={(value) => {
            setFilter(value);
            setVisible(PAGE);
          }}
          options={[
            { value: 'all', label: t('runDetail.filterAll'), count: samples.length },
            { value: 'correct', label: t('runDetail.filterCorrect'), count: correctCount },
            { value: 'incorrect', label: t('runDetail.filterIncorrect'), count: samples.length - correctCount },
          ]}
        />
      </div>

      {shown.length === 0 ? (
        <p className="muted">{t('runDetail.noAnswers')}</p>
      ) : (
        <ol className="samples">
          {shown.map((sample) => (
            <li key={sample.id} className="sample">
              <div className="sample__head">
                {sample.correct ? (
                  <Chip tone="good" icon={<CircleCheck size={14} aria-hidden="true" />}>
                    {t('runDetail.sampleCorrect')}
                  </Chip>
                ) : (
                  <Chip tone="danger" icon={<CircleX size={14} aria-hidden="true" />}>
                    {t('runDetail.sampleIncorrect')}
                  </Chip>
                )}
                {sample.group ? <Chip outline>{sample.group.replace(/_/g, ' ')}</Chip> : null}
                {sample.latencyMs !== undefined ? (
                  <span className="muted small tabular">
                    {t('runDetail.latency')} {formatDuration(sample.latencyMs, locale)}
                  </span>
                ) : null}
              </div>
              <pre className="sample__input">{sample.input}</pre>
              <dl className="sample__answers">
                <div>
                  <dt>{t('runDetail.expected')}</dt>
                  <dd className="mono">{sample.expected}</dd>
                </div>
                <div>
                  <dt>{t('runDetail.answered')}</dt>
                  <dd className="mono">{sample.predicted || '—'}</dd>
                </div>
              </dl>
            </li>
          ))}
        </ol>
      )}

      {filtered.length > shown.length ? (
        <div className="row row--between">
          <span className="muted small tabular">{t('runDetail.showing', { shown: shown.length, total: filtered.length })}</span>
          <Button size="sm" onClick={() => setVisible((v) => v + PAGE)}>
            {t('runDetail.showMore')}
          </Button>
        </div>
      ) : null}
    </div>
  );
}
