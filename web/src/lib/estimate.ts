import type { ModelEntry, ModelFile, ModelKind, TaskInfo } from '../api/types';

/**
 * Rough run-time model used by the Run wizard. It only needs to be in the right
 * order of magnitude: it tells the user whether a run takes minutes or hours.
 *
 * - `TaskInfo.secondsPerItem` is calibrated for a ~2B LLM on a mid-range GPU.
 * - Decision models (encoders) are roughly an order of magnitude faster per item.
 * - The speed task is a fixed-length measurement per model:
 *   `secondsPerItem × max(1, defaultSamples)`, independent of the sample size.
 * - Every model pays a one-off load cost.
 */
export const KIND_SPEED_FACTOR: Record<ModelKind, number> = { llm: 1, decision: 0.1 };
export const MODEL_LOAD_SECONDS: Record<ModelKind, number> = { llm: 20, decision: 12 };

export function isCompatible(
  model: Pick<ModelEntry, 'kind' | 'capabilities'>,
  task: Pick<TaskInfo, 'appliesTo' | 'kind'>,
): boolean {
  return task.appliesTo.includes(model.kind) && model.capabilities.includes(task.kind);
}

/**
 * Tasks whose sample size caps items per group instead of in total.
 * `fast-decisions` draws up to `samples` items from each of its 17 domains
 * (at most 100 each, so 0 = all 1,700).
 */
export const PER_GROUP_SAMPLING: Readonly<Record<string, { groups: number; maxPerGroup: number }>> = {
  'fast-decisions': { groups: 17, maxPerGroup: 100 },
};

/** Items a task will evaluate for a given sample size (0 = full split). */
export function itemsForTask(task: Pick<TaskInfo, 'id' | 'kind' | 'dataset' | 'defaultSamples'>, samples: number): number {
  if (task.kind === 'speed') return Math.max(1, task.defaultSamples);
  const rows = task.dataset?.rows;
  const perGroup = PER_GROUP_SAMPLING[task.id];
  if (perGroup) {
    const full = rows ?? perGroup.groups * perGroup.maxPerGroup;
    if (samples <= 0) return full;
    return Math.min(full, perGroup.groups * Math.min(samples, perGroup.maxPerGroup));
  }
  if (samples <= 0) return rows ?? task.defaultSamples;
  return rows !== undefined ? Math.min(samples, rows) : samples;
}

/** The file a run will use: the default if present locally, else any downloaded file, else the default. */
export function preferredFile(model: ModelEntry): ModelFile | undefined {
  const byDefault = model.files.find((f) => f.isDefault) ?? model.files[0];
  if (byDefault?.downloaded) return byDefault;
  return model.files.find((f) => f.downloaded) ?? byDefault;
}

export interface RunEstimate {
  /** Compatible (model, task) pairs that will run. */
  pairs: number;
  /** Pairs that will be skipped because the model can't run the task. */
  skippedPairs: number;
  /** Quality items evaluated across all pairs (speed excluded). */
  items: number;
  seconds: number;
  modelsToDownload: ModelEntry[];
  downloadBytes: number;
  /** Models that have no compatible task at all. */
  idleModels: ModelEntry[];
}

export function estimateRun(models: ModelEntry[], tasks: TaskInfo[], samples: number): RunEstimate {
  let pairs = 0;
  let skippedPairs = 0;
  let items = 0;
  let seconds = 0;
  const idleModels: ModelEntry[] = [];
  const active: ModelEntry[] = [];

  for (const model of models) {
    let modelPairs = 0;
    for (const task of tasks) {
      if (!isCompatible(model, task)) {
        skippedPairs += 1;
        continue;
      }
      modelPairs += 1;
      const n = itemsForTask(task, samples);
      if (task.kind === 'speed') {
        seconds += task.secondsPerItem * n;
      } else {
        items += n;
        seconds += task.secondsPerItem * n * KIND_SPEED_FACTOR[model.kind];
      }
    }
    if (modelPairs > 0) {
      pairs += modelPairs;
      seconds += MODEL_LOAD_SECONDS[model.kind];
      active.push(model);
    } else {
      idleModels.push(model);
    }
  }

  const modelsToDownload = active.filter((m) => !preferredFile(m)?.downloaded);
  const downloadBytes = modelsToDownload.reduce((sum, m) => sum + (preferredFile(m)?.sizeBytes ?? 0), 0);

  return {
    pairs,
    skippedPairs,
    items,
    seconds: Math.round(seconds),
    modelsToDownload,
    downloadBytes,
    idleModels,
  };
}

/** Quant overrides for models whose default file is not the one a run should use. */
export function quantOverrides(models: ModelEntry[]): Record<string, string> {
  const result: Record<string, string> = {};
  for (const model of models) {
    const preferred = preferredFile(model);
    const byDefault = model.files.find((f) => f.isDefault) ?? model.files[0];
    if (preferred && byDefault && preferred.quant !== byDefault.quant) result[model.id] = preferred.quant;
  }
  return result;
}
