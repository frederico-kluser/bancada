import { ArrowLeft, ArrowRight, Check, CircleCheck, Download, Layers, Play, Scale, Zap } from 'lucide-react';
import { useId, useState, type ReactNode } from 'react';
import { useLocation, useNavigate, useSearchParams } from 'react-router';

import { useToast } from '../app/toast';
import { useCreateRun, useModels, useSettings, useTasks } from '../api/queries';
import type { ModelEntry, ModelKind, RunRequest, Settings, TaskCategory, TaskInfo } from '../api/types';
import { Button } from '../components/ui/Button';
import { ErrorNotice, Notice } from '../components/ui/feedback';
import { PageHeader } from '../components/ui/PageHeader';
import { SegmentedControl, SkeletonCard } from '../components/ui/primitives';
import { useI18n } from '../i18n/core';
import { metricLabel } from '../i18n/labels';
import { cx } from '../lib/env';
import { estimateRun, isCompatible, itemsForTask, PER_GROUP_SAMPLING, preferredFile, quantOverrides } from '../lib/estimate';
import { formatBytes, formatDuration, formatNumber, formatParams } from '../lib/format';
import { resolvePreset, type PresetId } from '../lib/presets';

type Step = 1 | 2 | 3;
type SamplesMode = 'quick' | 'standard' | 'full' | 'custom';

const SAMPLE_PRESETS: Record<Exclude<SamplesMode, 'custom'>, number> = { quick: 100, standard: 300, full: 0 };
const CATEGORY_ORDER: TaskCategory[] = ['knowledge', 'reasoning', 'math', 'portuguese', 'decision', 'extraction', 'speed'];
const MAX_SAMPLES = 100_000;
const MAX_SEED = 2_147_483_647;
const ENGINE_NAMES: Record<string, string> = { lmstudio: 'LM Studio', gliner2: 'GLiNER2' };

interface WizardState {
  step: Step;
  models: string[];
  tasks: string[];
  samplesMode: SamplesMode;
  customSamples: string;
  seed: string;
  name: string;
}

function samplesToMode(samples: number): { samplesMode: SamplesMode; customSamples: string } {
  if (samples === 100) return { samplesMode: 'quick', customSamples: '' };
  if (samples === 300) return { samplesMode: 'standard', customSamples: '' };
  if (samples === 0) return { samplesMode: 'full', customSamples: '' };
  return { samplesMode: 'custom', customSamples: String(samples) };
}

function initialState(params: URLSearchParams, models: ModelEntry[], tasks: TaskInfo[], settings: Settings | undefined): WizardState {
  const seed = params.get('seed') ?? String(settings?.seed ?? 42);
  const preset = params.get('preset');
  if (preset === 'quick' || preset === 'llm' || preset === 'decision') {
    const selection = resolvePreset(preset, models, tasks);
    return { step: 3, models: selection.models, tasks: selection.tasks, ...samplesToMode(selection.samples), seed, name: '' };
  }
  const known = (list: string | null, ids: Set<string>) => (list ?? '').split(',').filter((id) => ids.has(id));
  const modelIds = known(params.get('models'), new Set(models.map((m) => m.id)));
  const taskIds = known(params.get('tasks'), new Set(tasks.map((t) => t.id)));
  const samplesParam = params.get('samples');
  const samples = samplesParam !== null && Number.isFinite(Number(samplesParam)) ? Number(samplesParam) : (settings?.defaultSamples ?? 100);
  const step: Step = modelIds.length > 0 && taskIds.length > 0 ? 3 : modelIds.length > 0 ? 2 : 1;
  return { step, models: modelIds, tasks: taskIds, ...samplesToMode(samples), seed, name: '' };
}

function parseIntInRange(value: string, min: number, max: number): number | null {
  if (!/^\d+$/.test(value.trim())) return null;
  const n = Number(value);
  return n >= min && n <= max ? n : null;
}

