"""HTTP API (contract: ``web/src/api/types.ts``) and the static web app."""

from __future__ import annotations

import asyncio
import json
from contextlib import asynccontextmanager
from pathlib import Path
from typing import Any, Literal
from urllib.parse import urlsplit

from fastapi import APIRouter, FastAPI, Request
from fastapi.exceptions import RequestValidationError
from fastapi.responses import FileResponse, JSONResponse, Response, StreamingResponse
from starlette.exceptions import HTTPException as StarletteHTTPException

from . import __version__
from . import tasks as T
from .app import Services
from .engines.lmstudio import LMStudioError
from .hub import HubError
from .picker import PickerError
from .schemas import (
    Ack,
    AddModelRequest,
    DownloadRequest,
    Health,
    ImportFileRequest,
    PickFileRequest,
    RemoveModelRequest,
    RunRequest,
    SettingsUpdate,
)
from .store import export_csv, export_markdown

LOOPBACK = {"127.0.0.1", "localhost", "::1"}
DEV_PORTS = {5173, 4173}
CSP = (
    "default-src 'self'; script-src 'self'; style-src 'self'; img-src 'self' data: blob:; "
    "font-src 'self' data:; connect-src 'self'; frame-ancestors 'none'; base-uri 'self'; form-action 'self'"
)


def web_root() -> Path | None:
    packaged = Path(__file__).parent / "web"
    if (packaged / "index.html").exists():
        return packaged
    repo = Path(__file__).resolve().parents[2] / "web" / "dist"
    if (repo / "index.html").exists():
        return repo
    return None


class WebBuild:
    """The built web app, served from an index of its own files.

    A request path is only ever a key into that index, never part of a filesystem path,
    so nothing outside the build can be served. The index is rebuilt whenever
    `index.html` changes, which every `npm run build` does.
    """

    def __init__(self, root: Path) -> None:
        self.root = root
        self.index_html = root / "index.html"
        self._stamp: int | None = None
        self._files: dict[str, Path] = {}

    def ready(self) -> bool:
        return self.index_html.is_file()

    def lookup(self, path: str) -> Path | None:
        try:
            stamp = self.index_html.stat().st_mtime_ns
        except OSError:
            return None
        if stamp != self._stamp:
            self._files = {
                file.relative_to(self.root).as_posix(): file for file in self.root.rglob("*") if file.is_file()
            }
            self._stamp = stamp
        return self._files.get(path)


def _error(status: int, message: str, code: str, hint: str | None = None) -> JSONResponse:
    body: dict[str, Any] = {"error": message, "code": code}
    if hint:
        body["hint"] = hint
    return JSONResponse(body, status_code=status)


def _hostname(host_header: str) -> str:
    host = host_header.strip().lower()
    if host.startswith("["):
        return host[1 : host.find("]")] if "]" in host else host
    return host.rsplit(":", 1)[0] if host.count(":") == 1 else host


