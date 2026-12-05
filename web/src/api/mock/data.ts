/**
 * Demo fixtures for mock mode (`?mock=1`). Shapes follow ../types.ts exactly.
 * Scores here are illustrative only — the UI labels mock mode as demo data.
 */
import type {
  Breakdown,
  EngineStatus,
  LogLine,
  ModelEntry,
  ModelRunResult,
  RunDetail,
  SampleRecord,
  Settings,
  SystemInfo,
  TaskInfo,
  TaskResult,
  TelemetrySample,
} from '../types';

export const MOCK_VERSION = '0.1.0-demo';

const GB = 1_000_000_000;
const GIB = 1024 ** 3;

export function wilson(correct: number, n: number): [number, number] {
  if (n <= 0) return [0, 0];
  const z = 1.959964;
  const p = correct / n;
  const denom = 1 + (z * z) / n;
  const center = (p + (z * z) / (2 * n)) / denom;
  const half = (z * Math.sqrt((p * (1 - p)) / n + (z * z) / (4 * n * n))) / denom;
  return [Math.max(0, center - half), Math.min(1, center + half)];
}

export function makeSystem(): SystemInfo {
  return {
    app: { version: MOCK_VERSION, dataDir: 'C:\\Users\\you\\.bancada', url: 'http://127.0.0.1:7531' },
    os: { name: 'Windows 11', version: '25H2', arch: 'x86_64' },
    cpu: { name: 'Intel Core i9-14900HX', cores: 24, threads: 32 },
    memory: { totalBytes: 32 * GIB, availableBytes: 17.6 * GIB },
    gpus: [
      {
        index: 0,
        name: 'NVIDIA GeForce RTX 4070 Laptop GPU',
        vendor: 'nvidia',
        vramTotalBytes: 8188 * 1024 * 1024,
        vramUsedBytes: 690 * 1024 * 1024,
        driverVersion: '621.01',
        cudaVersion: '13.5',
        computeCapability: '8.9',
        powerLimitW: 115,
      },
    ],
    power: { source: 'ac', batteryPercent: 100 },
    disk: { dataDirFreeBytes: 217.7 * GB, dataDirTotalBytes: 951 * GB },
    warnings: [],
  };
}

export function makeEngines(): EngineStatus[] {
  return [
    {
      id: 'lmstudio',
      name: 'LM Studio',
      purpose: 'LLMs + native decision models',
      installed: true,
      running: true,
      busy: false,
      version: '0.4.30',
      backend: 'CUDA 12 llama.cpp',
      gpuReady: true,
      url: 'http://127.0.0.1:1234',
      downloadUrl: 'https://lmstudio.ai/download',
    },
    {
      id: 'gliner2',
      name: 'GLiNER2 · PyTorch',
      purpose: 'GLiNER decision models',
      installed: true,
      running: true,
      busy: false,
      version: '2.2.0',
      backend: 'PyTorch 2.11 + CUDA 12.8',
      gpuReady: true,
    },
  ];
}

