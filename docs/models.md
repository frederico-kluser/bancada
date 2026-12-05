# Models

Bancada ships a curated catalog in [`src/bancada/data/models.toml`](../src/bancada/data/models.toml).

## Rules

1. **Released in 2026.** `release_date` is the creation date of the Hugging Face repository.
2. **At most ~2B parameters**, counting the total in the safetensors: embeddings and vision encoders included.
   Hub badges round, so LFM3 1.7B shows as "2B" there.
3. **Good, with evidence.** LLMs were picked from the
   [Artificial Analysis tiny open-model leaderboard](https://artificialanalysis.ai/models/open-source/tiny),
   ordered by its Progress Index. Decision models were picked from published Fast Decisions and
   Decision Index results.
4. **Runnable here.** GGUF files that LM Studio loads, or GLiNER2 checkpoints for the in-process PyTorch runtime.
   Vendor repositories are preferred. Qwen3.5 0.8B is the exception: its GGUF comes from LM Studio's community channel.

## Catalog

| Model | ID | Params | Released | License | Engine | Default file |
|---|---|---|---|---|---|---|
| [LFM3 1.7B](https://huggingface.co/LiquidAI/LFM3-1.7B) | `lfm3-1.7b` | 1.73B | 2026-10-23 | LFM Open License v1.0 | LM Studio | Q8_0, 1.85 GB |
| [LFM3-VL 2B](https://huggingface.co/LiquidAI/LFM3-VL-2B) | `lfm3-vl-2b` | 1.92B | 2026-10-19 | LFM Open License v1.0 | LM Studio | Q8_0, 1.85 GB |
| [MiniCPM5 1B](https://huggingface.co/openbmb/MiniCPM5-1B) | `minicpm5-1b` | 1.08B | 2026-05-21 | Apache-2.0 | LM Studio | Q8_0, 1.15 GB |
| [MiniCPM-V 4.6](https://huggingface.co/openbmb/MiniCPM-V-4.6) | `minicpm-v-4.6` | 1.3B | 2026-04-13 | Apache-2.0 | LM Studio | Q8_0, 0.81 GB |
| [LFM2.5 1.2B Thinking](https://huggingface.co/LiquidAI/LFM2.5-1.2B-Thinking) | `lfm2.5-1.2b-thinking` | 1.17B | 2026-01-20 | LFM Open License v1.0 | LM Studio | Q8_0, 1.25 GB |
| [K2-Horizon 0.9B](https://huggingface.co/IFM/K2-Horizon-0.9B) | `k2-horizon-0.9b` | 1.08B | 2026-09-01 | Apache-2.0 | LM Studio | Q8_0, 1.15 GB |
| [LFM2.5 1.2B Instruct](https://huggingface.co/LiquidAI/LFM2.5-1.2B-Instruct) | `lfm2.5-1.2b-instruct` | 1.17B | 2026-01-06 | LFM Open License v1.0 | LM Studio | Q8_0, 1.25 GB |
| [Qwen3.5 0.8B](https://huggingface.co/Qwen/Qwen3.5-0.8B) | `qwen3.5-0.8b` | 0.87B | 2026-02-28 | Apache-2.0 | LM Studio | Q8_0, 0.81 GB |
| [GLiNER2.5-Decide](https://huggingface.co/fastino/GLiNER2.5-Decide) | `gliner2.5-decide` | 0.49B | 2026-09-23 | Apache-2.0 | GLiNER2 (PyTorch) | F32, 1.95 GB |
| [GLiNER2.5-Decide 1B](https://huggingface.co/fastino/GLiNER2.5-Decide-1B) | `gliner2.5-decide-1b` | 1.19B | 2026-09-24 | Apache-2.0 | GLiNER2 (PyTorch) | F32, 4.76 GB |
| [d1 2B](https://huggingface.co/LiquidAI/d1-2B) | `d1-2b` | 1.92B | 2026-10-24 | LFM Open License v1.0 | LM Studio · System One | Q8_0, 1.85 GB |
| [GLiNER2.5-multi-Decide](https://huggingface.co/fastino/GLiNER2.5-multi-Decide) | `gliner2.5-multi-decide` | 0.29B | 2026-09-24 | Apache-2.0 | GLiNER2 (PyTorch) | F32, 1.15 GB |
| [d1-omni 600M](https://huggingface.co/LiquidAI/d1-omni-600M) | `d1-omni-600m` | 0.59B | 2026-10-05 | LFM Open License v1.0 | LM Studio · System One | Q8_0, 0.41 GB |

LLMs use **Q8_0** by default: near-lossless, and every model fits comfortably in 8 GB of VRAM.
Smaller and BF16 files are listed too. GLiNER checkpoints are stored in F32 and run in **bf16**
(`dtype = auto`) on GPUs that support it.

## Published scores

These are self-reported by the vendors unless noted otherwise. They are shown next to Bancada's
measurements, but the settings differ (thinking mode, sampling, held-out splits), so treat a gap as a
reason to look closer, not as an error. Bancada sets a `task_id` only where the published benchmark
matches one of its tasks.

| Model | Benchmark | Score | Source | Note |
|---|---|---:|---|---|
| LFM3 1.7B | IFEval | 96.66 | [model card](https://huggingface.co/LiquidAI/LFM3-1.7B) | Model card: vLLM BF16, temperature 0.6 |
| LFM3 1.7B | GPQA Diamond | 63.37 | [model card](https://huggingface.co/LiquidAI/LFM3-1.7B) | Model card: vLLM BF16, temperature 0.6 |
| LFM3 1.7B | BFCL V4 | 71.39 | [model card](https://huggingface.co/LiquidAI/LFM3-1.7B) | Model card: greedy decoding |
| LFM3 1.7B | LiveCodeBench v6 | 73.46 | [model card](https://huggingface.co/LiquidAI/LFM3-1.7B) | Model card: vLLM BF16, temperature 0.6 |
| LFM3 1.7B | AA Progress Index | 229 | [Artificial Analysis](https://artificialanalysis.ai/models/open-source/tiny) | Artificial Analysis, tiny open models (up to 4B) |
| LFM3-VL 2B | AA Progress Index | 173.4 | [Artificial Analysis](https://artificialanalysis.ai/models/open-source/tiny) | Artificial Analysis, tiny open models (up to 4B) |
| MiniCPM5 1B | MMLU-Pro | 48.85 | [model card](https://huggingface.co/openbmb/MiniCPM5-1B) | Model card, thinking mode. Bancada runs with reasoning off. |
| MiniCPM5 1B | GPQA Diamond | 26.26 | [model card](https://huggingface.co/openbmb/MiniCPM5-1B) | Model card, thinking mode |
| MiniCPM5 1B | AA Progress Index | 168.7 | [Artificial Analysis](https://artificialanalysis.ai/models/open-source/tiny) | Artificial Analysis, tiny open models (up to 4B) |
| MiniCPM-V 4.6 | AA Progress Index | 156.9 | [Artificial Analysis](https://artificialanalysis.ai/models/open-source/tiny) | Artificial Analysis, tiny open models (up to 4B) |
| LFM2.5 1.2B Thinking | GSM8K | 85.6 | [model card](https://huggingface.co/LiquidAI/LFM2.5-1.2B-Thinking) | Model card, thinking |
| LFM2.5 1.2B Thinking | MMLU-Pro | 49.65 | [model card](https://huggingface.co/LiquidAI/LFM2.5-1.2B-Thinking) | Model card, thinking |
| LFM2.5 1.2B Thinking | GPQA Diamond | 37.86 | [model card](https://huggingface.co/LiquidAI/LFM2.5-1.2B-Thinking) | Model card, thinking |
| LFM2.5 1.2B Thinking | IFEval | 88.42 | [model card](https://huggingface.co/LiquidAI/LFM2.5-1.2B-Thinking) | Model card, thinking |
| K2-Horizon 0.9B | AIME 2026 | 48.5 | [model card](https://huggingface.co/IFM/K2-Horizon-0.9B) | Model card |
| K2-Horizon 0.9B | GPQA Diamond | 27.3 | [model card](https://huggingface.co/IFM/K2-Horizon-0.9B) | Model card |
| K2-Horizon 0.9B | HumanEval+ | 79.9 | [model card](https://huggingface.co/IFM/K2-Horizon-0.9B) | Model card |
| K2-Horizon 0.9B | LiveCodeBench v6 | 37.4 | [model card](https://huggingface.co/IFM/K2-Horizon-0.9B) | Model card |
| LFM2.5 1.2B Instruct | GSM8K | 64.52 | [model card](https://huggingface.co/LiquidAI/LFM2.5-1.2B-Thinking) | LFM2.5 card comparison table, instruct |
| LFM2.5 1.2B Instruct | MMLU-Pro | 44.35 | [model card](https://huggingface.co/LiquidAI/LFM2.5-1.2B-Instruct) | Model card |
| LFM2.5 1.2B Instruct | GPQA Diamond | 38.89 | [model card](https://huggingface.co/LiquidAI/LFM2.5-1.2B-Instruct) | Model card |
| LFM2.5 1.2B Instruct | IFEval | 86.23 | [model card](https://huggingface.co/LiquidAI/LFM2.5-1.2B-Instruct) | Model card |
| Qwen3.5 0.8B | MMLU-Pro | 42.3 | [model card](https://huggingface.co/Qwen/Qwen3.5-0.8B) | Model card, thinking mode. Bancada runs with reasoning off. |
| Qwen3.5 0.8B | GPQA Diamond | 11.9 | [model card](https://huggingface.co/Qwen/Qwen3.5-0.8B) | Model card, thinking mode |
| Qwen3.5 0.8B | IFEval | 44 | [model card](https://huggingface.co/Qwen/Qwen3.5-0.8B) | Model card, thinking mode |
| GLiNER2.5-Decide | fast-decisions (held-out test) | 60.2 | [model card](https://huggingface.co/fastino/GLiNER2.5-Decide) | Held-out test split, 300 items per domain. Bancada scores the public development split, so expect different numbers. |
| GLiNER2.5-Decide 1B | fast-decisions (held-out test) | 59.6 | [model card](https://huggingface.co/fastino/GLiNER2.5-Decide-1B) | Held-out test split, 300 items per domain. Bancada scores the public development split, so expect different numbers. |
| d1 2B | Fast Decisions | 58.8 | [model card](https://huggingface.co/LiquidAI/d1-2B) | Liquid's model card; the split is not stated. |
| d1 2B | Decision Index public suite v0.3 | 51.1 | [model card](https://huggingface.co/LiquidAI/d1-2B) | Model card |
| d1 2B | DecisionBench (Hanno Labs) v1 | 77.1 | [model card](https://huggingface.co/LiquidAI/d1-2B) | Model card |
| d1 2B | JevBench v1.4.1 | 77.9 | [model card](https://huggingface.co/LiquidAI/d1-2B) | Model card |
| GLiNER2.5-multi-Decide | fast-decisions (held-out test) | 56.7 | [model card](https://huggingface.co/fastino/GLiNER2.5-multi-Decide) | Held-out test split, 300 items per domain. Bancada scores the public development split, so expect different numbers. |
| d1-omni 600M | Decision Index public suite v0.3 | 18.3 | [model card](https://huggingface.co/LiquidAI/d1-2B) | d1-2B model card comparison table |
| d1-omni 600M | DecisionBench (Hanno Labs) v1 | 58.7 | [model card](https://huggingface.co/LiquidAI/d1-2B) | d1-2B model card comparison table |
| d1-omni 600M | JevBench v1.4.1 | 58 | [model card](https://huggingface.co/LiquidAI/d1-2B) | d1-2B model card comparison table |

## Considered and left out

| Candidate | Why it is not in the catalog |
|---|---|
| Qwen3.5 2B | 2.27B parameters, over the limit. |
| Gemma 4 E2B | 2.3B "effective" parameters, but 5.1B in total with per-layer embeddings. |
| MiniCPM5 2B, K2-Horizon 3.7B, Ling 3.0 Tiny | 2.6B, 3.7B and 7.9B (total), over the limit. |
| Gemma 3 270M, Granite 4.0 (Micro, 350M, H 350M, H 1B), Phi-4 Mini, Ministral 3 3B, EXAONE 4.0 1.2B | Released before 2026. Ministral 3 3B is also over the size limit. |
| Tiny Aya Global | 3.35B parameters and a non-commercial license. |
| Laya, Laya Multilingual (ConvAI Innovations) | Apache-2.0 encoders (0.42B and 0.32B). llama.cpp upstream lists a `laya` decision architecture, but LM Studio's bundled runtime (llama.cpp 2.86.0) does not appear to include it, and the published GGUF targets LM-Kit. They are a candidate for an Ollama or `llama-server` adapter. |
| d3-lite, d3-edge (vLLM Semantic Router) | Transformers checkpoints only. llama.cpp upstream lists `vllm-d3`; same situation as Laya. |
| Crivo and Crivo-Prumo (68M, 400M) | CC-BY-NC-4.0, and they need their own `decision-index` runtime. |
| Amber 150M | CC-BY-NC-4.0, a PyTorch-only checkpoint with no published evaluation. |
| tasksource-decider-nano | 149M parameters with a feature-extraction head and no standard decision runtime. |
| turion-jev 0.8B (GGUF) | Published in late November 2026 by a small organization with no evaluations yet. It could be added later. |

Decision models that LM Studio does serve are the LiquidAI d1 family (`lfm2-d1`/`lfm3-d1`). For those,
Bancada checks right after loading that LM Studio answers System One questions, and it stops with a clear
message if it does not.
