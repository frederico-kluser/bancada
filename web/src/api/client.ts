import { MOCK } from '../lib/env';
import { ApiClientError } from './errors';
import type {
  Ack,
  AddModelRequest,
  ApiError,
  CatalogInfo,
  EngineId,
  EngineStatus,
  FileDraft,
  Health,
  ImportFileRequest,
  LeaderboardEntry,
  ModelDraft,
  ModelEntry,
  RunDetail,
  RunRequest,
  RunSummary,
  Settings,
  SettingsUpdate,
  SystemInfo,
  TaskInfo,
  TelemetrySample,
} from './types';

export { ApiClientError };
export type HttpMethod = 'GET' | 'POST' | 'PUT' | 'DELETE';
export type ExportFormat = 'json' | 'csv' | 'md';

function parseJson(text: string): unknown {
  try {
    return JSON.parse(text) as unknown;
  } catch {
    return undefined;
  }
}

function isApiError(value: unknown): value is ApiError {
  return typeof value === 'object' && value !== null && typeof (value as ApiError).error === 'string';
}

async function request<T>(method: HttpMethod, path: string, body?: unknown): Promise<T> {
  if (MOCK) {
    const mock = await import('./mock/server');
    return mock.mockRequest<T>(method, path, body);
  }

  const headers: Record<string, string> = { Accept: 'application/json' };
  const init: RequestInit = { method, headers, cache: 'no-store' };
  if (method !== 'GET') {
    // The server rejects mutating requests without a JSON content type (CSRF guard).
    headers['Content-Type'] = 'application/json';
    init.body = JSON.stringify(body ?? {});
  }

  let response: Response;
  try {
    response = await fetch(`/api${path}`, init);
  } catch {
    throw new ApiClientError('offline', 0, 'offline');
  }

  const text = await response.text();
  const data = text ? parseJson(text) : undefined;
  if (!response.ok) {
    if (isApiError(data)) throw new ApiClientError(data.error, response.status, data.code, data.hint);
    // A proxy in front of the API (the Vite dev or preview server) answers 502/503/504 when the server is down.
    if (response.status === 502 || response.status === 503 || response.status === 504) {
      throw new ApiClientError('offline', response.status, 'offline');
    }
    throw new ApiClientError(response.statusText || `HTTP ${response.status}`, response.status, `http_${response.status}`);
  }
  return data as T;
}

const seg = encodeURIComponent;

export const api = {
  health: () => request<Health>('GET', '/health'),
  system: () => request<SystemInfo>('GET', '/system'),
  telemetry: () => request<TelemetrySample[]>('GET', '/telemetry'),

  engines: () => request<EngineStatus[]>('GET', '/engines'),
  startEngine: (id: EngineId) => request<Ack>('POST', `/engines/${seg(id)}/start`),

  models: () => request<ModelEntry[]>('GET', '/models'),
  inspectModel: (body: AddModelRequest) => request<ModelDraft>('POST', '/models/inspect', body),
  addModel: (body: AddModelRequest) => request<ModelEntry>('POST', '/models', body),
  pickFile: (folder: boolean) => request<FileDraft>('POST', '/models/pick-file', { folder }),
  importFile: (body: ImportFileRequest) => request<ModelEntry>('POST', '/models/import', body),
  removeModel: (id: string, deleteFiles: boolean) =>
    request<Ack>('POST', `/models/${seg(id)}/remove`, { deleteFiles }),
  restoreModel: (id: string) => request<ModelEntry>('POST', `/models/${seg(id)}/restore`),
  catalog: () => request<CatalogInfo>('GET', '/catalog'),
  downloadModel: (id: string, quant?: string) =>
    request<Ack>('POST', `/models/${seg(id)}/download`, quant ? { quant } : {}),
  cancelDownload: (id: string) => request<Ack>('POST', `/models/${seg(id)}/cancel-download`),
  deleteModel: (id: string) => request<Ack>('DELETE', `/models/${seg(id)}`),

  tasks: () => request<TaskInfo[]>('GET', '/tasks'),

  runs: () => request<RunSummary[]>('GET', '/runs'),
  run: (id: string) => request<RunDetail>('GET', `/runs/${seg(id)}`),
  createRun: (body: RunRequest) => request<RunSummary>('POST', '/runs', body),
  cancelRun: (id: string) => request<Ack>('POST', `/runs/${seg(id)}/cancel`),
  deleteRun: (id: string) => request<Ack>('DELETE', `/runs/${seg(id)}`),

  leaderboard: () => request<LeaderboardEntry[]>('GET', '/leaderboard'),

  settings: () => request<Settings>('GET', '/settings'),
  updateSettings: (update: SettingsUpdate) => request<Settings>('PUT', '/settings', update),
};

export function exportUrl(runId: string, format: ExportFormat): string {
  return `/api/runs/${seg(runId)}/export?format=${format}`;
}

/** Downloads an export. Real API: plain link navigation. Mock: generated client-side. */
export async function downloadExport(runId: string, format: ExportFormat): Promise<void> {
  if (!MOCK) {
    const link = document.createElement('a');
    link.href = exportUrl(runId, format);
    link.rel = 'noopener';
    link.download = '';
    document.body.appendChild(link);
    link.click();
    link.remove();
    return;
  }
  const mock = await import('./mock/server');
  const { filename, content, mime } = mock.mockExport(runId, format);
  const url = URL.createObjectURL(new Blob([content], { type: mime }));
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