export function makeModels(): ModelEntry[] {
  const lmLink = (repo: string) => `lmstudio://open_from_hf?model=${repo}`;
  return [
    {
      id: 'lfm3-1.7b',
      name: 'LFM3 1.7B',
      vendor: 'Liquid AI',
      family: 'LFM3',
      kind: 'llm',
      paramsB: 1.73,
      releaseDate: '2026-10-24',
      license: 'LFM Open License v1.0',
      languages: ['en', 'ar', 'zh', 'fr', 'de', 'it', 'ja', 'ko', 'pt', 'es', 'vi', 'th', 'id', 'hi', 'ru', 'pl'],
      modalities: ['text'],
      description:
        'Hybrid convolution + attention model built for on-device use, with a 262K context and an official QAD Q4_0 build.',
      hfRepo: 'LiquidAI/LFM3-1.7B-GGUF',
      homepage: 'https://www.liquid.ai/blog/lfm3',
      tags: ['hybrid', 'multilingual', 'on-device'],
      engine: 'lmstudio',
      adapter: 'chat',
      deepLink: lmLink('LiquidAI/LFM3-1.7B-GGUF'),
      capabilities: ['mcq', 'math', 'classification', 'decision', 'speed'],
      files: [
        { quant: 'Q8_0', file: 'LFM3-1.7B-Q8_0.gguf', sizeBytes: 1.84 * GB, downloaded: true, isDefault: true },
        { quant: 'Q6_K', file: 'LFM3-1.7B-Q6_K.gguf', sizeBytes: 1.42 * GB, downloaded: false, isDefault: false },
        { quant: 'Q4_K_M', file: 'LFM3-1.7B-Q4_K_M.gguf', sizeBytes: 1.1 * GB, downloaded: false, isDefault: false },
        { quant: 'BF16', file: 'LFM3-1.7B-BF16.gguf', sizeBytes: 3.46 * GB, downloaded: false, isDefault: false },
      ],
      reference: [
        { benchmark: 'MMLU-Pro', taskId: 'mmlu-pro', value: 41.3, source: 'https://huggingface.co/LiquidAI/LFM3-1.7B' },
        { benchmark: 'GSM8K', taskId: 'gsm8k', value: 74.8, source: 'https://huggingface.co/LiquidAI/LFM3-1.7B' },
      ],
      downloaded: true,
      sizeOnDiskBytes: 1.84 * GB,
      whyIncluded: 'Strongest 2026 model under 2B for multilingual instruction following in our shortlist; one of the two test models.',
    },
    {
      id: 'qwen3.5-0.8b',
      name: 'Qwen3.5 0.8B',
      vendor: 'Alibaba Qwen',
      family: 'Qwen3.5',
      kind: 'llm',
      paramsB: 0.85,
      releaseDate: '2026-03-02',
      license: 'Apache-2.0',
      languages: ['en', 'zh', 'pt', 'es', 'fr', 'de', 'ja', 'ko', 'ar', 'ru'],
      modalities: ['text', 'image'],
      description: 'Smallest member of the natively multimodal Qwen3.5 family, with hybrid gated-delta attention.',
      hfRepo: 'unsloth/Qwen3.5-0.8B-GGUF',
      tags: ['multimodal', 'hybrid-attention'],
      engine: 'lmstudio',
      adapter: 'chat',
      deepLink: lmLink('unsloth/Qwen3.5-0.8B-GGUF'),
      capabilities: ['mcq', 'math', 'classification', 'decision', 'speed'],
      files: [
        { quant: 'Q8_0', file: 'Qwen3.5-0.8B-Q8_0.gguf', sizeBytes: 0.87 * GB, downloaded: false, isDefault: true },
        { quant: 'Q4_K_M', file: 'Qwen3.5-0.8B-Q4_K_M.gguf', sizeBytes: 0.53 * GB, downloaded: false, isDefault: false },
      ],
      reference: [{ benchmark: 'MMLU-Pro', taskId: 'mmlu-pro', value: 29.7, source: 'https://huggingface.co/Qwen/Qwen3.5-0.8B' }],
      downloaded: false,
      sizeOnDiskBytes: 0,
      whyIncluded: 'Best sub-1B general model of 2026 in published evaluations; a useful lower bound.',
    },
    {
      id: 'lfm2.5-1.2b-instruct',
      name: 'LFM2.5 1.2B Instruct',
      vendor: 'Liquid AI',
      family: 'LFM2.5',
      kind: 'llm',
      paramsB: 1.17,
      releaseDate: '2026-01-06',
      license: 'LFM Open License v1.0',
      languages: ['en', 'ar', 'zh', 'fr', 'de', 'ja', 'ko', 'es', 'pt'],
      modalities: ['text'],
      description: 'Instruction-tuned edge model trained on 28T tokens with large-scale reinforcement learning.',
      hfRepo: 'LiquidAI/LFM2.5-1.2B-Instruct-GGUF',
      tags: ['edge', 'hybrid'],
      engine: 'lmstudio',
      adapter: 'chat',
      deepLink: lmLink('LiquidAI/LFM2.5-1.2B-Instruct-GGUF'),
      capabilities: ['mcq', 'math', 'classification', 'decision', 'speed'],
      files: [
        { quant: 'Q8_0', file: 'LFM2.5-1.2B-Instruct-Q8_0.gguf', sizeBytes: 1.25 * GB, downloaded: false, isDefault: true },
        { quant: 'Q4_K_M', file: 'LFM2.5-1.2B-Instruct-Q4_K_M.gguf', sizeBytes: 0.73 * GB, downloaded: false, isDefault: false },
      ],
      reference: [],
      downloaded: false,
      sizeOnDiskBytes: 0,
      whyIncluded: 'Previous-generation Liquid model; shows how much LFM3 improved at similar size.',
    },
    {
      id: 'gliner2.5-decide',
      name: 'GLiNER2.5-Decide',
      vendor: 'Fastino',
      family: 'GLiNER2.5',
      kind: 'decision',
      paramsB: 0.486,
      releaseDate: '2026-09-23',
      license: 'Apache-2.0',
      languages: ['en'],
      modalities: ['text'],
      description:
        'Schema-driven classifier for operational decisions: pass any label set at call time and get a decision in one forward pass.',
      hfRepo: 'fastino/GLiNER2.5-Decide',
      homepage: 'https://github.com/fastino-ai/GLiNER2',
      tags: ['decision-model', 'zero-shot', 'deberta-v3'],
      engine: 'gliner2',
      adapter: 'gliner2',
      capabilities: ['classification', 'decision', 'ner', 'speed'],
      files: [{ quant: 'snapshot', file: 'model.safetensors', sizeBytes: 1.95 * GB, downloaded: true, isDefault: true }],
      reference: [
        {
          benchmark: 'Fast Decisions (held-out)',
          taskId: 'fast-decisions',
          value: 60.2,
          source: 'https://huggingface.co/fastino/GLiNER2.5-Decide',
          note: '17 domains × 300 held-out examples; Bancada uses the public dev split.',
        },
      ],
      downloaded: true,
      sizeOnDiskBytes: 1.95 * GB,
      whyIncluded: 'Top score on Fast Decisions among sub-2B decision models; the decision test model.',
    },
    {
      id: 'gliner2.5-multi-decide',
      name: 'GLiNER2.5-multi-Decide',
      vendor: 'Fastino',
      family: 'GLiNER2.5',
      kind: 'decision',
      paramsB: 0.287,
      releaseDate: '2026-09-24',
      license: 'Apache-2.0',
      languages: ['en', 'pt', 'es', 'fr', 'de', 'it'],
      modalities: ['text'],
      description: 'Multilingual sibling of GLiNER2.5-Decide for non-English inputs.',
      hfRepo: 'fastino/GLiNER2.5-multi-Decide',
      tags: ['decision-model', 'multilingual'],
      engine: 'gliner2',
      adapter: 'gliner2',
      capabilities: ['classification', 'decision', 'ner', 'speed'],
      files: [{ quant: 'snapshot', file: 'model.safetensors', sizeBytes: 1.15 * GB, downloaded: false, isDefault: true }],
      reference: [
        { benchmark: 'Fast Decisions (held-out)', taskId: 'fast-decisions', value: 56.7, source: 'https://huggingface.co/fastino/GLiNER2.5-Decide' },
      ],
      downloaded: false,
      sizeOnDiskBytes: 0,
      whyIncluded: 'The multilingual option for Portuguese decisions.',
    },
    {
      id: 'decider-0.8b',
      name: 'Decider 0.8B',
      vendor: 'Mapika',
      family: 'Decider',
      kind: 'decision',
      paramsB: 0.8,
      releaseDate: '2026-09-19',
      license: 'Apache-2.0',
      languages: ['en', 'pt', 'es'],
      modalities: ['text'],
      description: 'Native GGUF decision model served by LM Studio’s System One runtime.',
      hfRepo: 'Mapika/decider-0.8b',
      tags: ['decision-model', 'gguf'],
      engine: 'lmstudio',
      adapter: 'systemone',
      deepLink: lmLink('Mapika/decider-0.8b'),
      capabilities: ['classification', 'decision', 'speed'],
      files: [{ quant: 'Q8_0', file: 'decider-0.8b-Q8_0.gguf', sizeBytes: 0.86 * GB, downloaded: false, isDefault: true }],
      reference: [],
      downloaded: false,
      sizeOnDiskBytes: 0,
      whyIncluded: 'A generative-backbone decision model, to compare with encoder-based GLiNER.',
    },
  ];
}

