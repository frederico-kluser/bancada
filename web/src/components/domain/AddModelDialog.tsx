import { FolderOpen, Link, Plus } from 'lucide-react';
import { useEffect, useId, useRef, useState } from 'react';

import { useAddModel, useDownloadModel, useImportFile, useInspectModel, usePickFile } from '../../api/queries';
import type { FileDraft, ModelDraft, ModelKind } from '../../api/types';
import { useToast } from '../../app/toast';
import { useI18n } from '../../i18n/core';
import { formatBytes, formatMonth, formatParams } from '../../lib/format';
import { Button } from '../ui/Button';
import { Field, SwitchField } from '../ui/Field';
import { ErrorNotice, Notice } from '../ui/feedback';
import { SegmentedControl, Spinner } from '../ui/primitives';
import { TabPanel, Tabs } from '../ui/Tabs';

type TabId = 'link' | 'file';

const ENGINE_NAMES: Record<string, string> = { lmstudio: 'LM Studio', gliner2: 'GLiNER2 · PyTorch' };

/**
 * The "Add model" dialog: two ways in, both ending in `POST /api/models` or
 * `POST /api/models/import`. The native file dialog runs on the server, so the browser
 * never sends a path — only the token the server gave back for the file it picked.
 *
 * It is mounted only while it is open, so every opening starts from an empty form.
 */
