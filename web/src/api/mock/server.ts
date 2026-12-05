/**
 * In-browser mock of the Bancada API + event stream, used with `?mock=1`.
 * It simulates downloads, engine start-up, a run that progresses over time and
 * live GPU telemetry, so every screen can be exercised without a backend.
 */
import { isCompatible, itemsForTask } from '../../lib/estimate';
import type { ExportFormat, HttpMethod } from '../client';
import { ApiClientError } from '../errors';
import type {
  Ack,
  AddModelRequest,
  CatalogInfo,
  DownloadState,
  EngineId,
  FileDraft,
  ImportFileRequest,
  LeaderboardEntry,
  LogLine,
  ModelDraft,
  ModelEntry,
  ModelRunResult,
  RunDetail,
  RunRequest,
  RunSummary,
  ServerEvent,
  Settings,
  SettingsUpdate,
  TaskInfo,
  TaskResult,
  TelemetrySample,
} from '../types';
import * as fixtures from './data';

type Listener = (event: ServerEvent) => void;

interface Step {
  modelId: string;
  taskId: string;
  total: number;
  done: number;
  correct: number;
  speed: boolean;
  startedAt?: number;
}

interface RunSim {
  runId: string;
  steps: Step[];
  index: number;
  targets: Record<string, number>;
}

const GIB = 1024 ** 3;
const listeners = new Set<Listener>();
const boot = Date.now();

const state = {
  system: fixtures.makeSystem(),
  engines: fixtures.makeEngines(),
  models: fixtures.makeModels(),
  catalog: { folder: '~/.bancada/catalog', hidden: [] as ModelEntry[], problems: [] as string[] },
  tasks: fixtures.makeTasks(),
  settings: fixtures.makeSettings(),
  runs: new Map<string, RunDetail>(),
  sims: new Map<string, RunSim>(),
  downloads: new Map<string, ReturnType<typeof setInterval>>(),
  telemetry: [] as TelemetrySample[],
  temp: 66,
};

let ticking: ReturnType<typeof setInterval> | undefined;
let runCounter = 1;

/* ------------------------------------------------------------------ setup */

(function seed() {
  const userModel = demoModel({
    id: 'my-tiny-1b',
    name: 'My Tiny 1B',
    vendor: 'You',
    family: 'Tiny',
    kind: 'llm',
    paramsB: 1.1,
    releaseDate: '',
    license: 'Apache-2.0',
    description: 'A model you added from a Hugging Face link. This is demo data.',
    hfRepo: 'acme/Tiny-1B-GGUF',
    origin: 'user',
    source: 'huggingface',
  });
  const fileModel = demoModel({
    id: 'local-gguf',
    name: 'Imported GGUF',
    vendor: 'Local',
    family: 'Imported',
    kind: 'decision',
    paramsB: 0.6,
    releaseDate: '',
    license: 'MIT',
    description: 'A model you imported from a .gguf file on this computer. This is demo data.',
    hfRepo: 'local/local-gguf',
    engine: 'lmstudio',
    adapter: 'systemone',
    origin: 'user',
    source: 'file',
    capabilities: ['classification', 'decision', 'speed'],
  });
  state.models.push(userModel, fileModel);
  const completed = fixtures.makeCompletedRun(boot);
  state.runs.set(completed.id, completed);
  const running = fixtures.makeRunningRun(boot);
  initResults(running);
  state.runs.set(running.id, running);
  startSim(running);
  for (let i = 120; i > 0; i -= 1) state.telemetry.push(nextTelemetry(boot - i * 1000, true));
})();

function demoModel(overrides: Partial<ModelEntry> & Pick<ModelEntry, 'id' | 'name' | 'kind'>): ModelEntry {
  return {
    vendor: 'You',
    family: 'Demo',
    paramsB: 1,
    releaseDate: '',
    license: 'Apache-2.0',
    languages: ['en'],
    modalities: ['text'],
    description: 'Demo model.',
    hfRepo: `acme/${overrides.id}`,
    tags: [],
    engine: 'lmstudio',
    adapter: 'chat',
    capabilities: ['mcq', 'math', 'classification', 'decision', 'speed'],
    files: [
      { quant: 'Q8_0', file: `${overrides.id}-Q8_0.gguf`, sizeBytes: 1.2 * GIB, downloaded: true, isDefault: true },
      { quant: 'Q4_K_M', file: `${overrides.id}-Q4_K_M.gguf`, sizeBytes: 0.8 * GIB, downloaded: false, isDefault: false },
    ],
    reference: [],
    downloaded: true,
    sizeOnDiskBytes: 1.2 * GIB,
    ...overrides,
  };
}

