"""Model downloads from Hugging Face with progress, resume and cancel.

GGUF files go straight into LM Studio's models folder (``<publisher>/<repo>/<file>``,
the layout LM Studio indexes), GLiNER repositories into ``~/.bancada/models``.
LM Studio's own download API has no cancel and only works while its server is up,
so Bancada streams the files itself.
"""

from __future__ import annotations

import asyncio
import contextlib
import shutil
import time
from collections.abc import Callable
from dataclasses import dataclass, field
from typing import Any
from urllib.parse import quote

import httpx

from .catalog import Catalog, CatalogModel
from .events import EventBus
from .schemas import DownloadState

HF = "https://huggingface.co"
SKIP_SUFFIXES = (".png", ".jpg", ".jpeg", ".gif", ".webp", ".svg", ".mp4", ".pdf")
CHUNK = 1024 * 1024


class DownloadCanceled(Exception):
    pass


@dataclass
class Job:
    model_id: str
    state: DownloadState
    cancel: asyncio.Event = field(default_factory=asyncio.Event)
    task: asyncio.Task[None] | None = None


class Downloader:
    def __init__(self, catalog: Catalog, bus: EventBus, token: Callable[[], str | None]) -> None:
        self.catalog = catalog
        self.bus = bus
        self._token = token
        self.jobs: dict[str, Job] = {}

    def state(self, model_id: str) -> DownloadState | None:
        job = self.jobs.get(model_id)
        return job.state if job else None

    def active(self, model_id: str) -> bool:
        job = self.jobs.get(model_id)
        return bool(job and job.state.state == "running")

    def _headers(self) -> dict[str, str]:
        token = self._token()
        return {"Authorization": f"Bearer {token}"} if token else {}

    async def start(self, model: CatalogModel, quant: str | None) -> None:
        if model.entry.source == "file":
            raise ValueError(
                f"{model.entry.name} came from a file on this computer: there is nothing to download."
            )
        if self.active(model.id):
            return
        file = model.file(quant)
        label = file.file if model.entry.engine != "gliner2" else model.entry.hf_repo
        job = Job(model.id, DownloadState(file=label))
        self.jobs[model.id] = job
        job.task = asyncio.create_task(self._run(job, model, file.file), name=f"download:{model.id}")

    def cancel(self, model_id: str) -> bool:
        job = self.jobs.get(model_id)
        if not job or job.state.state != "running":
            return False
        job.cancel.set()
        return True

    def _publish(self, job: Job) -> None:
        self.bus.publish({"type": "download", "modelId": job.model_id, "download": job.state.dump()})

    async def _files(self, client: httpx.AsyncClient, model: CatalogModel, file: str) -> list[tuple[str, int]]:
        repo = model.entry.hf_repo
        if model.entry.engine != "gliner2":
            response = await client.get(f"{HF}/api/models/{repo}/tree/main", params={"recursive": "true"})
            response.raise_for_status()
            sizes = {item["path"]: int(item.get("size") or 0) for item in response.json() if item["type"] == "file"}
            if file not in sizes:
                raise FileNotFoundError(f"{file} is not in {repo}")
            return [(file, sizes[file])]
        response = await client.get(f"{HF}/api/models/{repo}/tree/main", params={"recursive": "true"})
        response.raise_for_status()
        return [
            (item["path"], int(item.get("size") or 0))
            for item in response.json()
            if item["type"] == "file" and not item["path"].lower().endswith(SKIP_SUFFIXES)
        ]

    async def _run(self, job: Job, model: CatalogModel, file: str) -> None:
        root = self.catalog.root(model)
        state = job.state
        last_publish = 0.0
        window: list[tuple[float, int]] = []
        try:
            async with httpx.AsyncClient(
                # `retries` covers a cold connection: the first TLS handshake can time out.
                transport=httpx.AsyncHTTPTransport(retries=2),
                headers=self._headers(),
                follow_redirects=True,
                timeout=httpx.Timeout(60, connect=20),
            ) as client:
                files = await self._files(client, model, file)
                state.total_bytes = sum(size for _, size in files)
                done_bytes = 0
                for path, size in files:
                    target = (root / path).resolve()
                    if root.resolve() not in target.parents:
                        raise ValueError(f"Refusing to write outside the model folder: {path}")
                    if target.exists() and (size == 0 or target.stat().st_size == size):
                        done_bytes += size
                        state.received_bytes = done_bytes
                        continue
                    target.parent.mkdir(parents=True, exist_ok=True)
                    part = target.with_name(target.name + ".part")
                    offset = part.stat().st_size if part.exists() else 0
                    headers = {"Range": f"bytes={offset}-"} if offset else {}
                    url = f"{HF}/{model.entry.hf_repo}/resolve/main/{quote(path)}"
                    async with client.stream("GET", url, headers=headers) as response:
                        if response.status_code == 416:  # already complete
                            offset = size
                        else:
                            response.raise_for_status()
                            if response.status_code != 206:
                                offset = 0
                            mode = "ab" if offset else "wb"
                            with part.open(mode) as fh:
                                received = offset
                                async for chunk in response.aiter_bytes(CHUNK):
                                    if job.cancel.is_set():
                                        raise DownloadCanceled
                                    fh.write(chunk)
                                    received += len(chunk)
                                    state.received_bytes = done_bytes + received
                                    now = time.monotonic()
                                    window.append((now, state.received_bytes))
                                    while window and now - window[0][0] > 3:
                                        window.pop(0)
                                    if len(window) > 1 and now > window[0][0]:
                                        state.bytes_per_sec = (window[-1][1] - window[0][1]) / (now - window[0][0])
                                    if now - last_publish > 0.25:
                                        last_publish = now
                                        self._publish(job)
                    if size and part.stat().st_size != size:
                        raise OSError(f"{path}: expected {size} bytes, got {part.stat().st_size}")
                    part.replace(target)
                    done_bytes += size
                    state.received_bytes = done_bytes
            state.state = "done"
            state.bytes_per_sec = None
        except DownloadCanceled:
            state.state = "canceled"
            for part in root.rglob("*.part"):
                with contextlib.suppress(OSError):
                    part.unlink()
        except Exception as exc:  # noqa: BLE001 - reported to the UI
            state.state = "error"
            state.error = _describe(exc)
        finally:
            self._publish(job)
            if state.state in ("done", "canceled"):
                self.jobs.pop(job.model_id, None)

    async def delete(self, model: CatalogModel) -> None:
        if self.active(model.id):
            raise RuntimeError("Cancel the download first.")
        root = self.catalog.root(model)
        if model.entry.engine == "gliner2":
            if root.exists():
                await asyncio.to_thread(shutil.rmtree, root)
            return
        for f in model.entry.files:
            path = self.catalog.file_path(model, f)
            for candidate in (path, path.with_name(path.name + ".part")):
                if candidate.exists():
                    candidate.unlink()
        with contextlib.suppress(OSError):
            root.rmdir()  # only when empty
            root.parent.rmdir()
        self.jobs.pop(model.id, None)


def _describe(exc: Exception) -> str:
    if isinstance(exc, httpx.HTTPStatusError):
        code = exc.response.status_code
        if code in (401, 403):
            return "Hugging Face refused the download (gated or private model). Add a token in Settings."
        if code == 404:
            return "File not found on Hugging Face."
        return f"Hugging Face returned HTTP {code}."
    if isinstance(exc, httpx.TransportError):
        return f"Network error: {exc.__class__.__name__}. Check your connection and retry (downloads resume)."
    message: Any = str(exc) or exc.__class__.__name__
    return str(message)[:300]
