"""Executes benchmark runs: one model at a time, one task at a time, on the GPU.

Engines are only consumed, never implemented: LLMs and native decision models run in
LM Studio (loaded with full GPU offload and parallel slots), GLiNER models run in
the official ``gliner2`` library on PyTorch CUDA.
"""

from __future__ import annotations

import asyncio
import contextlib
import logging
import secrets
import time
import uuid
from collections import deque
from collections.abc import Awaitable, Callable
from dataclasses import dataclass, field
from datetime import UTC, datetime
from typing import TYPE_CHECKING, Any

from . import __version__
from . import tasks as T
from .engines.gliner import Head
from .engines.lmstudio import LMStudioError
from .schemas import (
    Breakdown,
    EngineRef,
    LoadInfo,
    LogLine,
    ModelRunResult,
    RunDetail,
    RunEnvironment,
    RunRequest,
    RunSummary,
    SampleRecord,
    TaskResult,
)
from .scoring import (
    extract_final_number,
    letters,
    mean,
    numbers_match,
    percentile,
    seeded_sample,
    stratified_ci,
    wilson,
)
from .telemetry import Recorder, downsample, summarize

if TYPE_CHECKING:
    from .app import Services
    from .catalog import CatalogModel

log = logging.getLogger(__name__)

MAX_LOG_LINES = 2000
SAMPLES_KEPT = 20  # per outcome class (correct / incorrect) and task
SPEED_ITEMS = 64
STORY_PROMPT = (
    "Write a long, detailed story (at least 600 words) about a lighthouse keeper who finds a message in a "
    "bottle. Use vivid descriptions and dialogue."
)


def now_iso() -> str:
    return datetime.now(UTC).isoformat(timespec="seconds").replace("+00:00", "Z")


def now_ms() -> int:
    return int(time.time() * 1000)


def new_run_id() -> str:
    return datetime.now(UTC).strftime("%Y%m%d-%H%M%S-") + secrets.token_hex(3)


def long_context(words: int = 1100) -> str:
    """Deterministic ~1.5k-token text used to measure prompt processing speed."""
    lines = []
    i = 0
    while sum(len(line.split()) for line in lines) < words:
        lines.append(
            f"Observation {i}: the weather station number {i * 7 % 97} recorded {18 + i % 9} degrees, "
            f"{40 + i % 31} percent humidity and winds of {3 + i % 11} knots from the "
            f"{('north', 'east', 'south', 'west')[i % 4]}."
        )
        i += 1
    return "\n".join(lines)


class RunCanceled(Exception):
    pass


@dataclass
class Session:
    """A model loaded in its engine, ready for one run."""

    model: CatalogModel
    adapter: str  # chat | systemone | gliner2
    identifier: str | None = None
    reasoning: list[str] = field(default_factory=list)
    parallel: int = 1
    batch_size: int = 32

    @property
    def reasoning_off(self) -> str | None:
        return "off" if "off" in self.reasoning else None

    @property
    def always_reasons(self) -> bool:
        """A thinking-only model: it reasons before every answer and needs a bigger budget."""
        return bool(self.reasoning) and "off" not in self.reasoning


@dataclass
class Outcome:
    item_id: str
    input: str
    expected: str
    predicted: str
    correct: bool
    latency_ms: float | None = None
    group: str | None = None
    units: int = 1
    units_correct: int = 0
    tokens: int = 0
    error: str | None = None


class Progress:
    """Throttled `runProgress` events for one (model, task)."""

    def __init__(self, runner: Runner, run: RunDetail, model_id: str, model_name: str, task: T.TaskDef, total: int):
        self.runner, self.run, self.model_id, self.task, self.total = runner, run, model_id, task, total
        self.model_name = model_name
        self.done = 0
        self.correct = 0
        self.tokens = 0
        self.started = time.perf_counter()
        self._last = 0.0

    def tick(self, outcome: Outcome | None) -> None:
        self.done += 1
        if outcome is not None:
            self.correct += 1 if outcome.correct else 0
            self.tokens += outcome.tokens
        now = time.perf_counter()
        if now - self._last >= 0.25 or self.done == self.total:
            self._last = now
            self.emit()

    def emit(self) -> None:
        elapsed = max(1e-6, time.perf_counter() - self.started)
        event: dict[str, Any] = {
            "type": "runProgress",
            "runId": self.run.id,
            "modelId": self.model_id,
            "taskId": self.task.id,
            "done": self.done,
            "total": self.total,
            "correct": self.correct,
            "itemsPerSec": round(self.done / elapsed, 2),
        }
        if self.tokens:
            event["tokensPerSec"] = round(self.tokens / elapsed, 1)
        self.run.current_step = f"{self.model_name} · {self.task.name} {self.done}/{self.total}"
        self.runner.bus.publish(event)


