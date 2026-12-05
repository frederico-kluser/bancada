import type { ModelEntry, TaskInfo, TaskKind } from '../api/types';
import { isCompatible } from './estimate';

export type PresetId = 'quick' | 'llm' | 'decision';

export interface PresetSelection {
  models: string[];
  tasks: string[];
  samples: number;
}

/** The two smoke-test models; matched by id first, then by name. */
const QUICK_LLM = { id: 'lfm3-1.7b', name: /lfm3[\s-]*1\.7b/i };
const QUICK_DECISION = { id: 'gliner2.5-decide', name: /gliner2\.5[\s-]*decide$/i };

/** Preferred task per kind for the quick suite (falls back to the first of that kind). */
const QUICK_TASKS: ReadonlyArray<{ kind: TaskKind; prefer: string[] }> = [
  { kind: 'mcq', prefer: ['mmlu-pro', 'mmlu'] },
  { kind: 'math', prefer: ['gsm8k'] },
  { kind: 'decision', prefer: ['fast-decisions'] },
  { kind: 'classification', prefer: ['banking77'] },
  { kind: 'speed', prefer: ['speed'] },
];

function pickModel(models: readonly ModelEntry[], target: { id: string; name: RegExp }, kind: ModelEntry['kind']): ModelEntry | undefined {
  return (
    models.find((m) => m.id === target.id) ??
    models.find((m) => target.name.test(m.name)) ??
    models.find((m) => m.kind === kind && m.downloaded) ??
    models.find((m) => m.kind === kind)
  );
}

/** Resolves a preset against whatever catalog the server returns. */
export function resolvePreset(id: PresetId, models: readonly ModelEntry[], tasks: readonly TaskInfo[]): PresetSelection {
  if (id === 'quick') {
    const chosen = [pickModel(models, QUICK_LLM, 'llm'), pickModel(models, QUICK_DECISION, 'decision')].filter(
      (m): m is ModelEntry => Boolean(m),
    );
    const taskIds: string[] = [];
    for (const { kind, prefer } of QUICK_TASKS) {
      const candidates = tasks.filter((t) => t.kind === kind && chosen.some((m) => isCompatible(m, t)));
      const task = prefer.map((p) => candidates.find((t) => t.id === p)).find(Boolean) ?? candidates[0];
      if (task) taskIds.push(task.id);
    }
    return { models: chosen.map((m) => m.id), tasks: taskIds, samples: 100 };
  }
  const kind = id === 'llm' ? 'llm' : 'decision';
  const chosen = models.filter((m) => m.kind === kind);
  const taskIds = tasks.filter((t) => t.appliesTo.includes(kind) && chosen.some((m) => isCompatible(m, t))).map((t) => t.id);
  return { models: chosen.map((m) => m.id), tasks: taskIds, samples: 100 };
}