function ensureTicking(): void {
  if (ticking) return;
  ticking = setInterval(tick, 1000);
}

export function subscribeMockEvents(listener: Listener): () => void {
  listeners.add(listener);
  ensureTicking();
  listener({ type: 'hello', version: fixtures.MOCK_VERSION });
  return () => {
    listeners.delete(listener);
  };
}

function emit(event: ServerEvent): void {
  for (const listener of listeners) listener(structuredClone(event));
}

/* -------------------------------------------------------------- telemetry */

function nextTelemetry(t: number, busy: boolean): TelemetrySample {
  state.temp += ((busy ? 74 : 54) - state.temp) * 0.06 + (Math.random() - 0.5) * 0.6;
  const vram = (busy ? 2.95 : 0.72) * GIB + Math.random() * 0.05 * GIB;
  return {
    t,
    gpuUtil: busy ? 86 + Math.random() * 13 : 3 + Math.random() * 9,
    memUtil: busy ? 52 + Math.random() * 24 : 3 + Math.random() * 4,
    vramUsedBytes: vram,
    vramTotalBytes: 8188 * 1024 * 1024,
    powerW: busy ? 82 + Math.random() * 22 : 14 + Math.random() * 7,
    powerLimitW: 115,
    tempC: state.temp,
    smClockMHz: busy ? 2130 + Math.random() * 150 : 405 + Math.random() * 60,
    cpuUtil: busy ? 14 + Math.random() * 10 : 4 + Math.random() * 6,
    ramUsedBytes: 14.4 * GIB + Math.random() * 0.2 * GIB,
  };
}

function tick(): void {
  const now = Date.now();
  const busy = [...state.runs.values()].some((r) => r.status === 'running');
  const sample = nextTelemetry(now, busy);
  state.telemetry.push(sample);
  if (state.telemetry.length > 300) state.telemetry.splice(0, state.telemetry.length - 300);
  const gpu = state.system.gpus[0];
  if (gpu) gpu.vramUsedBytes = sample.vramUsedBytes ?? gpu.vramUsedBytes;
  emit({ type: 'telemetry', sample });
  for (const sim of [...state.sims.values()]) advance(sim, now);
}

/* ------------------------------------------------------------------- runs */

function modelById(id: string): ModelEntry | undefined {
  return state.models.find((m) => m.id === id);
}

function taskById(id: string): TaskInfo | undefined {
  return state.tasks.find((t) => t.id === id);
}

function initResults(run: RunDetail): void {
  run.results = run.models.map((modelId): ModelRunResult => {
    const model = modelById(modelId);
    const kind = model?.kind ?? 'llm';
    return {
      modelId,
      modelName: model?.name ?? modelId,
      kind,
      quant: model?.engine === 'lmstudio' ? 'Q8_0' : undefined,
      engine:
        model?.engine === 'gliner2'
          ? { id: 'gliner2', version: '2.2.0', backend: 'PyTorch 2.11 + CUDA 12.8', config: { batchSize: state.settings.gliner2.batchSize, dtype: 'fp16' } }
          : {
              id: 'lmstudio',
              version: '0.4.30',
              backend: 'CUDA 12 llama.cpp',
              config: {
                contextLength: state.settings.lmstudio.contextLength,
                parallel: state.settings.lmstudio.concurrency,
                gpu: 'max',
              },
            },
      status: 'pending',
      tasks: run.tasks.map((taskId): TaskResult => {
        const task = taskById(taskId);
        const compatible = model && task ? isCompatible(model, task) : false;
        return compatible
          ? { taskId, status: 'pending', metric: task?.metric ?? 'accuracy', metrics: {} }
          : {
              taskId,
              status: 'skipped',
              metric: task?.metric ?? 'accuracy',
              metrics: {},
              skippedReason: 'This model can’t run this benchmark.',
            };
      }),
    };
  });
}

function startSim(run: RunDetail): void {
  const steps: Step[] = [];
  const targets: Record<string, number> = {};
  for (const modelId of run.models) {
    const model = modelById(modelId);
    for (const taskId of run.tasks) {
      const task = taskById(taskId);
      if (!model || !task || !isCompatible(model, task)) continue;
      const speed = task.kind === 'speed';
      steps.push({ modelId, taskId, total: speed ? 12 : itemsForTask(task, run.samples), done: 0, correct: 0, speed });
      const base = model.kind === 'decision' ? 0.6 : model.paramsB > 1.5 ? 0.55 : 0.38;
      targets[`${modelId}::${taskId}`] = Math.min(0.95, Math.max(0.12, base + (Math.random() - 0.5) * 0.3));
    }
  }
  state.sims.set(run.id, { runId: run.id, steps, index: 0, targets });
}