export default function RunPage() {
  const { t } = useI18n();
  const models = useModels();
  const tasks = useTasks();
  const settings = useSettings();
  const location = useLocation();

  const header = <PageHeader title={t('run.title')} subtitle={t('run.subtitle')} />;
  if (models.isLoading || tasks.isLoading || settings.isLoading) {
    return (
      <div className="stack stack--lg">
        {header}
        <div className="grid grid--sidebar">
          <SkeletonCard lines={6} />
          <SkeletonCard lines={4} />
        </div>
      </div>
    );
  }
  const error = models.error ?? tasks.error;
  if (error || !models.data || !tasks.data) {
    return (
      <div className="stack stack--lg">
        {header}
        <ErrorNotice
          error={error}
          onRetry={() => {
            void models.refetch();
            void tasks.refetch();
          }}
        />
      </div>
    );
  }
  return (
    <div className="stack stack--lg">
      {header}
      <RunWizard key={location.search} models={models.data} tasks={tasks.data} settings={settings.data} />
    </div>
  );
}

function RunWizard({ models, tasks, settings }: { models: ModelEntry[]; tasks: TaskInfo[]; settings: Settings | undefined }) {
  const { t, tp, locale } = useI18n();
  const [params] = useSearchParams();
  const navigate = useNavigate();
  const toast = useToast();
  const createRun = useCreateRun();
  const [state, setState] = useState<WizardState>(() => initialState(params, models, tasks, settings));
  const [stepError, setStepError] = useState<string | null>(null);
  const [showErrors, setShowErrors] = useState(false);
  const ids = useId();

  const selectedModels = models.filter((m) => state.models.includes(m.id));
  const runnableTasks = tasks.filter((task) => state.tasks.includes(task.id) && selectedModels.some((m) => isCompatible(m, task)));

  const customValue = parseIntInRange(state.customSamples, 1, MAX_SAMPLES);
  const samples = state.samplesMode === 'custom' ? (customValue ?? 0) : SAMPLE_PRESETS[state.samplesMode];
  const seedValue = parseIntInRange(state.seed, 0, MAX_SEED);
  const customError = state.samplesMode === 'custom' && customValue === null ? t('settings.rangeError', { min: 1, max: formatNumber(MAX_SAMPLES, locale) }) : null;
  const seedError = seedValue === null ? t('settings.rangeError', { min: 0, max: formatNumber(MAX_SEED, locale) }) : null;

  const estimate = estimateRun(selectedModels, runnableTasks, samples);

  const patch = (changes: Partial<WizardState>) => setState((current) => ({ ...current, ...changes }));
  const toggle = (list: string[], id: string) => (list.includes(id) ? list.filter((x) => x !== id) : [...list, id]);

  const validate = (target: Step): string | null => {
    if (target >= 2 && selectedModels.length === 0) return t('run.needModels');
    if (target >= 3 && runnableTasks.length === 0) return t('run.needTasks');
    return null;
  };

  const goTo = (target: Step) => {
    const problem = target > state.step ? validate(target) : null;
    if (problem) {
      setStepError(problem);
      return;
    }
    setStepError(null);
    patch({ step: target });
  };

  const applyPreset = (preset: PresetId) => {
    const selection = resolvePreset(preset, models, tasks);
    setStepError(null);
    setState((current) => ({ ...current, step: 3, models: selection.models, tasks: selection.tasks, ...samplesToMode(selection.samples) }));
  };

  const start = () => {
    const problem = validate(3);
    if (problem) {
      setStepError(problem);
      return;
    }
    if (customError || seedError || seedValue === null) {
      setShowErrors(true);
      return;
    }
    const overrides = quantOverrides(selectedModels);
    const body: RunRequest = {
      models: selectedModels.map((m) => m.id),
      tasks: runnableTasks.map((task) => task.id),
      samples,
      seed: seedValue,
      ...(Object.keys(overrides).length > 0 ? { quant: overrides } : {}),
      ...(state.name.trim() ? { name: state.name.trim() } : {}),
    };
    createRun.mutate(body, {
      onSuccess: (run) => {
        toast.show({ tone: 'success', title: t('run.startedToast'), text: run.name });
        void navigate(`/runs/${run.id}`);
      },
    });
  };

  const steps: Array<{ step: Step; label: string }> = [
    { step: 1, label: t('run.step.models') },
    { step: 2, label: t('run.step.tasks') },
    { step: 3, label: t('run.step.options') },
  ];

  return (
    <div className="grid grid--sidebar wizard">
      <div className="stack">
        <nav aria-label={t('run.steps')}>
          <ol className="stepper">
            {steps.map(({ step, label }) => {
              const current = state.step === step;
              const done = state.step > step;
              return (
                <li key={step}>
                  <button
                    type="button"
                    className={cx('stepper__step', current && 'is-current', done && 'is-done')}
                    aria-current={current ? 'step' : undefined}
                    onClick={() => goTo(step)}
                  >
                    <span className="stepper__index" aria-hidden="true">
                      {done ? <Check size={14} /> : step}
                    </span>
                    <span>
                      <span className="sr-only">{t('run.stepOf', { n: step })}: </span>
                      {label}
                    </span>
                  </button>
                </li>
              );
            })}
          </ol>
        </nav>

        {state.step === 1 ? (
          <StepModels
            models={models}
            selected={state.models}
            onToggle={(id) => patch({ models: toggle(state.models, id) })}
            onSet={(list) => patch({ models: list })}
            onPreset={applyPreset}
          />
        ) : null}

        {state.step === 2 ? (
          <StepTasks
            tasks={tasks}
            selectedModels={selectedModels}
            selected={state.tasks}
            onToggle={(id) => patch({ tasks: toggle(state.tasks, id) })}
            onSet={(list) => patch({ tasks: list })}
          />
        ) : null}

        {state.step === 3 ? (
          <section className="card stack" aria-labelledby={`${ids}-options`}>
            <h2 id={`${ids}-options`} className="card__title">
              {t('run.step.options')}
            </h2>
            <div className="field">
              <p className="field__label" aria-hidden="true">
                {t('run.samples')}
              </p>
              <SegmentedControl<SamplesMode>
                label={t('run.samples')}
                value={state.samplesMode}
                onChange={(value) => patch({ samplesMode: value, customSamples: value === 'custom' && !state.customSamples ? '500' : state.customSamples })}
                options={[
                  { value: 'quick', label: t('run.samplesQuick') },
                  { value: 'standard', label: t('run.samplesStandard') },
                  { value: 'full', label: t('run.samplesFull') },
                  { value: 'custom', label: t('run.samplesCustom') },
                ]}
              />
              <p className="field__hint">{t('run.samplesHint')}</p>
            </div>
            {state.samplesMode === 'custom' ? (
              <div className="field">
                <label className="field__label" htmlFor={`${ids}-custom`}>
                  {t('run.customSamples')}
                </label>
                <input
                  id={`${ids}-custom`}
                  className="input input--narrow tabular"
                  inputMode="numeric"
                  value={state.customSamples}
                  aria-invalid={customError && showErrors ? true : undefined}
                  aria-describedby={customError && showErrors ? `${ids}-custom-error` : undefined}
                  onChange={(event) => patch({ customSamples: event.target.value })}
                  onBlur={() => setShowErrors(true)}
                />
                {customError && showErrors ? (
                  <p className="field__error" id={`${ids}-custom-error`}>
                    {customError}
                  </p>
                ) : null}
              </div>
            ) : null}
            <PerDomainNotes tasks={runnableTasks} samples={samples} />
            <div className="grid grid--2">
              <div className="field">
                <label className="field__label" htmlFor={`${ids}-seed`}>
                  {t('run.seed')}
                </label>
                <input
                  id={`${ids}-seed`}
                  className="input tabular"
                  inputMode="numeric"
                  value={state.seed}
                  aria-invalid={seedError && showErrors ? true : undefined}
                  aria-describedby={`${ids}-seed-hint${seedError && showErrors ? ` ${ids}-seed-error` : ''}`}
                  onChange={(event) => patch({ seed: event.target.value })}
                  onBlur={() => setShowErrors(true)}
                />
                {seedError && showErrors ? (
                  <p className="field__error" id={`${ids}-seed-error`}>
                    {seedError}
                  </p>
                ) : null}
                <p className="field__hint" id={`${ids}-seed-hint`}>
                  {t('run.seedHint')}
                </p>
              </div>
              <div className="field">
                <label className="field__label" htmlFor={`${ids}-name`}>
                  {t('run.name')}
                </label>
                <input
                  id={`${ids}-name`}
                  className="input"
                  value={state.name}
                  maxLength={80}
                  placeholder={t('run.namePlaceholder')}
                  onChange={(event) => patch({ name: event.target.value })}
                />
              </div>
            </div>
          </section>
        ) : null}

        {stepError ? <Notice tone="warning" role="alert" title={stepError} /> : null}
        {createRun.isError ? <ErrorNotice error={createRun.error} title={t('run.errorTitle')} /> : null}

        <div className="wizard__footer">
          {state.step > 1 ? (
            <Button icon={<ArrowLeft size={17} aria-hidden="true" />} onClick={() => goTo((state.step - 1) as Step)}>
              {t('common.back')}
            </Button>
          ) : (
            <span />
          )}
          {state.step < 3 ? (
            <Button variant="primary" onClick={() => goTo((state.step + 1) as Step)}>
              {t('common.next')}
              <ArrowRight size={17} aria-hidden="true" />
            </Button>
          ) : (
            <Button variant="primary" icon={<Play size={17} aria-hidden="true" />} busy={createRun.isPending} onClick={start}>
              {createRun.isPending ? t('run.starting') : t('run.start')}
            </Button>
          )}
        </div>
      </div>

      <aside className="wizard__summary" aria-labelledby={`${ids}-summary`}>
        <div className="card stack stack--sm">
          <h2 id={`${ids}-summary`} className="card__title">
            {t('run.summary')}
          </h2>
          <dl className="summary-list">
            <div>
              <dt>{t('run.step.models')}</dt>
              <dd>{selectedModels.length > 0 ? selectedModels.map((m) => m.name).join(', ') : '—'}</dd>
            </div>
            <div>
              <dt>{t('run.step.tasks')}</dt>
              <dd>{runnableTasks.length > 0 ? runnableTasks.map((task) => task.name).join(', ') : '—'}</dd>
            </div>
            <div>
              <dt>{t('run.pairs')}</dt>
              <dd className="tabular">{formatNumber(estimate.pairs, locale)}</dd>
            </div>
            <div>
              <dt>{t('run.items')}</dt>
              <dd className="tabular">{formatNumber(estimate.items, locale)}</dd>
            </div>
          </dl>
          <div className="summary-estimate">
            <span className="stat__label">{t('run.estimate')}</span>
            <span className="summary-estimate__value tabular">{estimate.pairs > 0 ? `≈ ${formatDuration(estimate.seconds * 1000, locale)}` : '—'}</span>
            <span className="field__hint">{t('run.estimateHint')}</span>
          </div>
          {estimate.modelsToDownload.length > 0 ? (
            <Notice tone="info" title={tp('run.downloads', estimate.modelsToDownload.length)}>
              <p>{t('run.downloadsText', { size: formatBytes(estimate.downloadBytes, locale) })}</p>
            </Notice>
          ) : null}
          {estimate.skippedPairs > 0 && estimate.pairs > 0 ? <p className="muted small">{tp('run.skipped', estimate.skippedPairs)}</p> : null}
          {estimate.idleModels.length > 0 && runnableTasks.length > 0 ? (
            <Notice tone="warning" title={t('run.idle', { names: estimate.idleModels.map((m) => m.name).join(', ') })} />
          ) : null}
        </div>
      </aside>
    </div>
  );
}