export function makeTasks(): TaskInfo[] {
  const hf = (id: string) => `https://huggingface.co/datasets/${id}`;
  return [
    {
      id: 'mmlu-pro',
      name: 'MMLU-Pro',
      description: 'Harder, 10-option successor of MMLU across 14 professional subjects.',
      category: 'knowledge',
      kind: 'mcq',
      appliesTo: ['llm'],
      metric: 'accuracy',
      language: 'en',
      dataset: { id: 'TIGER-Lab/MMLU-Pro', split: 'test', url: hf('TIGER-Lab/MMLU-Pro'), license: 'MIT', rows: 12032 },
      defaultSamples: 100,
      secondsPerItem: 0.35,
    },
    {
      id: 'mmlu',
      name: 'MMLU',
      description: 'Classic 4-option knowledge test over 57 subjects.',
      category: 'knowledge',
      kind: 'mcq',
      appliesTo: ['llm'],
      metric: 'accuracy',
      language: 'en',
      dataset: { id: 'cais/mmlu', config: 'all', split: 'test', url: hf('cais/mmlu'), license: 'MIT', rows: 14042 },
      defaultSamples: 100,
      secondsPerItem: 0.25,
    },
    {
      id: 'arc-challenge',
      name: 'ARC-Challenge',
      description: 'Grade-school science questions that need reasoning, not lookup.',
      category: 'reasoning',
      kind: 'mcq',
      appliesTo: ['llm'],
      metric: 'accuracy',
      language: 'en',
      dataset: { id: 'allenai/ai2_arc', config: 'ARC-Challenge', split: 'test', url: hf('allenai/ai2_arc'), license: 'CC-BY-SA-4.0', rows: 1172 },
      defaultSamples: 100,
      secondsPerItem: 0.2,
    },
    {
      id: 'gsm8k',
      name: 'GSM8K',
      description: 'Multi-step grade-school math word problems; the final number must match.',
      category: 'math',
      kind: 'math',
      appliesTo: ['llm'],
      metric: 'exact_match',
      language: 'en',
      dataset: { id: 'openai/gsm8k', config: 'main', split: 'test', url: hf('openai/gsm8k'), license: 'MIT', rows: 1319 },
      defaultSamples: 100,
      secondsPerItem: 1.6,
    },
    {
      id: 'enem',
      name: 'ENEM',
      description: 'Brazilian national high-school exam questions (2009–2023), in Portuguese.',
      category: 'portuguese',
      kind: 'mcq',
      appliesTo: ['llm'],
      metric: 'accuracy',
      language: 'pt',
      dataset: { id: 'eduagarcia/enem_challenge', split: 'train', url: hf('eduagarcia/enem_challenge'), rows: 1432 },
      defaultSamples: 100,
      secondsPerItem: 0.45,
    },
    {
      id: 'oab',
      name: 'OAB Exams',
      description: 'Brazilian Bar Association exam questions, in Portuguese.',
      category: 'portuguese',
      kind: 'mcq',
      appliesTo: ['llm'],
      metric: 'accuracy',
      language: 'pt',
      dataset: { id: 'eduagarcia/oab_exams', split: 'train', url: hf('eduagarcia/oab_exams'), rows: 2210 },
      defaultSamples: 100,
      secondsPerItem: 0.4,
    },
    {
      id: 'fast-decisions',
      name: 'Fast Decisions',
      description: 'Operational decisions across 17 domains: intent, routing, sentiment, handoff, severity.',
      category: 'decision',
      kind: 'decision',
      appliesTo: ['llm', 'decision'],
      metric: 'macro_accuracy',
      language: 'en',
      dataset: { id: 'fastino/fast-decisions', split: 'train', url: hf('fastino/fast-decisions'), license: 'Apache-2.0', rows: 1700 },
      defaultSamples: 100,
      secondsPerItem: 0.3,
    },
    {
      id: 'banking77',
      name: 'Banking77',
      description: 'Fine-grained intent detection with 77 banking intents.',
      category: 'decision',
      kind: 'classification',
      appliesTo: ['llm', 'decision'],
      metric: 'accuracy',
      language: 'en',
      dataset: { id: 'PolyAI/banking77', split: 'test', url: hf('PolyAI/banking77'), license: 'CC-BY-4.0', rows: 3080 },
      defaultSamples: 100,
      secondsPerItem: 0.3,
    },
    {
      id: 'ag-news',
      name: 'AG News',
      description: 'News topic classification: world, sports, business, sci/tech.',
      category: 'decision',
      kind: 'classification',
      appliesTo: ['llm', 'decision'],
      metric: 'accuracy',
      language: 'en',
      dataset: { id: 'fancyzhx/ag_news', split: 'test', url: hf('fancyzhx/ag_news'), rows: 7600 },
      defaultSamples: 100,
      secondsPerItem: 0.15,
    },
    {
      id: 'sst2',
      name: 'SST-2',
      description: 'Binary sentiment of movie-review sentences.',
      category: 'decision',
      kind: 'classification',
      appliesTo: ['llm', 'decision'],
      metric: 'accuracy',
      language: 'en',
      dataset: { id: 'stanfordnlp/sst2', split: 'validation', url: hf('stanfordnlp/sst2'), rows: 872 },
      defaultSamples: 100,
      secondsPerItem: 0.12,
    },
    {
      id: 'assin2-rte',
      name: 'ASSIN 2 · RTE',
      description: 'Portuguese textual entailment: does the premise imply the hypothesis?',
      category: 'portuguese',
      kind: 'classification',
      appliesTo: ['llm', 'decision'],
      metric: 'accuracy',
      language: 'pt',
      dataset: { id: 'nilc-nlp/assin2', split: 'test', url: hf('nilc-nlp/assin2'), rows: 2448 },
      defaultSamples: 100,
      secondsPerItem: 0.15,
    },
    {
      id: 'speed',
      name: 'Speed & efficiency',
      description: 'Throughput, latency, time to first token, peak VRAM and energy per token or item.',
      category: 'speed',
      kind: 'speed',
      appliesTo: ['llm', 'decision'],
      metric: 'tokens_per_sec',
      language: 'en',
      defaultSamples: 1,
      secondsPerItem: 45,
    },
  ];
}