function log(run: RunDetail, message: string, level: LogLine['level'] = 'info'): void {
  const line: LogLine = { t: Date.now(), level, message };
  run.log.push(line);
  emit({ type: 'runLog', runId: run.id, line });
}

function summary(run: RunDetail): RunSummary {
  const { environment: _e, results: _r, telemetry: _t, log: _l, ...rest } = run;
  return rest;
}

function totalUnits(sim: RunSim): number {
  return sim.steps.reduce((sum, s) => sum + s.total, 0) || 1;
}

function doneUnits(sim: RunSim): number {
  return sim.steps.reduce((sum, s) => sum + s.done, 0);
}

function advance(sim: RunSim, now: number): void {
  const run = state.runs.get(sim.runId);
  if (!run || (run.status !== 'running' && run.status !== 'queued')) {
    state.sims.delete(sim.runId);
    return;
  }
  if (run.status === 'queued') {
    if (now - new Date(run.createdAt).getTime() < 1200) return;
    run.status = 'running';
    run.startedAt = new Date(now).toISOString();
    log(run, `Run started · ${run.models.length} model(s) × ${run.tasks.length} benchmark(s) · seed ${run.seed}`);
    emit({ type: 'run', run: summary(run) });
    return;
  }

  const step = sim.steps[sim.index];
  if (!step) {
    finish(run, sim, now);
    return;
  }
  const model = modelById(step.modelId);
  const task = taskById(step.taskId);
  const result = run.results.find((r) => r.modelId === step.modelId);
  if (!model || !task || !result) {
    sim.index += 1;
    return;
  }
  const taskResult = result.tasks.find((tr) => tr.taskId === step.taskId);

  if (!step.startedAt) {
    step.startedAt = now;
    if (result.status === 'pending') {
      if (!model.downloaded) {
        log(run, `Downloading ${model.name}…`);
        const file = model.files.find((f) => f.isDefault);
        if (file) file.downloaded = true;
        model.downloaded = true;
        model.sizeOnDiskBytes = file?.sizeBytes ?? model.sizeOnDiskBytes;
      }
      log(run, `Loading ${model.name}${model.engine === 'lmstudio' ? ' in LM Studio' : ' on cuda:0'}…`);
      result.status = 'running';
      result.load = {
        ms: model.engine === 'lmstudio' ? 2600 + Math.random() * 900 : 3800 + Math.random() * 700,
        placement: model.engine === 'lmstudio' ? '100% on GPU' : 'cuda:0 · fp16',
        vramBytes: (model.sizeOnDiskBytes || 1e9) * 1.25,
      };
      log(run, `Loaded · ${result.load.placement}`);
    }
    if (taskResult) taskResult.status = 'running';
    log(run, `${task.name}: ${step.speed ? 'measuring throughput, latency and energy' : `${step.total} questions`}`);
    emit({ type: 'runResult', runId: run.id, result: structuredClone(result) });
  }

  const target = sim.targets[`${step.modelId}::${step.taskId}`] ?? 0.5;
  const base = (model.kind === 'decision' ? 14 : 4) + Math.random() * 5;
  const increment = step.speed ? 1 : Math.max(1, Math.round(Math.max(base, step.total / 45)));
  const previous = step.done;
  step.done = Math.min(step.total, step.done + increment);
  if (!step.speed) {
    for (let i = previous; i < step.done; i += 1) if (Math.random() < target) step.correct += 1;
  }

  emit({
    type: 'runProgress',
    runId: run.id,
    modelId: step.modelId,
    taskId: step.taskId,
    done: step.done,
    total: step.total,
    correct: step.speed ? undefined : step.correct,
    itemsPerSec: step.speed ? undefined : increment,
    tokensPerSec: model.kind === 'llm' ? 150 + Math.random() * 60 : undefined,
  });

  if (step.done >= step.total && taskResult) {
    const durationMs = now - (step.startedAt ?? now) + 1000;
    const finished = step.speed
      ? fixtures.speedResult(model.kind, model.paramsB > 1.2 ? 1 : 1.6)
      : fixtures.qualityResult(step.taskId, task.metric, step.modelId, step.correct / step.total, step.total, durationMs);
    Object.assign(taskResult, finished, { status: 'done' as const });
    log(
      run,
      step.speed
        ? `${task.name}: done`
        : `${task.name}: ${((step.correct / step.total) * 100).toFixed(1)}% (${step.correct}/${step.total})`,
    );
    sim.index += 1;
    const nextStep = sim.steps[sim.index];
    if (!nextStep || nextStep.modelId !== step.modelId) result.status = 'done';
    emit({ type: 'runResult', runId: run.id, result: structuredClone(result) });
  }

  run.progress = doneUnits(sim) / totalUnits(sim);
  run.currentStep = `${model.name} · ${task.name}${step.speed ? '' : ` ${step.done}/${step.total}`}`;
  emit({ type: 'run', run: summary(run) });
}

