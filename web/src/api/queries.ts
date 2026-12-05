import { useMutation, useQuery, useQueryClient, type QueryClient } from '@tanstack/react-query';

import { api } from './client';
import { isNotFoundError } from './errors';
import type {
  AddModelRequest,
  EngineId,
  ImportFileRequest,
  RunDetail,
  RunRequest,
  RunSummary,
  SettingsUpdate,
} from './types';

export const keys = {
  system: ['system'] as const,
  telemetry: ['telemetry'] as const,
  engines: ['engines'] as const,
  models: ['models'] as const,
  catalog: ['catalog'] as const,
  tasks: ['tasks'] as const,
  runs: ['runs'] as const,
  run: (id: string) => ['run', id] as const,
  leaderboard: ['leaderboard'] as const,
  settings: ['settings'] as const,
};

export function isActive(status: RunSummary['status'] | undefined): boolean {
  return status === 'queued' || status === 'running';
}

export function useSystem() {
  return useQuery({ queryKey: keys.system, queryFn: api.system, refetchInterval: 30_000 });
}

export function useTelemetryHistory() {
  return useQuery({ queryKey: keys.telemetry, queryFn: api.telemetry, staleTime: Infinity, retry: 1 });
}

export function useEngines() {
  return useQuery({ queryKey: keys.engines, queryFn: api.engines, refetchInterval: 15_000 });
}

export function useModels() {
  return useQuery({ queryKey: keys.models, queryFn: api.models });
}

export function useCatalog() {
  return useQuery({ queryKey: keys.catalog, queryFn: api.catalog });
}

export function useTasks() {
  return useQuery({ queryKey: keys.tasks, queryFn: api.tasks, staleTime: 10 * 60_000 });
}

export function useRuns() {
  return useQuery({
    queryKey: keys.runs,
    queryFn: api.runs,
    refetchInterval: (query) => (query.state.data?.some((r) => isActive(r.status)) ? 5_000 : false),
  });
}

export function useRun(id: string | undefined) {
  return useQuery({
    queryKey: keys.run(id ?? ''),
    queryFn: () => api.run(id ?? ''),
    enabled: Boolean(id),
    refetchInterval: (query) => (isActive((query.state.data as RunDetail | undefined)?.status) ? 4_000 : false),
    retry: (count, error) => !isNotFoundError(error) && count < 2,
  });
}

export function useLeaderboard() {
  return useQuery({ queryKey: keys.leaderboard, queryFn: api.leaderboard });
}

export function useSettings() {
  return useQuery({ queryKey: keys.settings, queryFn: api.settings });
}

/* -------------------------------------------------------------- mutations */

export function useStartEngine() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (id: EngineId) => api.startEngine(id),
    onSettled: () => invalidate(qc, keys.engines, keys.system),
  });
}

export function useDownloadModel() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ id, quant }: { id: string; quant?: string }) => api.downloadModel(id, quant),
    onSettled: () => invalidate(qc, keys.models),
  });
}

export function useCancelDownload() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => api.cancelDownload(id),
    onSettled: () => invalidate(qc, keys.models),
  });
}

export function useDeleteModel() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => api.deleteModel(id),
    onSettled: () => invalidate(qc, keys.models, keys.system),
  });
}

export function useInspectModel() {
  return useMutation({ mutationFn: (body: AddModelRequest) => api.inspectModel(body) });
}

export function useAddModel() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (body: AddModelRequest) => api.addModel(body),
    onSettled: () => invalidate(qc, keys.models, keys.catalog, keys.leaderboard),
  });
}

export function usePickFile() {
  return useMutation({ mutationFn: (folder: boolean) => api.pickFile(folder) });
}

export function useImportFile() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (body: ImportFileRequest) => api.importFile(body),
    onSettled: () => invalidate(qc, keys.models, keys.catalog, keys.leaderboard),
  });
}

export function useRemoveModel() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ id, deleteFiles }: { id: string; deleteFiles: boolean }) => api.removeModel(id, deleteFiles),
    onSettled: () => invalidate(qc, keys.models, keys.catalog, keys.leaderboard),
  });
}

export function useRestoreModel() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => api.restoreModel(id),
    onSettled: () => invalidate(qc, keys.models, keys.catalog, keys.leaderboard),
  });
}

export function useCreateRun() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (body: RunRequest) => api.createRun(body),
    onSuccess: (run) => {
      qc.setQueryData<RunSummary[]>(keys.runs, (old) => [run, ...(old ?? []).filter((r) => r.id !== run.id)]);
      void invalidate(qc, keys.runs, keys.models);
    },
  });
}

export function useCancelRun() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => api.cancelRun(id),
    onSettled: (_data, _error, id) => invalidate(qc, keys.run(id), keys.runs),
  });
}

export function useDeleteRun() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => api.deleteRun(id),
    onSuccess: (_data, id) => {
      qc.removeQueries({ queryKey: keys.run(id) });
      qc.setQueryData<RunSummary[]>(keys.runs, (old) => old?.filter((r) => r.id !== id));
      void invalidate(qc, keys.runs, keys.leaderboard);
    },
  });
}

export function useUpdateSettings() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (update: SettingsUpdate) => api.updateSettings(update),
    onSuccess: (settings) => qc.setQueryData(keys.settings, settings),
  });
}

export function invalidate(qc: QueryClient, ...queryKeys: ReadonlyArray<readonly unknown[]>): Promise<void> {
  return Promise.all(queryKeys.map((queryKey) => qc.invalidateQueries({ queryKey }))).then(() => undefined);
}