export function makeSettings(): Settings {
  return {
    hfTokenSet: false,
    defaultSamples: 100,
    seed: 42,
    lmstudio: {
      baseUrl: 'http://127.0.0.1:1234',
      contextLength: 8192,
      concurrency: 4,
    },
    gliner2: { batchSize: 32, dtype: 'auto' },
    language: 'auto',
  };
}

/* ------------------------------------------------------------ run fixtures */

const SAMPLE_TEXT: Record<string, Array<{ input: string; expected: string; wrong: string; group?: string }>> = {
  'mmlu-pro': [
    {
      input: 'Which of the following best explains why the sky appears blue during the day?\nA) Reflection from the oceans\nB) Rayleigh scattering of shorter wavelengths\nC) Absorption of red light by ozone\nD) Emission by nitrogen molecules',
      expected: 'B',
      wrong: 'C',
      group: 'physics',
    },
    {
      input: 'A company’s current ratio is 2.5 and its quick ratio is 1.0. Which statement must be true?\nA) Inventory is large relative to current liabilities\nB) The company is insolvent\nC) Cash exceeds receivables\nD) Current liabilities exceed current assets',
      expected: 'A',
      wrong: 'D',
      group: 'business',
    },
    {
      input: 'In a criminal trial, the prosecution must prove guilt…\nA) on the balance of probabilities\nB) by clear and convincing evidence\nC) beyond a reasonable doubt\nD) by a preponderance of evidence',
      expected: 'C',
      wrong: 'B',
      group: 'law',
    },
  ],
  gsm8k: [
    {
      input: 'Janet’s ducks lay 16 eggs per day. She eats three for breakfast and bakes muffins with four. She sells the rest for $2 each. How much does she make every day?',
      expected: '18',
      wrong: '22',
    },
    {
      input: 'A robe takes 2 bolts of blue fiber and half that much white fiber. How many bolts does it take in total?',
      expected: '3',
      wrong: '4',
    },
  ],
  'fast-decisions': [
    {
      input: '[channel] phone\n[utterance] My card was swallowed by the ATM on Main St this morning. Can you block it and send a new one?',
      expected: 'intent: card_lost',
      wrong: 'intent: fraud_alert',
      group: 'banking_intent',
    },
    {
      input: 'This is the third time I have explained the same missing refund. Stop the bot and get me a person.',
      expected: 'handoff: yes',
      wrong: 'handoff: no',
      group: 'agent_handoff',
    },
    {
      input: 'Battery dies before lunch, but the keyboard and the screen are the best I have used on a laptop.',
      expected: 'sentiment: mixed',
      wrong: 'sentiment: negative',
      group: 'review_sentiment',
    },
  ],
  banking77: [
    { input: 'How do I locate my card?', expected: 'card_arrival', wrong: 'lost_or_stolen_card' },
    { input: 'I still have not received my new card, I ordered over a week ago.', expected: 'card_arrival', wrong: 'card_delivery_estimate' },
  ],
  enem: [
    {
      input: 'O efeito estufa é um fenômeno natural. A intensificação desse efeito está associada principalmente…\nA) ao aumento da camada de ozônio\nB) à emissão de gases como CO2 e CH4\nC) à redução da radiação solar\nD) ao resfriamento dos oceanos\nE) à diminuição do vapor d’água',
      expected: 'B',
      wrong: 'A',
    },
  ],
  oab: [
    {
      input: 'Júlio e Lauro constituíram o mesmo advogado. Sobrevindo conflito de interesses, deve o advogado…\nA) optar por um dos mandatos e renunciar ao outro, resguardando o sigilo\nB) manter ambos os mandatos\nC) substabelecer sem reservas\nD) abandonar a causa',
      expected: 'A',
      wrong: 'B',
    },
  ],
  'assin2-rte': [
    {
      input: 'Premissa: O cachorro caramelo está assistindo um cachorro castanho que está nadando.\nHipótese: Um cachorro está olhando outro cachorro na lagoa.',
      expected: 'entailment',
      wrong: 'none',
    },
  ],
};

