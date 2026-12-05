import { Boxes, Search } from 'lucide-react';
import { useDeferredValue } from 'react';
import { useSearchParams } from 'react-router';

import { useModels } from '../api/queries';
import type { ModelEntry, ModelKind } from '../api/types';
import { ModelCard } from '../components/domain/ModelCard';
import { Button } from '../components/ui/Button';
import { EmptyState, ErrorNotice } from '../components/ui/feedback';
import { PageHeader } from '../components/ui/PageHeader';
import { SegmentedControl, SkeletonCard, Switch } from '../components/ui/primitives';
import { useI18n } from '../i18n/core';

function matches(model: ModelEntry, query: string): boolean {
  if (!query) return true;
  const haystack = [model.name, model.vendor, model.family, model.id, ...model.tags].join(' ').toLowerCase();
  return query
    .toLowerCase()
    .split(/\s+/)
    .filter(Boolean)
    .every((word) => haystack.includes(word));
}

export default function ModelsPage() {
  const { t } = useI18n();
  const models = useModels();
  const [params, setParams] = useSearchParams();
  const kind: ModelKind = params.get('kind') === 'decision' ? 'decision' : 'llm';
  const query = params.get('q') ?? '';
  const downloadedOnly = params.get('downloaded') === '1';
  const deferredQuery = useDeferredValue(query);

  const update = (changes: Record<string, string | null>) => {
    const next = new URLSearchParams(params);
    for (const [key, value] of Object.entries(changes)) {
      if (value === null || value === '') next.delete(key);
      else next.set(key, value);
    }
    setParams(next, { replace: true });
  };

  const all = models.data ?? [];
  const ofKind = all.filter((m) => m.kind === kind);
  const visible = ofKind
    .filter((m) => matches(m, deferredQuery.trim()))
    .filter((m) => !downloadedOnly || m.downloaded)
    .sort((a, b) => Number(b.downloaded) - Number(a.downloaded) || b.releaseDate.localeCompare(a.releaseDate));

  return (
    <div className="stack stack--lg">
      <PageHeader title={t('models.title')} subtitle={t('models.subtitle')} />

      <div className="toolbar">
        <SegmentedControl<ModelKind>
          label={t('models.kindLabel')}
          value={kind}
          onChange={(value) => update({ kind: value === 'llm' ? null : value })}
          options={[
            { value: 'llm', label: t('models.llms'), count: all.filter((m) => m.kind === 'llm').length },
            { value: 'decision', label: t('models.decision'), count: all.filter((m) => m.kind === 'decision').length },
          ]}
        />
        <div className="search toolbar__search">
          <Search size={17} aria-hidden="true" />
          <input
            className="input"
            type="search"
            aria-label={t('models.searchLabel')}
            placeholder={t('models.searchPlaceholder')}
            value={query}
            onChange={(event) => update({ q: event.target.value })}
          />
        </div>
        <label className="toolbar__toggle">
          <Switch checked={downloadedOnly} onChange={(value) => update({ downloaded: value ? '1' : null })} aria-label={t('models.downloadedOnly')} />
          <span aria-hidden="true">{t('models.downloadedOnly')}</span>
        </label>
      </div>

      {models.isLoading ? (
        <div className="grid grid--2">
          {[0, 1, 2, 3].map((i) => (
            <SkeletonCard key={i} lines={5} />
          ))}
        </div>
      ) : models.isError ? (
        <ErrorNotice error={models.error} onRetry={() => void models.refetch()} />
      ) : visible.length === 0 ? (
        <div className="card">
          {query || downloadedOnly ? (
            <EmptyState
              icon={<Search size={26} />}
              title={query ? t('models.noResultsTitle', { query }) : t('models.emptyTitle')}
              text={t('models.noResultsText')}
              action={
                <Button variant="primary" onClick={() => update({ q: null, downloaded: null })}>
                  {t('models.clearSearch')}
                </Button>
              }
            />
          ) : (
            <EmptyState icon={<Boxes size={26} />} title={t('models.emptyTitle')} text={t('models.emptyText')} />
          )}
        </div>
      ) : (
        <div className="grid grid--2 model-grid">
          {visible.map((model) => (
            <ModelCard key={model.id} model={model} />
          ))}
        </div>
      )}
    </div>
  );
}
