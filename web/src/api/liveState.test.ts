import { describe, expect, it } from 'vitest';

import {
  LOG_CAP,
  TELEMETRY_CAP,
  initialLiveState,
  isServerEvent,
  liveReducer,
  mergeTelemetry,
  progressKey,
  type LiveState,
} from './liveState';
import type { ModelRunResult, RunSummary, ServerEvent } from './types';

const reduce = (state: LiveState, event: ServerEvent, now = 1000) => liveReducer(state, { type: 'event', event, now });

const run = (overrides: Partial<RunSummary> = {}): RunSummary => ({
  id: 'r1',
  name: 'Quick check',
  createdAt: '2026-12-05T10:00:00Z',
  status: 'running',
  models: ['m1'],
  tasks: ['t1'],
  samples: 100,
  seed: 42,
  progress: 0.2,
  ...overrides,
});

const result = (status: ModelRunResult['status']): ModelRunResult => ({
  modelId: 'm1',
  modelName: 'Model 1',
  kind: 'llm',
  engine: { id: 'lmstudio' },
  status,
  tasks: [],
});

describe('liveReducer', () => {
  it('records the server version and the time of the last event', () => {
    const state = reduce(initialLiveState, { type: 'hello', version: '0.1.0' }, 42);
    expect(state.serverVersion).toBe('0.1.0');
    expect(state.lastEventAt).toBe(42);
  });

  it('appends telemetry in order, ignores stale samples and keeps a bounded window', () => {
    let state = initialLiveState;
    for (let t = 1; t <= TELEMETRY_CAP + 20; t += 1) state = reduce(state, { type: 'telemetry', sample: { t, gpuUtil: t } });
    expect(state.telemetry).toHaveLength(TELEMETRY_CAP);
    expect(state.telemetry[0]?.t).toBe(21);
    const before = state.telemetry;
    state = reduce(state, { type: 'telemetry', sample: { t: 5, gpuUtil: 1 } });
    expect(state.telemetry).toBe(before);
  });

  it('keys run progress by model and task, per run', () => {
    const state = reduce(initialLiveState, {
      type: 'runProgress',
      runId: 'r1',
      modelId: 'm1',
      taskId: 'mmlu-pro',
      done: 40,
      total: 100,
      correct: 18,
      tokensPerSec: 180,
    });
    expect(state.progress.r1?.[progressKey('m1', 'mmlu-pro')]).toMatchObject({ done: 40, total: 100, correct: 18, tokensPerSec: 180, at: 1000 });
    expect(progressKey('m1', 'mmlu-pro')).toBe('m1::mmlu-pro');
  });

  it('caps the log per run', () => {
    let state = initialLiveState;
    for (let i = 0; i < LOG_CAP + 5; i += 1) {
      state = reduce(state, { type: 'runLog', runId: 'r1', line: { t: i, level: 'info', message: `line ${i}` } });
    }
    expect(state.logs.r1).toHaveLength(LOG_CAP);
    expect(state.logs.r1?.[0]?.message).toBe('line 5');
    expect(state.logs.r2).toBeUndefined();
  });

  it('replaces a model result and keeps the others', () => {
    let state = reduce(initialLiveState, { type: 'runResult', runId: 'r1', result: result('running') });
    state = reduce(state, { type: 'runResult', runId: 'r1', result: { ...result('done'), modelId: 'm2' } });
    state = reduce(state, { type: 'runResult', runId: 'r1', result: result('done') });
    expect(Object.keys(state.results.r1 ?? {})).toEqual(['m1', 'm2']);
    expect(state.results.r1?.m1?.status).toBe('done');
  });

  it('tracks runs, downloads and engine start-ups', () => {
    let state = reduce(initialLiveState, { type: 'run', run: run() });
    state = reduce(state, { type: 'run', run: run({ status: 'completed', progress: 1 }) });
    expect(state.runs.r1?.status).toBe('completed');

    state = reduce(state, {
      type: 'download',
      modelId: 'm1',
      download: { file: 'a.gguf', receivedBytes: 5, totalBytes: 10, state: 'running' },
    });
    expect(state.downloads.m1?.receivedBytes).toBe(5);

    state = reduce(state, { type: 'engine', engineId: 'lmstudio', state: 'running', message: 'Starting', progress: 0.5 }, 7);
    expect(state.engines.lmstudio).toEqual({ state: 'running', message: 'Starting', progress: 0.5, at: 7 });
  });

  it('does not mutate the previous state', () => {
    const before = reduce(initialLiveState, { type: 'run', run: run() });
    const snapshot = JSON.stringify(before);
    reduce(before, { type: 'run', run: run({ progress: 0.9 }) });
    expect(JSON.stringify(before)).toBe(snapshot);
  });

  it('resets to the initial state', () => {
    const state = reduce(initialLiveState, { type: 'run', run: run() });
    expect(liveReducer(state, { type: 'reset' })).toBe(initialLiveState);
  });
});

describe('mergeTelemetry', () => {
  it('sorts, de-duplicates by time (newest wins) and caps', () => {
    const merged = mergeTelemetry(
      [
        { t: 1, gpuUtil: 1 },
        { t: 3, gpuUtil: 3 },
      ],
      [
        { t: 2, gpuUtil: 2 },
        { t: 3, gpuUtil: 30 },
        { t: 4, gpuUtil: 4 },
      ],
      3,
    );
    expect(merged.map((s) => s.t)).toEqual([2, 3, 4]);
    expect(merged.find((s) => s.t === 3)?.gpuUtil).toBe(30);
  });
});

describe('isServerEvent', () => {
  it('accepts known event types only', () => {
    expect(isServerEvent({ type: 'telemetry', sample: { t: 1 } })).toBe(true);
    expect(isServerEvent({ type: 'nope' })).toBe(false);
    expect(isServerEvent(null)).toBe(false);
    expect(isServerEvent('telemetry')).toBe(false);
  });
});
