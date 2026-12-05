"""Service container shared by the web server and the CLI."""

from __future__ import annotations

import asyncio
import contextlib
import logging
from pathlib import Path

from .catalog import Catalog
from .config import DEFAULT_PORT, Paths, SettingsStore
from .datasets import DatasetCache
from .downloads import Downloader
from .engines.gliner import GlinerRuntime
from .engines.lmstudio import DOWNLOAD_URL, LMStudio, LMStudioError
from .events import EventBus
from .runner import Runner
from .schemas import ModelEntry, SystemInfo, Warning
from .store import RunStore
from .system import collect
from .telemetry import Nvml, Telemetry

log = logging.getLogger(__name__)


class Services:
    def __init__(self, home: str | Path | None = None, url: str = f"http://127.0.0.1:{DEFAULT_PORT}") -> None:
        self.url = url
        self.paths = Paths.resolve(home)
        self.settings = SettingsStore(self.paths.settings_file)
        self.bus = EventBus()
        self.nvml = Nvml()
        self.telemetry = Telemetry(self.bus, self.nvml)
        self.lmstudio = LMStudio(lambda: self.settings.get().lmstudio)
        self.gliner = GlinerRuntime()
        self.datasets = DatasetCache(self.paths.datasets, token=lambda: self.settings.hf_token)
        self.catalog = Catalog(self.paths.models, self.lmstudio.models_dir)
        self.store = RunStore(self.paths.runs)
        self.downloads = Downloader(self.catalog, self.bus, lambda: self.settings.hf_token)
        self.runner = Runner(self)
        self._background: set[asyncio.Task[None]] = set()

    # ------------------------------------------------------------------ lifecycle

    async def start(self, telemetry: bool = True) -> None:
        if telemetry:
            self.telemetry.start()
        self.runner.start()
        # Importing torch takes a few seconds: do it now, off the event loop.
        self.spawn(asyncio.to_thread(self.gliner.torch_info))

    async def stop(self) -> None:
        await self.runner.stop()
        await self.telemetry.stop()
        with contextlib.suppress(Exception):
            if await self.lmstudio.reachable(timeout=1):
                for model in await self.lmstudio.models():
                    for instance in model.get("loaded_instances") or []:
                        if str(instance.get("id", "")).startswith("bancada-"):
                            await self.lmstudio.unload(instance["id"], missing_ok=True)
        await asyncio.to_thread(self.gliner.unload)
        await self.lmstudio.aclose()

    def spawn(self, coro) -> asyncio.Task[None]:  # type: ignore[no-untyped-def]
        task = asyncio.ensure_future(coro)
        self._background.add(task)
        task.add_done_callback(self._background.discard)
        return task

    # ------------------------------------------------------------------ queries

    def system_info(self, warnings: list[Warning] | None = None) -> SystemInfo:
        return collect(self.nvml, self.paths.home, self.url, warnings or [])

    async def system(self) -> SystemInfo:
        status = await self.lmstudio.status()
        warnings: list[Warning] = []
        if not status.installed:
            warnings.append(
                Warning(
                    code="engine_missing",
                    message="LM Studio is not installed: LLMs and native decision models cannot run.",
                    hint=f"Install it from {DOWNLOAD_URL}, open it once, then come back.",
                )
            )
        return await asyncio.to_thread(self.system_info, warnings)

    def models(self) -> list[ModelEntry]:
        entries = []
        for model in self.catalog:
            entry = self.catalog.snapshot(model)
            entry.download = self.downloads.state(model.id)
            entries.append(entry)
        return entries

    def model_busy(self, model_id: str) -> bool:
        return any(run.status in ("queued", "running") and model_id in run.models for run in self.runner.live.values())

    # ------------------------------------------------------------------ engines

    def start_lmstudio(self) -> None:
        def progress(message: str) -> None:
            self.bus.publish({"type": "engine", "engineId": "lmstudio", "state": "running", "message": message})

        async def job() -> None:
            try:
                await self.lmstudio.start(progress)
                self.bus.publish(
                    {"type": "engine", "engineId": "lmstudio", "state": "done", "message": "LM Studio is ready."}
                )
            except LMStudioError as exc:
                message = f"{exc} {exc.hint}" if exc.hint else str(exc)
                self.bus.publish({"type": "engine", "engineId": "lmstudio", "state": "error", "message": message})
            except Exception as exc:
                log.exception("Starting LM Studio failed")
                self.bus.publish({"type": "engine", "engineId": "lmstudio", "state": "error", "message": str(exc)})

        if not self.lmstudio.busy:
            self.spawn(job())
