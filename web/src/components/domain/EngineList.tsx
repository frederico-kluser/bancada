import { CircleCheck, CircleDashed, CircleExclamationPoint, Download, Play } from 'lucide-react';

import { useLive } from '../../app/live';
import { useStartEngine } from '../../api/queries';
import type { EngineStatus } from '../../api/types';
import { useI18n, type MessageKey } from '../../i18n/core';
import { Button, ExternalLink } from '../ui/Button';
import { ErrorNotice } from '../ui/feedback';
import { Chip, ProgressBar } from '../ui/primitives';

const PURPOSE_KEYS: Record<string, MessageKey> = {
  lmstudio: 'engine.purpose.lmstudio',
  gliner2: 'engine.purpose.gliner2',
};

/**
 * The server sends `details` in English; for the states we know, prefer a localized sentence.
 * Anything else (an unexpected error, an unfamiliar backend) falls back to the server's text.
 */
function hintFor(engine: EngineStatus, state: 'connected' | 'stopped' | 'missing'): MessageKey | null {
  if (state === 'missing') return 'engine.hint.missing';
  if (state === 'stopped') return 'engine.hint.stopped';
  if (engine.gpuReady === false) return 'engine.hint.cpu';
  if (!engine.backend) return 'engine.hint.idle'; // an in-process engine that has not loaded anything yet
  return null;
}

/**
 * Engines Bancada drives. LM Studio is an external app: if it is missing the
 * user gets a download link; if it is installed but stopped, a Start button;
 * when running, a "Connected" state with version, backend and address.
 */
export function EngineList({ engines }: { engines: readonly EngineStatus[] }) {
  return (
    <ul className="engine-list">
      {engines.map((engine) => (
        <EngineRow key={engine.id} engine={engine} />
      ))}
    </ul>
  );
}

function EngineRow({ engine }: { engine: EngineStatus }) {
  const { t } = useI18n();
  const start = useStartEngine();
  const live = useLive((state) => state.engines[engine.id]);
  const starting = engine.busy || start.isPending || live?.state === 'running';
  const purposeKey = PURPOSE_KEYS[engine.id];
  const purpose = purposeKey ? t(purposeKey) : engine.purpose;

  let state: 'connected' | 'stopped' | 'missing';
  if (!engine.installed) state = 'missing';
  else if (!engine.running) state = 'stopped';
  else state = 'connected';
  const hintKey = hintFor(engine, state);
  const hint = hintKey ? t(hintKey) : engine.details;

  return (
    <li className="engine">
      <div className="engine__head">
        <div className="engine__title">
          <h3 className="engine__name">{engine.name}</h3>
          <p className="engine__purpose">{purpose}</p>
        </div>
        {state === 'connected' ? (
          <Chip tone="good" icon={<CircleCheck size={14} aria-hidden="true" />}>
            {/* An in-process engine has nothing to connect to: it is simply ready. */}
            {engine.url ? t('engine.connected') : t('engine.ready')}
          </Chip>
        ) : state === 'stopped' ? (
          <Chip icon={<CircleDashed size={14} aria-hidden="true" />}>{t('engine.notRunning')}</Chip>
        ) : (
          <Chip tone="warning" icon={<CircleExclamationPoint size={14} aria-hidden="true" />}>
            {t('engine.notInstalled')}
          </Chip>
        )}
      </div>

      {hint ? <p className="engine__details">{hint}</p> : null}

      {state === 'connected' ? (
        <dl className="kv kv--compact">
          {engine.version ? (
            <>
              <dt>{t('engine.version')}</dt>
              <dd className="tabular">{engine.version}</dd>
            </>
          ) : null}
          {engine.backend ? (
            <>
              <dt>{t('engine.backend')}</dt>
              <dd>
                {engine.backend}
                {engine.gpuReady === false ? <span className="muted"> · {t('engine.cpuOnly')}</span> : null}
              </dd>
            </>
          ) : null}
          {engine.url ? (
            <>
              <dt>{t('engine.address')}</dt>
              <dd className="mono">{engine.url}</dd>
            </>
          ) : null}
        </dl>
      ) : null}

      {state === 'stopped' ? (
        <div className="engine__actions">
          {starting ? (
            <div className="engine__progress" role="status">
              <ProgressBar
                value={live?.progress ?? 0}
                indeterminate={live?.progress === undefined}
                label={t('engine.starting')}
              />
              <span className="muted">{live?.message ?? t('engine.starting')}</span>
            </div>
          ) : (
            <Button variant="primary" size="sm" icon={<Play size={15} aria-hidden="true" />} onClick={() => start.mutate(engine.id)}>
              {t('engine.start')}
            </Button>
          )}
        </div>
      ) : null}

      {state === 'missing' && engine.downloadUrl ? (
        <div className="engine__actions">
          <ExternalLink href={engine.downloadUrl} asButton variant="primary" size="sm" icon={<Download size={15} aria-hidden="true" />}>
            {t('engine.get', { name: engine.name })}
          </ExternalLink>
        </div>
      ) : null}

      {start.isError ? <ErrorNotice error={start.error} title={t('engine.failedToast', { name: engine.name })} /> : null}
      {live?.state === 'error' && !start.isError ? (
        <p className="field__error" role="alert">
          <CircleExclamationPoint size={15} aria-hidden="true" />
          {live.message}
        </p>
      ) : null}
    </li>
  );
}