/* ------------------------------------------------------------- step 1 */

function StepModels({
  models,
  selected,
  onToggle,
  onSet,
  onPreset,
}: {
  models: ModelEntry[];
  selected: string[];
  onToggle: (id: string) => void;
  onSet: (ids: string[]) => void;
  onPreset: (preset: PresetId) => void;
}) {
  const { t, locale } = useI18n();
  const presets: Array<{ id: PresetId; title: string; text: string; icon: ReactNode }> = [
    { id: 'quick', title: t('run.preset.quick'), text: t('run.preset.quickText'), icon: <Zap size={18} aria-hidden="true" /> },
    { id: 'llm', title: t('run.preset.llm'), text: t('run.preset.llmText'), icon: <Layers size={18} aria-hidden="true" /> },
    { id: 'decision', title: t('run.preset.decision'), text: t('run.preset.decisionText'), icon: <Scale size={18} aria-hidden="true" /> },
  ];

  return (
    <div className="stack">
      <section aria-labelledby="presets-title" className="stack stack--sm">
        <h2 id="presets-title" className="section-label">
          {t('run.presets')}
        </h2>
        <div className="grid grid--3 presets">
          {presets.map((preset) => (
            <button key={preset.id} type="button" className="preset" onClick={() => onPreset(preset.id)}>
              <span className="preset__icon">{preset.icon}</span>
              <span className="preset__title">{preset.title}</span>
              <span className="preset__text">{preset.text}</span>
            </button>
          ))}
        </div>
      </section>

      {(['llm', 'decision'] as ModelKind[]).map((kind) => {
        const list = models.filter((m) => m.kind === kind);
        if (list.length === 0) return null;
        const selectedHere = list.filter((m) => selected.includes(m.id)).length;
        return (
          <div key={kind} className="card choice-group" role="group" aria-labelledby={`group-${kind}`}>
            <div className="choice-group__head">
              <h2 className="card__title" id={`group-${kind}`}>
                {kind === 'llm' ? t('models.llms') : t('models.decision')}
              </h2>
              <span className="muted small tabular">{t('run.selectedCount', { count: selectedHere })}</span>
              <div className="choice-group__actions">
                <Button variant="ghost" size="sm" onClick={() => onSet([...new Set([...selected, ...list.map((m) => m.id)])])}>
                  {t('run.selectAll')}
                </Button>
                <Button variant="ghost" size="sm" onClick={() => onSet(selected.filter((id) => !list.some((m) => m.id === id)))}>
                  {t('run.clear')}
                </Button>
              </div>
            </div>
            <ul className="choice-list">
              {list.map((model) => {
                const checked = selected.includes(model.id);
                const file = preferredFile(model);
                return (
                  <li key={model.id}>
                    <label className={cx('choice', checked && 'is-checked')}>
                      <input type="checkbox" className="choice__input" checked={checked} onChange={() => onToggle(model.id)} />
                      <span className={cx('check', checked && 'check--on')} aria-hidden="true">
                        {checked ? <Check size={14} strokeWidth={3} /> : null}
                      </span>
                      <span className="choice__body">
                        <span className="choice__title">{model.name}</span>
                        <span className="choice__meta">
                          {formatParams(model.paramsB, locale)} · {model.vendor} · {ENGINE_NAMES[model.engine] ?? model.engine}
                        </span>
                      </span>
                      <span className="choice__aside">
                        {file?.downloaded ? (
                          <span className="choice__status choice__status--ready">
                            <CircleCheck size={14} aria-hidden="true" />
                            {t('run.ready')}
                          </span>
                        ) : (
                          <span className="choice__status">
                            <Download size={14} aria-hidden="true" />
                            {t('run.notDownloaded', { size: file?.sizeBytes ? formatBytes(file.sizeBytes, locale) : '?' })}
                          </span>
                        )}
                      </span>
                    </label>
                  </li>
                );
              })}
            </ul>
          </div>
        );
      })}
    </div>
  );
}

