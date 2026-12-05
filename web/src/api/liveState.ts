import type {
  DownloadState,
  EngineId,
  LogLine,
  ModelRunResult,
  RunSummary,
  ServerEvent,
  TelemetrySample,
} from './types';

/** Live progress of one (model, task) pair, fed by `runProgress` events. */
export interface ProgressInfo {
  done: number;
  total: number;
  correct?: number;
  itemsPerSec?: number;
  tokensPerSec?: number;
  /** Epoch ms of the last update. */
  at: number;
}

export interface EngineLive {
  state: 'running' | 'done' | 'error';
  message: string;
  progress?: number;
  at: number;
}

/** Everything the server pushes over SSE, reduced into one immutable state. */
export interface LiveState {
  serverVersion?: string;
  lastEventAt?: number;
  telemetry: TelemetrySample[];
  downloads: Record<string, DownloadState>;
  engines: Partial<Record<EngineId, EngineLive>>;
  runs: Record<string, RunSummary>;
  progress: Record<string, Record<string, ProgressInfo>>;
  logs: Record<string, LogLine[]>;
  results: Record<string, Record<string, ModelRunResult>>;
}

export type LiveAction = { type: 'event'; event: ServerEvent; now: number } | { type: 'reset' };

export const TELEMETRY_CAP = 300;
export const LOG_CAP = 1000;

export const initialLiveState: LiveState = {
  telemetry: [],
  downloads: {},
  engines: {},
  runs: {},
  progress: {},
  logs: {},
  results: {},
};

export function progressKey(modelId: string, taskId: string): string {
  return `${modelId}::${taskId}`;
}

/** Appends samples in time order, drops duplicates/out-of-order points, keeps the newest `cap`. */
export function mergeTelemetry(
  base: readonly TelemetrySample[],
  incoming: readonly TelemetrySample[],
  cap = TELEMETRY_CAP,
): TelemetrySample[] {
  const merged = [...base, ...incoming].sort((a, b) => a.t - b.t);
  const out: TelemetrySample[] = [];
  for (const sample of merged) {
    const last = out[out.length - 1];
    if (last && sample.t <= last.t) {
      if (sample.t === last.t) out[out.length - 1] = sample;
      continue;
    }
    out.push(sample);
  }
  return out.length > cap ? out.slice(out.length - cap) : out;
}

export function liveReducer(state: LiveState, action: LiveAction): LiveState {
  if (action.type === 'reset') return initialLiveState;
  const { event, now } = action;
  const next: LiveState = { ...state, lastEventAt: now };

  switch (event.type) {
    case 'hello':
      return { ...next, serverVersion: event.version };

    case 'telemetry': {
      const last = state.telemetry[state.telemetry.length - 1];
      if (last && event.sample.t <= last.t) return next;
      const telemetry = [...state.telemetry, event.sample];
      return { ...next, telemetry: telemetry.length > TELEMETRY_CAP ? telemetry.slice(-TELEMETRY_CAP) : telemetry };
    }

    case 'download':
      return { ...next, downloads: { ...state.downloads, [event.modelId]: event.download } };

    case 'engine':
      return {
        ...next,
        engines: {
          ...state.engines,
          [event.engineId]: { state: event.state, message: event.message, progress: event.progress, at: now },
        },
      };

    case 'run':
      return { ...next, runs: { ...state.runs, [event.run.id]: event.run } };

    case 'runLog': {
      const lines = [...(state.logs[event.runId] ?? []), event.line];
      return {
        ...next,
        logs: { ...state.logs, [event.runId]: lines.length > LOG_CAP ? lines.slice(-LOG_CAP) : lines },
      };
    }

    case 'runProgress': {
      const forRun = state.progress[event.runId] ?? {};
      const info: ProgressInfo = {
        done: event.done,
        total: event.total,
        correct: event.correct,
        itemsPerSec: event.itemsPerSec,
        tokensPerSec: event.tokensPerSec,
        at: now,
      };
      return {
        ...next,
        progress: {
          ...state.progress,
          [event.runId]: { ...forRun, [progressKey(event.modelId, event.taskId)]: info },
        },
      };
    }

    case 'runResult': {
      const forRun = state.results[event.runId] ?? {};
      return {
        ...next,
        results: { ...state.results, [event.runId]: { ...forRun, [event.result.modelId]: event.result } },
      };
    }

    default:
      return next;
  }
}

export const SERVER_EVENT_TYPES: ReadonlyArray<ServerEvent['type']> = [
  'hello',
  'telemetry',
  'run',
  'runLog',
  'runProgress',
  'runResult',
  'download',
  'engine',
];

/** Validates the minimal shape of a parsed SSE payload. */
export function isServerEvent(value: unknown): value is ServerEvent {
  return (
    typeof value === 'object' &&
    value !== null &&
    typeof (value as { type?: unknown }).type === 'string' &&
    SERVER_EVENT_TYPES.includes((value as { type: ServerEvent['type'] }).type)
  );
}