function finish(run: RunDetail, sim: RunSim, now: number): void {
  run.status = 'completed';
  run.progress = 1;
  run.currentStep = undefined;
  run.finishedAt = new Date(now).toISOString();
  run.durationMs = now - new Date(run.startedAt ?? run.createdAt).getTime();
  const start = new Date(run.startedAt ?? run.createdAt).getTime();
  run.telemetry = state.telemetry.filter((s) => s.t >= start);
  log(run, `Run completed`);
  state.sims.delete(sim.runId);
  emit({ type: 'run', run: summary(run) });
}

function cancelRun(run: RunDetail): void {
  const now = Date.now();
  run.status = 'canceled';
  run.finishedAt = new Date(now).toISOString();
  run.durationMs = now - new Date(run.startedAt ?? run.createdAt).getTime();
  run.currentStep = undefined;
  for (const result of run.results) {
    for (const task of result.tasks) {
      if (task.status === 'pending' || task.status === 'running') {
        task.status = 'skipped';
        task.skippedReason = 'Run canceled.';
      }
    }
    if (result.status !== 'done') result.status = 'skipped';
  }
  state.sims.delete(run.id);
  log(run, 'Run canceled by the user', 'warn');
  emit({ type: 'run', run: summary(run) });
}

function createRun(body: RunRequest): RunSummary {
  if (!body || !Array.isArray(body.models) || body.models.length === 0) {
    throw new ApiClientError('Choose at least one model.', 400, 'bad_request', 'Select a model in step 1.');
  }
  if (!Array.isArray(body.tasks) || body.tasks.length === 0) {
    throw new ApiClientError('Choose at least one benchmark.', 400, 'bad_request', 'Select a benchmark in step 2.');
  }
  const now = Date.now();
  const id = `run-mock-${runCounter++}-${now.toString(36)}`;
  const run: RunDetail = {
    id,
    name: body.name?.trim() || `Run ${new Date(now).toLocaleString()}`,
    createdAt: new Date(now).toISOString(),
    status: 'queued',
    models: [...body.models],
    tasks: [...body.tasks],
    samples: body.samples,
    seed: body.seed ?? state.settings.seed,
    progress: 0,
    environment: fixtures.makeCompletedRun(now).environment,
    results: [],
    telemetry: [],
    log: [],
  };
  initResults(run);
  state.runs.set(id, run);
  startSim(run);
  emit({ type: 'run', run: summary(run) });
  return summary(run);
}

/* ------------------------------------------------------------ leaderboard */

function leaderboard(): LeaderboardEntry[] {
  const entries = new Map<string, LeaderboardEntry>();
  const completed = [...state.runs.values()]
    .filter((r) => r.status === 'completed')
    .sort((a, b) => a.createdAt.localeCompare(b.createdAt));
  for (const run of completed) {
    for (const result of run.results) {
      const model = modelById(result.modelId);
      const entry =
        entries.get(result.modelId) ??
        ({
          modelId: result.modelId,
          modelName: result.modelName,
          kind: result.kind,
          paramsB: model?.paramsB ?? 0,
          quant: result.quant,
          scores: {},
        } satisfies LeaderboardEntry);
      for (const task of result.tasks) {
        if (task.status !== 'done') continue;
        if (task.taskId === 'speed' || task.score === undefined) {
          if (Object.keys(task.metrics).length > 0) {
            entry.speed = { ...task.metrics };
            entry.speedRunId = run.id;
          }
          continue;
        }
        entry.scores[task.taskId] = {
          value: task.score,
          ci95: task.ci95,
          n: task.n ?? 0,
          runId: run.id,
          at: run.finishedAt ?? run.createdAt,
        };
      }
      entries.set(result.modelId, entry);
    }
  }
  return [...entries.values()];
}

/* -------------------------------------------------------------- downloads */