function seeded(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state * 1664525 + 1013904223) >>> 0;
    return state / 2 ** 32;
  };
}

export function makeSamples(taskId: string, modelId: string, accuracy: number, count = 14): SampleRecord[] {
  const templates = SAMPLE_TEXT[taskId];
  if (!templates || templates.length === 0) return [];
  const rand = seeded(taskId.length * 7919 + modelId.length * 104729);
  return Array.from({ length: count }, (_, i) => {
    const template = templates[i % templates.length]!;
    const correct = rand() < accuracy;
    return {
      id: `${taskId}-${i + 1}`,
      input: template.input,
      expected: template.expected,
      predicted: correct ? template.expected : template.wrong,
      correct,
      latencyMs: 40 + Math.round(rand() * 220),
      group: template.group,
    };
  });
}

const BREAKDOWN_KEYS: Record<string, string[]> = {
  'mmlu-pro': ['math', 'physics', 'chemistry', 'law', 'engineering', 'history', 'psychology', 'business', 'biology', 'computer science'],
  'fast-decisions': [
    'agent_handoff',
    'banking_intent',
    'clinic_request',
    'document_type',
    'email_triage',
    'news_topic',
    'review_sentiment',
    'support_intent',
    'ticket_route',
    'travel_request',
    'hr_request',
    'insurance_claim',
    'it_incident',
    'legal_clause',
    'order_status',
    'retail_return',
    'security_alert',
  ],
  enem: ['2019', '2020', '2021', '2022', '2023'],
};

