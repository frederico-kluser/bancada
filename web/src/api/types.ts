/**
 * Bancada HTTP API contract (v1).
 *
 * This file is the single source of truth for the shapes exchanged between the
 * Python (FastAPI) backend and the web UI. All JSON is camelCase.
 * Base URL: same origin, prefix `/api`. LLMs and native GGUF "System One" decision
 * models run in LM Studio (local server); GLiNER2 decision models run in-process
 * through the official `gliner2` library.
 *
 *   GET    /api/health                      -> Health
 *   GET    /api/system                      -> SystemInfo
 *   GET    /api/telemetry                   -> TelemetrySample[]   (last ~5 minutes, 1 Hz)
 *   GET    /api/engines                     -> EngineStatus[]
 *   POST   /api/engines/:id/start           -> Ack                 (progress: SSE "engine")
 *   GET    /api/models                      -> ModelEntry[]
 *   POST   /api/models/inspect              -> ModelDraft  body: AddModelRequest
 *   POST   /api/models                      -> ModelEntry   body: AddModelRequest
 *   POST   /api/models/pick-file            -> FileDraft    body: { folder?: boolean }
 *   POST   /api/models/import               -> ModelEntry   body: ImportFileRequest
 *   POST   /api/models/:id/remove           -> Ack          body: { deleteFiles?: boolean }
 *   POST   /api/models/:id/restore          -> ModelEntry
 *   GET    /api/catalog                     -> CatalogInfo
 *   POST   /api/models/:id/download         -> Ack  body: { quant?: string }  (progress: SSE "download")
 *   POST   /api/models/:id/cancel-download  -> Ack
 *   DELETE /api/models/:id                  -> Ack
 *   GET    /api/tasks                       -> TaskInfo[]
 *   GET    /api/runs                        -> RunSummary[]        (newest first)
 *   POST   /api/runs                        -> RunSummary  body: RunRequest
 *   GET    /api/runs/:id                    -> RunDetail
 *   POST   /api/runs/:id/cancel             -> Ack
 *   DELETE /api/runs/:id                    -> Ack
 *   GET    /api/runs/:id/export?format=json|csv|md  -> file download
 *   GET    /api/leaderboard                 -> LeaderboardEntry[]
 *   GET    /api/settings                    -> Settings
 *   PUT    /api/settings                    -> Settings  body: SettingsUpdate
 *   GET    /api/events                      -> text/event-stream of ServerEvent (JSON in `data:`)
 *
 * Errors: non-2xx responses carry `ApiError` as JSON.
 * Mutating requests must send `Content-Type: application/json` (CSRF guard).
 */

export type ModelKind = 'llm' | 'decision';

export interface Ack {
  ok: true;
  message?: string;
}

export interface ApiError {
  error: string;
  /** Machine-readable code, e.g. "not_found", "busy", "engine_missing", "bad_request". */
  code: string;
  /** Optional hint telling the user what to do next. */
  hint?: string;
}

export interface Health {
  ok: boolean;
  version: string;
}

/* ------------------------------------------------------------------ system */

export interface SystemInfo {
  app: {
    version: string;
    dataDir: string;
    url: string;
  };
  os: { name: string; version: string; arch: string };
  cpu: { name: string; cores: number; threads: number };
  memory: { totalBytes: number; availableBytes: number };
  gpus: GpuInfo[];
  power: PowerInfo;
  disk: { dataDirFreeBytes: number; dataDirTotalBytes: number };
  /** Human-readable warnings that affect benchmark validity (battery, low VRAM, ...). */
  warnings: Warning[];
}

export interface Warning {
  code: 'on_battery' | 'no_gpu' | 'low_disk' | 'engine_missing' | 'thermal' | 'other';
  message: string;
  hint?: string;
}

export interface GpuInfo {
  index: number;
  name: string;
  vendor: 'nvidia' | 'amd' | 'intel' | 'apple' | 'unknown';
  vramTotalBytes: number;
  vramUsedBytes: number;
  driverVersion?: string;
  /** Highest CUDA version supported by the driver, e.g. "13.5". */
  cudaVersion?: string;
  computeCapability?: string;
  powerLimitW?: number;
}

export interface PowerInfo {
  source: 'ac' | 'battery' | 'unknown';
  batteryPercent?: number;
}

export interface TelemetrySample {
  /** Unix epoch milliseconds. */
  t: number;
  gpuUtil?: number; // 0..100
  memUtil?: number; // 0..100 (memory controller)
  vramUsedBytes?: number;
  vramTotalBytes?: number;
  powerW?: number;
  powerLimitW?: number;
  tempC?: number;
  smClockMHz?: number;
  cpuUtil?: number; // 0..100
  ramUsedBytes?: number;
}