def create_app(services: Services, dev: bool = False, allow_remote: bool = False) -> FastAPI:
    @asynccontextmanager
    async def lifespan(_: FastAPI):  # type: ignore[no-untyped-def]
        await services.start()
        try:
            yield
        finally:
            await services.stop()

    app = FastAPI(
        title="Bancada",
        version=__version__,
        lifespan=lifespan,
        docs_url="/api/docs",
        openapi_url="/api/openapi.json",
        redoc_url=None,
    )

    # ------------------------------------------------------------------ security

    @app.middleware("http")
    async def guard(request: Request, call_next):  # type: ignore[no-untyped-def]
        host = request.headers.get("host", "")
        if not allow_remote and _hostname(host) not in LOOPBACK:
            return _error(403, "This host name is not allowed.", "forbidden_host", "Open Bancada at http://127.0.0.1.")
        if request.method not in ("GET", "HEAD", "OPTIONS"):
            if request.headers.get("sec-fetch-site") == "cross-site":
                return _error(403, "Cross-site request blocked.", "forbidden_origin")
            origin = request.headers.get("origin")
            if origin is not None:
                parsed = urlsplit(origin)
                same = parsed.netloc.lower() == host.lower()
                dev_ok = dev and (parsed.hostname or "") in LOOPBACK and parsed.port in DEV_PORTS
                if not (same or dev_ok):
                    return _error(403, "Cross-origin request blocked.", "forbidden_origin")
            if request.url.path.startswith("/api/"):
                content_type = request.headers.get("content-type", "").split(";")[0].strip().lower()
                if content_type != "application/json":
                    return _error(
                        415,
                        "Send JSON (Content-Type: application/json).",
                        "bad_request",
                        "Mutating requests must be JSON so browsers enforce CORS.",
                    )
        response = await call_next(request)
        response.headers.setdefault("X-Content-Type-Options", "nosniff")
        response.headers.setdefault("Referrer-Policy", "no-referrer")
        response.headers.setdefault("X-Frame-Options", "DENY")
        if not request.url.path.startswith("/api/"):
            response.headers.setdefault("Content-Security-Policy", CSP)
        return response

    # ------------------------------------------------------------------ errors

    @app.exception_handler(KeyError)
    async def not_found(_: Request, exc: KeyError) -> JSONResponse:
        return _error(404, str(exc.args[0]) if exc.args else "Not found.", "not_found")

    @app.exception_handler(ValueError)
    async def bad_request(_: Request, exc: ValueError) -> JSONResponse:
        return _error(400, str(exc), "bad_request")

    @app.exception_handler(RuntimeError)
    async def busy(_: Request, exc: RuntimeError) -> JSONResponse:
        return _error(409, str(exc), "busy")

    @app.exception_handler(LMStudioError)
    async def engine_error(_: Request, exc: LMStudioError) -> JSONResponse:
        return _error(503, str(exc), exc.code, exc.hint)

    @app.exception_handler(HubError)
    async def hub_error(_: Request, exc: HubError) -> JSONResponse:
        return _error(exc.status, exc.message, exc.code, exc.hint)

    @app.exception_handler(PickerError)
    async def picker_error(_: Request, exc: PickerError) -> JSONResponse:
        return _error(exc.status, exc.message, exc.code, exc.hint)

    @app.exception_handler(RequestValidationError)
    async def invalid(_: Request, exc: RequestValidationError) -> JSONResponse:
        first = exc.errors()[0] if exc.errors() else {}
        where = ".".join(str(p) for p in first.get("loc", []) if p != "body")
        message = first.get("msg", "Invalid request")
        return _error(422, f"{where}: {message}" if where else message, "bad_request")

    @app.exception_handler(StarletteHTTPException)
    async def http_error(_: Request, exc: StarletteHTTPException) -> JSONResponse:
        code = "not_found" if exc.status_code == 404 else f"http_{exc.status_code}"
        return _error(exc.status_code, str(exc.detail), code)

    # ------------------------------------------------------------------ API

    api = APIRouter(prefix="/api")

    @api.get("/health")
    async def health() -> dict[str, Any]:
        return Health(ok=True, version=__version__).dump()

    @api.get("/system")
    async def system() -> dict[str, Any]:
        return (await services.system()).dump()

    @api.get("/telemetry")
    async def telemetry() -> list[dict[str, Any]]:
        return [s.dump() for s in services.telemetry.history]

    @api.get("/engines")
    async def engines() -> list[dict[str, Any]]:
        lmstudio = await services.lmstudio.status()
        gliner = await asyncio.to_thread(services.gliner.status)
        return [lmstudio.dump(), gliner.dump()]

    @api.post("/engines/{engine_id}/start")
    async def start_engine(engine_id: str) -> dict[str, Any]:
        if engine_id == "lmstudio":
            services.start_lmstudio()
            return Ack(message="Starting LM Studio…").dump()
        if engine_id == "gliner2":
            return Ack(message="GLiNER2 runs inside Bancada: nothing to start.").dump()
        raise KeyError(f"Unknown engine '{engine_id}'")

    @api.get("/models")
    async def models() -> list[dict[str, Any]]:
        entries = await asyncio.to_thread(services.models)
        return [e.dump() for e in entries]

    @api.post("/models/inspect")
    async def inspect_model(body: AddModelRequest) -> dict[str, Any]:
        draft = await services.inspect_model(body.url, body.kind)
        return draft.dump()

    @api.post("/models")
    async def add_model(body: AddModelRequest) -> dict[str, Any]:
        return (await services.add_model(body)).dump()

    @api.post("/models/pick-file")
    async def pick_file(body: PickFileRequest | None = None) -> dict[str, Any]:
        draft = await services.pick_file(bool(body and body.folder))
        return draft.dump()

    @api.post("/models/import")
    async def import_file(body: ImportFileRequest) -> dict[str, Any]:
        return (await services.import_file(body)).dump()

    @api.post("/models/{model_id}/remove")
    async def remove_model(model_id: str, body: RemoveModelRequest | None = None) -> dict[str, Any]:
        return (await services.remove_model(model_id, body)).dump()

    @api.post("/models/{model_id}/restore")
    async def restore_model(model_id: str) -> dict[str, Any]:
        entry = await asyncio.to_thread(services.restore_model, model_id)
        return entry.dump()

    @api.get("/catalog")
    async def catalog() -> dict[str, Any]:
        return (await asyncio.to_thread(services.catalog_info)).dump()

    @api.post("/models/{model_id}/download")
    async def download(model_id: str, body: DownloadRequest | None = None) -> dict[str, Any]:
        model = services.catalog.get(model_id)
        await services.downloads.start(model, body.quant if body else None)
        return Ack(message=f"Downloading {model.entry.name}…").dump()

    @api.post("/models/{model_id}/cancel-download")
    async def cancel_download(model_id: str) -> dict[str, Any]:
        services.catalog.get(model_id)
        if not services.downloads.cancel(model_id):
            raise ValueError("There is no download in progress for this model.")
        return Ack(message="Download canceled.").dump()

    @api.delete("/models/{model_id}")
    async def delete_model(model_id: str) -> dict[str, Any]:
        model = services.catalog.get(model_id)
        if services.model_busy(model_id):
            raise RuntimeError("This model is part of an active run. Cancel the run first.")
        await services.downloads.delete(model)
        return Ack(message=f"{model.entry.name} removed from disk.").dump()

    @api.get("/tasks")
    async def tasks() -> list[dict[str, Any]]:
        return [t.info().dump() for t in T.TASKS]

    @api.get("/runs")
    async def runs() -> list[dict[str, Any]]:
        summaries = {s.id: s for s in services.store.summaries()}
        for run in services.runner.live.values():
            summaries[run.id] = run.summary()
        ordered = sorted(summaries.values(), key=lambda s: s.created_at, reverse=True)
        return [s.dump() for s in ordered]

    @api.post("/runs")
    async def create_run(body: RunRequest) -> dict[str, Any]:
        return (await services.runner.submit(body)).dump()

    @api.get("/runs/{run_id}")
    async def run_detail(run_id: str) -> dict[str, Any]:
        return services.runner.get(run_id).dump()

    @api.post("/runs/{run_id}/cancel")
    async def cancel_run(run_id: str) -> dict[str, Any]:
        services.runner.cancel(run_id)
        return Ack(message="Canceling…").dump()

    @api.delete("/runs/{run_id}")
    async def delete_run(run_id: str) -> dict[str, Any]:
        if run_id in services.runner.live:
            raise RuntimeError("This run is still active. Cancel it first.")
        services.store.delete(run_id)
        return Ack(message="Run deleted.").dump()

    @api.get("/runs/{run_id}/export")
    async def export(run_id: str, format: Literal["json", "csv", "md"] = "json") -> Response:
        run = services.runner.get(run_id)
        names = {t.id: t.name for t in T.TASKS}
        if format == "csv":
            content, media = export_csv(run), "text/csv; charset=utf-8"
        elif format == "md":
            content, media = export_markdown(run, names), "text/markdown; charset=utf-8"
        else:
            content, media = json.dumps(run.dump(), indent=2, ensure_ascii=False), "application/json"
        filename = f"bancada-{run.id}.{format}"
        return Response(
            content,
            media_type=media,
            headers={"Content-Disposition": f'attachment; filename="{filename}"'},
        )

    @api.get("/leaderboard")
    async def leaderboard() -> list[dict[str, Any]]:
        params = await asyncio.to_thread(services.catalog.params)
        board = await asyncio.to_thread(services.store.leaderboard, params)
        return [e.dump() for e in board]

    @api.get("/settings")
    async def get_settings() -> dict[str, Any]:
        return services.settings.get().dump()

    @api.put("/settings")
    async def put_settings(body: SettingsUpdate) -> dict[str, Any]:
        return services.settings.update(body).dump()

    @api.get("/events")
    async def events() -> StreamingResponse:
        return StreamingResponse(
            services.bus.stream({"type": "hello", "version": __version__}),
            media_type="text/event-stream",
            headers={"Cache-Control": "no-cache", "X-Accel-Buffering": "no"},
        )

    @api.api_route("/{rest:path}", methods=["GET", "POST", "PUT", "DELETE"])
    async def api_not_found(rest: str) -> JSONResponse:
        return _error(404, f"Unknown endpoint /api/{rest}", "not_found")

    app.include_router(api)

    # ------------------------------------------------------------------ web app

    root = web_root()
    web = WebBuild(root) if root is not None else None

    @app.get("/{path:path}", include_in_schema=False)
    async def spa(path: str) -> Response:
        if web is None or not web.ready():
            return JSONResponse(
                {
                    "error": "The web app is not built.",
                    "code": "web_missing",
                    "hint": "Run `npm ci && npm run build` inside web/, or install a released wheel.",
                },
                status_code=503,
            )
        found = web.lookup(path)
        if found is not None and found != web.index_html:
            headers = {"Cache-Control": "public, max-age=31536000, immutable"} if path.startswith("assets/") else {}
            return FileResponse(found, headers=headers)
        return FileResponse(web.index_html, headers={"Cache-Control": "no-cache"})

    return app
