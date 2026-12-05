# Benchmarks

Tasks are declared in [`src/bancada/tasks.py`](../src/bancada/tasks.py). Each split is downloaded from
the Hugging Face Hub on first use: the Parquet export, read with pyarrow, with the dataset viewer API as a
fallback. It is then cached as JSONL in `~/.bancada/datasets`.

| Benchmark | ID | What it measures | Language | Dataset (split, rows) | License | Models |
|---|---|---|---|---|---|---|
| MMLU-Pro | `mmlu-pro` | Harder 10-option successor of MMLU across 14 disciplines (knowledge + reasoning). | en | [TIGER-Lab/MMLU-Pro](https://huggingface.co/datasets/TIGER-Lab/MMLU-Pro) (test, 12,032) | MIT | LLMs |
| MMLU | `mmlu` | 57-subject multiple-choice exam of world knowledge (4 options). | en | [cais/mmlu](https://huggingface.co/datasets/cais/mmlu) (test, 14,042) | MIT | LLMs |
| ARC-Challenge | `arc-challenge` | Grade-school science questions that defeat retrieval and co-occurrence baselines. | en | [allenai/ai2_arc](https://huggingface.co/datasets/allenai/ai2_arc) (test, 1,172) | CC-BY-SA-4.0 | LLMs |
| GSM8K | `gsm8k` | Grade-school math word problems solved step by step; exact numeric answer. | en | [openai/gsm8k](https://huggingface.co/datasets/openai/gsm8k) (test, 1,319) | MIT | LLMs |
| ENEM | `enem` | Brazilian national high-school exam (ENEM 2009-2023), 5-option questions in Portuguese. | pt | [eduagarcia/enem_challenge](https://huggingface.co/datasets/eduagarcia/enem_challenge) (train, 1,432) | MIT | LLMs |
| OAB Exams | `oab` | Brazilian Bar Association exams (2010-2018), 4-option law questions in Portuguese. | pt | [eduagarcia/oab_exams](https://huggingface.co/datasets/eduagarcia/oab_exams) (train, 2,210) | CC-BY-SA-4.0 | LLMs |
| Fast Decisions | `fast-decisions` | Fastino's operational decision suite: 17 domains (intent, routing, triage, sentiment, handoff, severity...), single- and multi-label heads, exact set match per decision, averaged over domains. Uses the public development split (100 per domain); published numbers use a held-out test split. | en | [fastino/fast-decisions](https://huggingface.co/datasets/fastino/fast-decisions) (train, 1,700) | Apache-2.0 | LLMs + decision |
| Banking77 | `banking77` | Fine-grained intent detection: 77 online-banking intents. | en | [PolyAI/banking77](https://huggingface.co/datasets/PolyAI/banking77) (test, 3,080) | CC-BY-4.0 | LLMs + decision |
| AG News | `ag-news` | News topic classification into World, Sports, Business and Sci/Tech. | en | [fancyzhx/ag_news](https://huggingface.co/datasets/fancyzhx/ag_news) (test, 7,600) | Non-commercial research | LLMs + decision |
| SST-2 | `sst2` | Binary sentiment of movie-review sentences (Stanford Sentiment Treebank). | en | [stanfordnlp/sst2](https://huggingface.co/datasets/stanfordnlp/sst2) (validation, 872) | Unknown (research) | LLMs + decision |
| ASSIN2 RTE | `assin2-rte` | Portuguese textual entailment: does the hypothesis follow from the premise? | pt | [nilc-nlp/assin2](https://huggingface.co/datasets/nilc-nlp/assin2) (test, 2,448) | Unknown (research) | LLMs + decision |
| Speed & efficiency | `speed` | Throughput, latency and energy on your GPU. LLMs: decode tok/s, prompt tok/s, time to first token, concurrent throughput. Decision models: items/s across a batch-size sweep (best one reported) and p50/p95 latency. | en | built in | — | LLMs + decision |

## Sampling

`samples = N` takes N items per task with a seeded shuffle (`seed`, default 1234). Every model in a run
answers the **same** items, and the same seed gives the same items on any machine.
`samples = 0` runs the full split. For Fast Decisions, N is per domain, so `samples = 10` means 170 texts
and 290 decisions.

## How each kind of task is asked

| Kind | LLMs (LM Studio) | GLiNER2 | System One (LM Studio) |
|---|---|---|---|
| Multiple choice | Structured output: a JSON schema whose only valid values are the option letters. Reasoning is off when the model allows it. | — | — |
| Math (GSM8K) | Free-form answer that ends with `Answer: <number>`. The last `Answer:` line, `\boxed{}` or final number is compared numerically. The budget is 768 tokens, or 4096 for models that always reason. | — | — |
| Classification | Structured output restricted to the label set. | One head with the label set. | One `choice` question. |
| Decisions (Fast Decisions) | One structured call per decision head. Multi-label heads use an array schema. | Fastino's reference protocol: one call per head, with its `multi_label` flag. | `choice` for single-label heads; one `noul` per label (≥ 0.5 means chosen) for multi-label heads. |

Predictions are compared as exact sets. A multi-label decision counts as correct only when every gold label,
and nothing else, is chosen.

## Scores and uncertainty

- **Accuracy** is reported with a **Wilson 95% interval**.
- **Fast Decisions** reports the **macro average over its 17 domains** of per-decision exact-match accuracy.
  Its interval is stratified: the per-domain variances are combined, with Agresti–Coull adjusted proportions.
  The run also stores micro accuracy (all decisions pooled), item exact match (every head of a text right)
  and a per-domain breakdown.
- Bancada scores the public **development split** of Fast Decisions (100 texts per domain). The published
  numbers (for example GLiNER2.5-Decide's 60.2%) use a **held-out test split** of 300 per domain. The dataset
  card asks that development-split scores not be reported as the benchmark result, so treat them as local
  comparisons only.
- When two intervals overlap, the difference may be noise. Use bigger samples before drawing conclusions.

## Speed and efficiency

LLMs (LM Studio, model loaded with `--gpu max`):

| Metric | How |
|---|---|
| `tg_tps` decode | Three 256-token generations after a warm-up; the model's own tokens/s statistics. |
| `pp_tps` prompt | Three prompts of ~1.5K tokens, each with a unique nonce so the cache cannot help, and `max_tokens = 1`. Prompt tokens divided by time to first token. |
| `ttft_ms`, `e2e_ms` | Median time to first token, and median full-reply time, of the three decode runs (short prompt). |
| `concurrent_tps` | Twice as many simultaneous generations as the loaded parallel slots; total tokens over wall time. |
| `avg_power_w`, `energy_j_per_token` | NVML power samples (2 Hz) during the concurrent run, the GPU's busiest moment; joules = average watts × wall seconds ÷ tokens generated. |
| `vram_peak_bytes`, `gpu_util_avg` | NVML, over the same window. |

Decision models:

| Metric | How |
|---|---|
| `items_per_sec_b{1,4,8,16,32}` | GLiNER2: the same 68 Fast Decisions texts (4 per domain) at batch sizes 1 to 32, at least 1.5 s each. System One: 1, 8 and 32 requests at once. |
| `items_per_sec`, `best_batch_size` | The best batch size, measured again for at least 4 s while power is sampled. |
| `latency_p50_ms`, `latency_p95_ms` | One text at a time, GPU-synchronized. |
| `energy_j_per_item` | Average power ÷ items per second during the sustained window. |

Why a sweep? Inputs in a GLiNER batch are padded to the longest text plus label set. On mixed real-world
texts, bigger batches can be slower. On the RTX 4070 Laptop, GLiNER2.5-Decide reached 87 items/s at batch 4
and dropped to 52 at batch 64. Bancada sorts inputs by size before batching, and evaluation defaults to batch 8.

## Caveats

- Vendor scores are self-reported and use different settings, such as thinking mode or averages over 16 samples.
  Independent measurements are often lower.
- Bancada runs LLMs with reasoning off where possible. This favors speed and comparability, and it lowers
  scores for models that were tuned to think first.
- Dataset licenses vary: AG News is for non-commercial research only, and SST-2 and ASSIN2 have no explicit license.