export function makeBreakdown(taskId: string, score: number, n: number): Breakdown[] | undefined {
  const keysForTask = BREAKDOWN_KEYS[taskId];
  if (!keysForTask) return undefined;
  const rand = seeded(taskId.length * 31 + Math.round(score * 1000));
  const per = Math.max(1, Math.round(n / keysForTask.length));
  return keysForTask.map((key) => ({
    key,
    label: key.replace(/_/g, ' '),
    score: Math.max(0, Math.min(1, score + (rand() - 0.5) * 0.34)),
    n: per,
  }));
}

export function qualityResult(taskId: string, metric: string, modelId: string, score: number, n: number, durationMs: number): TaskResult {
  const correct = Math.round(score * n);
  return {
    taskId,
    status: 'done',
    metric,
    score: correct / n,
    ci95: wilson(correct, n),
    n,
    correct,
    durationMs,
    itemsPerSec: n / (durationMs / 1000),
    metrics: {},
    breakdown: makeBreakdown(taskId, correct / n, n),
    samples: makeSamples(taskId, modelId, correct / n),
  };
}

export function llmSpeed(scale = 1): Record<string, number> {
  return {
    tg_tps: 182.4 * scale,
    pp_tps: 6120 * scale,
    ttft_ms: 38 / scale,
    e2e_ms: 742 / scale,
    concurrent_tps: 1104 * scale,
    load_s: 2.9 / scale,
    energy_j_per_token: 0.41 / scale,
    avg_power_w: 74.6,
    gpu_util_avg: 91,
    vram_peak_bytes: 2.62 * GIB,
  };
}