/* ----------------------------------------------------------------- engines */

export type EngineId = 'lmstudio' | 'gliner2';

export interface EngineStatus {
  id: EngineId;
  /** "LM Studio" | "GLiNER2 · PyTorch". */
  name: string;
  /** What this engine runs, e.g. "LLMs + native decision models" / "GLiNER decision models". */
  purpose: string;
  /** The engine is present on this machine. */
  installed: boolean;
  /** The engine is up and reachable (LM Studio server answering / worker loaded). */
  running: boolean;
  /** True while a start is in progress. */
  busy: boolean;
  version?: string;
  /** e.g. "CUDA 12 llama.cpp", "PyTorch 2.11 + CUDA 12.8". */
  backend?: string;
  gpuReady?: boolean;
  /** Server URL when running, e.g. "http://127.0.0.1:1234". */
  url?: string;
  path?: string;
  /** Where to get the engine when it is not installed (e.g. https://lmstudio.ai/download). */
  downloadUrl?: string;
  details?: string;
}

/* ------------------------------------------------------------------ models */

export interface ModelFile {
  /** e.g. "Q8_0", "Q4_K_M", "BF16"; "snapshot" for decision models. */
  quant: string;
  file: string;
  sizeBytes?: number;
  downloaded: boolean;
  isDefault: boolean;
}

export interface ReferenceScore {
  /** Display name of the benchmark as published, e.g. "MMLU-Pro". */
  benchmark: string;
  /** Matching Bancada task id when comparable, e.g. "mmlu-pro". */
  taskId?: string;
  /** Score as published, 0..100. */
  value: number;
  /** URL of the model card / paper / leaderboard where it was published. */
  source: string;
  note?: string;
}

export type ModelAdapter = 'chat' | 'systemone' | 'gliner2';

/** Where a catalog entry comes from: Bancada's curated list, or a model you added. */
export type ModelOrigin = 'builtin' | 'user';
/** Where its weights come from: downloaded from Hugging Face, or imported from a file. */
export type ModelSource = 'huggingface' | 'file';

export interface ModelEntry {
  id: string; // stable slug, e.g. "lfm3-1.7b"
  name: string; // "LFM3 1.7B"
  vendor: string; // "Liquid AI"
  family: string; // "LFM3"
  kind: ModelKind;
  /** Total parameters in billions, e.g. 1.73. */
  paramsB: number;
  /** First public release, ISO date. */
  releaseDate: string;
  license: string;
  languages: string[];
  modalities: string[]; // ["text"], ["text","image"], ...
  description: string;
  /** Source repository on Hugging Face, e.g. "LiquidAI/LFM3-1.7B-GGUF". */
  hfRepo: string;
  homepage?: string;
  tags: string[];
  /** Which engine runs it. */
  engine: EngineId;
  /**
   * Engine-specific adapter: "chat" (LLM via LM Studio), "systemone" (native
   * decision model via LM Studio) or "gliner2" (GLiNER2 library).
   */
  adapter: ModelAdapter;
  /** Deep link that opens the model in LM Studio, e.g. "lmstudio://open_from_hf?model=LiquidAI/LFM3-1.7B-GGUF". */
  deepLink?: string;
  /** Task kinds this model can run (see TaskInfo.kind). */
  capabilities: TaskKind[];
  files: ModelFile[];
  reference: ReferenceScore[];
  /** True when the default file (or snapshot) is present locally. */
  downloaded: boolean;
  sizeOnDiskBytes: number;
  /** Present while a download is running. */
  download?: DownloadState;
  /** Why the model is in the catalog (selection rationale). */
  whyIncluded?: string;
  /** Absent means "builtin": the server always sends it. */
  origin?: ModelOrigin;
  /** Absent means "huggingface": the server always sends it. */
  source?: ModelSource;
}

/** What Bancada would add for a Hugging Face link (or why it cannot). */
export interface ModelDraft {
  entry?: ModelEntry;
  /** Things the user should know before adding; they never block it. */
  warnings: string[];
  /** Set when the link cannot be added as it is (for example, a repository without GGUF). */
  problem?: string;
  /** GGUF repositories of the same weights, best first. */
  suggestions: string[];
  /** The catalog already has this model. */
  existingId?: string;
  existingHidden: boolean;
}

export interface AddModelRequest {
  url: string;
  kind?: ModelKind;
  name?: string;
  quant?: string;
}