function startDownload(modelId: string, quant?: string): void {
  const model = modelById(modelId);
  if (!model) throw new ApiClientError('Model not found', 404, 'not_found');
  if (model.source === 'file') {
    throw new ApiClientError(`${model.name} came from a file on this computer: there is nothing to download.`, 400, 'bad_request');
  }
  const file = model.files.find((f) => f.quant === quant) ?? model.files.find((f) => f.isDefault) ?? model.files[0];
  if (!file || file.downloaded || state.downloads.has(modelId)) return;
  const total = file.sizeBytes ?? 1e9;
  const perTick = total / 22;
  let received = 0;
  const timer = setInterval(() => {
    received = Math.min(total, received + perTick * (0.85 + Math.random() * 0.3));
    const done = received >= total;
    const download: DownloadState = {
      file: file.file,
      receivedBytes: received,
      totalBytes: total,
      bytesPerSec: perTick * 2,
      state: done ? 'done' : 'running',
    };
    model.download = done ? undefined : download;
    if (done) {
      clearInterval(timer);
      state.downloads.delete(modelId);
      file.downloaded = true;
      model.downloaded = model.files.some((f) => f.isDefault && f.downloaded);
      model.sizeOnDiskBytes = model.files.filter((f) => f.downloaded).reduce((s, f) => s + (f.sizeBytes ?? 0), 0);
    }
    emit({ type: 'download', modelId, download });
  }, 500);
  state.downloads.set(modelId, timer);
  model.download = { file: file.file, receivedBytes: 0, totalBytes: total, state: 'running' };
  emit({ type: 'download', modelId, download: model.download });
}

function cancelDownload(modelId: string): void {
  const timer = state.downloads.get(modelId);
  const model = modelById(modelId);
  if (timer) clearInterval(timer);
  state.downloads.delete(modelId);
  if (model?.download) {
    const download: DownloadState = { ...model.download, state: 'canceled' };
    model.download = undefined;
    emit({ type: 'download', modelId, download });
  }
}

function deleteModel(modelId: string): void {
  const model = modelById(modelId);
  if (!model) throw new ApiClientError('Model not found', 404, 'not_found');
  cancelDownload(modelId);
  for (const file of model.files) file.downloaded = false;
  model.downloaded = false;
  model.sizeOnDiskBytes = 0;
}

/* ---------------------------------------------------------------- catalog */

function slug(text: string): string {
  return text
    .toLowerCase()
    .replace(/[^a-z0-9._-]+/g, '-')
    .replace(/-{2,}/g, '-')
    .replace(/^[-._]+|[-._]+$/g, '')
    .slice(0, 63);
}

function modelByRepo(repo: string): ModelEntry | undefined {
  const wanted = repo.toLowerCase();
  return [...state.models, ...state.catalog.hidden].find((model) => model.hfRepo.toLowerCase() === wanted);
}

