import { ChevronRight, CircleCheck, CircleMinus, Download, Ellipsis, FlaskConical, SquareArrowOutUpRight, Trash, X } from 'lucide-react';
import { useState } from 'react';

import { useLive } from '../../app/live';
import { useToast } from '../../app/toast';
import { useCancelDownload, useDeleteModel, useDownloadModel, useRemoveModel } from '../../api/queries';
import type { ModelEntry, ModelFile } from '../../api/types';
import { useI18n, type MessageKey } from '../../i18n/core';
import { formatBytes, formatDuration, formatMonth, formatNumber, formatParams, formatPercent, formatRate } from '../../lib/format';
import { Button, ButtonLink, ExternalLink } from '../ui/Button';
import { ConfirmDialog } from '../ui/ConfirmDialog';
import { ErrorNotice } from '../ui/feedback';
import { Chip, ProgressBar } from '../ui/primitives';

const ENGINE_NAMES: Record<string, string> = { lmstudio: 'LM Studio', gliner2: 'GLiNER2 · PyTorch' };

function defaultFile(model: ModelEntry): ModelFile | undefined {
  return model.files.find((f) => f.isDefault) ?? model.files[0];
}

export function ModelCard({ model }: { model: ModelEntry }) {
  const { t, tp, locale } = useI18n();
  const toast = useToast();
  const liveDownload = useLive((state) => state.downloads[model.id]);
  const download =
    liveDownload?.state === 'running' ? liveDownload : model.download?.state === 'running' && liveDownload === undefined ? model.download : undefined;

  const [quant, setQuant] = useState(() => defaultFile(model)?.quant ?? '');
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [confirmRemove, setConfirmRemove] = useState(false);
  const [deleteOnRemove, setDeleteOnRemove] = useState(false);
  const [menuOpen, setMenuOpen] = useState(false);
  const startDownload = useDownloadModel();
  const cancelDownload = useCancelDownload();
  const deleteModel = useDeleteModel();
  const removeModel = useRemoveModel();

  const file = model.files.find((f) => f.quant === quant) ?? defaultFile(model);
  const fileSize = file?.sizeBytes;
  const headingId = `model-${model.id}`;
  const fromFile = model.source === 'file';
  const addedByUser = model.origin === 'user';

  const onDelete = () => {
    deleteModel.mutate(model.id, {
      onSuccess: () => {
        setConfirmDelete(false);
        toast.show({ tone: 'success', title: t('models.deletedToast', { name: model.name }) });
      },
      onError: () => setConfirmDelete(false),
    });
  };

  const onRemove = () => {
    removeModel.mutate(
      { id: model.id, deleteFiles: deleteOnRemove },
      {
        onSuccess: () => {
          setConfirmRemove(false);
          setDeleteOnRemove(false);
          toast.show({ tone: 'success', title: t('models.removedToast', { name: model.name }) });
        },
        onError: () => setConfirmRemove(false),
      },
    );
  };

  const progress = download && download.totalBytes > 0 ? download.receivedBytes / download.totalBytes : 0;
  const secondsLeft =
    download?.bytesPerSec && download.bytesPerSec > 0 ? (download.totalBytes - download.receivedBytes) / download.bytesPerSec : undefined;

  const modalityLabel = (modality: string) => {
    const key = `models.modality.${modality}` as MessageKey;
    return ['text', 'image', 'audio', 'video'].includes(modality) ? t(key) : modality;
  };

  return (
    <article className="card model-card" aria-labelledby={headingId}>
      <header className="model-card__header">
        <div className="model-card__title">
          <h3 id={headingId}>{model.name}</h3>
          <p className="muted">
            {model.vendor}
            {model.family && model.family !== model.name ? ` · ${model.family}` : ''}
          </p>
        </div>
        <div className="model-card__header-actions">
          {model.downloaded ? (
            <Chip tone="good" icon={<CircleCheck size={14} aria-hidden="true" />}>
              {t('models.downloadedWithSize', { size: formatBytes(model.sizeOnDiskBytes, locale) })}
            </Chip>
          ) : null}
          <div
            className="menu"
            onBlur={(event) => {
              if (!event.currentTarget.contains(event.relatedTarget as Node | null)) setMenuOpen(false);
            }}
          >
            <Button
              variant="ghost"
              size="sm"
              iconOnly
              aria-label={t('models.menu', { name: model.name })}
              aria-haspopup="menu"
              aria-expanded={menuOpen}
              onClick={() => setMenuOpen((value) => !value)}
            >
              <Ellipsis size={16} aria-hidden="true" />
            </Button>
            {menuOpen ? (
              <ul className="menu__list" role="menu" aria-label={t('models.menu', { name: model.name })}>
                {model.downloaded ? (
                  <li role="none">
                    <button
                      type="button"
                      role="menuitem"
                      className="menu__item"
                      onClick={() => {
                        setMenuOpen(false);
                        setConfirmDelete(true);
                      }}
                    >
                      <Trash size={15} aria-hidden="true" />
                      {t('models.deleteFiles', { size: formatBytes(model.sizeOnDiskBytes, locale) })}
                    </button>
                  </li>
                ) : null}
                <li role="none">
                  <button
                    type="button"
                    role="menuitem"
                    className="menu__item"
                    onClick={() => {
                      setMenuOpen(false);
                      setConfirmRemove(true);
                    }}
                  >
                    <CircleMinus size={15} aria-hidden="true" />
                    {t('models.removeFromCatalog')}
                  </button>
                </li>
              </ul>
            ) : null}
          </div>
        </div>
      </header>

      <p className="model-card__description">{model.description}</p>

      <dl className="model-card__facts">
        <div>
          <dt>{t('models.params')}</dt>
          <dd className="tabular">{formatParams(model.paramsB, locale)}</dd>
        </div>
        <div>
          <dt>{t('models.released')}</dt>
          <dd>
            <time dateTime={model.releaseDate}>{formatMonth(model.releaseDate, locale)}</time>
          </dd>
        </div>
        <div>
          <dt>{t('models.license')}</dt>
          <dd className="model-card__license">{model.license}</dd>
        </div>
        <div>
          <dt>{t('models.runsOn')}</dt>
          <dd>
            {ENGINE_NAMES[model.engine] ?? model.engine}
            <span className="muted"> · {t(`models.adapter.${model.adapter}`)}</span>
          </dd>
        </div>
      </dl>

      <div className="model-card__chips" aria-label={t('models.capabilities')} role="group">
        {addedByUser ? (
          <Chip tone="accent" strong>
            {t('models.addedByYou')}
          </Chip>
        ) : null}
        {fromFile ? <Chip outline>{t('models.fromFile')}</Chip> : null}
        {model.capabilities.map((capability) => (
          <Chip key={capability}>{t(`kind.${capability}`)}</Chip>
        ))}
        <Chip outline>{tp('models.languages', model.languages.length)}</Chip>
        {model.modalities
          .filter((m) => m !== 'text')
          .map((modality) => (
            <Chip key={modality} outline>
              {modalityLabel(modality)}
            </Chip>
          ))}
      </div>

      {model.files.length > 1 && !download ? (
        <div className="field model-card__quant">
          <label className="field__label" htmlFor={`${headingId}-quant`}>
            {t('models.quant')}
          </label>
          <select id={`${headingId}-quant`} className="select select--sm" value={quant} onChange={(event) => setQuant(event.target.value)}>
            {model.files.map((f) => (
              <option key={f.quant} value={f.quant}>
                {[
                  f.quant,
                  f.sizeBytes ? formatBytes(f.sizeBytes, locale) : null,
                  f.isDefault ? t('models.quantDefault') : null,
                  f.downloaded ? t('models.onDisk') : null,
                ]
                  .filter(Boolean)
                  .join(' · ')}
              </option>
            ))}
          </select>
        </div>
      ) : null}

      {download ? (
        <div className="model-card__download" role="status">
          <div className="row row--between">
            <span className="field__label">{t('models.downloadingLabel', { name: download.file })}</span>
            <span className="tabular muted">{formatPercent(progress, locale, 0)}</span>
          </div>
          <ProgressBar value={progress} label={t('models.downloadingLabel', { name: model.name })} valueText={formatPercent(progress, locale, 0)} />
          <p className="muted tabular model-card__download-meta">
            {formatBytes(download.receivedBytes, locale)} / {formatBytes(download.totalBytes, locale)}
            {download.bytesPerSec ? ` · ${formatRate(download.bytesPerSec, locale)}` : ''}
            {secondsLeft !== undefined ? ` · ${t('models.timeLeft', { time: formatDuration(secondsLeft * 1000, locale) })}` : ''}
          </p>
        </div>
      ) : null}

      <div className="model-card__actions">
        {download ? (
          <Button size="sm" icon={<X size={15} aria-hidden="true" />} busy={cancelDownload.isPending} onClick={() => cancelDownload.mutate(model.id)}>
            {t('models.cancelDownload')}
          </Button>
        ) : model.downloaded ? (
          <>
            <ButtonLink to={`/run?models=${encodeURIComponent(model.id)}`} variant="primary" size="sm" icon={<FlaskConical size={15} aria-hidden="true" />}>
              {t('models.benchmark')}
            </ButtonLink>
            {file && !file.downloaded && !fromFile ? (
              <Button
                size="sm"
                icon={<Download size={15} aria-hidden="true" />}
                busy={startDownload.isPending}
                onClick={() => startDownload.mutate({ id: model.id, quant: file.quant })}
              >
                {t('models.downloadWithSize', { size: fileSize ? formatBytes(fileSize, locale) : file.quant })}
              </Button>
            ) : null}
            {model.deepLink && !fromFile ? (
              <a className="btn btn--secondary btn--sm" href={model.deepLink}>
                <SquareArrowOutUpRight size={15} aria-hidden="true" />
                {t('models.openInLmStudio')}
              </a>
            ) : null}
          </>
        ) : fromFile ? null : (
          <>
            <Button
              variant="primary"
              size="sm"
              icon={<Download size={15} aria-hidden="true" />}
              busy={startDownload.isPending}
              onClick={() => startDownload.mutate({ id: model.id, quant: file?.quant })}
            >
              {fileSize ? t('models.downloadWithSize', { size: formatBytes(fileSize, locale) }) : t('models.download')}
            </Button>
            {model.deepLink ? (
              <a className="btn btn--secondary btn--sm" href={model.deepLink}>
                <SquareArrowOutUpRight size={15} aria-hidden="true" />
                {t('models.openInLmStudio')}
              </a>
            ) : null}
          </>
        )}
      </div>

      {startDownload.isError ? <ErrorNotice error={startDownload.error} /> : null}
      {deleteModel.isError ? <ErrorNotice error={deleteModel.error} /> : null}
      {liveDownload?.state === 'error' ? (
        <p className="field__error" role="alert">
          {t('models.downloadFailedToast', { name: model.name })}
          {liveDownload.error ? `: ${liveDownload.error}` : ''}
        </p>
      ) : null}

      <details className="disclosure model-card__details">
        <summary>
          <ChevronRight size={16} aria-hidden="true" />
          {t('models.details')}
        </summary>
        <div className="stack stack--sm model-card__details-body">
          {model.whyIncluded ? (
            <div>
              <h4 className="detail-title">{t('models.why')}</h4>
              <p>{model.whyIncluded}</p>
            </div>
          ) : null}
          <div>
            <h4 className="detail-title">{t('models.published')}</h4>
            {model.reference.length > 0 ? (
              <>
                <p className="muted small">{t('models.publishedHint')}</p>
                <table className="table table--compact table--plain">
                  <tbody>
                    {model.reference.map((ref) => (
                      <tr key={`${ref.benchmark}-${ref.source}`}>
                        <th scope="row">
                          {ref.benchmark}
                          {ref.note ? <div className="muted small">{ref.note}</div> : null}
                        </th>
                        <td className="num">{formatNumber(ref.value, locale, { maxDigits: 1, minDigits: 1 })}</td>
                        <td>
                          <ExternalLink href={ref.source}>{t('leaderboard.source')}</ExternalLink>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </>
            ) : (
              <p className="muted">{t('models.noPublished')}</p>
            )}
          </div>
          <p className="muted small">{model.languages.join(', ')}</p>
          <div className="row">
            {fromFile ? null : (
              <ExternalLink href={`https://huggingface.co/${model.hfRepo}`}>{t('models.huggingFace')}</ExternalLink>
            )}
            {model.homepage && !fromFile ? (
              <ExternalLink href={model.homepage}>{t('models.homepage')}</ExternalLink>
            ) : null}
          </div>
        </div>
      </details>

      <ConfirmDialog
        open={confirmDelete}
        title={t('models.deleteTitle', { name: model.name })}
        text={t('models.deleteText', { size: formatBytes(model.sizeOnDiskBytes, locale) })}
        confirmLabel={t('models.delete')}
        busy={deleteModel.isPending}
        onConfirm={onDelete}
        onCancel={() => setConfirmDelete(false)}
      />

      <ConfirmDialog
        open={confirmRemove}
        title={t('models.removeTitle', { name: model.name })}
        text={
          <div className="stack stack--sm">
            <p>{t(addedByUser ? 'models.removeTextUser' : 'models.removeTextBuiltin')}</p>
            {model.downloaded ? (
              <label className="checkbox">
                <input
                  type="checkbox"
                  checked={deleteOnRemove}
                  onChange={(event) => setDeleteOnRemove(event.target.checked)}
                />
                {t('models.removeDeleteFiles', { size: formatBytes(model.sizeOnDiskBytes, locale) })}
              </label>
            ) : null}
          </div>
        }
        confirmLabel={t('models.remove')}
        busy={removeModel.isPending}
        onConfirm={onRemove}
        onCancel={() => setConfirmRemove(false)}
      />

      {removeModel.isError ? <ErrorNotice error={removeModel.error} /> : null}
    </article>
  );
}