export function decisionSpeed(scale = 1): Record<string, number> {
  return {
    items_per_sec: 412 * scale,
    best_batch_size: 32,
    items_per_sec_b1: 41.2 * scale,
    items_per_sec_b4: 121 * scale,
    items_per_sec_b8: 188 * scale,
    items_per_sec_b16: 301 * scale,
    items_per_sec_b32: 412 * scale,
    latency_p50_ms: 23.4 / scale,
    latency_p95_ms: 31.2 / scale,
    energy_j_per_item: 0.17 / scale,
    avg_power_w: 70.2,
    gpu_util_avg: 83,
    vram_peak_bytes: 1.94 * GIB,
  };
}

export function speedResult(kind: 'llm' | 'decision', scale = 1): TaskResult {
  return {
    taskId: 'speed',
    status: 'done',
    metric: kind === 'llm' ? 'tokens_per_sec' : 'items_per_sec',
    durationMs: 42_000,
    metrics: kind === 'llm' ? llmSpeed(scale) : decisionSpeed(scale),
  };
}

export function syntheticTelemetry(start: number, end: number, points = 240): TelemetrySample[] {
  const rand = seeded(start % 100000);
  const step = Math.max(1000, Math.round((end - start) / points));
  const out: TelemetrySample[] = [];
  let temp = 62;
  for (let t = start; t <= end; t += step) {
    const busy = rand() > 0.06;
    temp += ((busy ? 74 : 60) - temp) * 0.08;
    out.push({
      t,
      gpuUtil: busy ? 82 + rand() * 16 : 8 + rand() * 10,
      memUtil: busy ? 55 + rand() * 20 : 5,
      vramUsedBytes: (busy ? 2.9 : 0.8) * GIB + rand() * 0.1 * GIB,
      vramTotalBytes: 8188 * 1024 * 1024,
      powerW: busy ? 78 + rand() * 24 : 16 + rand() * 6,
      powerLimitW: 115,
      tempC: temp,
      smClockMHz: busy ? 2100 + rand() * 180 : 420,
      cpuUtil: 10 + rand() * 12,
      ramUsedBytes: 14.2 * GIB,
    });
  }
  return out;
}

function logLines(start: number, lines: string[]): LogLine[] {
  return lines.map((message, i) => ({ t: start + i * 9_000, level: message.startsWith('!') ? 'warn' : 'info', message: message.replace(/^!/, '') }));
}

