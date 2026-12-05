import { describe, expect, it } from 'vitest';

import type { LeaderboardEntry, LogLine, ModelEntry, ModelRunResult, TaskInfo } from '../api/types';
import { barPath, logTicks, nearestIndex, niceMax, niceTicks, timeTicks } from '../components/charts/scales';
import { averageScore, publishedVsMeasured, qualityTaskIds, scatterPoints } from './leaderboard';
import { keyToIndex } from './keyboard';
import { bestIndex, formatMetric } from './metrics';
import { mean, paretoFrontier } from './pareto';
import { resolvePreset } from './presets';
import { mergeLog, mergeResults, remainingMs, runAgainPath } from './runs';

describe('paretoFrontier', () => {
  it('keeps models nobody beats on both speed and accuracy', () => {
    const frontier = paretoFrontier([
      { id: 'fast', x: 400, y: 0.4 },
      { id: 'balanced', x: 200, y: 0.6 },
      { id: 'dominated', x: 150, y: 0.5 },
      { id: 'accurate', x: 50, y: 0.7 },
      { id: 'also-dominated', x: 40, y: 0.65 },
    ]);
    expect(frontier.map((p) => p.id)).toEqual(['accurate', 'balanced', 'fast']);
  });

  it('ignores non-finite points', () => {
    expect(paretoFrontier([{ id: 'a', x: Number.NaN, y: 1 }])).toEqual([]);
    expect(mean([1, undefined, 3])).toBe(2);
    expect(mean([])).toBeUndefined();
  });
});

describe('scales', () => {
  it('produces nice ticks', () => {
    expect(niceTicks(0, 100, 4)).toEqual([0, 25, 50, 75, 100]);
    expect(niceTicks(0, 1, 4)).toEqual([0, 0.25, 0.5, 0.75, 1]);
    expect(niceMax(87)).toBe(100);
  });

  it('produces log ticks inside the domain', () => {
    expect(logTicks(8, 600)).toEqual([10, 30, 100, 300]);
    expect(logTicks(20, 90)).toEqual([20, 50]);
  });

  it('aligns time ticks to round steps from the origin', () => {
    expect(timeTicks(0, 120_000, 4)).toEqual([0, 30_000, 60_000, 90_000, 120_000]);
    expect(timeTicks(1_500, 61_000, 2, 1_500)).toEqual([1_500, 31_500, 61_500].filter((t) => t <= 61_000));
  });

  it('finds the nearest reading', () => {
    const points = [{ t: 0 }, { t: 10 }, { t: 20 }];
    expect(nearestIndex(points, 12)).toBe(1);
    expect(nearestIndex(points, 16)).toBe(2);
    expect(nearestIndex(points, -5)).toBe(0);
    expect(nearestIndex([], 1)).toBe(-1);
  });

  it('draws bars with a rounded data end only', () => {
    expect(barPath(0, 100, 0, 14)).toBe('M0,0H96Q100,0 100,4V10Q100,14 96,14H0Z');
    expect(barPath(0, 0, 0, 14)).toBe('');
  });
});

describe('metrics', () => {
  it('marks the best value in the right direction, only with two or more values', () => {
    expect(bestIndex([10, 30, 20], 'higher')).toBe(1);
    expect(bestIndex([10, 30, 5], 'lower')).toBe(2);
    expect(bestIndex([10, undefined], 'higher')).toBe(-1);
    expect(bestIndex([10, 20], 'none')).toBe(-1);
  });

  it('formats metric units', () => {
    expect(formatMetric('tps', 182.4, 'en')).toBe('182 tok/s');
    expect(formatMetric('ips', 41.2, 'pt-BR')).toBe('41,2 itens/s');
    expect(formatMetric('percent', 91, 'en')).toBe('91%');
    expect(formatMetric('percent', 0.91, 'en')).toBe('91%');
    expect(formatMetric('joule', 0.41, 'en')).toBe('0.41 J');
    expect(formatMetric('ms', undefined, 'en')).toBe('—');
  });
});

describe('run helpers', () => {
  it('merges REST and pushed log lines without duplicates', () => {
    const a: LogLine = { t: 1, level: 'info', message: 'a' };
    const b: LogLine = { t: 2, level: 'info', message: 'b' };
    const c: LogLine = { t: 3, level: 'warn', message: 'c' };
    expect(mergeLog([a, b], [b, c]).map((l) => l.message)).toEqual(['a', 'b', 'c']);
    expect(mergeLog([a, b, c], undefined, 2).map((l) => l.message)).toEqual(['b', 'c']);
  });

  it('prefers the result with more settled tasks', () => {
    const base: ModelRunResult = { modelId: 'm', modelName: 'M', kind: 'llm', engine: { id: 'lmstudio' }, status: 'running', tasks: [] };
    const rest = { ...base, tasks: [{ taskId: 'a', status: 'done' as const, metric: 'accuracy', metrics: {} }] };
    const pushed = { ...base, tasks: [{ taskId: 'a', status: 'running' as const, metric: 'accuracy', metrics: {} }] };
    expect(mergeResults([rest], { m: pushed })[0]).toBe(rest);
    expect(mergeResults([pushed], { m: rest })[0]).toBe(rest);
    expect(mergeResults([], { m: pushed })).toEqual([pushed]);
  });

  it('extrapolates the remaining time once there is progress', () => {
    expect(remainingMs(0.5, 60_000)).toBe(60_000);
    expect(remainingMs(0.01, 60_000)).toBeUndefined();
    expect(remainingMs(1, 60_000)).toBeUndefined();
  });

  it('builds a "run again" link', () => {
    expect(runAgainPath({ models: ['a', 'b'], tasks: ['x'], samples: 100, seed: 42 })).toBe('/run?models=a%2Cb&tasks=x&samples=100&seed=42');
  });
});