/** A file or folder picked in the native dialog, with what Bancada read from it. */
export interface FileDraft {
  canceled: boolean;
  /** Opaque: the server keeps the path, the browser only gets this token. */
  token?: string;
  path?: string;
  folder: boolean;
  sizeBytes: number;
  entry?: ModelEntry;
  warnings: string[];
}

export interface ImportFileRequest {
  token: string;
  name: string;
  kind: ModelKind;
  vendor?: string;
  paramsB?: number;
  license?: string;
  releaseDate?: string;
  description?: string;
  languages?: string[];
}

/** The user's catalog folder and what Bancada found in it. */
export interface CatalogInfo {
  folder: string;
  hidden: ModelEntry[];
  problems: string[];
}

export interface DownloadState {
  file: string;
  receivedBytes: number;
  totalBytes: number;
  bytesPerSec?: number;
  state: 'running' | 'done' | 'error' | 'canceled';
  error?: string;
}

/* ------------------------------------------------------------------- tasks */

export type TaskKind =
  | 'mcq' // multiple choice, letter answer
  | 'math' // free-form generation, numeric answer
  | 'classification' // pick one label from a list
  | 'decision' // multi-head schema decisions (fast-decisions)
  | 'ner' // entity extraction
  | 'speed'; // throughput / latency / energy

export type TaskCategory =
  | 'knowledge'
  | 'reasoning'
  | 'math'
  | 'portuguese'
  | 'decision'
  | 'extraction'
  | 'speed';

export interface TaskInfo {
  id: string; // "mmlu-pro"
  name: string; // "MMLU-Pro"
  description: string;
  category: TaskCategory;
  kind: TaskKind;
  appliesTo: ModelKind[];
  /** Primary metric name, e.g. "accuracy", "macro_accuracy", "f1", "tokens_per_sec". */
  metric: string;
  /** BCP-47 language of the items, e.g. "en", "pt". */
  language: string;
  dataset?: {
    id: string; // "TIGER-Lab/MMLU-Pro"
    config?: string;
    split: string;
    url: string;
    license?: string;
    rows?: number;
  };
  /** Default number of sampled items for a run (0 = full split). */
  defaultSamples: number;
  /** Rough seconds per item on a mid-range GPU, for time estimates. */
  secondsPerItem: number;
}

/* -------------------------------------------------------------------- runs */

export type RunStatus = 'queued' | 'running' | 'completed' | 'failed' | 'canceled';

export interface RunRequest {
  models: string[];
  tasks: string[];
  /**
   * Items per task (0 = full split). Same seeded subset for every model.
   * Exception: for `fast-decisions` it caps items per domain (17 domains × up to
   * 100 items; 0 = all 1,700).
   */
  samples: number;
  seed?: number;
  /** Optional per-model quant override: { "lfm3-1.7b": "Q4_K_M" }. */
  quant?: Record<string, string>;
  name?: string;
}

export interface RunSummary {
  id: string;
  name: string;
  createdAt: string; // ISO
  startedAt?: string;
  finishedAt?: string;
  status: RunStatus;
  models: string[];
  tasks: string[];
  samples: number;
  seed: number;
  /** 0..1 over all (model, task) steps. */
  progress: number;
  /** Human-readable current step, e.g. "LFM3 1.7B · MMLU-Pro 120/200". */
  currentStep?: string;
  durationMs?: number;
  error?: string;
}

export interface LogLine {
  t: number; // epoch ms
  level: 'debug' | 'info' | 'warn' | 'error';
  message: string;
}

export interface RunEnvironment {
  appVersion: string;
  os: string;
  cpu: string;
  ramBytes: number;
  gpu?: string;
  vramBytes?: number;
  driver?: string;
  cuda?: string;
  powerSource: string;
  /** Engine/library versions, e.g. { "LM Studio": "0.4.30", "torch": "2.11.0+cu128", "gliner2": "2.2.0" }. */
  engines: Record<string, string>;
}

export interface SampleRecord {
  id: string;
  /** Prompt/input shown to the model (may be truncated to ~2k chars). */
  input: string;
  expected: string;
  predicted: string;
  correct: boolean;
  latencyMs?: number;
  /** Optional grouping key (subject, domain, head). */
  group?: string;
}

export interface Breakdown {
  key: string;
  label: string;
  score: number; // 0..1
  n: number;
}

