import { CircleCheck, KeyRound, Monitor, Moon, Sun } from 'lucide-react';
import { useEffect, useState } from 'react';

import { useToast } from '../app/toast';
import { useSettings, useSystem, useUpdateSettings } from '../api/queries';
import type { Settings, SettingsUpdate } from '../api/types';
import { Button } from '../components/ui/Button';
import { Field, type ControlProps } from '../components/ui/Field';
import { ErrorNotice } from '../components/ui/feedback';
import { PageHeader } from '../components/ui/PageHeader';
import { Card, Chip, SegmentedControl, SkeletonCard } from '../components/ui/primitives';
import { useI18n, type LanguagePreference } from '../i18n/core';
import { applyTheme, MOCK, readTheme, type ThemePreference } from '../lib/env';
import { formatNumber } from '../lib/format';

type Dtype = Settings['gliner2']['dtype'];

interface Draft {
  defaultSamples?: string;
  seed?: string;
  baseUrl?: string;
  contextLength?: string;
  concurrency?: string;
  batchSize?: string;
  dtype?: Dtype;
  hfToken?: string;
}

interface Limits {
  min: number;
  max: number;
}

const LIMITS = {
  defaultSamples: { min: 0, max: 100_000 },
  seed: { min: 0, max: 2_147_483_647 },
  contextLength: { min: 1024, max: 262_144 },
  concurrency: { min: 1, max: 32 },
  batchSize: { min: 1, max: 1024 },
} satisfies Record<string, Limits>;

function parseInt0(value: string, limits: Limits): number | null {
  if (!/^\d+$/.test(value.trim())) return null;
  const n = Number(value);
  return n >= limits.min && n <= limits.max ? n : null;
}

function isUrl(value: string): boolean {
  return /^https?:\/\/[^\s/]+(\/\S*)?$/i.test(value.trim());
}

export default function SettingsPage() {
  const { t } = useI18n();
  const settings = useSettings();
  return (
    <div className="stack stack--lg settings-page">
      <PageHeader title={t('settings.title')} subtitle={t('settings.subtitle')} />
      <GeneralCard />
      {settings.isLoading ? (
        <SkeletonCard lines={6} />
      ) : settings.isError || !settings.data ? (
        <ErrorNotice error={settings.error} onRetry={() => void settings.refetch()} />
      ) : (
        <SettingsForm settings={settings.data} />
      )}
      <AboutCard />
    </div>
  );
}

function GeneralCard() {
  const { t, preference, setPreference } = useI18n();
  const toast = useToast();
  const update = useUpdateSettings();
  const [theme, setTheme] = useState<ThemePreference>(() => readTheme());

  const onLanguage = (value: LanguagePreference) => {
    setPreference(value);
    update.mutate(
      { language: value },
      { onError: () => toast.show({ tone: 'error', title: t('settings.saveFailed') }) },
    );
  };

  const onTheme = (value: ThemePreference) => {
    setTheme(value);
    applyTheme(value);
  };

  return (
    <Card title={t('settings.general')} subtitle={t('settings.generalHint')}>
      <div className="settings-rows">
        <div className="settings-row">
          <span className="settings-row__label">{t('settings.language')}</span>
          <SegmentedControl<LanguagePreference>
            label={t('settings.language')}
            value={preference}
            onChange={onLanguage}
            options={[
              { value: 'auto', label: t('settings.languageAuto') },
              { value: 'en', label: t('settings.languageEn') },
              { value: 'pt-BR', label: t('settings.languagePt') },
            ]}
          />
        </div>
        <div className="settings-row">
          <span className="settings-row__label">{t('settings.theme')}</span>
          <SegmentedControl<ThemePreference>
            label={t('settings.theme')}
            value={theme}
            onChange={onTheme}
            options={[
              {
                value: 'auto',
                label: (
                  <span className="seg__icon-label">
                    <Monitor size={14} aria-hidden="true" />
                    {t('settings.themeAuto')}
                  </span>
                ),
              },
              {
                value: 'light',
                label: (
                  <span className="seg__icon-label">
                    <Sun size={14} aria-hidden="true" />
                    {t('settings.themeLight')}
                  </span>
                ),
              },
              {
                value: 'dark',
                label: (
                  <span className="seg__icon-label">
                    <Moon size={14} aria-hidden="true" />
                    {t('settings.themeDark')}
                  </span>
                ),
              },
            ]}
          />
        </div>
      </div>
    </Card>
  );
}