class Runner:
    def __init__(self, services: Services) -> None:
        self.s = services
        self.bus = services.bus
        self.queue: asyncio.Queue[str] = asyncio.Queue()
        self.live: dict[str, RunDetail] = {}
        self.cancels: set[str] = set()
        self.current: str | None = None
        self._worker: asyncio.Task[None] | None = None
        self._steps_total = 0
        self._steps_done = 0
        self._last_run_publish = 0.0

    # ------------------------------------------------------------------ lifecycle

    def start(self) -> None:
        if self._worker is None:
            self._worker = asyncio.create_task(self._loop(), name="runner")

    async def stop(self) -> None:
        for run_id in list(self.live):
            self.cancels.add(run_id)
        if self._worker:
            self._worker.cancel()
            with contextlib.suppress(asyncio.CancelledError, TimeoutError):
                await asyncio.wait_for(asyncio.shield(self._worker), timeout=5)
            self._worker = None

    def get(self, run_id: str) -> RunDetail:
        return self.live.get(run_id) or self.s.store.load(run_id)

    # ------------------------------------------------------------------ submit / cancel

    def skip_reason(self, model: CatalogModel, task: T.TaskDef) -> str | None:
        entry = model.entry
        if entry.kind not in task.applies_to:
            kind = "decision" if entry.kind == "decision" else "language"
            return f"{task.name} does not apply to {kind} models"
        if task.kind not in entry.capabilities:
            return f"{entry.name} cannot answer {task.kind} tasks"
        return None

    async def submit(self, request: RunRequest) -> RunSummary:
        catalog = self.s.catalog
        models = [catalog.get(model_id) for model_id in dict.fromkeys(request.models)]
        task_defs = []
        for task_id in dict.fromkeys(request.tasks):
            if task_id not in T.BY_ID:
                raise KeyError(f"Unknown task '{task_id}'")
            task_defs.append(T.BY_ID[task_id])
        quants = request.quant or {}
        for model in models:
            file = model.file(quants.get(model.id))
            if not catalog.file_downloaded(model, file):
                raise ValueError(f"{model.entry.name} ({file.quant}) is not downloaded yet.")
        settings = self.s.settings.get()
        run = RunDetail(
            id=new_run_id(),
            name=(request.name or "").strip() or _default_name(models, task_defs),
            created_at=now_iso(),
            status="queued",
            models=[m.id for m in models],
            tasks=[t.id for t in task_defs],
            samples=request.samples,
            seed=request.seed if request.seed is not None else settings.seed,
            environment=await self.environment(),
        )
        for model in models:
            file = model.file(quants.get(model.id))
            result = ModelRunResult(
                model_id=model.id,
                model_name=model.entry.name,
                kind=model.entry.kind,
                quant=file.quant,
                engine=EngineRef(id=model.entry.engine),
            )
            for task in task_defs:
                reason = self.skip_reason(model, task)
                metric = task.metric
                if task.kind == "speed":
                    metric = "tokens_per_sec" if model.entry.adapter == "chat" else "items_per_sec"
                result.tasks.append(
                    TaskResult(
                        task_id=task.id,
                        metric=metric,
                        status="skipped" if reason else "pending",
                        skipped_reason=reason,
                    )
                )
            if all(t.status == "skipped" for t in result.tasks):
                result.status = "skipped"
            run.results.append(result)
        self.live[run.id] = run
        self.s.store.save(run)
        self._publish_run(run, force=True)
        await self.queue.put(run.id)
        return run.summary()

    def cancel(self, run_id: str) -> None:
        run = self.live.get(run_id)
        if run is None:
            self.s.store.load(run_id)  # raises KeyError when unknown
            raise ValueError("This run has already finished.")
        if run.status == "queued":
            run.status = "canceled"
            run.finished_at = now_iso()
            for result in run.results:
                for task in result.tasks:
                    if task.status == "pending":
                        task.status = "skipped"
                        task.skipped_reason = "Run canceled"
            self.live.pop(run_id, None)
            self.s.store.save(run)
            self._publish_run(run, force=True)
        else:
            self.cancels.add(run_id)
            self._log(run, "warn", "Cancel requested: stopping after the current item.")

    def _check(self, run: RunDetail) -> None:
        if run.id in self.cancels:
            raise RunCanceled

    # ------------------------------------------------------------------ environment

    async def environment(self) -> RunEnvironment:
        info = await asyncio.to_thread(self.s.system_info)
        gpu = info.gpus[0] if info.gpus else None
        engines: dict[str, str] = {}
        lm = await self.s.lmstudio.status()
        if lm.version:
            engines["LM Studio"] = lm.version
        if lm.backend:
            engines["LM Studio runtime"] = lm.backend
        engines.update(await asyncio.to_thread(self.s.gliner.versions))
        return RunEnvironment(
            app_version=__version__,
            os=f"{info.os.name} ({info.os.version})",
            cpu=info.cpu.name,
            ram_bytes=info.memory.total_bytes,
            gpu=gpu.name if gpu else None,
            vram_bytes=gpu.vram_total_bytes if gpu else None,
            driver=gpu.driver_version if gpu else None,
            cuda=gpu.cuda_version if gpu else None,
            power_source=info.power.source,
            engines=engines,
        )

    # ------------------------------------------------------------------ events

    def _log(self, run: RunDetail, level: str, message: str) -> None:
        line = LogLine(t=now_ms(), level=level, message=message)  # type: ignore[arg-type]
        run.log.append(line)
        if len(run.log) > MAX_LOG_LINES:
            del run.log[: len(run.log) - MAX_LOG_LINES]
        self.bus.publish({"type": "runLog", "runId": run.id, "line": line.dump()})
        getattr(log, "warning" if level == "warn" else level, log.info)("[%s] %s", run.id, message)

    def _publish_run(self, run: RunDetail, force: bool = False) -> None:
        now = time.perf_counter()
        if force or now - self._last_run_publish >= 1.0:
            self._last_run_publish = now
            self.bus.publish({"type": "run", "run": run.summary().dump()})

    def _publish_result(self, run: RunDetail, result: ModelRunResult) -> None:
        self.bus.publish({"type": "runResult", "runId": run.id, "result": result.dump()})

    def _save(self, run: RunDetail) -> None:
        self.s.store.save(run)
        self._publish_run(run, force=True)

    # ------------------------------------------------------------------ execution

    async def _loop(self) -> None:
        while True:
            run_id = await self.queue.get()
            run = self.live.get(run_id)
            if run is None or run.status != "queued":
                continue
            self.current = run_id
            try:
                await self._execute(run)
            except Exception:  # pragma: no cover - _execute already records failures
                log.exception("Run %s crashed", run_id)
            finally:
                self.current = None
                self.live.pop(run_id, None)
                self.cancels.discard(run_id)

    async def _execute(self, run: RunDetail) -> None:
        run.status = "running"
        run.started_at = now_iso()
        started = time.perf_counter()
        recorder = Recorder()
        self.s.telemetry.recorders.add(recorder)
        self._steps_total = sum(1 for r in run.results for t in r.tasks if t.status == "pending")
        self._steps_done = 0
        self._log(
            run,
            "info",
            f"Run started: {len(run.models)} model(s) × {len(run.tasks)} task(s), "
            f"samples {run.samples or 'all'}, seed {run.seed}.",
        )
        self._save(run)
        try:
            for result in run.results:
                self._check(run)
                if result.status == "skipped":
                    continue
                await self._run_model(run, result)
            done = [r for r in run.results if r.status == "done"]
            run.status = "completed" if done or all(r.status == "skipped" for r in run.results) else "failed"
            if run.status == "failed":
                run.error = next((r.error for r in run.results if r.error), "Every model failed.")
            self._log(run, "info" if run.status == "completed" else "error", f"Run {run.status}.")
        except RunCanceled:
            run.status = "canceled"
            for result in run.results:
                for task in result.tasks:
                    if task.status in ("pending", "running"):
                        task.status = "skipped"
                        task.skipped_reason = "Run canceled"
                if result.status in ("pending", "loading", "running"):
                    result.status = "done" if any(t.status == "done" for t in result.tasks) else "skipped"
            self._log(run, "warn", "Run canceled.")
        except Exception as exc:
            log.exception("Run %s failed", run.id)
            run.status = "failed"
            run.error = _describe(exc)
            self._log(run, "error", f"Run failed: {run.error}")
        finally:
            self.s.telemetry.recorders.discard(recorder)
            run.telemetry = downsample(recorder.samples)
            run.finished_at = now_iso()
            run.duration_ms = int((time.perf_counter() - started) * 1000)
            run.current_step = None
            if run.status == "completed":
                run.progress = 1.0
            self._save(run)

    async def _run_model(self, run: RunDetail, result: ModelRunResult) -> None:
        model = self.s.catalog.get(result.model_id)
        result.status = "loading"
        run.current_step = f"{model.entry.name} · loading"
        self._publish_result(run, result)
        self._publish_run(run, force=True)
        self._log(run, "info", f"Loading {model.entry.name} ({result.quant}) on {model.entry.engine}…")
        try:
            session = await self._load(run, model, result)
        except RunCanceled:
            raise
        except Exception as exc:  # noqa: BLE001
            result.status = "failed"
            result.error = f"Could not load the model: {_describe(exc)}"
            for task in result.tasks:
                if task.status == "pending":
                    task.status = "skipped"
                    task.skipped_reason = "The model failed to load"
                    self._steps_done += 1
            run.progress = self._steps_done / max(1, self._steps_total)
            self._log(run, "error", result.error)
            self._publish_result(run, result)
            self._save(run)
            return
        load = result.load
        self._log(
            run,
            "info",
            f"{model.entry.name} ready in {load.ms / 1000:.1f}s"
            + (f" · {load.placement}" if load and load.placement else "")
            + (f" · {load.vram_bytes / 1024**3:.2f} GB VRAM" if load and load.vram_bytes else ""),
        )
        result.status = "running"
        self._publish_result(run, result)
        try:
            for task in result.tasks:
                if task.status != "pending":
                    continue
                self._check(run)
                await self._run_task(run, result, task, session)
        finally:
            await self._unload(session)
        result.status = "done" if any(t.status == "done" for t in result.tasks) else "failed"
        if result.status == "failed" and not result.error:
            result.error = next((t.error for t in result.tasks if t.error), "Every task failed.")
        self._publish_result(run, result)

    async def _run_task(
        self, run: RunDetail, result: ModelRunResult, task_result: TaskResult, session: Session
    ) -> None:
        task = T.BY_ID[task_result.task_id]
        task_result.status = "running"
        run.current_step = f"{result.model_name} · {task.name}"
        self._publish_result(run, result)
        self._publish_run(run, force=True)
        started = time.perf_counter()
        try:
            if task.kind == "speed":
                await self._speed(run, result, task_result, session)
            else:
                items = await self._items(run, task)
                started = time.perf_counter()  # time the evaluation, not a first-use dataset download
                await self._evaluate(run, result, task_result, session, task, items)
            task_result.status = "done"
        except RunCanceled:
            task_result.status = "skipped"
            task_result.skipped_reason = "Run canceled"
            raise
        except Exception as exc:
            log.exception("Task %s failed", task.id)
            task_result.status = "failed"
            task_result.error = _describe(exc)
            self._log(run, "error", f"{result.model_name} · {task.name} failed: {task_result.error}")
        finally:
            task_result.duration_ms = int((time.perf_counter() - started) * 1000)
            self._steps_done += 1
            run.progress = self._steps_done / max(1, self._steps_total)
            self._publish_result(run, result)
            self._save(run)
        if task_result.status == "done":
            if task_result.score is not None:
                low, high = task_result.ci95 or (0, 0)
                self._log(
                    run,
                    "info",
                    f"{result.model_name} · {task.name}: {task_result.score * 100:.1f}% "
                    f"(95% CI {low * 100:.1f}–{high * 100:.1f}, n={task_result.n}) "
                    f"in {task_result.duration_ms / 1000:.1f}s",
                )
            else:
                headline = _speed_headline(task_result.metrics)
                self._log(run, "info", f"{result.model_name} · {task.name}: {headline}")

    # ------------------------------------------------------------------ engines

    async def _free_lmstudio(self, run: RunDetail) -> None:
        lm = self.s.lmstudio
        if not await lm.reachable():
            return
        others = []
        for model in await lm.models():
            for instance in model.get("loaded_instances") or []:
                if str(instance.get("id", "")).startswith("bancada-"):
                    await lm.unload(instance["id"], missing_ok=True)
                else:
                    others.append(str(instance.get("id")))
        if others:
            self._log(
                run,
                "warn",
                f"LM Studio also has {', '.join(others)} loaded. They share the GPU and can lower the numbers.",
            )

    async def _load(self, run: RunDetail, model: CatalogModel, result: ModelRunResult) -> Session:
        settings = self.s.settings.get()
        entry = model.entry
        file = model.file(result.quant)
        if entry.engine == "gliner2":
            await self._free_lmstudio(run)
            info = await asyncio.to_thread(
                self.s.gliner.load, model.id, str(self.s.catalog.root(model)), settings.gliner2.dtype
            )
            status = await asyncio.to_thread(self.s.gliner.status)
            result.quant = (
                str(info["dtype"])
                .upper()
                .replace("BFLOAT16", "BF16")
                .replace("FLOAT16", "FP16")
                .replace("FLOAT32", "FP32")
            )
            result.load = LoadInfo(
                ms=info["ms"], placement=f"{info['device']} · {info['dtype']}", vram_bytes=info.get("vram_bytes")
            )
            result.engine = EngineRef(
                id="gliner2",
                version=status.version,
                backend=status.backend,
                config={"device": info["device"], "dtype": info["dtype"], "batch_size": settings.gliner2.batch_size},
            )
            return Session(model, "gliner2", batch_size=settings.gliner2.batch_size)

        lm = self.s.lmstudio
        if not await lm.reachable():
            self._log(run, "info", "LM Studio server is off: starting it…")
            await lm.start(lambda message: self._log(run, "info", message))
        await asyncio.to_thread(self.s.gliner.unload)
        await self._free_lmstudio(run)
        key = await self._model_key(model, file.file, file.quant)
        identifier = f"bancada-{model.id}"
        nvml = self.s.telemetry.nvml
        before = nvml.vram_used()
        loaded = await lm.load(key, identifier, settings.lmstudio.context_length, settings.lmstudio.concurrency)
        after = nvml.vram_used()
        if entry.adapter == "systemone":
            await self._probe_systemone(identifier)
        info = await lm.instance(identifier)
        reasoning = ((info.get("capabilities") or {}).get("reasoning") or {}).get("allowed_options") or []
        config = loaded.config
        status = await lm.status()
        result.load = LoadInfo(
            ms=int(loaded.load_s * 1000),
            placement="GPU offload: max",
            vram_bytes=(after - before) if before is not None and after is not None and after > before else None,
        )
        result.engine = EngineRef(
            id="lmstudio",
            version=status.version,
            backend=status.backend,
            config={
                k: v
                for k, v in {
                    "gpu_offload": "max",
                    "context_length": config.get("context_length", settings.lmstudio.context_length),
                    "parallel": config.get("parallel", settings.lmstudio.concurrency),
                    "flash_attention": config.get("flash_attention"),
                    "eval_batch_size": config.get("eval_batch_size"),
                    "kv_cache_on_gpu": config.get("offload_kv_cache_to_gpu"),
                    "reasoning": "off" if "off" in reasoning else ("n/a" if not reasoning else "default"),
                }.items()
                if v is not None
            },
        )
        return Session(
            model,
            entry.adapter,
            identifier=identifier,
            reasoning=list(reasoning),
            parallel=int(config.get("parallel") or settings.lmstudio.concurrency),
        )

    async def _probe_systemone(self, identifier: str) -> None:
        """Fail once, with a useful hint, when LM Studio cannot serve this decision model."""
        question = {"probe": {"type": "noul", "instructions": "Is this text a test?"}}
        try:
            await self.s.lmstudio.systemone(identifier, "This is a test.", question)
        except LMStudioError as exc:
            raise LMStudioError(
                f"LM Studio loaded the model but cannot answer System One questions with it ({exc}).",
                "decision_unsupported",
                "Update LM Studio and its runtime (`lms runtime update`). If the runtime still lacks this "
                "decision architecture, llama.cpp's llama-server or Ollama may run it; see docs/engines.md.",
            ) from exc

    async def _model_key(self, model: CatalogModel, file: str, quant: str) -> str:
        lm = self.s.lmstudio
        for attempt in range(3):
            local = await lm.local_models()
            hit = lm.match_local(local, model.entry.hf_repo, file)
            if hit:
                return lm.load_ref(hit, quant)
            await asyncio.sleep(1.5 * (attempt + 1))
        raise LMStudioError(
            f"LM Studio does not list {model.entry.hf_repo}/{file} yet.",
            "model_not_indexed",
            "Open LM Studio once so it indexes its models folder, then retry.",
        )

    async def _unload(self, session: Session) -> None:
        try:
            if session.adapter == "gliner2":
                await asyncio.to_thread(self.s.gliner.unload)
            elif session.identifier:
                await self.s.lmstudio.unload(session.identifier, missing_ok=True)
        except Exception:
            log.exception("Unload failed")

    # ------------------------------------------------------------------ items

    async def _items(self, run: RunDetail, task: T.TaskDef) -> list[Any]:
        if not task.dataset or task.convert is None:
            return []
        items: list[Any] = []
        for config in task.configs:
            if not self.s.datasets.cached(task.dataset, config, task.split):
                self._log(run, "info", f"Downloading {task.dataset} ({config}) — first use only…")
            rows, features = await self.s.datasets.load(task.dataset, config, task.split)
            converted = task.convert(task, rows, features, config)
            for index in seeded_sample(len(converted), run.samples, run.seed, f"{task.id}:{config}"):
                items.append(converted[index])
        if not items:
            raise ValueError(f"{task.name}: the dataset produced no usable items.")
        return items

    # ------------------------------------------------------------------ evaluation

    async def _pool(
        self,
        run: RunDetail,
        items: list[Any],
        fn: Callable[[Any], Awaitable[Outcome]],
        concurrency: int,
        progress: Progress,
    ) -> list[Outcome]:
        queue = deque(enumerate(items))
        outcomes: list[Outcome | None] = [None] * len(items)
        failures: list[BaseException] = []
        limit = max(5, len(items) // 10)

        async def worker() -> None:
            while queue and run.id not in self.cancels:
                index, item = queue.popleft()
                try:
                    outcome = await fn(item)
                except (LMStudioError, OSError, ValueError, KeyError, TimeoutError) as exc:
                    failures.append(exc)
                    outcome = None
                    if len(failures) >= limit:
                        queue.clear()
                except Exception as exc:
                    failures.append(exc)
                    queue.clear()
                    raise
                outcomes[index] = outcome
                progress.tick(outcome)

        await asyncio.gather(*(worker() for _ in range(max(1, concurrency))))
        self._check(run)
        if failures and len(failures) >= limit:
            raise failures[0]
        progress.emit()
        return [o for o in outcomes if o is not None]

    async def _evaluate(
        self,
        run: RunDetail,
        result: ModelRunResult,
        task_result: TaskResult,
        session: Session,
        task: T.TaskDef,
        items: list[Any],
    ) -> None:
        progress = Progress(self, run, result.model_id, result.model_name, task, len(items))
        started = time.perf_counter()
        if session.adapter == "gliner2":
            outcomes = await self._gliner_outcomes(run, task, items, session, progress)
        else:
            fn = self._item_fn(task, session)
            outcomes = await self._pool(run, items, fn, session.parallel, progress)
        elapsed = time.perf_counter() - started
        errors = len(items) - len(outcomes)
        if not outcomes:
            raise RuntimeError("No item could be evaluated.")
        _score(task_result, task, outcomes, elapsed)
        if errors:
            task_result.metrics["errors"] = float(errors)
            self._log(run, "warn", f"{result.model_name} · {task.name}: {errors} item(s) failed and were left out.")

    def _item_fn(self, task: T.TaskDef, session: Session) -> Callable[[Any], Awaitable[Outcome]]:
        lm = self.s.lmstudio
        ident = session.identifier or ""
        no_think = session.reasoning_off is not None  # only models that can turn reasoning off get the switch
        math_budget = 4096 if session.always_reasons else 768

        async def mcq(item: T.McqItem) -> Outcome:
            options = letters(len(item.choices))
            chosen, latency, usage = await lm.choose(
                ident, T.mcq_prompt(item, task.language), options, reasoning_off=no_think, max_tokens=24
            )
            predicted = chosen[0] if chosen else ""
            gold = options[item.answer]
            shown = f"{predicted}. {item.choices[options.index(predicted)]}" if predicted in options else "(no answer)"
            return Outcome(
                item.id,
                _clip(item.question),
                f"{gold}. {item.choices[item.answer]}",
                _clip(shown, 200),
                predicted == gold,
                latency,
                item.group,
                tokens=int(usage.get("completion_tokens") or 0),
            )

        async def math(item: T.MathItem) -> Outcome:
            reply = await lm.chat(ident, T.math_prompt(item), max_tokens=math_budget, reasoning=session.reasoning_off)
            predicted = extract_final_number(reply.text)
            return Outcome(
                item.id,
                _clip(item.question),
                item.answer,
                predicted if predicted is not None else "(no number)",
                numbers_match(predicted, item.answer),
                reply.latency_ms,
                item.group,
                tokens=int(reply.stats.get("total_output_tokens") or 0),
            )

        async def classify_chat(item: T.ClassItem) -> Outcome:
            chosen, latency, usage = await lm.choose(
                ident, T.class_prompt(task, item), item.labels, reasoning_off=no_think, max_tokens=64
            )
            predicted = chosen[0] if chosen else "(no answer)"
            return Outcome(
                item.id,
                _clip(item.text),
                item.gold,
                predicted,
                predicted == item.gold,
                latency,
                item.group,
                tokens=int(usage.get("completion_tokens") or 0),
            )

        async def decide_chat(item: T.DecisionItem) -> Outcome:
            predicted: list[str] = []
            correct = 0
            latency = 0.0
            tokens = 0
            for head in item.heads:
                chosen, ms, usage = await lm.choose(
                    ident,
                    T.decision_prompt(item, head),
                    head.labels,
                    multi=head.multi_label,
                    reasoning_off=no_think,
                    max_tokens=160,
                )
                latency += ms
                tokens += int(usage.get("completion_tokens") or 0)
                correct += 1 if set(chosen) == set(head.gold) else 0
                predicted.append(f"{head.name}: {', '.join(chosen) or '∅'}")
            return _decision_outcome(item, predicted, correct, latency, tokens)

        async def classify_s1(item: T.ClassItem) -> Outcome:
            question = {
                "type": "choice",
                "instructions": task.instruction,
                "criteria": dict.fromkeys(item.labels),
            }
            answers, latency = await lm.systemone(ident, item.text, {task.head: question})
            predicted = str((answers.get(task.head) or {}).get("choice") or "(no answer)")
            return Outcome(item.id, _clip(item.text), item.gold, predicted, predicted == item.gold, latency, item.group)

        async def decide_s1(item: T.DecisionItem) -> Outcome:
            answers, latency = await lm.systemone(ident, item.text, systemone_questions(item))
            predicted: list[str] = []
            correct = 0
            for head, chosen in zip(item.heads, systemone_answers(item, answers), strict=True):
                correct += 1 if set(chosen) == set(head.gold) else 0
                predicted.append(f"{head.name}: {', '.join(chosen) or '∅'}")
            return _decision_outcome(item, predicted, correct, latency, 0)

        table: dict[tuple[str, str], Callable[[Any], Awaitable[Outcome]]] = {
            ("mcq", "chat"): mcq,
            ("math", "chat"): math,
            ("classification", "chat"): classify_chat,
            ("decision", "chat"): decide_chat,
            ("classification", "systemone"): classify_s1,
            ("decision", "systemone"): decide_s1,
        }
        try:
            return table[(task.kind, session.adapter)]
        except KeyError:
            raise ValueError(f"{session.model.entry.name} cannot run {task.kind} tasks") from None

    async def _gliner_outcomes(
        self, run: RunDetail, task: T.TaskDef, items: list[Any], session: Session, progress: Progress
    ) -> list[Outcome]:
        gliner = self.s.gliner
        outcomes: list[Outcome] = []
        chunk = max(session.batch_size * 4, 64)
        for start in range(0, len(items), chunk):
            self._check(run)
            part = items[start : start + chunk]
            # Fastino's reference protocol: one classification call per head, batched.
            owners: list[int] = []
            batch: list[tuple[str, list[Head]]] = []
            for index, item in enumerate(part):
                for head in gliner_heads(task, item):
                    owners.append(index)
                    batch.append((item.text, [head]))
            t0 = time.perf_counter()
            raw = await asyncio.to_thread(gliner.classify, batch, session.batch_size)
            per_item = (time.perf_counter() - t0) * 1000 / max(1, len(part))
            predictions: list[dict[str, list[str]]] = [{} for _ in part]
            for owner, prediction in zip(owners, raw, strict=True):
                predictions[owner].update(prediction)
            for item, predicted in zip(part, predictions, strict=True):
                if isinstance(item, T.ClassItem):
                    label = (predicted.get(task.head) or ["(no answer)"])[0]
                    outcome = Outcome(
                        item.id, _clip(item.text), item.gold, label, label == item.gold, per_item, item.group
                    )
                else:
                    shown: list[str] = []
                    correct = 0
                    for head in item.heads:
                        chosen = predicted.get(head.name) or []
                        correct += 1 if set(chosen) == set(head.gold) else 0
                        shown.append(f"{head.name}: {', '.join(chosen) or '∅'}")
                    outcome = _decision_outcome(item, shown, correct, per_item, 0)
                outcomes.append(outcome)
                progress.tick(outcome)
        progress.emit()
        return outcomes

    # ------------------------------------------------------------------ speed

    async def _speed(self, run: RunDetail, result: ModelRunResult, task_result: TaskResult, session: Session) -> None:
        recorder = Recorder()
        self.s.telemetry.recorders.add(recorder)
        try:
            if session.adapter == "chat":
                metrics = await self._speed_chat(run, session, recorder)
                task_result.metric = "tokens_per_sec"
            else:
                items = await self._speed_items(run)
                if session.adapter == "gliner2":
                    metrics = await self._speed_gliner(session, items, recorder)
                else:
                    metrics = await self._speed_systemone(run, session, items, recorder)
                task_result.metric = "items_per_sec"
                task_result.items_per_sec = metrics.get("items_per_sec")
        finally:
            self.s.telemetry.recorders.discard(recorder)
        if result.load:
            metrics["load_s"] = round(result.load.ms / 1000, 3)
        task_result.metrics = {k: float(v) for k, v in metrics.items() if v is not None}

    async def _speed_items(self, run: RunDetail) -> list[T.DecisionItem]:
        task = T.BY_ID["fast-decisions"]
        items: list[T.DecisionItem] = []
        for config in task.configs:
            rows, features = await self.s.datasets.load(task.dataset or "", config, task.split)
            converted = task.convert(task, rows, features, config) if task.convert else []
            picks = seeded_sample(len(converted), 4, run.seed, f"speed:{config}")
            items.extend(converted[i] for i in picks)
        return items[:SPEED_ITEMS]

    async def _speed_chat(self, run: RunDetail, session: Session, recorder: Recorder) -> dict[str, float]:
        lm = self.s.lmstudio
        ident = session.identifier or ""
        off = session.reasoning_off
        context = long_context()
        await lm.chat(ident, "Say hello.", max_tokens=8, reasoning=off)  # warm-up

        self._check(run)
        pp: list[float] = []
        for _ in range(3):
            prompt = f"[{uuid.uuid4().hex}]\n{context}\n\nSummarize the observations above in one sentence."
            reply = await lm.chat(ident, prompt, max_tokens=1, reasoning=off)
            ttft = reply.stats.get("time_to_first_token_seconds")
            n_in = reply.stats.get("input_tokens")
            if ttft and n_in:
                pp.append(n_in / ttft)

        self._check(run)
        decode_start = now_ms()
        tg: list[float] = []
        ttft_ms: list[float] = []
        e2e: list[float] = []
        for i in range(3):
            reply = await lm.chat(ident, f"[{i}-{uuid.uuid4().hex[:6]}] {STORY_PROMPT}", max_tokens=256, reasoning=off)
            if reply.stats.get("tokens_per_second"):
                tg.append(float(reply.stats["tokens_per_second"]))
            if reply.stats.get("time_to_first_token_seconds") is not None:
                ttft_ms.append(float(reply.stats["time_to_first_token_seconds"]) * 1000)
            e2e.append(reply.latency_ms)
        decode_end = now_ms()

        self._check(run)
        streams = max(2, session.parallel * 2)
        conc_start = now_ms()
        t0 = time.perf_counter()
        replies = await asyncio.gather(
            *(
                lm.chat(ident, f"[{uuid.uuid4().hex[:8]}] {STORY_PROMPT}", max_tokens=256, reasoning=off)
                for _ in range(streams)
            )
        )
        wall = time.perf_counter() - t0
        conc_end = now_ms()
        tokens = sum(int(r.stats.get("total_output_tokens") or 0) for r in replies)

        decode = summarize(recorder.window(decode_start, decode_end))
        loaded = summarize(recorder.window(conc_start, conc_end))
        metrics: dict[str, float] = {
            "tg_tps": round(mean(tg), 2) if tg else 0.0,
            "pp_tps": round(mean(pp), 1) if pp else 0.0,
            "ttft_ms": round(percentile(ttft_ms, 0.5), 1) if ttft_ms else 0.0,
            "e2e_ms": round(percentile(e2e, 0.5), 1) if e2e else 0.0,
            "concurrent_tps": round(tokens / wall, 2) if wall > 0 else 0.0,
            "concurrent_streams": float(streams),
        }
        if "avg_power_w" in loaded and tokens:
            metrics["avg_power_w"] = loaded["avg_power_w"]
            metrics["energy_j_per_token"] = round(loaded["avg_power_w"] * wall / tokens, 4)
        util = loaded.get("gpu_util_avg") or decode.get("gpu_util_avg")
        if util is not None:
            metrics["gpu_util_avg"] = util
        peak = max(loaded.get("vram_peak_bytes", 0), decode.get("vram_peak_bytes", 0))
        if peak:
            metrics["vram_peak_bytes"] = peak
        return metrics

    async def _speed_gliner(
        self, session: Session, items: list[T.DecisionItem], recorder: Recorder
    ) -> dict[str, float]:
        gliner = self.s.gliner
        task = T.BY_ID["fast-decisions"]
        batch = [(item.text, gliner_heads(task, item)) for item in items]

        def measure() -> dict[str, Any]:
            # Sweep batch sizes: with mixed lengths, padding can make big batches slower.
            sweep = {1: gliner.time_batches(batch[:24], 1, repeats=1)}
            for size in GLINER_BATCH_SWEEP:
                sweep[size] = gliner.time_batches(batch, size, repeats=2, min_seconds=1.5)
            best = max(sweep, key=lambda size: sweep[size])
            start = now_ms()
            sustained = gliner.time_batches(batch, best, repeats=2, min_seconds=4.0)  # power window
            return {
                "sweep": sweep,
                "best": best,
                "sustained": sustained,
                "window": (start, now_ms()),
                "latency": gliner.latencies(batch[:40]),
            }

        data = await asyncio.to_thread(measure)
        window = summarize(recorder.window(*data["window"]))
        rate = data["sustained"]
        metrics: dict[str, float] = {f"items_per_sec_b{size}": round(v, 2) for size, v in data["sweep"].items()}
        metrics["items_per_sec"] = round(rate, 2)
        metrics["best_batch_size"] = float(data["best"])
        metrics["latency_p50_ms"] = round(percentile(data["latency"], 0.5), 2)
        metrics["latency_p95_ms"] = round(percentile(data["latency"], 0.95), 2)
        if "avg_power_w" in window and rate > 0:
            metrics["avg_power_w"] = window["avg_power_w"]
            metrics["energy_j_per_item"] = round(window["avg_power_w"] / rate, 4)
        for key in ("gpu_util_avg", "vram_peak_bytes"):
            if key in window:
                metrics[key] = window[key]
        return metrics

    async def _speed_systemone(
        self, run: RunDetail, session: Session, items: list[T.DecisionItem], recorder: Recorder
    ) -> dict[str, float]:
        lm = self.s.lmstudio
        ident = session.identifier or ""
        questions = [systemone_questions(item) for item in items]
        await lm.systemone(ident, items[0].text, questions[0])  # warm-up

        latencies: list[float] = []
        t0 = time.perf_counter()
        for item, question in zip(items[:24], questions[:24], strict=True):
            _, ms = await lm.systemone(ident, item.text, question)
            latencies.append(ms)
        b1 = 24 / (time.perf_counter() - t0)

        async def throughput(concurrency: int, rounds: int) -> tuple[float, int, int]:
            work = deque([(items[i % len(items)], questions[i % len(items)]) for i in range(len(items) * rounds)])
            start_ms = now_ms()
            started = time.perf_counter()

            async def worker() -> None:
                while work:
                    self._check(run)
                    item, question = work.popleft()
                    await lm.systemone(ident, item.text, question)

            await asyncio.gather(*(worker() for _ in range(concurrency)))
            return len(items) * rounds / (time.perf_counter() - started), start_ms, now_ms()

        b8, _, _ = await throughput(8, 1)
        b32, start, end = await throughput(32, 3)
        window = summarize(recorder.window(start, end))
        metrics: dict[str, float] = {
            "items_per_sec_b1": round(b1, 2),
            "items_per_sec_b8": round(b8, 2),
            "items_per_sec_b32": round(b32, 2),
            "items_per_sec": round(b32, 2),
            "best_concurrency": 32.0,
            "latency_p50_ms": round(percentile(latencies, 0.5), 2),
            "latency_p95_ms": round(percentile(latencies, 0.95), 2),
        }
        if "avg_power_w" in window and b32 > 0:
            metrics["avg_power_w"] = window["avg_power_w"]
            metrics["energy_j_per_item"] = round(window["avg_power_w"] / b32, 4)
        for key in ("gpu_util_avg", "vram_peak_bytes"):
            if key in window:
                metrics[key] = window[key]
        return metrics


# ---------------------------------------------------------------------- helpers


GLINER_BATCH_SWEEP = (4, 8, 16, 32)


def gliner_heads(task: T.TaskDef, item: Any) -> list[Head]:
    if isinstance(item, T.ClassItem):
        return [Head(task.head, item.labels, prompt=task.instruction or None)]
    return [Head(h.name, h.labels, multi_label=h.multi_label) for h in item.heads]


def systemone_questions(item: T.DecisionItem) -> dict[str, dict[str, Any]]:
    questions: dict[str, dict[str, Any]] = {}
    for head in item.heads:
        topic = head.name.replace("_", " ")
        if head.multi_label:
            for label in head.labels:
                questions[f"{head.name}::{label}"] = {
                    "type": "noul",
                    "instructions": f"Does the {topic} '{label.replace('_', ' ')}' apply to this text?",
                }
        else:
            questions[head.name] = {
                "type": "choice",
                "instructions": f"Which {topic} fits this text?",
                "criteria": dict.fromkeys(head.labels),
            }
    return questions


def systemone_answers(item: T.DecisionItem, answers: dict[str, Any]) -> list[list[str]]:
    out: list[list[str]] = []
    for head in item.heads:
        if head.multi_label:
            chosen = [
                label
                for label in head.labels
                if float((answers.get(f"{head.name}::{label}") or {}).get("noul") or 0.0) >= 0.5
            ]
        else:
            choice = (answers.get(head.name) or {}).get("choice")
            chosen = [str(choice)] if choice is not None else []
        out.append(chosen)
    return out


def _decision_outcome(item: T.DecisionItem, predicted: list[str], correct: int, latency: float, tokens: int) -> Outcome:
    expected = "; ".join(f"{h.name}: {', '.join(h.gold)}" for h in item.heads)
    return Outcome(
        item.id,
        _clip(item.text),
        expected,
        "; ".join(predicted),
        correct == len(item.heads),
        latency,
        item.group,
        units=len(item.heads),
        units_correct=correct,
        tokens=tokens,
    )


def _score(task_result: TaskResult, task: T.TaskDef, outcomes: list[Outcome], elapsed: float) -> None:
    latencies = [o.latency_ms for o in outcomes if o.latency_ms is not None]
    groups: dict[str, list[Outcome]] = {}
    for outcome in outcomes:
        groups.setdefault(outcome.group or "", []).append(outcome)

    if task.kind == "decision":
        units = sum(o.units for o in outcomes)
        units_correct = sum(o.units_correct for o in outcomes)
        per_group = {
            key: sum(o.units_correct for o in group) / max(1, sum(o.units for o in group))
            for key, group in groups.items()
        }
        task_result.score = mean(list(per_group.values()))
        task_result.n = units
        task_result.correct = units_correct
        # The headline is a macro average over domains, so its interval is stratified too.
        task_result.ci95 = stratified_ci(
            [(sum(o.units_correct for o in group), sum(o.units for o in group)) for group in groups.values()]
        )
        task_result.metrics["micro_accuracy"] = round(units_correct / max(1, units), 4)
        task_result.metrics["item_exact_match"] = round(sum(o.correct for o in outcomes) / len(outcomes), 4)
        task_result.metrics["items"] = float(len(outcomes))
        breakdown = [
            Breakdown(
                key=key,
                label=key.replace("_", " ").capitalize(),
                score=round(per_group[key], 4),
                n=sum(o.units for o in group),
            )
            for key, group in sorted(groups.items())
        ]
    else:
        correct = sum(1 for o in outcomes if o.correct)
        task_result.score = correct / len(outcomes)
        task_result.n = len(outcomes)
        task_result.correct = correct
        task_result.ci95 = wilson(correct, len(outcomes))
        breakdown = [
            Breakdown(
                key=key,
                label=key.replace("_", " "),
                score=round(sum(o.correct for o in group) / len(group), 4),
                n=len(group),
            )
            for key, group in sorted(groups.items())
            if key
        ]
    if 2 <= len(breakdown) <= 30:
        task_result.breakdown = breakdown
    task_result.items_per_sec = round(len(outcomes) / elapsed, 2) if elapsed > 0 else None
    if latencies:
        task_result.metrics["latency_p50_ms"] = round(percentile(latencies, 0.5), 1)
        task_result.metrics["latency_p95_ms"] = round(percentile(latencies, 0.95), 1)
    tokens = sum(o.tokens for o in outcomes)
    if tokens and elapsed > 0:
        task_result.metrics["output_tokens_per_sec"] = round(tokens / elapsed, 1)
    wrong = [o for o in outcomes if not o.correct][:SAMPLES_KEPT]
    right = [o for o in outcomes if o.correct][:SAMPLES_KEPT]
    task_result.samples = [
        SampleRecord(
            id=o.item_id,
            input=o.input,
            expected=o.expected,
            predicted=o.predicted,
            correct=o.correct,
            latency_ms=round(o.latency_ms, 1) if o.latency_ms is not None else None,
            group=o.group,
        )
        for o in wrong + right
    ]


def _speed_headline(metrics: dict[str, float]) -> str:
    if "tg_tps" in metrics:
        return (
            f"{metrics['tg_tps']:.0f} tok/s decode · {metrics.get('pp_tps', 0):.0f} tok/s prompt · "
            f"TTFT {metrics.get('ttft_ms', 0):.0f} ms · {metrics.get('concurrent_tps', 0):.0f} tok/s concurrent"
        )
    rate = metrics.get("items_per_sec", metrics.get("items_per_sec_b32", 0))
    if "best_batch_size" in metrics:
        where = f"batch {metrics['best_batch_size']:.0f}"
    else:
        where = f"{metrics.get('best_concurrency', 32):.0f} concurrent"
    return f"{rate:.0f} items/s ({where}) · p50 {metrics.get('latency_p50_ms', 0):.1f} ms"


def _default_name(models: list[CatalogModel], tasks: list[T.TaskDef]) -> str:
    names = ", ".join(m.entry.name for m in models[:2]) + (f" +{len(models) - 2}" if len(models) > 2 else "")
    bench = ", ".join(t.name for t in tasks[:2]) + (f" +{len(tasks) - 2}" if len(tasks) > 2 else "")
    return f"{names} · {bench}"


def _clip(text: str, limit: int = 600) -> str:
    text = text.strip()
    return text if len(text) <= limit else text[: limit - 1] + "…"


def _describe(exc: BaseException) -> str:
    message = str(exc).strip() or exc.__class__.__name__
    hint = getattr(exc, "hint", None)
    return f"{message} {hint}" if hint else message