function repoFromLink(text: string): string | null {
  const cleaned = text
    .trim()
    .replace(/^https?:\/\/(www\.)?/i, '')
    .replace(/^(hf\.co|huggingface\.co)\//i, '')
    .split(/[?#]/)[0] ?? '';
  const parts = cleaned.split('/').filter(Boolean);
  if (parts.length < 2 || parts[0] === 'datasets' || parts[0] === 'spaces') return null;
  return `${parts[0]}/${parts[1]}`;
}

function draftEntry(repo: string, body?: AddModelRequest): ModelEntry {
  const [owner = 'demo', fileName = 'model'] = repo.split('/');
  const name = body?.name?.trim() || fileName.replace(/[-_]+/g, ' ');
  return {
    id: '',
    name,
    vendor: owner,
    family: name.split(' ')[0] ?? name,
    kind: body?.kind ?? 'llm',
    paramsB: 2,
    releaseDate: '2026-02-02',
    license: 'Apache-2.0',
    languages: ['en'],
    modalities: ['text'],
    description: 'Preview from the demo server: the real app reads the model card on Hugging Face.',
    hfRepo: repo,
    tags: [],
    engine: 'lmstudio',
    adapter: body?.kind === 'decision' ? 'systemone' : 'chat',
    capabilities: body?.kind === 'decision' ? ['classification', 'decision', 'speed'] : ['mcq', 'math', 'classification', 'decision', 'speed'],
    files: [
      { quant: 'Q8_0', file: `${fileName}-Q8_0.gguf`, sizeBytes: 1.1 * GIB, downloaded: false, isDefault: body?.quant !== 'Q4_K_M' },
      { quant: 'Q4_K_M', file: `${fileName}-Q4_K_M.gguf`, sizeBytes: 0.7 * GIB, downloaded: false, isDefault: body?.quant === 'Q4_K_M' },
    ],
    reference: [],
    downloaded: false,
    sizeOnDiskBytes: 0,
    origin: 'user',
    source: 'huggingface',
  };
}

function inspectLink(body?: AddModelRequest): ModelDraft {
  const repo = repoFromLink(String(body?.url ?? ''));
  if (!repo) {
    throw new ApiClientError(
      'Paste a Hugging Face link.',
      422,
      'bad_request',
      'For example: https://huggingface.co/LiquidAI/LFM3-1.7B-GGUF',
    );
  }
  const hidden = state.catalog.hidden.find((model) => model.hfRepo.toLowerCase() === repo.toLowerCase());
  const visible = modelByRepo(repo);
  if (visible ?? hidden) {
    return { warnings: [], suggestions: [], existingId: (visible ?? hidden)?.id, existingHidden: Boolean(hidden) };
  }
  if (!/gguf/i.test(repo)) {
    const [owner = 'demo', name = 'model'] = repo.split('/');
    const base = name.replace(/-GGUF$/i, '');
    return {
      problem: `${repo} has no GGUF file, so LM Studio cannot load it.`,
      suggestions: [`lmstudio-community/${base}-GGUF`, `ggml-org/${base}-GGUF`, `bartowski/${owner}_${base}-GGUF`],
      warnings: [],
      existingHidden: false,
    };
  }
  return {
    entry: draftEntry(repo, body),
    warnings: ['Demo data: the mock server does not call Hugging Face.'],
    suggestions: [],
    existingHidden: false,
  };
}

function addFromLink(body?: AddModelRequest): ModelEntry {
  const draft = inspectLink(body);
  if (draft.problem || !draft.entry) {
    throw new ApiClientError(draft.problem ?? 'Cannot add that model.', 422, 'cannot_add', draft.suggestions[0]);
  }
  if (draft.existingId) throw new ApiClientError(`'${draft.existingId}' is already in the catalog.`, 400, 'bad_request');
  const entry = draft.entry;
  const id = uniqueId(slug(entry.name) || 'model');
  const added: ModelEntry = { ...entry, id, hfRepo: entry.hfRepo, name: entry.name };
  state.models.push(added);
  return added;
}

function uniqueId(base: string): string {
  const taken = new Set([...state.models, ...state.catalog.hidden].map((model) => model.id));
  if (!taken.has(base)) return base;
  let n = 2;
  while (taken.has(`${base}-${n}`)) n += 1;
  return `${base}-${n}`;
}

function pickFile(folder: boolean): FileDraft {
  const name = folder ? 'GLiNER2 Tiny' : 'Tiny Local';
  const entry = demoModel({
    id: '',
    name,
    kind: folder ? 'decision' : 'llm',
    family: name.split(' ')[0],
    paramsB: folder ? 0.49 : 1.08,
    releaseDate: '',
    license: 'Apache-2.0',
    description: 'Read from the file you chose. This is demo data.',
    hfRepo: '',
    engine: folder ? 'gliner2' : 'lmstudio',
    adapter: folder ? 'gliner2' : 'chat',
    origin: 'user',
    source: 'file',
    files: [
      {
        quant: folder ? 'F32' : 'Q8_0',
        file: folder ? 'model.safetensors' : 'Tiny-Local-Q8_0.gguf',
        sizeBytes: folder ? 1.9 * GIB : 1.08 * GIB,
        downloaded: false,
        isDefault: true,
      },
    ],
    downloaded: false,
    sizeOnDiskBytes: 0,
  });
  return {
    canceled: false,
    token: `mock-${Date.now()}`,
    path: folder ? 'C:\\models\\gliner2-tiny' : 'C:\\models\\Tiny-Local-Q8_0.gguf',
    folder,
    sizeBytes: folder ? 1.9 * GIB : 1.08 * GIB,
    entry,
    warnings: [],
  };
}

function importFromFile(body?: ImportFileRequest): ModelEntry {
  if (!body?.token || !body.name) {
    throw new ApiClientError('Choose a file first.', 422, 'bad_request', 'Open the dialog and pick a .gguf file.');
  }
  const folder = body.kind === 'decision';
  const id = uniqueId(slug(body.name) || 'model');
  const entry = demoModel({
    id,
    name: body.name,
    kind: body.kind,
    vendor: body.vendor ?? 'Local',
    paramsB: body.paramsB ?? (folder ? 0.49 : 1.08),
    license: body.license ?? 'Apache-2.0',
    releaseDate: body.releaseDate ?? '',
    description: body.description ?? 'Imported from a file on this computer. This is demo data.',
    languages: body.languages ?? ['en'],
    hfRepo: `local/${id}`,
    engine: folder ? 'gliner2' : 'lmstudio',
    adapter: folder ? 'gliner2' : 'chat',
    origin: 'user',
    source: 'file',
    files: [
      {
        quant: folder ? 'F32' : 'Q8_0',
        file: folder ? 'model.safetensors' : 'model.gguf',
        sizeBytes: folder ? 1.9 * GIB : 1.08 * GIB,
        downloaded: true,
        isDefault: true,
      },
    ],
    downloaded: true,
    sizeOnDiskBytes: folder ? 1.9 * GIB : 1.08 * GIB,
  });
  state.models.push(entry);
  return entry;
}

function removeModel(modelId: string, deleteFiles: boolean): string {
  const index = state.models.findIndex((model) => model.id === modelId);
  const model = state.models[index];
  if (!model) throw new ApiClientError('Model not found', 404, 'not_found');
  if ((model.origin ?? 'builtin') === 'builtin') {
    state.models.splice(index, 1);
    state.catalog.hidden.push(model);
    return `${model.name} is hidden from the catalog.`;
  }
  state.models.splice(index, 1);
  if (deleteFiles) {
    for (const file of model.files) file.downloaded = false;
    model.downloaded = false;
    model.sizeOnDiskBytes = 0;
  }
  return `${model.name} was removed from your catalog.`;
}

function restoreModel(modelId: string): ModelEntry {
  const index = state.catalog.hidden.findIndex((model) => model.id === modelId);
  const model = state.catalog.hidden[index];
  if (!model) throw new ApiClientError('Model not found', 404, 'not_found');
  state.catalog.hidden.splice(index, 1);
  state.models.push(model);
  return model;
}

function catalogInfo(): CatalogInfo {
  return { folder: state.catalog.folder, hidden: state.catalog.hidden, problems: state.catalog.problems };
}

/* ---------------------------------------------------------------- engines */

function startEngine(id: EngineId): void {
  const engine = state.engines.find((e) => e.id === id);
  if (!engine) throw new ApiClientError('Engine not found', 404, 'not_found');
  if (!engine.installed) {
    throw new ApiClientError(`${engine.name} is not installed`, 409, 'engine_missing', 'Install it first, then try again.');
  }
  if (engine.running || engine.busy) return;
  engine.busy = true;
  const steps: Array<[number, string]> = [
    [0.25, id === 'lmstudio' ? 'Starting the LM Studio server…' : 'Starting the PyTorch worker…'],
    [0.6, id === 'lmstudio' ? 'Waiting for http://127.0.0.1:1234…' : 'Initialising CUDA on the RTX 4070…'],
    [1, 'Ready'],
  ];
  steps.forEach(([progress, message], i) => {
    setTimeout(() => {
      const done = progress >= 1;
      if (done) {
        engine.busy = false;
        engine.running = true;
        if (id === 'lmstudio') engine.url = 'http://127.0.0.1:1234';
      }
      emit({ type: 'engine', engineId: id, state: done ? 'done' : 'running', message, progress });
    }, 700 * (i + 1));
  });
}

/* ---------------------------------------------------------------- settings */

function updateSettings(update: SettingsUpdate): Settings {
  const { hfToken, lmstudio, gliner2, ...rest } = update;
  state.settings = {
    ...state.settings,
    ...rest,
    lmstudio: { ...state.settings.lmstudio, ...lmstudio },
    gliner2: { ...state.settings.gliner2, ...gliner2 },
  };
  if (hfToken !== undefined) state.settings.hfTokenSet = hfToken.trim().length > 0;
  return state.settings;
}

/* ----------------------------------------------------------------- router */

const ok: Ack = { ok: true };

function delay(): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, 120 + Math.random() * 220));
}

