"""Service container shared by the web server and the CLI."""

from __future__ import annotations

import asyncio
import contextlib
import logging
from pathlib import Path

import httpx

from . import hub, modelfiles
from .catalog import Catalog, CatalogModel
from .config import DEFAULT_PORT, Paths, SettingsStore
from .datasets import DatasetCache
from .downloads import Downloader
from .engines.gliner import GlinerRuntime
from .engines.lmstudio import DOWNLOAD_URL, LMStudio, LMStudioError
from .events import EventBus
from .hub import HubError
from .picker import Picker, PickerError
from .runner import Runner
from .schemas import (
    Ack,
    AddModelRequest,
    CatalogInfo,
    FileDraft,
    ImportFileRequest,
    ModelDraft,
    ModelEntry,
    ModelFile,
    RemoveModelRequest,
    SystemInfo,
    Warning,
)
from .store import RunStore
from .system import collect
from .telemetry import Nvml, Telemetry

log = logging.getLogger(__name__)

HUB_TIMEOUT = httpx.Timeout(30, connect=20)
LOCAL_PUBLISHER = "local"  # where models imported from a file live: <models>/local/<id>/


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
        self.catalog = Catalog(self.paths.models, self.lmstudio.models_dir, user_dir=self.paths.catalog)
        self.picker = Picker()
        self.store = RunStore(self.paths.runs)
        self.downloads = Downloader(self.catalog, self.bus, lambda: self.settings.hf_token)
        self.runner = Runner(self)
        self._background: set[asyncio.Task[None]] = set()
        self._hub: httpx.AsyncClient | None = None
        self._hub_token: str | None = None
        self._hubs: list[httpx.AsyncClient] = []

    # ------------------------------------------------------------------ lifecycle

    async def start(self, telemetry: bool = True) -> None:
        if telemetry:
            self.telemetry.start()
        self.runner.start()
        # PyTorch is not imported here: it costs ~450 MB and only a GLiNER2 run needs it.
        self.spawn(self._release_orphans())

    async def _release_orphans(self) -> None:
        """Unload models a previous run left loaded (a crash, a kill), so VRAM comes back."""
        try:
            if not await self.lmstudio.reachable(timeout=1):
                return
            for model in await self.lmstudio.models():
                for instance in model.get("loaded_instances") or []:
                    if str(instance.get("id", "")).startswith("bancada-"):
                        log.info("Releasing a model left loaded by an earlier session: %s", instance.get("id"))
                        await self.lmstudio.unload(instance["id"], missing_ok=True)
        except Exception:
            log.debug("Could not release leftover models", exc_info=True)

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
        await self.aclose()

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

    # ------------------------------------------------------------------ the catalog's edges

    def find_in_catalog(self, repos) -> tuple[str, bool] | None:  # type: ignore[no-untyped-def]
        """(model id, hidden) when the catalog already has one of these Hugging Face repos."""
        model = self.catalog.find(repos)
        if model is None:
            return None
        return model.id, model.id in self.catalog.hidden

    def hub_client(self) -> httpx.AsyncClient:
        """One long-lived client: reusing the connection is much faster than a new TLS handshake."""
        token = self.settings.hf_token
        if self._hub is None or self._hub.is_closed or token != self._hub_token:
            self._hub_token = token
            headers = {"Authorization": f"Bearer {token}"} if token else {}
            self._hub = httpx.AsyncClient(
                transport=httpx.AsyncHTTPTransport(retries=2),
                headers=headers,
                follow_redirects=True,
                timeout=HUB_TIMEOUT,
            )
            self._hubs.append(self._hub)
        return self._hub

    async def aclose(self) -> None:
        for client in self._hubs:
            if not client.is_closed:
                await client.aclose()
        self._hubs = []
        self._hub = None

    async def inspect_model(self, url: str, kind: str | None = None) -> ModelDraft:
        draft = await hub.inspect(self.hub_client(), url, kind=kind, find=self.find_in_catalog)
        if draft.entry is not None:
            draft.entry.id = self.catalog.new_id(draft.entry.name)
        return draft

    async def add_model(self, body: AddModelRequest) -> ModelEntry:
        draft = await self.inspect_model(body.url, body.kind)
        if draft.problem or draft.entry is None:
            hint = f"Try one of these instead: {', '.join(draft.suggestions[:3])}." if draft.suggestions else None
            raise HubError(draft.problem or "Bancada cannot add that model.", "cannot_add", hint, 422)
        if draft.existing_id:
            where = "hidden in" if draft.existing_hidden else "already in"
            raise ValueError(
                f"'{draft.existing_id}' is {where} your catalog. Remove it first if you want to add it again."
            )
        entry = draft.entry
        name = (body.name or entry.name).strip() or entry.name
        entry = entry.model_copy(update={"id": self.catalog.new_id(name), "name": name})
        if body.quant:
            chosen = hub.select_file(entry.files, body.quant)
            files = [f.model_copy(update={"is_default": f is chosen}) for f in entry.files]
            entry = entry.model_copy(update={"files": files})
        entry = entry.model_copy(update={"origin": "user", "source": "huggingface"})
        model = self.catalog.add(entry, _comment(entry, "Added from Hugging Face"))
        return self.snapshot(model)

    async def pick_file(self, folder: bool = False) -> FileDraft:
        picked = await self.picker.choose(folder)
        if picked is None:
            return FileDraft(canceled=True)
        facts = await asyncio.to_thread(modelfiles.inspect_path, picked.path)
        entry = modelfiles.entry_for(facts, "")
        entry.files = [
            ModelFile(
                quant=facts.quant,
                file="model.safetensors" if facts.folder else facts.path.name,
                size_bytes=facts.size_bytes,
                is_default=True,
            )
        ]
        return FileDraft(
            canceled=False,
            token=picked.token,
            path=str(facts.path),
            folder=facts.folder,
            size_bytes=facts.size_bytes,
            entry=entry,
            warnings=facts.warnings,
        )

    async def import_file(self, body: ImportFileRequest) -> ModelEntry:
        picked = self.picker.claim(body.token)
        facts = await asyncio.to_thread(modelfiles.inspect_path, picked.path)
        model_id = self.catalog.new_id(body.name)
        entry = modelfiles.entry_for(
            facts,
            model_id,
            name=body.name,
            kind=body.kind,
            vendor=body.vendor,
            params_b=body.params_b,
            license=body.license,
            release_date=body.release_date,
            description=body.description,
            languages=body.languages,
        )
        destination = self.catalog.root(self._placeholder(entry))
        files = await asyncio.to_thread(modelfiles.import_files, facts, destination)
        entry = entry.model_copy(update={"files": files})
        model = self.catalog.add(entry, _comment(entry, "Imported from a file on this computer"))
        return self.snapshot(model)

    def _placeholder(self, entry: ModelEntry) -> CatalogModel:
        """A model object good enough for `Catalog.root()` before the entry is in the catalog."""
        return CatalogModel(entry)

    async def remove_model(self, model_id: str, body: RemoveModelRequest | None = None) -> Ack:
        model = self.catalog.get(model_id)
        if self.model_busy(model_id):
            raise RuntimeError("This model is part of an active run. Cancel the run first.")
        if self.downloads.active(model_id):
            raise RuntimeError("This model is downloading. Cancel the download first.")
        delete_files = bool(body and body.delete_files)
        if delete_files:
            await self.downloads.delete(model)
        removed, action = self.catalog.remove(model_id)
        if action == "hidden":
            message = f"{removed.entry.name} is hidden from the catalog. Bring it back any time."
        elif delete_files:
            message = f"{removed.entry.name} and its files were removed."
        else:
            message = f"{removed.entry.name} was removed from your catalog. Its files are still on disk."
        return Ack(message=message)

    def restore_model(self, model_id: str) -> ModelEntry:
        return self.snapshot(self.catalog.restore(model_id))

    def catalog_info(self) -> CatalogInfo:
        self.catalog.refresh()
        return CatalogInfo(
            folder=str(self.paths.catalog),
            hidden=[self.snapshot(model) for model in self.catalog.hidden.values()],
            problems=list(self.catalog.problems),
        )

    def snapshot(self, model: CatalogModel) -> ModelEntry:
        entry = self.catalog.snapshot(model)
        entry.download = self.downloads.state(model.id)
        return entry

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


def _comment(entry: ModelEntry, what: str) -> str:
    return f"{what} on {entry.release_date or 'the day it was added'}. Remove it with `bancada remove {entry.id}`."


__all__ = ["LOCAL_PUBLISHER", "HubError", "PickerError", "Services"]
