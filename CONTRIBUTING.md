# Contributing to Bancada

Thanks for helping. Bancada is small on purpose: a Python orchestrator, a React UI, and
engines we **drive** rather than reimplement (LM Studio for GGUF models, GLiNER2 on PyTorch).

## Set up

You need Python 3.12 with [uv](https://docs.astral.sh/uv/), Node.js 22+, and for real runs an
NVIDIA GPU plus [LM Studio](https://lmstudio.ai) 0.4.30 or newer.

```bash
uv sync                                   # Python deps, locked (PyTorch CUDA wheels on Windows/Linux)
cd web && npm ci && npm run build && cd ..  # the UI the server ships
uv run bancada                            # http://127.0.0.1:7531
```

While working on the UI, run the API and Vite side by side:

```bash
uv run bancada --dev --no-browser         # API on :7531, accepts the Vite origin
cd web && npm run dev                     # UI on :5173, proxies /api to :7531
```

`http://localhost:5173/?mock=1` runs the UI against built-in fixtures, with no server or GPU.

## Checks

Everything below runs in CI and must pass before a merge.

```bash
uv run ruff check src tests && uv run ruff format --check src tests
uv run pytest                             # unit + API tests, no GPU needed
cd web && npm run check                   # eslint, tsc, vitest, production build
```

GPU end-to-end tests need LM Studio, LFM3 1.7B and GLiNER2.5-Decide on disk:

```bash
uv run bancada pull lfm3-1.7b && uv run bancada pull gliner2.5-decide
uv run pytest -m gpu
```

## Workflow

`main` is protected: every change lands through a pull request, squash-merged, with CI green.

1. Branch from `main` with a typed name: `feat/…`, `fix/…`, `docs/…`, `refactor/…`, `perf/…`,
   `test/…`, `build/…`, `ci/…`, `chore/…`, `revert/…` (other names are rejected by the server).
2. Write [Conventional Commits](https://www.conventionalcommits.org/): `feat(runner): sweep batch sizes`.
   The pull request title becomes the squash commit, so it must follow the same format.
3. Keep `main` in sync with `git merge origin/main` (never rebase a shared branch).
4. Open the PR with the template filled in; describe how you tested it, with numbers for anything
   that touches speed or scores.

## Adding a model

Models live in [`src/bancada/data/models.toml`](src/bancada/data/models.toml). The rule is strict:
**released in 2026 and at most ~2B parameters** (total, as counted in the safetensors).

To use a model yourself — any GGUF, any GLiNER2 checkpoint, no rule about size or year — you do not need
to touch this file: see [docs/adding-models.md](docs/adding-models.md) for the app and CLI.
The rest of this section is for the curated list.

- Use the vendor's own repository when it exists; give exact file names and byte sizes
  (`https://huggingface.co/api/models/<repo>/tree/main`).
- `engine = "lmstudio"` + `adapter = "chat"` for GGUF LLMs; `adapter = "systemone"` for GGUF
  decision models that LM Studio serves at `/v1/systemone`; `engine = "gliner2"` for GLiNER2 models.
- Every reference score needs a `source` URL and a `note` on how it was measured. Set `task_id`
  only when the number is comparable to a Bancada task.

## Adding a benchmark

Tasks are declared in [`src/bancada/tasks.py`](src/bancada/tasks.py): a dataset on the Hugging Face
Hub, a converter to one of the item types (`McqItem`, `MathItem`, `ClassItem`, `DecisionItem`) and a
license. Scoring is shared, so a new multiple-choice or classification task is usually ~30 lines plus
a converter test in `tests/test_tasks.py`.

## Releases

Releases are automated with [release-please](https://github.com/googleapis/release-please):

1. Every merge to `main` updates a release pull request, `chore(main): release X.Y.Z`. It carries the
   version computed from the Conventional Commits since the last tag (`feat` → minor, `fix` → patch,
   `!` or `BREAKING CHANGE:` → major), the generated `CHANGELOG.md` section, and the version bump in
   `pyproject.toml`, `src/bancada/__init__.py` and `uv.lock`.
2. CI runs on it like on any other pull request.
3. A maintainer merges it once CI is green. Release Please then tags `vX.Y.Z` and publishes the GitHub
   release with the same notes. Tags are immutable.

Never edit the version or `CHANGELOG.md` by hand.

## Code of conduct

Be kind and specific. See [CODE_OF_CONDUCT.md](CODE_OF_CONDUCT.md).