function notFound(what: string): never {
  throw new ApiClientError(`${what} not found`, 404, 'not_found');
}

export async function mockRequest<T>(method: HttpMethod, path: string, body?: unknown): Promise<T> {
  ensureTicking();
  await delay();
  const url = new URL(path, 'http://mock.local');
  const [root, id, action] = url.pathname.split('/').filter(Boolean).map(decodeURIComponent);
  const respond = (value: unknown) => structuredClone(value) as T;

  switch (root) {
    case 'health':
      return respond({ ok: true, version: fixtures.MOCK_VERSION });
    case 'system':
      return respond(state.system);
    case 'telemetry':
      return respond(state.telemetry);
    case 'engines':
      if (method === 'GET' && !id) return respond(state.engines);
      if (method === 'POST' && id && action === 'start') {
        startEngine(id as EngineId);
        return respond(ok);
      }
      break;
    case 'models':
      if (method === 'GET' && !id) return respond(state.models);
      if (!id && method === 'POST') return respond(addFromLink(body as AddModelRequest));
      if (id === 'inspect' && method === 'POST') return respond(inspectLink(body as AddModelRequest));
      if (id === 'pick-file' && method === 'POST') {
        return respond(pickFile(Boolean((body as { folder?: boolean } | undefined)?.folder)));
      }
      if (id === 'import' && method === 'POST') return respond(importFromFile(body as ImportFileRequest));
      if (id && method === 'POST' && action === 'remove') {
        const deleteFiles = Boolean((body as { deleteFiles?: boolean } | undefined)?.deleteFiles);
        return respond({ ok: true, message: removeModel(id, deleteFiles) } satisfies Ack);
      }
      if (id && method === 'POST' && action === 'restore') return respond(restoreModel(id));
      if (id && method === 'POST' && action === 'download') {
        startDownload(id, (body as { quant?: string } | undefined)?.quant);
        return respond(ok);
      }
      if (id && method === 'POST' && action === 'cancel-download') {
        cancelDownload(id);
        return respond(ok);
      }
      if (id && method === 'DELETE') {
        deleteModel(id);
        return respond(ok);
      }
      break;
    case 'catalog':
      if (method === 'GET' && !id) return respond(catalogInfo());
      break;
    case 'tasks':
      return respond(state.tasks);
    case 'runs': {
      if (!id && method === 'GET') {
        const list = [...state.runs.values()].sort((a, b) => b.createdAt.localeCompare(a.createdAt)).map(summary);
        return respond(list);
      }
      if (!id && method === 'POST') return respond(createRun(body as RunRequest));
      const run = id ? state.runs.get(id) : undefined;
      if (!run) notFound('Run');
      if (method === 'GET' && !action) {
        if (run.status !== 'running' && run.status !== 'queued') return respond(run);
        const start = new Date(run.startedAt ?? run.createdAt).getTime();
        return respond({ ...run, telemetry: state.telemetry.filter((s) => s.t >= start) });
      }
      if (method === 'POST' && action === 'cancel') {
        if (run.status === 'running' || run.status === 'queued') cancelRun(run);
        return respond(ok);
      }
      if (method === 'DELETE') {
        state.runs.delete(run.id);
        state.sims.delete(run.id);
        return respond(ok);
      }
      break;
    }
    case 'leaderboard':
      return respond(leaderboard());
    case 'settings':
      if (method === 'GET') return respond(state.settings);
      if (method === 'PUT') return respond(updateSettings((body ?? {}) as SettingsUpdate));
      break;
    default:
      break;
  }
  throw new ApiClientError(`No mock route for ${method} ${path}`, 404, 'not_found');
}