export interface TaskResult {
  taskId: string;
  status: 'pending' | 'running' | 'done' | 'failed' | 'skipped';
  metric: string;
  /** Primary score. Quality tasks: 0..1. Speed task: undefined (see metrics). */
  score?: number;
  /** 95% confidence interval for `score` (Wilson for accuracies). */
  ci95?: [number, number];
  n?: number;
  correct?: number;
  durationMs?: number;
  /** Throughput observed while running this task. */
  itemsPerSec?: number;
  /**
   * Extra metrics. Speed task keys (LLM): tg_tps, pp_tps, ttft_ms, e2e_ms,
   * concurrent_tps, load_s, energy_j_per_token, avg_power_w, gpu_util_avg, vram_peak_bytes.
   * Speed task keys (decision): items_per_sec (headline: the best of the sweep, measured
   * again for 4 s with power), best_batch_size (GLiNER2) or best_concurrency (System One),
   * items_per_sec_b{1,4,8,16,32} (batch size, or requests at once for System One),
   * latency_p50_ms, latency_p95_ms, energy_j_per_item, avg_power_w, gpu_util_avg, vram_peak_bytes.
   */
  metrics: Record<string, number>;
  breakdown?: Breakdown[];
  samples?: SampleRecord[];
  error?: string;
  skippedReason?: string;
}

export interface ModelRunResult {
  modelId: string;
  modelName: string;
  kind: ModelKind;
  quant?: string;
  engine: {
    id: EngineId;
    version?: string;
    backend?: string;
    /** Effective engine configuration for this run (context length, parallel slots, batch size, dtype...). */
    config?: Record<string, string | number | boolean>;
  };
  status: 'pending' | 'loading' | 'running' | 'done' | 'failed' | 'skipped';
  load?: {
    ms: number;
    /** e.g. "29/29 layers on GPU" or "cuda:0 fp16". */
    placement?: string;
    vramBytes?: number;
  };
  tasks: TaskResult[];
  error?: string;
}

export interface RunDetail extends RunSummary {
  environment: RunEnvironment;
  results: ModelRunResult[];
  /** GPU telemetry recorded during the run (downsampled to <= 600 points). */
  telemetry: TelemetrySample[];
  log: LogLine[];
}

/* ------------------------------------------------------------- leaderboard */

export interface LeaderboardScore {
  value: number; // 0..1
  ci95?: [number, number];
  n: number;
  runId: string;
  at: string; // ISO
}

export interface LeaderboardEntry {
  modelId: string;
  modelName: string;
  kind: ModelKind;
  paramsB: number;
  quant?: string;
  /** Latest completed score per task id. */
  scores: Record<string, LeaderboardScore>;
  /** Latest speed metrics (same keys as TaskResult.metrics of the speed task). */
  speed?: Record<string, number>;
  speedRunId?: string;
}

/* ---------------------------------------------------------------- settings */

export interface Settings {
  /** True when a Hugging Face token is stored (the token itself is never returned). */
  hfTokenSet: boolean;
  defaultSamples: number;
  seed: number;
  /**
   * Models are loaded with `lms load --gpu max --parallel <concurrency>`; LM Studio's
   * defaults already enable flash attention and keep the KV cache on the GPU.
   */
  lmstudio: {
    /** LM Studio local server, e.g. "http://127.0.0.1:1234". */
    baseUrl: string;
    /** Context length used when Bancada loads a model. */
    contextLength: number;
    /** Parallel request slots used during evaluations and the speed test. */
    concurrency: number;
  };
  gliner2: {
    batchSize: number;
    dtype: 'auto' | 'fp16' | 'bf16' | 'fp32';
  };
  language: 'auto' | 'en' | 'pt-BR';
}

export type SettingsUpdate = Partial<Omit<Settings, 'hfTokenSet'>> & {
  /** Set to a token to store it, "" to clear it, omit to keep. */
  hfToken?: string;
};

/* ------------------------------------------------------------------ events */

export type ServerEvent =
  | { type: 'hello'; version: string }
  | { type: 'telemetry'; sample: TelemetrySample }
  | { type: 'run'; run: RunSummary }
  | { type: 'runLog'; runId: string; line: LogLine }
  | {
      type: 'runProgress';
      runId: string;
      modelId: string;
      taskId: string;
      done: number;
      total: number;
      correct?: number;
      /** Rolling throughput for the current task. */
      itemsPerSec?: number;
      tokensPerSec?: number;
    }
  | { type: 'runResult'; runId: string; result: ModelRunResult }
  | { type: 'download'; modelId: string; download: DownloadState }
  | {
      type: 'engine';
      engineId: EngineId;
      state: 'running' | 'done' | 'error';
      message: string;
      /** 0..1 when known. */
      progress?: number;
    };
