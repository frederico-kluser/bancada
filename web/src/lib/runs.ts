import type { LogLine, ModelRunResult, RunDetail, RunSummary, TaskResult } from '../api/types';

/** REST detail overlaid with the latest pushed summary (status, progress, step...). */
export function mergeRun(rest: RunDetail, live: RunSummary | undefined): RunDetail {
  if (!live || live.id !== rest.id) return rest;
  return {
    ...rest,
    status: live.status,
    progress: live.progress,
    currentStep: live.currentStep,
    startedAt: live.startedAt ?? rest.startedAt,
    finishedAt: live.finishedAt ?? rest.finishedAt,
    durationMs: live.durationMs ?? rest.durationMs,
    error: live.error ?? rest.error,
    name: live.name || rest.name,
  };
}

function settledCount(result: ModelRunResult): number {
  return result.tasks.filter((t) => t.status === 'done' || t.status === 'failed' || t.status === 'skipped').length;
}

/**
 * Per-model results: a pushed result replaces the REST one unless the REST copy
 * has more settled tasks (it was fetched after the push).
 */
export function mergeResults(rest: readonly ModelRunResult[], live: Readonly<Record<string, ModelRunResult>> | undefined): ModelRunResult[] {
  if (!live) return [...rest];
  const seen = new Set<string>();
  const merged = rest.map((result) => {
    seen.add(result.modelId);
    const pushed = live[result.modelId];
    if (!pushed) return result;
    return settledCount(result) > settledCount(pushed) ? result : pushed;
  });
  for (const [modelId, pushed] of Object.entries(live)) if (!seen.has(modelId)) merged.push(pushed);
  return merged;
}

/** REST log + pushed lines, in time order, without duplicates. */
export function mergeLog(rest: readonly LogLine[], live: readonly LogLine[] | undefined, cap = 1000): LogLine[] {
  if (!live || live.length === 0) return rest.length > cap ? rest.slice(-cap) : [...rest];
  const seen = new Set<string>();
  const out: LogLine[] = [];
  for (const line of [...rest, ...live].sort((a, b) => a.t - b.t)) {
    const key = `${line.t}|${line.level}|${line.message}`;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(line);
  }
  return out.length > cap ? out.slice(-cap) : out;
}

export function elapsedMs(run: Pick<RunSummary, 'startedAt' | 'finishedAt' | 'durationMs'>, now: number): number | undefined {
  if (run.durationMs !== undefined && run.finishedAt) return run.durationMs;
  if (!run.startedAt) return undefined;
  const start = Date.parse(run.startedAt);
  const end = run.finishedAt ? Date.parse(run.finishedAt) : now;
  return Number.isFinite(start) && Number.isFinite(end) ? Math.max(0, end - start) : undefined;
}

/** Linear extrapolation of the remaining time; undefined until there is enough progress. */
export function remainingMs(progress: number, elapsed: number | undefined): number | undefined {
  if (elapsed === undefined || !(progress >= 0.02) || progress >= 1) return undefined;
  return (elapsed / progress) * (1 - progress);
}

export function isQuality(task: TaskResult): boolean {
  return task.taskId !== 'speed' && task.status === 'done' && typeof task.score === 'number';
}

/** Speed result of a model, if measured. */
export function speedOf(result: ModelRunResult): TaskResult | undefined {
  return result.tasks.find((t) => Object.keys(t.metrics ?? {}).length > 0 && (t.taskId === 'speed' || t.score === undefined) && t.status === 'done');
}

/** Builds the "Run again" URL for the wizard. */
export function runAgainPath(run: Pick<RunSummary, 'models' | 'tasks' | 'samples' | 'seed'>): string {
  const params = new URLSearchParams({
    models: run.models.join(','),
    tasks: run.tasks.join(','),
    samples: String(run.samples),
    seed: String(run.seed),
  });
  return `/run?${params.toString()}`;
}
