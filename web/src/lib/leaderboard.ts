import type { LeaderboardEntry, ModelEntry, TaskInfo } from '../api/types';
import { headlineSpeedKey } from './metrics';
import { mean } from './pareto';

/** Quality task ids present in the entries, in catalog order. */
export function qualityTaskIds(entries: readonly LeaderboardEntry[], tasks: readonly TaskInfo[]): string[] {
  const present = new Set(entries.flatMap((e) => Object.keys(e.scores)));
  const ordered = tasks.filter((t) => present.has(t.id)).map((t) => t.id);
  for (const id of present) if (!ordered.includes(id)) ordered.push(id);
  return ordered;
}

/** Mean quality score over the given tasks (only those the model has). */
export function averageScore(entry: LeaderboardEntry, taskIds: readonly string[]): number | undefined {
  return mean(taskIds.map((id) => entry.scores[id]?.value));
}

export interface ScatterPoint {
  id: string;
  label: string;
  x: number;
  y: number;
  paramsB: number;
}

/** Models with both an average quality score and a headline speed measurement. */
export function scatterPoints(entries: readonly LeaderboardEntry[], taskIds: readonly string[]): ScatterPoint[] {
  return entries.flatMap((entry) => {
    const y = averageScore(entry, taskIds);
    const x = entry.speed?.[headlineSpeedKey(entry.kind)];
    if (y === undefined || x === undefined || !(x > 0)) return [];
    return [{ id: entry.modelId, label: entry.modelName, x, y, paramsB: entry.paramsB }];
  });
}

export interface PublishedComparison {
  id: string;
  modelId: string;
  modelName: string;
  taskId: string;
  benchmark: string;
  /** 0..1 */
  published: number;
  /** 0..1 */
  measured: number;
  n: number;
  runId: string;
  source: string;
  note?: string;
}

/**
 * Pairs author-reported scores (0..100, `ModelEntry.reference`) with the
 * latest measured score on the same task.
 */
export function publishedVsMeasured(models: readonly ModelEntry[], entries: readonly LeaderboardEntry[]): PublishedComparison[] {
  const byModel = new Map(entries.map((e) => [e.modelId, e]));
  const rows: PublishedComparison[] = [];
  for (const model of models) {
    const entry = byModel.get(model.id);
    if (!entry) continue;
    for (const ref of model.reference) {
      if (!ref.taskId) continue;
      const score = entry.scores[ref.taskId];
      if (!score) continue;
      rows.push({
        id: `${model.id}::${ref.taskId}::${ref.benchmark}`,
        modelId: model.id,
        modelName: model.name,
        taskId: ref.taskId,
        benchmark: ref.benchmark,
        published: ref.value / 100,
        measured: score.value,
        n: score.n,
        runId: score.runId,
        source: ref.source,
        note: ref.note,
      });
    }
  }
  return rows;
}
