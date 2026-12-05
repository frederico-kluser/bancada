# Adding and removing models

Bancada ships 13 curated models, but the catalog is yours: you can add any GGUF model that LM Studio
loads, any GLiNER2 checkpoint, and take out whichever models you do not want to see.

There are two ways to add a model — with a **Hugging Face link**, or with a **file already on this
computer** — and both work in the app (Models → **Add model**) and in the terminal
(`bancada add …`). Both write one small TOML file into your catalog folder, and both leave the
decision of downloading the weights to you.

- [A. With a Hugging Face link](#a-with-a-hugging-face-link)
- [B. With the model's information and a file](#b-with-the-models-information-and-a-file)
- [C. Editing the catalog by hand](#c-editing-the-catalog-by-hand)
- [D. Removing and restoring](#d-removing-and-restoring)
- [E. Where everything lives](#e-where-everything-lives)
- [F. Proposing a model for the built-in catalog](#f-proposing-a-model-for-the-built-in-catalog)

## A. With a Hugging Face link

### In the app

1. **Models** → **Add model** → tab **Hugging Face link**.
2. Paste the link and press **Look it up** (or Enter).
3. Check the preview, adjust the name or the default file if you want, and press **Add to my catalog**.
   Tick **Download it now** to start the download right away.

### In the terminal

```bash
uv run bancada add https://huggingface.co/LiquidAI/LFM2.5-350M-GGUF
uv run bancada add LiquidAI/LFM2.5-350M-GGUF --quant Q4_K_M --download
```

### Which links work

| You paste | Bancada uses |
|---|---|
| `https://huggingface.co/LiquidAI/LFM3-1.7B-GGUF` | that repository |
| `huggingface.co/LiquidAI/LFM3-1.7B-GGUF` | the same thing |
| `hf.co/LiquidAI/LFM3-1.7B-GGUF` | the same thing |
| `LiquidAI/LFM3-1.7B-GGUF` | the same thing |
| `https://huggingface.co/…/blob/main/LFM3-1.7B-Q8_0.gguf` | the repository, with that file as the default |
| `https://huggingface.co/…/resolve/main/sub/model-Q4_K_M.gguf` | the same thing |

Links to `datasets/` and `spaces/` are refused with an explanation: Bancada benchmarks models.

### What Bancada reads from the Hub

One API call to `https://huggingface.co/api/models/{owner}/{name}` plus one to its file tree:

- **Name**, from the repository name without `-GGUF` (`LFM3-1.7B-GGUF` → `LFM3 1.7B`).
- **Vendor**, from the organization of the base model.
- **Parameters**, from `gguf.total`; a GLiNER2 checkpoint uses `safetensors.total`. If the Hub does not
  report them, Bancada estimates them from the file size and says so in the warnings.
- **Release date**, the `createdAt` of the **base model** when the repository is a GGUF re-upload, and of
  the repository itself otherwise.
- **License**, from the model card (`lfm1.0` → "LFM Open License v1.0").
- **Languages** and **modalities** (an `mmproj-*` file means image input).
- **Kind and engine**: `gguf.decision_type` (for example `lfm3-d1`) makes it a **decision** model that runs
  through LM Studio's System One API; a `gliner2` model type or tag makes it a **decision** model for the
  in-process GLiNER2 engine; everything else is an **LLM**.
- **Description**, the first paragraph of the model card, with links and badges stripped.

### Choosing the quantization

Every `.gguf` file in the repository is listed with its real size. Bancada marks one as the default:

1. **Q8_0**, then Q6_K, then Q5_K_M, then Q4_K_M — unless the model has more than 4B parameters, in
   which case Q4_K_M comes first.
2. If the link pointed at a file (`/blob/main/…`), that file wins.

Vision projectors (`mmproj-*`) and split files (`…-00001-of-00002.gguf`) are ignored. When two files
would get the same label (`QAD-Q4_0` and `Q4_0`), Bancada uses the name without the common prefix, so you
can tell them apart in the list you choose from.

Pick another one in the app with **Default file**, or in the terminal with `--quant Q4_K_M`.

### Gated and private repositories

Hugging Face answers `401` for both "does not exist" and "you may not see it", so Bancada says both:

> That repository does not exist on Hugging Face, or it is private or gated.

For a gated model, open its page, accept the terms, then paste a Hugging Face token in **Settings**
(or set `HF_TOKEN`) and try again. The token is stored on this computer and is never sent to the browser.

### Repositories without GGUF

Some repositories publish only safetensors (`Qwen/Qwen3.5-0.8B`, for instance). LM Studio cannot load
those, so Bancada does not add them. Instead it says why and lists the GGUF repositories of the same
model, best first — the manufacturer's own, then `lmstudio-community`, `ggml-org`, `unsloth` and
`bartowski`. In the app they are buttons: one click switches the link and runs the lookup again.

### Warnings, which never block

The built-in catalog only takes models released in 2026 with at most about 2B parameters. **Your** models
do not have to follow that rule; Bancada just tells you when you step outside it:

- released before 2026;
- more than about 2B parameters;
- a non-commercial license;
- parameters estimated instead of reported.

The model is added either way.

### If it is already there

If the repository — or its base model — is already in the catalog, Bancada says which id it is and stops.
Remove that entry first if you really want to add it again. A **hidden** built-in model can be restored
instead, at the end of the Models page (`bancada restore <id>`).

## B. With the model's information and a file

Use this when the weights are already on this computer and Hugging Face is not involved (a private
fine-tune, a converted model, a folder someone sent you).

### In the app

1. **Models** → **Add model** → tab **File on this computer**.
2. **Choose a .gguf file** or **Choose a GLiNER2 folder**.

   The operating system's own file dialog opens **in front of the browser**. It runs in a separate,
   sandboxed Python process on the server; the browser never sends a path, only the token the server
   hands back for the file it picked. One dialog at a time.

3. Review the pre-filled form and press **Add to my catalog**.

### In the terminal

```bash
uv run bancada add ~/Downloads/LFM2.5-350M-Q8_0.gguf
uv run bancada add ~/models/gliner2-tiny --kind decision --name "My GLiNER2"
```

The terminal needs no dialog: the path is the argument.

### Flags that correct what was read

The same flags work for a link and for a file; they override what Bancada detected.

| Flag | What it sets |
|---|---|
| `--name` | Display name |
| `--kind llm\|decision` | Model kind (and its capabilities) |
| `--quant` | Default file, for a link with several GGUF files |
| `--id` | Model id (default: made from the name) |
| `--vendor` | Who made it |
| `--params` | Parameters, in billions |
| `--license` | License name |
| `--released` | Release date, `YYYY-MM-DD` |
| `--description` | One or two sentences |
| `--languages` | Comma-separated codes, e.g. `en,pt` |
| `--download` | Download it right after adding |

### GGUF or GLiNER2 folder

| | GGUF file | GLiNER2 folder |
|---|---|---|
| What it is | One `.gguf` file | A folder with `config.json` and `model.safetensors` |
| Read from the header | `general.name`, `general.file_type` (the quantization), `general.license`, `general.languages`, and every tensor shape — the parameters are the sum of their elements | The tensor shapes in `safetensors` (8 bytes of header size, then a JSON header) |
| Requires | Nothing else | `config.json` with `model_type: "gliner2"` or `Gliner2ForSchemaExtraction` in `architectures` |
| Runs on | LM Studio | The in-process GLiNER2 engine (PyTorch) |
| Kind | LLM | Decision (you can change it) |

A folder that fails either check is refused with the reason, never half-imported.

### What happens to your file

Nothing is moved or deleted. Bancada **hard-links** the file into its own folder — or copies it when the
filesystem cannot link (another drive, for instance):

| Model | Where the linked copy goes |
|---|---|
| GGUF | `<LM Studio models folder>/local/<id>/<file>.gguf` |
| GLiNER2 folder | `~/.bancada/models/local/<id>/` (file by file, skipping `.cache`) |

Hard links cost no extra disk space. Removing the model from Bancada deletes the link, and the original
stays exactly where it was, unless you tick **Also delete its files** — which also only removes the
linked copy. For a copy (not a link) the same applies: only Bancada's copy is deleted.

The catalog entry uses `hf_repo = "local/<id>"` and `source = "file"`, which is why the card hides the
download button and the Hugging Face link: there is nothing to download.

## C. Editing the catalog by hand

Every model in your catalog is a small TOML file in `~/.bancada/catalog/`. Write one yourself, or edit
the one Bancada wrote — it is re-read as soon as it changes, no restart.

```toml
# ~/.bancada/catalog/my-model.toml
[[models]]
id = "my-model"                     # unique, lowercase: letters, digits, ".", "_" and "-"
name = "My Model 1B"
vendor = "Me"
family = "Mine"
kind = "llm"                        # "llm" or "decision"
params_b = 1.08
release_date = "2026-11-01"         # empty is allowed
license = "Apache-2.0"
languages = ["en", "pt"]
modalities = ["text"]               # ["text", "image"] for vision
description = "One or two sentences shown on the card."
hf_repo = "me/my-model-GGUF"        # where the weights come from
homepage = "https://huggingface.co/me/my-model"
tags = ["reasoning"]
engine = "lmstudio"                 # "lmstudio" or "gliner2"
adapter = "chat"                    # "chat", "systemone" or "gliner2"
capabilities = ["mcq", "math", "classification", "decision", "speed"]
source = "file"                     # omit for a Hugging Face model
why_included = "Optional: why you have it."

[[models.files]]
quant = "Q8_0"
file = "My-Model-1B-Q8_0.gguf"
size_bytes = 1150000000             # optional: lets Bancada tell a partial download
default = true

[[models.files]]
quant = "Q4_K_M"
file = "My-Model-1B-Q4_K_M.gguf"
```

### Published scores

Add the numbers the authors published, so they sit next to your own measurements. `task_id` is optional
and only for a benchmark Bancada actually runs (`mmlu-pro`, `gsm8k`, `fast-decisions`, …).

```toml
[[models.reference]]
benchmark = "MMLU-Pro"
task_id = "mmlu-pro"
value = 48.85
source = "https://huggingface.co/me/my-model"
note = "Model card, thinking mode. Bancada runs with reasoning off."
```

### Hiding a built-in model by hand

`~/.bancada/catalog/hidden.toml` lists the ids of built-in models you do not want:

```toml
hidden = ["lfm3-1.7b", "d1-omni-600m"]
```

Delete an id to bring the model back.

### When a file is wrong

Bancada never crashes on a bad catalog file: it reports it. A broken file shows up in the app at the top
of the Models page, and `bancada models` prints `Catalog problem: …`. Common causes: invalid TOML, an id
used twice, an id that belongs to a built-in model, a missing `[[models.files]]`, or an `hf_repo` without
a `/`.

## D. Removing and restoring

### Built-in models are hidden, never deleted

The curated catalog lives inside the installed package, so "removing" one of those models writes its id
to `hidden.toml`. Nothing is lost: **Restore** at the end of the Models page (or `bancada restore <id>`)
brings it back.

### Your models are deleted from the catalog

Removing a model you added deletes the TOML file Bancada wrote for it. Its files stay on disk unless you
ask for them to go too.

### In the app

The **⋯** menu on a model card → **Remove from the catalog** → confirm. The confirmation offers
**Also delete its files (size)** when the model is on disk.

### In the terminal

```bash
uv run bancada remove lfm3-1.7b             # built-in: hidden
uv run bancada remove my-model              # yours: the catalog file goes
uv run bancada remove my-model --delete-files  # …and the weights too
uv run bancada restore lfm3-1.7b            # bring a built-in back
```

Bancada refuses to remove a model that is downloading or that is part of a running benchmark, and says
why. Cancel that first.

> The **Delete** button on a card (the bin icon) is a different action: it deletes the downloaded files
> to free disk space and keeps the model in the catalog, so you can download it again later.

## E. Where everything lives

| What | Where |
|---|---|
| Your models and `hidden.toml` | `~/.bancada/catalog/` |
| GGUF weights | `<LM Studio models folder>/<owner>/<repo>/`, and `…/local/<id>/` for models you added from a file |
| GLiNER2 weights | `~/.bancada/models/<owner>/<repo>/`, and `~/.bancada/models/local/<id>/` for folders you imported |
| Datasets | `~/.bancada/datasets/` |
| Runs and the leaderboard | `~/.bancada/runs/` |
| Logs | `~/.bancada/logs/bancada.log` |
| Settings (including the Hugging Face token) | `~/.bancada/settings.json` |
| The built-in catalog | `src/bancada/data/models.toml` in the source tree |

Set `BANCADA_HOME` to move all of `~/.bancada` somewhere else; set `LMSTUDIO_HOME` to point Bancada at a
non-default LM Studio installation.

## F. Proposing a model for the built-in catalog

The curated list is part of the repository, so adding to it is a pull request that changes
[`src/bancada/data/models.toml`](../src/bancada/data/models.toml) (and the tables in
[docs/models.md](models.md)). The rules:

1. **Released in 2026.** `release_date` is the creation date of the Hugging Face repository (of the base
   model, when the repository is a GGUF conversion).
2. **At most about 2B parameters**, counting everything in the safetensors: embeddings and vision encoders
   included. The Hub badges round, so check `safetensors.total` or `gguf.total`.
3. **Good, with evidence.** LLMs come from the
   [Artificial Analysis tiny open-model leaderboard](https://artificialanalysis.ai/models/open-source/tiny);
   decision models from published Fast Decisions or Decision Index results.
4. **Runnable here.** GGUF files that LM Studio loads, `gliner2` checkpoints for the in-process runtime, or
   a Liquid AI `d1` model through the System One API. Vendor repositories are preferred over re-uploads.
5. **Open license.** Non-commercial licenses are left out.

For each model: every `[[models.files]]` size taken from the file tree API, the published scores in
`[[models.reference]]` with their source URL, and one sentence in `why_included`. Models that were
considered and rejected go into the "Considered and left out" table in `docs/models.md`, with the reason.

You do not need a PR to use a model yourself: section A or B is enough, and it will not be touched by
updates.