function SettingsForm({ settings }: { settings: Settings }) {
  const { t, locale } = useI18n();
  const toast = useToast();
  const update = useUpdateSettings();
  const [draft, setDraft] = useState<Draft>({});
  const [submitted, setSubmitted] = useState(false);

  const values = {
    defaultSamples: draft.defaultSamples ?? String(settings.defaultSamples),
    seed: draft.seed ?? String(settings.seed),
    baseUrl: draft.baseUrl ?? settings.lmstudio.baseUrl,
    contextLength: draft.contextLength ?? String(settings.lmstudio.contextLength),
    concurrency: draft.concurrency ?? String(settings.lmstudio.concurrency),
    batchSize: draft.batchSize ?? String(settings.gliner2.batchSize),
    dtype: draft.dtype ?? settings.gliner2.dtype,
    hfToken: draft.hfToken ?? '',
  };

  const range = (limits: Limits) => t('settings.rangeError', { min: formatNumber(limits.min, locale), max: formatNumber(limits.max, locale) });
  const errors = {
    defaultSamples: parseInt0(values.defaultSamples, LIMITS.defaultSamples) === null ? range(LIMITS.defaultSamples) : null,
    seed: parseInt0(values.seed, LIMITS.seed) === null ? range(LIMITS.seed) : null,
    baseUrl: isUrl(values.baseUrl) ? null : t('settings.urlError'),
    contextLength: parseInt0(values.contextLength, LIMITS.contextLength) === null ? range(LIMITS.contextLength) : null,
    concurrency: parseInt0(values.concurrency, LIMITS.concurrency) === null ? range(LIMITS.concurrency) : null,
    batchSize: parseInt0(values.batchSize, LIMITS.batchSize) === null ? range(LIMITS.batchSize) : null,
  };
  const hasErrors = Object.values(errors).some(Boolean);
  const shown = (key: keyof typeof errors) => (submitted || draft[key] !== undefined ? errors[key] : null);

  const dirty =
    values.defaultSamples !== String(settings.defaultSamples) ||
    values.seed !== String(settings.seed) ||
    values.baseUrl !== settings.lmstudio.baseUrl ||
    values.contextLength !== String(settings.lmstudio.contextLength) ||
    values.concurrency !== String(settings.lmstudio.concurrency) ||
    values.batchSize !== String(settings.gliner2.batchSize) ||
    values.dtype !== settings.gliner2.dtype ||
    values.hfToken.trim() !== '';

  useEffect(() => {
    if (!dirty) return;
    const onBeforeUnload = (event: BeforeUnloadEvent) => event.preventDefault();
    window.addEventListener('beforeunload', onBeforeUnload);
    return () => window.removeEventListener('beforeunload', onBeforeUnload);
  }, [dirty]);

  const set = (key: keyof Draft) => (value: string) => setDraft((current) => ({ ...current, [key]: value }));

  const save = () => {
    setSubmitted(true);
    if (hasErrors) return;
    const body: SettingsUpdate = {
      defaultSamples: Number(values.defaultSamples),
      seed: Number(values.seed),
      lmstudio: {
        baseUrl: values.baseUrl.trim().replace(/\/+$/, ''),
        contextLength: Number(values.contextLength),
        concurrency: Number(values.concurrency),
      },
      gliner2: { batchSize: Number(values.batchSize), dtype: values.dtype },
      ...(values.hfToken.trim() ? { hfToken: values.hfToken.trim() } : {}),
    };
    update.mutate(body, {
      onSuccess: () => {
        setDraft({});
        setSubmitted(false);
        toast.show({ tone: 'success', title: t('settings.savedToast') });
      },
    });
  };

  const clearToken = () => {
    update.mutate({ hfToken: '' }, { onSuccess: () => toast.show({ tone: 'success', title: t('settings.savedToast') }) });
  };

  const numberInput = (key: 'defaultSamples' | 'seed' | 'contextLength' | 'concurrency' | 'batchSize') => (control: ControlProps) => (
    <input
      {...control}
      className="input input--narrow tabular"
      inputMode="numeric"
      autoComplete="off"
      value={values[key]}
      onChange={(event) => set(key)(event.target.value)}
    />
  );

  return (
    <form
      className="stack stack--lg"
      noValidate
      onSubmit={(event) => {
        event.preventDefault();
        save();
      }}
    >
      <Card title={t('settings.defaults')}>
        <div className="grid grid--2">
          <Field label={t('settings.defaultSamples')} hint={t('settings.defaultSamplesHint')} error={shown('defaultSamples')}>
            {numberInput('defaultSamples')}
          </Field>
          <Field label={t('settings.seed')} hint={t('settings.seedHint')} error={shown('seed')}>
            {numberInput('seed')}
          </Field>
        </div>
      </Card>

      <Card title={t('settings.lmstudio')} subtitle={t('settings.lmstudioHint')}>
        <div className="stack">
          <Field label={t('settings.baseUrl')} hint={t('settings.baseUrlHint')} error={shown('baseUrl')}>
            {(control) => (
              <input
                {...control}
                className="input mono"
                type="url"
                inputMode="url"
                autoComplete="off"
                spellCheck={false}
                value={values.baseUrl}
                onChange={(event) => set('baseUrl')(event.target.value)}
              />
            )}
          </Field>
          <div className="grid grid--2">
            <Field label={t('settings.contextLength')} hint={t('settings.contextLengthHint')} error={shown('contextLength')}>
              {numberInput('contextLength')}
            </Field>
            <Field label={t('settings.concurrency')} hint={t('settings.concurrencyHint')} error={shown('concurrency')}>
              {numberInput('concurrency')}
            </Field>
          </div>
        </div>
      </Card>

      <Card title={t('settings.gliner2')} subtitle={t('settings.gliner2Hint')}>
        <div className="grid grid--2">
          <Field label={t('settings.batchSize')} hint={t('settings.batchSizeHint')} error={shown('batchSize')}>
            {numberInput('batchSize')}
          </Field>
          <Field label={t('settings.dtype')} hint={t('settings.dtypeHint')}>
            {(control) => (
              <select
                {...control}
                className="select input--narrow"
                value={values.dtype}
                onChange={(event) => setDraft((current) => ({ ...current, dtype: event.target.value as Dtype }))}
              >
                <option value="auto">{t('settings.dtypeAuto')}</option>
                <option value="fp16">FP16</option>
                <option value="bf16">BF16</option>
                <option value="fp32">FP32</option>
              </select>
            )}
          </Field>
        </div>
      </Card>

      <Card
        title={t('settings.hf')}
        actions={
          settings.hfTokenSet ? (
            <Chip tone="good" icon={<CircleCheck size={14} aria-hidden="true" />}>
              {t('settings.hfStored')}
            </Chip>
          ) : (
            <Chip icon={<KeyRound size={14} aria-hidden="true" />}>{t('settings.hfNotSet')}</Chip>
          )
        }
      >
        <div className="row row--end-wrap">
          <Field label={t('settings.hfToken')} hint={t('settings.hfTokenHint')} className="field--grow">
            {(control) => (
              <input
                {...control}
                className="input mono"
                type="password"
                autoComplete="off"
                spellCheck={false}
                placeholder={t('settings.hfPlaceholder')}
                value={values.hfToken}
                onChange={(event) => set('hfToken')(event.target.value)}
              />
            )}
          </Field>
          {settings.hfTokenSet ? (
            <Button variant="danger" onClick={clearToken} busy={update.isPending}>
              {t('settings.hfClear')}
            </Button>
          ) : null}
        </div>
      </Card>

      {update.isError ? <ErrorNotice error={update.error} title={t('settings.saveFailed')} /> : null}

      {dirty ? (
        <div className="savebar">
          <p className="savebar__text">{t('settings.unsaved')}</p>
          <div className="row">
            <Button
              onClick={() => {
                setDraft({});
                setSubmitted(false);
              }}
            >
              {t('common.discard')}
            </Button>
            <Button type="submit" variant="primary" busy={update.isPending}>
              {update.isPending ? t('common.saving') : t('common.save')}
            </Button>
          </div>
        </div>
      ) : null}
      <p className="sr-only" role="status">
        {dirty ? t('settings.unsaved') : ''}
      </p>
    </form>
  );
}

function AboutCard() {
  const { t } = useI18n();
  const system = useSystem();
  return (
    <Card title={t('settings.about')}>
      <dl className="kv">
        <dt>{t('settings.version')}</dt>
        <dd className="tabular">{system.data?.app.version ?? '—'}</dd>
        <dt>{t('settings.dataDir')}</dt>
        <dd className="mono">{system.data?.app.dataDir ?? '—'}</dd>
        {MOCK ? (
          <>
            <dt>{t('settings.mock')}</dt>
            <dd>
              <a href="/?mock=0">{t('settings.mockOff')}</a>
            </dd>
          </>
        ) : null}
      </dl>
    </Card>
  );
}
