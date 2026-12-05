import { describe, expect, it } from 'vitest';

import type { ModelEntry, TaskInfo } from '../api/types';
import { KIND_SPEED_FACTOR, MODEL_LOAD_SECONDS, estimateRun, isCompatible, itemsForTask, preferredFile, quantOverrides } from './estimate';

function model(overrides: Partial<ModelEntry>): ModelEntry {
  return {
    id: 'm',
    name: 'Model',
    vendor: 'Vendor',
    family: 'Family',
    kind: 'llm',
    paramsB: 1,
    releaseDate: '2026-01-01',
    license: 'Apache-2.0',
    languages: ['en'],
    modalities: ['text'],
    description: '',
    hfRepo: 'org/model',
    tags: [],
    engine: 'lmstudio',
    adapter: 'chat',
    capabilities: ['mcq', 'math', 'classification', 'decision', 'speed'],
    files: [{ quant: 'Q8_0', file: 'm.gguf', sizeBytes: 1_000, downloaded: true, isDefault: true }],
    reference: [],
    downloaded: true,
    sizeOnDiskBytes: 1_000,
    ...overrides,
  };
}

function task(overrides: Partial<TaskInfo>): TaskInfo {
  return {
    id: 't',
    name: 'Task',
    description: '',
    category: 'knowledge',
    kind: 'mcq',
    appliesTo: ['llm'],
    metric: 'accuracy',
    language: 'en',
    dataset: { id: 'org/data', split: 'test', url: 'https://example.org', rows: 1000 },
    defaultSamples: 100,
    secondsPerItem: 0.5,
    ...overrides,
  };
}

const llm = model({ id: 'llm' });
const decision = model({ id: 'dec', kind: 'decision', engine: 'gliner2', adapter: 'gliner2', capabilities: ['classification', 'decision', 'speed'] });
const mcq = task({ id: 'mmlu' });
const classification = task({ id: 'banking77', kind: 'classification', category: 'decision', appliesTo: ['llm', 'decision'], secondsPerItem: 0.2 });
const speed = task({ id: 'speed', kind: 'speed', category: 'speed', appliesTo: ['llm', 'decision'], dataset: undefined, defaultSamples: 1, secondsPerItem: 45 });
const fastDecisions = task({
  id: 'fast-decisions',
  kind: 'decision',
  category: 'decision',
  appliesTo: ['llm', 'decision'],
  dataset: { id: 'fastino/fast-decisions', split: 'train', url: 'https://example.org', rows: 1700 },
});

describe('isCompatible', () => {
  it('needs both the model kind and the task kind', () => {
    expect(isCompatible(llm, mcq)).toBe(true);
    expect(isCompatible(decision, mcq)).toBe(false);
    expect(isCompatible(decision, classification)).toBe(true);
    expect(isCompatible(model({ capabilities: ['mcq'] }), classification)).toBe(false);
  });
});

describe('itemsForTask', () => {
  it('caps the sample size at the dataset size; 0 means the full split', () => {
    expect(itemsForTask(mcq, 100)).toBe(100);
    expect(itemsForTask(mcq, 5000)).toBe(1000);
    expect(itemsForTask(mcq, 0)).toBe(1000);
    expect(itemsForTask(task({ dataset: undefined }), 0)).toBe(100);
  });

  it('treats the speed task as a fixed measurement', () => {
    expect(itemsForTask(speed, 300)).toBe(1);
    expect(itemsForTask(task({ kind: 'speed', defaultSamples: 0 }), 300)).toBe(1);
  });

  it('samples fast-decisions per domain (17 domains × up to 100)', () => {
    expect(itemsForTask(fastDecisions, 100)).toBe(1700);
    expect(itemsForTask(fastDecisions, 50)).toBe(850);
    expect(itemsForTask(fastDecisions, 300)).toBe(1700);
    expect(itemsForTask(fastDecisions, 0)).toBe(1700);
    expect(itemsForTask(fastDecisions, 1)).toBe(17);
  });
});

describe('estimateRun', () => {
  it('counts pairs, items, skipped pairs and time', () => {
    const estimate = estimateRun([llm, decision], [mcq, classification, speed], 100);
    expect(estimate.pairs).toBe(5);
    expect(estimate.skippedPairs).toBe(1);
    expect(estimate.items).toBe(300);
    const expected =
      0.5 * 100 * KIND_SPEED_FACTOR.llm +
      0.2 * 100 * KIND_SPEED_FACTOR.llm +
      45 +
      MODEL_LOAD_SECONDS.llm +
      0.2 * 100 * KIND_SPEED_FACTOR.decision +
      45 +
      MODEL_LOAD_SECONDS.decision;
    expect(estimate.seconds).toBe(Math.round(expected));
    expect(estimate.modelsToDownload).toEqual([]);
    expect(estimate.idleModels).toEqual([]);
  });

  it('lists downloads and idle models', () => {
    const missing = model({
      id: 'missing',
      downloaded: false,
      files: [{ quant: 'Q8_0', file: 'x.gguf', sizeBytes: 2_000, downloaded: false, isDefault: true }],
    });
    const estimate = estimateRun([missing, decision], [mcq], 100);
    expect(estimate.modelsToDownload.map((m) => m.id)).toEqual(['missing']);
    expect(estimate.downloadBytes).toBe(2_000);
    expect(estimate.idleModels.map((m) => m.id)).toEqual(['dec']);
  });

  it('returns zeros for an empty selection', () => {
    expect(estimateRun([], [], 100)).toMatchObject({ pairs: 0, items: 0, seconds: 0 });
  });
});

describe('quant selection', () => {
  it('prefers the default file when it is local, otherwise any local file', () => {
    const m = model({
      files: [
        { quant: 'Q8_0', file: 'a', downloaded: false, isDefault: true },
        { quant: 'Q4_K_M', file: 'b', downloaded: true, isDefault: false },
      ],
    });
    expect(preferredFile(m)?.quant).toBe('Q4_K_M');
    expect(quantOverrides([m, llm])).toEqual({ m: 'Q4_K_M' });
  });
});