/* ------------------------------------------------------------------ export */

export function mockExport(runId: string, format: ExportFormat): { filename: string; content: string; mime: string } {
  const run = state.runs.get(runId);
  if (!run) throw new ApiClientError('Run not found', 404, 'not_found');
  const base = `bancada-${run.id}`;
  if (format === 'json') {
    return { filename: `${base}.json`, content: JSON.stringify(run, null, 2), mime: 'application/json' };
  }
  const rows = run.results.flatMap((r) =>
    r.tasks
      .filter((t) => t.score !== undefined)
      .map((t) => [r.modelName, t.taskId, t.metric, t.score ?? '', t.ci95?.[0] ?? '', t.ci95?.[1] ?? '', t.n ?? '']),
  );
  if (format === 'csv') {
    const header = 'model,task,metric,score,ci_low,ci_high,n';
    const content = [header, ...rows.map((row) => row.map((v) => `"${String(v).replace(/"/g, '""')}"`).join(','))].join('\n');
    return { filename: `${base}.csv`, content, mime: 'text/csv' };
  }
  const lines = [
    `# ${run.name}`,
    '',
    '| Model | Task | Metric | Score | n |',
    '|---|---|---|---:|---:|',
    ...rows.map(([model, task, metric, score, , , n]) => `| ${model} | ${task} | ${metric} | ${typeof score === 'number' ? (score * 100).toFixed(1) + '%' : ''} | ${n} |`),
  ];
  return { filename: `${base}.md`, content: lines.join('\n'), mime: 'text/markdown' };
}
