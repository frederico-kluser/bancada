import { useQueryClient } from '@tanstack/react-query';
import { useEffect } from 'react';

import { eventHub } from '../api/events';
import { invalidate, isActive, keys } from '../api/queries';
import type { EngineStatus, ModelEntry, RunDetail, RunSummary } from '../api/types';
import { useI18n } from '../i18n/core';
import { liveStore } from './live';
import { useToast } from './toast';

const TERMINAL = new Set<RunSummary['status']>(['completed', 'failed', 'canceled']);

/**
 * Turns pushed events into cache updates and toasts. Renders nothing.
 * - run status changes keep the runs list fresh; a finished run refreshes its
 *   detail and the leaderboard and raises a toast;
 * - finished downloads and engine start-ups refresh models, engines and system;
 * - after the stream reconnects, every query is refetched.
 */
export function LiveBridge() {
  const qc = useQueryClient();
  const toast = useToast();
  const { t } = useI18n();

  useEffect(() => {
    return liveStore.onEvent((event, prev) => {
      switch (event.type) {
        case 'run': {
          const run = event.run;
          const cachedList = qc.getQueryData<RunSummary[]>(keys.runs);
          const before =
            prev.runs[run.id]?.status ??
            cachedList?.find((r) => r.id === run.id)?.status ??
            qc.getQueryData<RunDetail>(keys.run(run.id))?.status;

          if (cachedList) {
            qc.setQueryData<RunSummary[]>(keys.runs, (list) => {
              if (!list) return list;
              return list.some((r) => r.id === run.id) ? list.map((r) => (r.id === run.id ? run : r)) : [run, ...list];
            });
          }

          if (!TERMINAL.has(run.status) || before === run.status) return;
          void invalidate(qc, keys.runs, keys.run(run.id), keys.leaderboard, keys.models);

          const recentlyFinished = run.finishedAt ? Date.now() - Date.parse(run.finishedAt) < 60_000 : false;
          const wasActive = before === undefined ? recentlyFinished : isActive(before);
          if (!wasActive) return;

          const onThisRun = window.location.pathname === `/runs/${run.id}`;
          const action = onThisRun ? undefined : { label: t('toast.viewResults'), to: `/runs/${run.id}` };
          if (run.status === 'completed') {
            toast.show({ tone: 'success', title: t('toast.runCompleted'), text: run.name, action });
          } else if (run.status === 'failed') {
            toast.show({ tone: 'error', title: t('toast.runFailed'), text: run.error ?? run.name, action });
          } else {
            toast.show({ tone: 'info', title: t('toast.runCanceled'), text: run.name });
          }
          return;
        }

        case 'download': {
          const { modelId, download } = event;
          if (download.state === 'running') return;
          if (prev.downloads[modelId]?.state === download.state) return;
          void invalidate(qc, keys.models, keys.system);
          const name = qc.getQueryData<ModelEntry[]>(keys.models)?.find((m) => m.id === modelId)?.name ?? modelId;
          if (download.state === 'done') {
            toast.show({ tone: 'success', title: t('models.downloadDoneToast', { name }) });
          } else if (download.state === 'error') {
            toast.show({ tone: 'error', title: t('models.downloadFailedToast', { name }), text: download.error });
          }
          return;
        }

        case 'engine': {
          if (event.state === 'running') return;
          void invalidate(qc, keys.engines, keys.system);
          const name = qc.getQueryData<EngineStatus[]>(keys.engines)?.find((e) => e.id === event.engineId)?.name ?? event.engineId;
          if (event.state === 'done') toast.show({ tone: 'success', title: t('engine.startedToast', { name }) });
          else toast.show({ tone: 'error', title: t('engine.failedToast', { name }), text: event.message });
          return;
        }

        default:
          return;
      }
    });
  }, [qc, toast, t]);

  useEffect(() => {
    let wasOffline = eventHub.status === 'offline';
    return eventHub.onStatus((status) => {
      if (status === 'offline') {
        wasOffline = true;
        return;
      }
      if (status === 'open' && wasOffline) {
        wasOffline = false;
        liveStore.reset();
        void qc.invalidateQueries();
      }
    });
  }, [qc]);

  return null;
}