export function makeCompletedRun(now: number): RunDetail {
  const createdAt = now - 3 * 3600_000;
  const startedAt = createdAt + 2_000;
  const durationMs = 8 * 60_000 + 31_000;
  const finishedAt = startedAt + durationMs;
  const lfm: ModelRunResult = {
    modelId: 'lfm3-1.7b',
    modelName: 'LFM3 1.7B',
    kind: 'llm',
    quant: 'Q8_0',
    engine: {
      id: 'lmstudio',
      version: '0.4.30',
      backend: 'CUDA 12 llama.cpp',
      config: { contextLength: 8192, parallel: 4, gpu: 'max' },
    },
    status: 'done',
    load: { ms: 2900, placement: '100% on GPU', vramBytes: 2.41 * GIB },
    tasks: [
      qualityResult('mmlu-pro', 'accuracy', 'lfm3-1.7b', 0.43, 100, 41_000),
      qualityResult('gsm8k', 'exact_match', 'lfm3-1.7b', 0.71, 100, 118_000),
      qualityResult('fast-decisions', 'macro_accuracy', 'lfm3-1.7b', 0.52, 1700, 212_000),
      qualityResult('banking77', 'accuracy', 'lfm3-1.7b', 0.61, 100, 29_000),
      speedResult('llm'),
    ],
  };
  const gliner: ModelRunResult = {
    modelId: 'gliner2.5-decide',
    modelName: 'GLiNER2.5-Decide',
    kind: 'decision',
    engine: {
      id: 'gliner2',
      version: '2.2.0',
      backend: 'PyTorch 2.11 + CUDA 12.8',
      config: { batchSize: 32, dtype: 'fp16', device: 'cuda:0' },
    },
    status: 'done',
    load: { ms: 4100, placement: 'cuda:0 · fp16', vramBytes: 1.12 * GIB },
    tasks: [
      { taskId: 'mmlu-pro', status: 'skipped', metric: 'accuracy', metrics: {}, skippedReason: 'Decision models can’t answer open multiple-choice exams.' },
      { taskId: 'gsm8k', status: 'skipped', metric: 'exact_match', metrics: {}, skippedReason: 'Needs text generation.' },
      qualityResult('fast-decisions', 'macro_accuracy', 'gliner2.5-decide', 0.58, 1700, 4_300),
      qualityResult('banking77', 'accuracy', 'gliner2.5-decide', 0.64, 100, 2_400),
      speedResult('decision'),
    ],
  };
  return {
    id: 'run-2026-quick',
    name: 'Quick check',
    createdAt: new Date(createdAt).toISOString(),
    startedAt: new Date(startedAt).toISOString(),
    finishedAt: new Date(finishedAt).toISOString(),
    status: 'completed',
    models: ['lfm3-1.7b', 'gliner2.5-decide'],
    tasks: ['mmlu-pro', 'gsm8k', 'fast-decisions', 'banking77', 'speed'],
    samples: 100,
    seed: 42,
    progress: 1,
    durationMs,
    environment: {
      appVersion: MOCK_VERSION,
      os: 'Windows 11 25H2 (x86_64)',
      cpu: 'Intel Core i9-14900HX · 24 cores',
      ramBytes: 32 * GIB,
      gpu: 'NVIDIA GeForce RTX 4070 Laptop GPU',
      vramBytes: 8188 * 1024 * 1024,
      driver: '621.01',
      cuda: '13.5',
      powerSource: 'AC power',
      engines: { 'LM Studio': '0.4.30', torch: '2.11.0+cu128', gliner2: '2.2.0', transformers: '5.26.0' },
    },
    results: [lfm, gliner],
    telemetry: syntheticTelemetry(startedAt, finishedAt),
    log: logLines(startedAt, [
      'Run started · 2 models × 5 benchmarks · 100 questions each (Fast Decisions: 100 per domain) · seed 42',
      'Loading LFM3 1.7B (Q8_0) in LM Studio…',
      'Loaded in 2.9 s · 100% on GPU · 2.4 GB VRAM',
      'MMLU-Pro: 43.0% (95% CI 33.7–52.8%)',
      'GSM8K: 71.0% (95% CI 61.5–79.0%)',
      'Fast Decisions: 52.0% macro accuracy over 1,700 items (17 domains × 100)',
      'Banking77: 61.0%',
      'Speed: 182 tok/s generation · 6,120 tok/s prompt · TTFT 38 ms',
      'Loading GLiNER2.5-Decide on cuda:0 (fp16)…',
      'Fast Decisions: 58.0% macro accuracy over 1,700 items',
      'Banking77: 64.0%',
      'Speed: 412 items/s at batch 32 · p50 23 ms',
      'Run completed in 8 min 31 s',
    ]),
  };
}

export function makeRunningRun(now: number): RunDetail {
  const createdAt = now - 95_000;
  return {
    id: 'run-2026-pt',
    name: 'Portuguese check',
    createdAt: new Date(createdAt).toISOString(),
    startedAt: new Date(createdAt + 1_500).toISOString(),
    status: 'running',
    models: ['lfm3-1.7b', 'qwen3.5-0.8b'],
    tasks: ['enem', 'oab', 'assin2-rte', 'speed'],
    samples: 100,
    seed: 42,
    progress: 0,
    currentStep: 'LFM3 1.7B · ENEM',
    environment: {
      appVersion: MOCK_VERSION,
      os: 'Windows 11 25H2 (x86_64)',
      cpu: 'Intel Core i9-14900HX · 24 cores',
      ramBytes: 32 * GIB,
      gpu: 'NVIDIA GeForce RTX 4070 Laptop GPU',
      vramBytes: 8188 * 1024 * 1024,
      driver: '621.01',
      cuda: '13.5',
      powerSource: 'AC power',
      engines: { 'LM Studio': '0.4.30' },
    },
    results: [],
    telemetry: [],
    log: logLines(createdAt + 1_500, ['Run started · 2 models × 4 benchmarks · 100 questions each · seed 42', 'Loading LFM3 1.7B (Q8_0) in LM Studio…']),
  };
}
