# Engines

Bancada does not ship its own inference engine. It drives two proven ones and measures them:

| Engine | Runs | Code |
|---|---|---|
| [LM Studio](https://lmstudio.ai) 0.4.30+ with its llama.cpp CUDA runtime | GGUF LLMs (chat) and GGUF System One decision models | [`engines/lmstudio.py`](../src/bancada/engines/lmstudio.py) |
| [GLiNER2](https://github.com/fastino-ai/GLiNER2) 2.2 on PyTorch with CUDA, in process | GLiNER2 decision models | [`engines/gliner.py`](../src/bancada/engines/gliner.py) |

## LM Studio

- **Install and server.** Bancada finds `lms` (the LM Studio CLI) and starts the local server
  (`http://127.0.0.1:1234`) when it is off. The engine status shows LM Studio's version and the selected
  runtime, for example `llama.cpp 2.86.0 · CUDA 13`, and warns when the runtime is not a CUDA build.
- **Loading at full power.** `lms load <model> --gpu max --context-length 8192 --parallel 4 --identifier bancada-<id>`.
  The REST load endpoint does not accept a GPU offload setting, so Bancada uses the CLI.
  LM Studio's CUDA runtime keeps flash attention on and the KV cache on the GPU; Bancada records both in every result.
  Context length and parallel slots can be changed in Settings.
- **Only Bancada's own models.** Before a load, Bancada unloads its previous `bancada-*` instance. It never
  unloads models you loaded yourself, but it warns that they share the GPU, since they can lower the numbers.
- **Downloads.** GGUF files stream from Hugging Face straight into LM Studio's models folder
  (`<publisher>/<repo>/<file>`), with resume and cancel, so LM Studio indexes them like its own downloads.
- **Requests.**
  - Free-form generation uses the native `POST /api/v1/chat`, which reports tokens/s and time to first token.
  - Choices use `POST /v1/chat/completions` with a strict JSON schema, plus `reasoning_effort: "none"` for models that can turn reasoning off.
  - Decision models use `POST /v1/systemone`, the TypeSafe-compatible System One API.

### System One decision models

LM Studio answers `/v1/systemone` only for **native decision models**: GGUF files whose metadata
advertises the `decisions` output. Every question needs `instructions`:

```json
{
  "model": "bancada-d1-2b",
  "state": "I was charged twice for my card this month",
  "questions": {
    "intent": {"type": "choice", "instructions": "Which intent fits this text?", "criteria": {"billing": null, "card_lost": null}},
    "urgent": {"type": "noul", "instructions": "Does this need a human today?"}
  }
}
```

LM Studio's bundled runtime (llama.cpp 2.86.0) includes the Liquid AI d1 architectures (`lfm2-d1`, `lfm3-d1`).
Upstream llama.cpp documents more: `laya`, `vllm-d3`, `openjev`, `clef`, `pplx-decider`, `h2o-lightning` and
`granite-switch`. LM Studio 0.4.26 (October 2026) added `/v1/systemone` and `/v1/decisions`, and its engine
2.64.0 loads `vllm-d3` (verified with TurinTech's d3-mini card); `laya` entered llama.cpp in v0.6.0 but has no
reported LM Studio load yet. Run `lms runtime update` to pick up a newer engine.
Right after a load, Bancada sends one probe question. If LM Studio cannot serve the model, the run stops with
that message instead of failing on every item.

## When LM Studio cannot run a model: Ollama

LM Studio is the engine Bancada is built around. **If LM Studio cannot run a model, Ollama appears to.**
This is a recorded observation for future work and has not been integrated or measured here.
llama.cpp's own `llama-server` is another route: it documents `/v1/systemone` for every decision architecture
listed above. The engine layer is isolated (`src/bancada/engines/`): a new engine needs `status`, `load`,
`unload` and the request calls that the runner uses. That makes an Ollama or `llama-server` adapter a contained change.

## GLiNER2 on PyTorch

- Checkpoints are stored in F32 and cast to **bf16** on GPUs that support it (`dtype = auto`), or to fp16 or fp32 if you choose.
  On the RTX 4070 Laptop, bf16 was faster than fp16 at every batch size tested.
- Each decision is a label schema (`classification(task, labels, multi_label=…)`), following Fastino's
  reference protocol for Fast Decisions.
- Inputs are **sorted by size** (text plus label set) before batching, so each batch pads less.
- The batch size defaults to **8**. A sweep of GLiNER2.5-Decide on Fast Decisions texts (RTX 4070 Laptop, bf16):

| Batch | 1 | 2 | 4 | 8 | 16 | 32 | 64 |
|---|---:|---:|---:|---:|---:|---:|---:|
| Items/s | 28.6 | 62.1 | **86.5** | 78.4 | 66.8 | 60.9 | 51.7 |
| Peak VRAM | 1.04 GB | 1.10 GB | 1.21 GB | 1.28 GB | 1.57 GB | 2.66 GB | 4.33 GB |

  With short, uniform texts larger batches win, so the speed benchmark sweeps the batch size on every run
  and reports the best one.

## Telemetry

NVML (`nvidia-ml-py`) samples GPU use, VRAM, power, clocks and temperature every 0.5 s, plus CPU and RAM through
psutil. The Overview page streams these samples live over server-sent events. Each speed measurement records the
samples taken inside its own timed window.

## Troubleshooting

| Symptom | Fix |
|---|---|
| "LM Studio is not installed" | Install LM Studio and open it once, so `~/.lmstudio/bin/lms` exists. |
| The runtime is not a CUDA build | In LM Studio, open Settings → Runtime and pick the CUDA llama.cpp runtime, or run `lms runtime update`. |
| A decision model loads but fails the probe | Update the runtime. If it still fails, the architecture is not in LM Studio yet (see above). |
| GLiNER runs on the CPU | `uv sync` installs the CUDA build of PyTorch on Windows and Linux. Check `uv run bancada doctor`. |
| The numbers are lower than expected | Close other GPU apps, plug in the laptop (Bancada warns when on battery), and unload other LM Studio models. |