describe('presets', () => {
  const m = (id: string, name: string, kind: 'llm' | 'decision', downloaded = false) =>
    ({
      id,
      name,
      kind,
      downloaded,
      capabilities: kind === 'llm' ? ['mcq', 'math', 'classification', 'decision', 'speed'] : ['classification', 'decision', 'speed'],
    }) as unknown as ModelEntry;
  const tk = (id: string, kind: TaskInfo['kind'], appliesTo: TaskInfo['appliesTo']) => ({ id, kind, appliesTo }) as unknown as TaskInfo;
  const models = [m('qwen', 'Qwen3.5 0.8B', 'llm'), m('lfm3-1.7b', 'LFM3 1.7B', 'llm'), m('gliner2.5-decide', 'GLiNER2.5-Decide', 'decision')];
  const tasks = [
    tk('mmlu', 'mcq', ['llm']),
    tk('mmlu-pro', 'mcq', ['llm']),
    tk('gsm8k', 'math', ['llm']),
    tk('fast-decisions', 'decision', ['llm', 'decision']),
    tk('banking77', 'classification', ['llm', 'decision']),
    tk('speed', 'speed', ['llm', 'decision']),
  ];

  it('quick check uses the two smoke-test models and one task per kind', () => {
    expect(resolvePreset('quick', models, tasks)).toEqual({
      models: ['lfm3-1.7b', 'gliner2.5-decide'],
      tasks: ['mmlu-pro', 'gsm8k', 'fast-decisions', 'banking77', 'speed'],
      samples: 100,
    });
  });

  it('suites take every model of a kind and the tasks they can run', () => {
    expect(resolvePreset('decision', models, tasks)).toMatchObject({
      models: ['gliner2.5-decide'],
      tasks: ['fast-decisions', 'banking77', 'speed'],
    });
  });
});

describe('leaderboard helpers', () => {
  const entry = (id: string, scores: Record<string, number>, speed?: Record<string, number>): LeaderboardEntry => ({
    modelId: id,
    modelName: id.toUpperCase(),
    kind: 'llm',
    paramsB: 1,
    scores: Object.fromEntries(Object.entries(scores).map(([k, v]) => [k, { value: v, n: 100, runId: 'r1', at: '2026-12-05' }])),
    speed,
  });
  const entries = [entry('a', { gsm8k: 0.7, mmlu: 0.4 }, { tg_tps: 180 }), entry('b', { mmlu: 0.5 })];
  const tasks = [{ id: 'mmlu' }, { id: 'gsm8k' }] as TaskInfo[];

  it('orders quality columns by the catalog and averages what exists', () => {
    expect(qualityTaskIds(entries, tasks)).toEqual(['mmlu', 'gsm8k']);
    expect(averageScore(entries[0]!, ['mmlu', 'gsm8k'])).toBeCloseTo(0.55);
    expect(averageScore(entries[1]!, ['mmlu', 'gsm8k'])).toBeCloseTo(0.5);
  });

  it('plots only models with both accuracy and speed', () => {
    expect(scatterPoints(entries, ['mmlu', 'gsm8k']).map((p) => p.id)).toEqual(['a']);
  });

  it('pairs published scores (0..100) with measured ones (0..1)', () => {
    const models = [{ id: 'a', name: 'A', reference: [{ benchmark: 'GSM8K', taskId: 'gsm8k', value: 74.8, source: 'https://example.org' }] }] as unknown as ModelEntry[];
    const rows = publishedVsMeasured(models, entries);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ published: 0.748, measured: 0.7, runId: 'r1' });
  });
});

describe('keyToIndex', () => {
  it('moves, clamps and jumps to the ends', () => {
    expect(keyToIndex('ArrowRight', -1, 3)).toBe(0);
    expect(keyToIndex('ArrowDown', 2, 3)).toBe(2);
    expect(keyToIndex('ArrowUp', 0, 3)).toBe(0);
    expect(keyToIndex('Home', 2, 3)).toBe(0);
    expect(keyToIndex('End', 0, 3)).toBe(2);
    expect(keyToIndex('Enter', 0, 3)).toBeNull();
    expect(keyToIndex('ArrowRight', 0, 0)).toBeNull();
  });

  it('wraps around and can ignore vertical arrows', () => {
    expect(keyToIndex('ArrowRight', 2, 3, { wrap: true })).toBe(0);
    expect(keyToIndex('ArrowLeft', 0, 3, { wrap: true })).toBe(2);
    expect(keyToIndex('ArrowDown', 0, 3, { axis: 'horizontal' })).toBeNull();
  });
});