/* ------------------------------------------------------------- step 2 */

function StepTasks({
  tasks,
  selectedModels,
  selected,
  onToggle,
  onSet,
}: {
  tasks: TaskInfo[];
  selectedModels: ModelEntry[];
  selected: string[];
  onToggle: (id: string) => void;
  onSet: (ids: string[]) => void;
}) {
  const { t, locale } = useI18n();
  const categories = CATEGORY_ORDER.map((category) => ({ category, list: tasks.filter((task) => task.category === category) })).filter(
    (group) => group.list.length > 0,
  );
  const compatibleCount = (task: TaskInfo) => selectedModels.filter((m) => isCompatible(m, task)).length;
  const runnable = tasks.filter((task) => compatibleCount(task) > 0);

  return (
    <div className="stack">
      <div className="row row--between">
        <span className="muted small tabular">{t('run.selectedCount', { count: selected.filter((id) => runnable.some((task) => task.id === id)).length })}</span>
        <div className="row">
          <Button variant="ghost" size="sm" onClick={() => onSet(runnable.map((task) => task.id))}>
            {t('run.selectAll')}
          </Button>
          <Button variant="ghost" size="sm" onClick={() => onSet([])}>
            {t('run.clear')}
          </Button>
        </div>
      </div>
      {categories.map(({ category, list }) => (
        <div key={category} className="card choice-group" role="group" aria-labelledby={`category-${category}`}>
          <div className="choice-group__head">
            <h2 className="card__title" id={`category-${category}`}>
              {t(`category.${category}`)}
            </h2>
          </div>
          <ul className="choice-list">
            {list.map((task) => {
              const count = compatibleCount(task);
              const disabled = count === 0;
              const checked = selected.includes(task.id) && !disabled;
              const reasonId = `task-${task.id}-reason`;
              const perGroup = PER_GROUP_SAMPLING[task.id];
              const rows = task.dataset?.rows;
              return (
                <li key={task.id}>
                  <label className={cx('choice', checked && 'is-checked', disabled && 'is-disabled')}>
                    <input
                      type="checkbox"
                      className="choice__input"
                      checked={checked}
                      disabled={disabled}
                      aria-describedby={reasonId}
                      onChange={() => onToggle(task.id)}
                    />
                    <span className={cx('check', checked && 'check--on', disabled && 'check--disabled')} aria-hidden="true">
                      {checked ? <Check size={14} strokeWidth={3} /> : null}
                    </span>
                    <span className="choice__body">
                      <span className="choice__title">
                        {task.name}
                        <span className="choice__lang">{task.language.toUpperCase()}</span>
                      </span>
                      <span className="choice__text">{task.description}</span>
                      <span className="choice__meta">
                        {t('run.metric', { metric: metricLabel(t, task.metric) })}
                        {rows ? ` · ${t('run.rows', { rows: formatNumber(rows, locale) })}` : ''}
                        {perGroup ? ` · ${t('run.domains', { groups: perGroup.groups })}` : ''}
                      </span>
                      <span id={reasonId} className={cx('choice__compat', disabled && 'is-muted')}>
                        {selectedModels.length === 0
                          ? ''
                          : disabled
                            ? t('run.incompatible')
                            : count === selectedModels.length
                              ? t('run.runsOnAll')
                              : t('run.runsOnSome', { count, total: selectedModels.length })}
                      </span>
                    </span>
                  </label>
                </li>
              );
            })}
          </ul>
        </div>
      ))}
    </div>
  );
}

/** Explains per-domain sampling (fast-decisions) for the chosen sample size. */
function PerDomainNotes({ tasks, samples }: { tasks: TaskInfo[]; samples: number }) {
  const { t, locale } = useI18n();
  const notes = tasks
    .filter((task) => PER_GROUP_SAMPLING[task.id])
    .map((task) => {
      const group = PER_GROUP_SAMPLING[task.id]!;
      const total = formatNumber(itemsForTask(task, samples), locale);
      return samples <= 0
        ? t('run.perDomainFull', { task: task.name, total, groups: group.groups })
        : t('run.perDomain', { task: task.name, count: Math.min(samples, group.maxPerGroup), groups: group.groups, total });
    });
  if (notes.length === 0) return null;
  return (
    <Notice tone="info" title={notes[0]!}>
      {notes.slice(1).map((note) => (
        <p key={note}>{note}</p>
      ))}
    </Notice>
  );
}

