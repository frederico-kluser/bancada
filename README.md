<div align="center">

# Bancada

**A local benchmark lab for tiny LLMs and decision models, at full GPU power.**

Start it from the terminal, open the web app, pick 2026 models of up to 2B parameters, and get scores
with confidence intervals next to tokens per second, latency, watts and joules, all measured on your own GPU.

[![CI](https://github.com/frederico-kluser/bancada/actions/workflows/ci.yml/badge.svg)](https://github.com/frederico-kluser/bancada/actions/workflows/ci.yml)
[![CodeQL](https://github.com/frederico-kluser/bancada/actions/workflows/codeql.yml/badge.svg)](https://github.com/frederico-kluser/bancada/actions/workflows/codeql.yml)
[![OpenSSF Scorecard](https://api.securityscorecards.dev/projects/github.com/frederico-kluser/bancada/badge)](https://securityscorecards.dev/viewer/?uri=github.com/frederico-kluser/bancada)
[![License: Apache-2.0](https://img.shields.io/badge/license-Apache--2.0-blue.svg)](LICENSE)
[![Python 3.11–3.13](https://img.shields.io/badge/python-3.11%E2%80%933.13-blue.svg)](pyproject.toml)
[![Conventional Commits](https://img.shields.io/badge/Conventional%20Commits-1.0.0-yellow.svg)](https://www.conventionalcommits.org/)

[Português](README.pt-BR.md) · [Models](docs/models.md) · [Adding models](docs/adding-models.md) · [Benchmarks](docs/benchmarks.md) · [Engines](docs/engines.md)

![Bancada overview: GPU, engines and live telemetry](docs/images/overview.png)

</div>

## Why

Leaderboards rank models on someone else's hardware, with someone else's settings. Bancada answers the
question you actually have: *which small model is best **and** fastest **on this machine**?*

- **Two families side by side.** Tiny LLMs (chat models that generate) and decision models, also called
  System One models (SOM): encoders and single-pass deciders that return labels with probabilities
  instead of text.
- **Your GPU, flat out.** Models load with full GPU offload, flash attention and the KV cache in video
  memory. GLiNER runs in bf16 at the batch size that measured fastest. Bancada drives proven engines and
  does not ship its own inference code: [LM Studio](https://lmstudio.ai) (llama.cpp with CUDA) and
  [GLiNER2](https://github.com/fastino-ai/GLiNER2) on PyTorch with CUDA.
- **Numbers you can trust.** The same seeded items go to every model. Every score has a 95% confidence
  interval. Vendor-published scores sit next to yours, each with its source and how it was measured.
- **Speed is a first-class result.** You get decode and prompt tokens/s, time to first token, concurrent
  throughput, items/s across batch sizes, p50/p95 latency, average power, energy per token or item, and peak VRAM.
- **Everything stays local.** The server listens on `127.0.0.1`, and runs, datasets and settings live in `~/.bancada`.
  Nothing is uploaded.

![Leaderboard with accuracy, speed and efficiency](docs/images/leaderboard.png)

## Quick start

You need:
- an NVIDIA GPU with a recent driver;
- [LM Studio](https://lmstudio.ai) 0.4.30 or newer (Bancada starts its server for you);
- Python 3.12 with [uv](https://docs.astral.sh/uv/);
- Node.js 22 or newer, to build the web app once.

```bash
git clone https://github.com/frederico-kluser/bancada.git
cd bancada
uv sync                                    # Python deps; PyTorch with CUDA on Windows and Linux
cd web && npm ci && npm run build && cd ..   # build the web app
uv run bancada                             # opens http://127.0.0.1:7531
```

In the app, go to **Models** to download a model, **New run** to pick models and benchmarks, and
**Results** for the leaderboard. Every run can be exported as JSON, CSV or Markdown.

### From the terminal

```bash
uv run bancada doctor                      # GPU, driver, engines, disk: what is ready and what is not
uv run bancada models                      # the catalog and what is downloaded
uv run bancada add LiquidAI/LFM2.5-350M-GGUF   # add a model from a Hugging Face link
uv run bancada add ~/Downloads/model.gguf      # …or from a .gguf file you already have
uv run bancada remove my-model             # take it out (built-ins are hidden, not deleted)
uv run bancada pull lfm3-1.7b              # download into LM Studio's models folder
uv run bancada pull gliner2.5-decide       # download a GLiNER model into ~/.bancada/models
uv run bancada run --models lfm3-1.7b,gliner2.5-decide --tasks fast-decisions,banking77,speed --samples 100
uv run bancada runs                        # past runs
```

`bancada --help` lists every option, for example `--port`, `--no-browser` and `--dev`.
[docs/adding-models.md](docs/adding-models.md) covers adding, removing and restoring models, and how to
propose one for the curated catalog.

## What is in the box

**13 models**, all released in 2026 with at most 2B parameters. The details, including why each model was
chosen and which ones were left out, are in [docs/models.md](docs/models.md).

| Model | Params | Kind | Engine |
|---|---:|---|---|
| [LFM3 1.7B](https://huggingface.co/LiquidAI/LFM3-1.7B) | 1.73B | LLM | LM Studio |
| [LFM3-VL 2B](https://huggingface.co/LiquidAI/LFM3-VL-2B) | 1.92B | LLM (vision) | LM Studio |
| [MiniCPM5 1B](https://huggingface.co/openbmb/MiniCPM5-1B) | 1.08B | LLM | LM Studio |
| [MiniCPM-V 4.6](https://huggingface.co/openbmb/MiniCPM-V-4.6) | 1.30B | LLM (vision) | LM Studio |
| [LFM2.5 1.2B Thinking](https://huggingface.co/LiquidAI/LFM2.5-1.2B-Thinking) | 1.17B | LLM (reasoning) | LM Studio |
| [K2-Horizon 0.9B](https://huggingface.co/IFM/K2-Horizon-0.9B) | 1.08B | LLM (reasoning) | LM Studio |
| [LFM2.5 1.2B Instruct](https://huggingface.co/LiquidAI/LFM2.5-1.2B-Instruct) | 1.17B | LLM | LM Studio |
| [Qwen3.5 0.8B](https://huggingface.co/Qwen/Qwen3.5-0.8B) | 0.87B | LLM | LM Studio |
| [GLiNER2.5-Decide](https://huggingface.co/fastino/GLiNER2.5-Decide) | 0.49B | Decision | GLiNER2 · PyTorch |
| [GLiNER2.5-Decide 1B](https://huggingface.co/fastino/GLiNER2.5-Decide-1B) | 1.19B | Decision | GLiNER2 · PyTorch |
| [d1 2B](https://huggingface.co/LiquidAI/d1-2B) | 1.92B | Decision (System One) | LM Studio |
| [GLiNER2.5-multi-Decide](https://huggingface.co/fastino/GLiNER2.5-multi-Decide) | 0.29B | Decision (multilingual) | GLiNER2 · PyTorch |
| [d1-omni 600M](https://huggingface.co/LiquidAI/d1-omni-600M) | 0.59B | Decision (System One) | LM Studio |

**12 benchmarks** (details in [docs/benchmarks.md](docs/benchmarks.md)):
- **Knowledge and reasoning:** MMLU-Pro, MMLU, ARC-Challenge.
- **Math:** GSM8K.
- **Portuguese:** ENEM, OAB, ASSIN2.
- **Decisions and classification:** Fast Decisions, Banking77, AG News, SST-2.
- **Speed & efficiency** on your GPU.

## Measured here

These are smoke tests from the machine Bancada was built on, not full benchmarks. They show the whole
pipeline running on the GPU. The machine is an RTX 4070 Laptop GPU (8 GB) on Windows 11, with LM Studio
0.4.30 (llama.cpp 2.86.0, CUDA 13) and PyTorch 2.11 (CUDA 12.8).

| Model | Quality (small samples, 95% CI) | Speed |
|---|---|---|
| LFM3 1.7B · Q8_0 | ARC-Challenge 75.0% (53–89, n=20) · GSM8K 85.0% (64–95, n=20) · Banking77 75.0% (n=20) · Fast Decisions 55.0% (290 decisions) | 110–115 tok/s decode · ~11k tok/s prompt · 33 ms to first token · 316–333 tok/s with 8 streams · 50–82 W |
| GLiNER2.5-Decide · BF16 | Fast Decisions 68.1% (63–73, 290 decisions, development split) · Banking77 85.0% (n=20) | 87 items/s at batch 4 · p50 28.8 ms · ~1 GB of bf16 weights |

![A run: scores with confidence intervals, then speed and efficiency](docs/images/run-detail.png)

## How it works

```
browser (React) ──HTTP/SSE──▶ Bancada server (FastAPI, 127.0.0.1:7531)
                                 ├─▶ LM Studio server ─ llama.cpp CUDA ─ GGUF LLMs, System One decision models
                                 ├─▶ GLiNER2 on PyTorch CUDA (in process) ─ GLiNER decision models
                                 ├─▶ NVML ─ GPU use, VRAM, power, temperature (2 Hz)
                                 └─▶ Hugging Face Hub ─ models and datasets, downloaded once
```

- **LLMs** answer multiple-choice and classification questions through structured output (a JSON schema
  that only allows the valid options), with reasoning turned off where the model allows it.
  GSM8K is free-form, and the final number is extracted from the answer.
- **GLiNER** models get each decision as a label schema, following Fastino's reference protocol.
  **System One** models get typed `choice` and `noul` questions through LM Studio's `/v1/systemone` endpoint.
- **Speed** runs after a warm-up. Power comes from NVML samples taken during the timed window, so energy per
  token or item is measured rather than estimated.

If LM Studio cannot run a model, for example a decision architecture its bundled runtime lacks,
[docs/engines.md](docs/engines.md) covers the alternatives, Ollama and llama.cpp's own server among them.

## Project

- [CONTRIBUTING.md](CONTRIBUTING.md) covers setup, checks, Conventional Commits, and how to add a model or benchmark.
- [SECURITY.md](SECURITY.md) has the local-only threat model and how to report a vulnerability privately.
- The web app is in [`web/`](web/) (React 19, TypeScript, Vite). It ships in English and Brazilian Portuguese,
  in light and dark themes, and offers a mock mode (`?mock=1`).

## License

The code is under [Apache-2.0](LICENSE). Models and datasets keep their own licenses, listed in the app and in the docs:
- several Liquid AI models use the LFM Open License, which limits commercial use by larger companies;
- AG News is for non-commercial research only.

Check each license before you use a result commercially.