export function AddModelDialog({ onClose }: { onClose: () => void }) {
  const { t, locale } = useI18n();
  const toast = useToast();
  const dialog = useRef<HTMLDialogElement>(null);
  const id = useId();
  const [tab, setTab] = useState<TabId>('link');

  const [url, setUrl] = useState('');
  const [draft, setDraft] = useState<ModelDraft | null>(null);
  const [downloadNow, setDownloadNow] = useState(false);

  const [picked, setPicked] = useState<FileDraft | null>(null);
  const [name, setName] = useState('');
  const [kind, setKind] = useState<ModelKind>('llm');
  const [quant, setQuant] = useState('');
  const [vendor, setVendor] = useState('');
  const [paramsB, setParamsB] = useState('');
  const [license, setLicense] = useState('');
  const [released, setReleased] = useState('');
  const [languages, setLanguages] = useState('');
  const [description, setDescription] = useState('');

  const inspect = useInspectModel();
  const add = useAddModel();
  const pick = usePickFile();
  const importFile = useImportFile();
  const download = useDownloadModel();

  useEffect(() => {
    dialog.current?.showModal();
  }, []);

  const entry = draft?.entry;
  const busy = inspect.isPending || add.isPending || pick.isPending || importFile.isPending;

  const kindControl = (label: string) => (
    <SegmentedControl<ModelKind>
      label={label}
      value={kind}
      onChange={setKind}
      options={[
        { value: 'llm', label: t('models.llms') },
        { value: 'decision', label: t('models.decision') },
      ]}
    />
  );

  const lookUp = (target: string) => {
    const trimmed = target.trim();
    if (!trimmed) return;
    inspect.mutate(
      { url: trimmed, kind },
      {
        onSuccess: (result) => {
          setDraft(result);
          if (result.entry) {
            setName(result.entry.name);
            setKind(result.entry.kind);
            setQuant(result.entry.files.find((file) => file.isDefault)?.quant ?? result.entry.files[0]?.quant ?? '');
          }
        },
      },
    );
  };

  const submitLink = () => {
    add.mutate(
      { url: url.trim(), kind, name: name.trim() || undefined, quant: quant || undefined },
      {
        onSuccess: (added) => {
          if (downloadNow) download.mutate({ id: added.id, quant: quant || undefined });
          toast.show({ tone: 'success', title: t('models.addedToast', { name: added.name }) });
          onClose();
        },
      },
    );
  };

  const choose = (folder: boolean) => {
    pick.mutate(folder, {
      onSuccess: (result) => {
        setPicked(result);
        if (result.canceled || !result.entry) return;
        setName(result.entry.name);
        setKind(result.entry.kind);
        setVendor(result.entry.vendor);
        setParamsB(result.entry.paramsB > 0 ? String(result.entry.paramsB) : '');
        setLicense(result.entry.license);
        setReleased(result.entry.releaseDate ?? '');
        setLanguages(result.entry.languages.join(', '));
        setDescription(result.entry.description);
      },
    });
  };

  const submitFile = () => {
    if (!picked?.token) return;
    importFile.mutate(
      {
        token: picked.token,
        name: name.trim(),
        kind,
        vendor: vendor.trim() || undefined,
        paramsB: paramsB.trim() ? Number(paramsB) : undefined,
        license: license.trim() || undefined,
        releaseDate: released.trim() || undefined,
        description: description.trim() || undefined,
        languages: languages.trim()
          ? languages
              .split(',')
              .map((item) => item.trim())
              .filter(Boolean)
          : undefined,
      },
      {
        onSuccess: (added) => {
          toast.show({ tone: 'success', title: t('models.addedToast', { name: added.name }) });
          onClose();
        },
      },
    );
  };

  return (
    <dialog
      ref={dialog}
      className="dialog dialog--wide"
      aria-labelledby={`${id}-title`}
      onCancel={(event) => {
        event.preventDefault();
        onClose();
      }}
    >
      <div className="dialog__body">
        <h2 className="dialog__title" id={`${id}-title`}>
          {t('models.addTitle')}
        </h2>
        <p className="muted">{t('models.addSubtitle')}</p>

        <Tabs<TabId>
          items={[
            { id: 'link', label: t('models.tabLink') },
            { id: 'file', label: t('models.tabFile') },
          ]}
          value={tab}
          onChange={setTab}
          label={t('models.addTitle')}
          idBase={id}
        />

        {tab === 'link' ? (
          <TabPanel idBase={id} id="link">
            <div className="stack stack--sm">
              <Field label={t('models.urlLabel')} hint={t('models.urlHint')}>
                {(control) => (
                  <div className="row row--end-wrap">
                    <input
                      {...control}
                      className="input"
                      type="text"
                      inputMode="url"
                      autoComplete="off"
                      spellCheck={false}
                      placeholder={t('models.urlPlaceholder')}
                      value={url}
                      disabled={busy}
                      onChange={(event) => {
                        setUrl(event.target.value);
                        setDraft(null);
                      }}
                      onKeyDown={(event) => {
                        if (event.key === 'Enter') {
                          event.preventDefault();
                          lookUp(url);
                        }
                      }}
                    />
                    <Button
                      icon={<Link size={15} aria-hidden="true" />}
                      busy={inspect.isPending}
                      disabled={!url.trim() || busy}
                      onClick={() => lookUp(url)}
                    >
                      {inspect.isPending ? t('models.inspecting') : t('models.inspect')}
                    </Button>
                  </div>
                )}
              </Field>

              {inspect.isError ? <ErrorNotice error={inspect.error} /> : null}

              {draft?.existingId ? (
                <Notice
                  tone="info"
                  title={t(draft.existingHidden ? 'models.alreadyHidden' : 'models.alreadyIn', { id: draft.existingId })}
                />
              ) : null}

              {draft?.problem ? (
                <Notice tone="warning" role="alert" title={draft.problem}>
                  {draft.suggestions.length > 0 ? (
                    <div className="stack stack--sm">
                      <p>{t('models.suggestions')}</p>
                      <div className="row row--end-wrap">
                        {draft.suggestions.map((suggestion) => (
                          <Button
                            key={suggestion}
                            size="sm"
                            onClick={() => {
                              const link = `https://huggingface.co/${suggestion}`;
                              setUrl(link);
                              lookUp(link);
                            }}
                          >
                            {t('models.suggestion', { repo: suggestion })}
                          </Button>
                        ))}
                      </div>
                    </div>
                  ) : null}
                </Notice>
              ) : null}

              {entry ? (
                <div className="stack stack--sm">
                  <h3 className="detail-title">{t('models.previewTitle')}</h3>
                  <Field label={t('models.fieldName')}>
                    {(control) => (
                      <input
                        {...control}
                        className="input"
                        value={name}
                        disabled={busy}
                        onChange={(event) => setName(event.target.value)}
                      />
                    )}
                  </Field>
                  <div className="field">
                    <span className="field__label">{t('models.kindLabel')}</span>
                    {kindControl(t('models.kindLabel'))}
                  </div>
                  <dl className="model-card__facts">
                    <div>
                      <dt>{t('models.params')}</dt>
                      <dd className="tabular">{formatParams(entry.paramsB, locale)}</dd>
                    </div>
                    <div>
                      <dt>{t('models.released')}</dt>
                      <dd>{formatMonth(entry.releaseDate, locale)}</dd>
                    </div>
                    <div>
                      <dt>{t('models.license')}</dt>
                      <dd>{entry.license}</dd>
                    </div>
                    <div>
                      <dt>{t('models.runsOn')}</dt>
                      <dd>
                        {ENGINE_NAMES[entry.engine] ?? entry.engine}
                        <span className="muted"> · {t(`models.adapter.${entry.adapter}`)}</span>
                      </dd>
                    </div>
                  </dl>
                  {entry.files.length > 1 ? (
                    <Field label={t('models.defaultFile')}>
                      {(control) => (
                        <select
                          {...control}
                          className="select"
                          value={quant}
                          disabled={busy}
                          onChange={(event) => setQuant(event.target.value)}
                        >
                          {entry.files.map((file) => (
                            <option key={file.quant} value={file.quant}>
                              {[file.quant, file.sizeBytes ? formatBytes(file.sizeBytes, locale) : null]
                                .filter(Boolean)
                                .join(' · ')}
                            </option>
                          ))}
                        </select>
                      )}
                    </Field>
                  ) : null}
                  {draft && draft.warnings.length > 0 ? (
                    <Notice tone="warning" title={t('models.warningsTitle')}>
                      <ul>
                        {draft.warnings.map((warning) => (
                          <li key={warning}>{warning}</li>
                        ))}
                      </ul>
                    </Notice>
                  ) : null}
                  <SwitchField
                    label={t('models.downloadNow')}
                    checked={downloadNow}
                    onChange={setDownloadNow}
                  />
                </div>
              ) : null}

              {add.isError ? <ErrorNotice error={add.error} /> : null}
            </div>
          </TabPanel>
        ) : (
          <TabPanel idBase={id} id="file">
            <div className="stack stack--sm">
              <div className="row row--end-wrap">
                <Button
                  icon={<FolderOpen size={15} aria-hidden="true" />}
                  busy={pick.isPending && pick.variables === false}
                  disabled={pick.isPending}
                  onClick={() => choose(false)}
                >
                  {t('models.pickGguf')}
                </Button>
                <Button
                  icon={<FolderOpen size={15} aria-hidden="true" />}
                  busy={pick.isPending && pick.variables === true}
                  disabled={pick.isPending}
                  onClick={() => choose(true)}
                >
                  {t('models.pickFolder')}
                </Button>
                {pick.isPending ? <Spinner label={t('models.picking')} /> : null}
              </div>
              <p className="field__hint">{t('models.pickHint')}</p>

              {pick.isError ? <ErrorNotice error={pick.error} /> : null}
              {picked?.canceled ? <p className="muted">{t('models.canceled')}</p> : null}

              {picked && !picked.canceled && picked.entry ? (
                <>
                  <Notice
                    tone="good"
                    title={t('models.pickedFile', {
                      name: picked.entry.name,
                      size: formatBytes(picked.sizeBytes, locale),
                    })}
                  >
                    <p className="muted small">{picked.path}</p>
                  </Notice>
                  {picked.warnings.length > 0 ? (
                    <Notice tone="warning" title={t('models.warningsTitle')}>
                      <ul>
                        {picked.warnings.map((warning) => (
                          <li key={warning}>{warning}</li>
                        ))}
                      </ul>
                    </Notice>
                  ) : null}
                  <Field label={t('models.fieldName')}>
                    {(control) => (
                      <input {...control} className="input" value={name} onChange={(event) => setName(event.target.value)} />
                    )}
                  </Field>
                  <div className="field">
                    <span className="field__label">{t('models.kindLabel')}</span>
                    {kindControl(t('models.kindLabel'))}
                  </div>
                  <Field label={t('models.fieldVendor')}>
                    {(control) => (
                      <input {...control} className="input" value={vendor} onChange={(event) => setVendor(event.target.value)} />
                    )}
                  </Field>
                  <Field label={t('models.fieldParams')} hint={t('models.fieldParamsHint')}>
                    {(control) => (
                      <input
                        {...control}
                        className="input"
                        type="number"
                        min="0"
                        step="0.01"
                        value={paramsB}
                        onChange={(event) => setParamsB(event.target.value)}
                      />
                    )}
                  </Field>
                  <Field label={t('models.license')}>
                    {(control) => (
                      <input {...control} className="input" value={license} onChange={(event) => setLicense(event.target.value)} />
                    )}
                  </Field>
                  <Field label={t('models.released')}>
                    {(control) => (
                      <input
                        {...control}
                        className="input"
                        type="date"
                        value={released}
                        onChange={(event) => setReleased(event.target.value)}
                      />
                    )}
                  </Field>
                  <Field label={t('models.fieldLanguages')} hint={t('models.fieldLanguagesHint')}>
                    {(control) => (
                      <input {...control} className="input" value={languages} onChange={(event) => setLanguages(event.target.value)} />
                    )}
                  </Field>
                  <Field label={t('models.fieldDescription')}>
                    {(control) => (
                      <textarea
                        {...control}
                        className="input"
                        rows={3}
                        value={description}
                        onChange={(event) => setDescription(event.target.value)}
                      />
                    )}
                  </Field>
                </>
              ) : null}

              {importFile.isError ? <ErrorNotice error={importFile.error} /> : null}
            </div>
          </TabPanel>
        )}
      </div>

      <div className="dialog__actions">
        <Button variant="secondary" onClick={onClose}>
          {t('common.cancel')}
        </Button>
        {tab === 'link' ? (
          <Button
            variant="primary"
            icon={<Plus size={15} aria-hidden="true" />}
            busy={add.isPending}
            disabled={!entry || busy}
            onClick={submitLink}
          >
            {add.isPending ? t('models.adding') : t('models.addToCatalog')}
          </Button>
        ) : (
          <Button
            variant="primary"
            icon={<Plus size={15} aria-hidden="true" />}
            busy={importFile.isPending}
            disabled={!picked?.token || !name.trim() || busy}
            onClick={submitFile}
          >
            {importFile.isPending ? t('models.adding') : t('models.addToCatalog')}
          </Button>
        )}
      </div>
    </dialog>
  );
}
