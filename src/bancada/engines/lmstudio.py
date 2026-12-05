"""Client for LM Studio (https://lmstudio.ai), the engine that runs LLMs and native
"System One" decision models for Bancada.

Bancada never implements inference: it talks to LM Studio's local server
(REST API v1 + OpenAI-compatible endpoints) and uses its official ``lms`` CLI for
the few operations the REST API does not expose (full GPU offload and parallel
slots at load time, runtime selection, starting the server).
"""

from __future__ import annotations

import asyncio
import json
import os
import re
import sys
import time
from collections.abc import Callable
from dataclasses import dataclass, field
from pathlib import Path
from typing import Any

import httpx

from ..schemas import EngineStatus, LmStudioSettings

DOWNLOAD_URL = "https://lmstudio.ai/download"
ANSI = re.compile(r"\x1b\[[0-9;?]*[ -/]*[@-~]")
LOAD_TIME = re.compile(r"loaded successfully in ([\d.]+)\s*s", re.IGNORECASE)
_NO_WINDOW = 0x08000000 if sys.platform == "win32" else 0


def _error_message(payload: Any) -> str | None:
    """The message of an LM Studio error body: {"error": "..."} or {"error": {"message": "..."}}."""
    if not isinstance(payload, dict) or "error" not in payload:
        return None
    error = payload["error"]
    if isinstance(error, dict):
        return str(error.get("message") or error)
    return str(error)


class LMStudioError(RuntimeError):
    def __init__(self, message: str, code: str = "engine_error", hint: str | None = None) -> None:
        super().__init__(message)
        self.code = code
        self.hint = hint


@dataclass
class ChatResult:
    text: str
    reasoning: str = ""
    stats: dict[str, Any] = field(default_factory=dict)
    latency_ms: float = 0.0


@dataclass
class LoadResult:
    identifier: str
    load_s: float
    config: dict[str, Any]


def lmstudio_home() -> Path:
    return Path(os.environ.get("LMSTUDIO_HOME") or Path.home() / ".lmstudio")


class LMStudio:
    def __init__(self, settings: Callable[[], LmStudioSettings]) -> None:
        self._settings = settings
        self._client: httpx.AsyncClient | None = None
        self.busy = False

    # ------------------------------------------------------------------ plumbing

    @property
    def base_url(self) -> str:
        return self._settings().base_url.rstrip("/")

    @property
    def client(self) -> httpx.AsyncClient:
        if self._client is None or self._client.is_closed:
            limits = httpx.Limits(max_connections=128, max_keepalive_connections=64)
            self._client = httpx.AsyncClient(timeout=httpx.Timeout(600, connect=5), limits=limits)
        return self._client

    async def aclose(self) -> None:
        if self._client is not None:
            await self._client.aclose()

    async def _post(self, path: str, body: dict[str, Any], timeout: float | None = None) -> dict[str, Any]:
        try:
            response = await self.client.post(f"{self.base_url}{path}", json=body, timeout=timeout or 600)
        except httpx.ConnectError as exc:
            raise LMStudioError(
                "LM Studio server is not reachable.",
                "engine_offline",
                "Start it from Bancada (Overview > Engines) or run `lms server start`.",
            ) from exc
        try:
            payload = response.json()
        except ValueError:
            payload = None
        message = _error_message(payload)
        if response.status_code >= 400:
            message = message or response.text
            raise LMStudioError(f"LM Studio returned {response.status_code}: {message[:400]}", "engine_error")
        if message is not None or not isinstance(payload, dict):
            # LM Studio answers unknown routes with HTTP 200 and {"error": "Unexpected endpoint ..."}.
            raise LMStudioError(
                f"LM Studio could not serve {path}: {(message or response.text)[:400]}",
                "engine_error",
                "Update LM Studio (Settings > Updates) and its runtime (`lms runtime update`).",
            )
        return payload

    async def _get(self, path: str, timeout: float = 10) -> dict[str, Any]:
        try:
            response = await self.client.get(f"{self.base_url}{path}", timeout=timeout)
        except httpx.HTTPError as exc:
            raise LMStudioError("LM Studio server is not reachable.", "engine_offline") from exc
        response.raise_for_status()
        return response.json()

    # ------------------------------------------------------------------ install / status

    def cli_path(self) -> Path | None:
        exe = "lms.exe" if sys.platform == "win32" else "lms"
        candidate = lmstudio_home() / "bin" / exe
        if candidate.exists():
            return candidate
        from shutil import which

        found = which("lms")
        return Path(found) if found else None

    def app_path(self) -> Path | None:
        info = lmstudio_home() / ".internal" / "app-install-location.json"
        try:
            path = Path(json.loads(info.read_text(encoding="utf-8"))["path"])
            if path.exists():
                return path
        except (OSError, ValueError, KeyError):
            pass
        defaults = {
            "win32": [Path(os.environ.get("LOCALAPPDATA", "")) / "Programs" / "LM Studio" / "LM Studio.exe"],
            "darwin": [Path("/Applications/LM Studio.app")],
        }.get(sys.platform, [])
        return next((p for p in defaults if p.exists()), None)

    def version(self) -> str | None:
        app = self.app_path()
        if app is None:
            return None
        root = app if app.is_dir() else app.parent
        for candidate in (
            root / "resources" / "app" / "package.json",
            root / "Contents" / "Resources" / "app" / "package.json",
        ):
            try:
                return str(json.loads(candidate.read_text(encoding="utf-8"))["version"])
            except (OSError, ValueError, KeyError):
                continue
        return None

    def selected_runtime(self) -> tuple[str, str] | None:
        """Return (engine name, version) of the GGUF runtime selected in LM Studio."""
        prefs = lmstudio_home() / ".internal" / "backend-preferences-v2.json"
        try:
            data = json.loads(prefs.read_text(encoding="utf-8"))
            name = data["formatDefaults"]["gguf"]
            return name, str(data.get("versions", {}).get(name, ""))
        except (OSError, ValueError, KeyError):
            return None

    @staticmethod
    def describe_runtime(name: str, version: str) -> tuple[str, bool]:
        lowered = name.lower()
        if "cuda13" in lowered:
            accel, gpu = "CUDA 13", True
        elif "cuda12" in lowered:
            accel, gpu = "CUDA 12", True
        elif "cuda" in lowered:
            accel, gpu = "CUDA", True
        elif "vulkan" in lowered:
            accel, gpu = "Vulkan", True
        elif "rocm" in lowered:
            accel, gpu = "ROCm", True
        elif "metal" in lowered or "mlx" in lowered or "mac" in lowered:
            accel, gpu = "Metal", True
        else:
            accel, gpu = "CPU", False
        engine = "MLX" if "mlx" in lowered else "llama.cpp"
        return f"{engine} {version} · {accel}".strip(), gpu

    async def reachable(self, timeout: float = 1.5) -> bool:
        try:
            response = await self.client.get(f"{self.base_url}/api/v1/models", timeout=timeout)
            return response.status_code == 200
        except httpx.HTTPError:
            return False

    async def status(self) -> EngineStatus:
        app, cli = self.app_path(), self.cli_path()
        installed = app is not None or cli is not None
        running = await self.reachable()
        runtime = self.selected_runtime()
        backend, gpu_ready = (None, None)
        if runtime:
            backend, gpu_ready = self.describe_runtime(*runtime)
        details = None
        if not installed:
            details = "LM Studio is not installed. Install it, open it once, then come back."
        elif runtime is None:
            details = "No inference runtime selected. Starting the engine installs the best GPU runtime."
        elif not running:
            details = "LM Studio is installed but its local server is off."
        return EngineStatus(
            id="lmstudio",
            name="LM Studio",
            purpose="LLMs + native decision models (GGUF)",
            installed=installed,
            running=running,
            busy=self.busy,
            version=self.version(),
            backend=backend,
            gpu_ready=gpu_ready,
            url=self.base_url if running else None,
            path=str(app or cli) if installed else None,
            download_url=DOWNLOAD_URL,
            details=details,
        )

    async def lms(self, *args: str, timeout: float = 300) -> str:
        cli = self.cli_path()
        if cli is None:
            raise LMStudioError(
                "The LM Studio CLI (lms) was not found.",
                "engine_missing",
                f"Install LM Studio from {DOWNLOAD_URL} and open it once so it installs `lms`.",
            )
        proc = await asyncio.create_subprocess_exec(
            str(cli),
            *args,
            stdout=asyncio.subprocess.PIPE,
            stderr=asyncio.subprocess.STDOUT,
            creationflags=_NO_WINDOW,
        )
        try:
            out, _ = await asyncio.wait_for(proc.communicate(), timeout=timeout)
        except TimeoutError as exc:
            proc.kill()
            raise LMStudioError(f"`lms {' '.join(args)}` timed out after {timeout:.0f}s.") from exc
        text = ANSI.sub("", out.decode("utf-8", errors="replace")).replace("\r", "\n")
        if proc.returncode != 0:
            tail = "\n".join(line for line in text.splitlines() if line.strip())[-600:]
            raise LMStudioError(f"`lms {' '.join(args)}` failed: {tail}")
        return text

    async def ensure_gpu_runtime(self, progress: Callable[[str], None]) -> None:
        """Make sure a llama.cpp runtime is installed and selected, preferring CUDA 13 > 12 > Vulkan."""
        current = self.selected_runtime()
        if current and self.describe_runtime(*current)[1]:
            return
        progress("Looking for the best GPU runtime for LM Studio…")
        listing = await self.lms("runtime", "get", "--list", timeout=180)
        names = [line.split()[0] for line in listing.splitlines() if line.strip().startswith("llama.cpp")]
        preference = ["cuda13", "cuda12", "nvidia-cuda", "rocm", "vulkan", "metal", "mlx"]
        chosen = next((n for key in preference for n in names if key in n), names[0] if names else None)
        if chosen is None:
            raise LMStudioError("LM Studio offered no llama.cpp runtime for this machine.")
        progress(f"Installing runtime {chosen} (this happens once)…")
        await self.lms("runtime", "get", chosen, "-y", timeout=1800)
        await self.lms("runtime", "select", chosen, "--latest", timeout=120)

    async def start(self, progress: Callable[[str], None]) -> None:
        """Start LM Studio's local server (and its background service) through `lms`."""
        self.busy = True
        try:
            if await self.reachable():
                progress("LM Studio server is already running.")
            else:
                progress("Starting LM Studio server…")
                await self.lms("server", "start", timeout=240)
            await self.ensure_gpu_runtime(progress)
            for _ in range(40):
                if await self.reachable(timeout=3):
                    progress("LM Studio is ready.")
                    return
                await asyncio.sleep(0.5)
            raise LMStudioError("LM Studio did not answer after starting.", "engine_offline")
        finally:
            self.busy = False

    # ------------------------------------------------------------------ models

    async def models(self) -> list[dict[str, Any]]:
        return (await self._get("/api/v1/models")).get("models", [])

    async def local_models(self) -> list[dict[str, Any]]:
        """`lms ls --json`: downloaded models with their relative paths (publisher/repo/file)."""
        try:
            return json.loads(await self.lms("ls", "--json", timeout=120))
        except (LMStudioError, ValueError):
            return []

    @staticmethod
    def match_local(local: list[dict[str, Any]], hf_repo: str, file: str) -> dict[str, Any] | None:
        want = f"{hf_repo}/{file}".lower()
        for entry in local:
            path = str(entry.get("path") or entry.get("indexedModelIdentifier") or "").replace("\\", "/")
            if path.lower() == want:
                return entry
        return None

    @staticmethod
    def load_ref(entry: dict[str, Any], quant: str) -> str:
        """The key `lms load` accepts for a downloaded file (a variant key when several quants exist)."""
        key = str(entry.get("modelKey"))
        variants = entry.get("variants") or []
        if len(variants) > 1:
            wanted = quant.lower()
            for variant in variants:
                name = variant if isinstance(variant, str) else str(variant.get("modelKey") or variant.get("key") or "")
                if name.lower().endswith(("@" + wanted, wanted)):
                    return name
        return key

    async def instance(self, identifier: str) -> dict[str, Any]:
        """The /api/v1/models entry that holds the loaded instance `identifier`."""
        for model in await self.models():
            for loaded in model.get("loaded_instances") or []:
                if loaded.get("id") == identifier:
                    return model
        return {}

    def models_dir(self) -> Path:
        settings = lmstudio_home() / "settings.json"
        try:
            folder = json.loads(settings.read_text(encoding="utf-8")).get("downloadsFolder")
            if folder:
                return Path(folder)
        except (OSError, ValueError):
            pass
        return lmstudio_home() / "models"

    async def download(self, hf_repo: str, quant: str | None) -> dict[str, Any]:
        body: dict[str, Any] = {"model": f"https://huggingface.co/{hf_repo}"}
        if quant:
            body["quantization"] = quant
        return await self._post("/api/v1/models/download", body, timeout=120)

    async def download_status(self, job_id: str) -> dict[str, Any]:
        return await self._get(f"/api/v1/models/download/status/{job_id}")

    async def load(self, model_ref: str, identifier: str, context_length: int, parallel: int) -> LoadResult:
        """Load with full GPU offload and `parallel` concurrent slots (continuous batching)."""
        await self.unload(identifier, missing_ok=True)
        started = time.perf_counter()
        out = await self.lms(
            "load",
            model_ref,
            "--gpu",
            "max",
            "--context-length",
            str(context_length),
            "--parallel",
            str(parallel),
            "--identifier",
            identifier,
            "-y",
            timeout=900,
        )
        match = LOAD_TIME.search(out)
        load_s = float(match.group(1)) if match else time.perf_counter() - started
        config: dict[str, Any] = {}
        for model in await self.models():
            for instance in model.get("loaded_instances") or []:
                if instance.get("id") == identifier:
                    config = dict(instance.get("config") or {})
                    config["gpu_offload"] = "max"
        return LoadResult(identifier=identifier, load_s=load_s, config=config)

    async def unload(self, identifier: str, missing_ok: bool = False) -> None:
        try:
            await self._post("/api/v1/models/unload", {"instance_id": identifier}, timeout=120)
        except LMStudioError:
            if not missing_ok:
                raise

    async def unload_all(self) -> list[str]:
        unloaded: list[str] = []
        try:
            models = await self.models()
        except LMStudioError:
            return unloaded
        for model in models:
            for instance in model.get("loaded_instances") or []:
                await self.unload(instance["id"], missing_ok=True)
                unloaded.append(instance["id"])
        return unloaded

    # ------------------------------------------------------------------ inference

    async def chat(
        self,
        identifier: str,
        prompt: str,
        *,
        max_tokens: int,
        reasoning: str | None = "off",
        system: str | None = None,
        temperature: float = 0.0,
    ) -> ChatResult:
        """Native /api/v1/chat: returns text plus LM Studio's own speed stats."""
        body: dict[str, Any] = {
            "model": identifier,
            "input": prompt,
            "temperature": temperature,
            "max_output_tokens": max_tokens,
            "store": False,
        }
        if reasoning:
            body["reasoning"] = reasoning
        if system:
            body["system_prompt"] = system
        started = time.perf_counter()
        data = await self._post("/api/v1/chat", body)
        latency = (time.perf_counter() - started) * 1000
        text, thought = [], []
        for item in data.get("output", []):
            if item.get("type") == "message":
                text.append(str(item.get("content") or ""))
            elif item.get("type") == "reasoning":
                thought.append(str(item.get("content") or ""))
        return ChatResult("".join(text).strip(), "".join(thought), data.get("stats") or {}, latency)

    async def choose(
        self,
        identifier: str,
        prompt: str,
        options: list[str],
        *,
        multi: bool = False,
        reasoning_off: bool = True,
        max_tokens: int = 64,
        system: str | None = None,
    ) -> tuple[list[str], float, dict[str, Any]]:
        """Constrained answer through structured output (llama.cpp grammar inside LM Studio).

        Returns the chosen option(s), latency in ms and the usage block.
        """
        item_schema: dict[str, Any] = {"type": "string", "enum": options}
        answer_schema: dict[str, Any] = (
            {"type": "array", "items": item_schema, "uniqueItems": True} if multi else item_schema
        )
        messages = [{"role": "system", "content": system}] if system else []
        messages.append({"role": "user", "content": prompt})
        body: dict[str, Any] = {
            "model": identifier,
            "messages": messages,
            "temperature": 0,
            "max_tokens": max_tokens,
            "response_format": {
                "type": "json_schema",
                "json_schema": {
                    "name": "answer",
                    "strict": True,
                    "schema": {
                        "type": "object",
                        "properties": {"answer": answer_schema},
                        "required": ["answer"],
                        "additionalProperties": False,
                    },
                },
            },
        }
        if reasoning_off:
            body["reasoning_effort"] = "none"
        started = time.perf_counter()
        data = await self._post("/v1/chat/completions", body)
        latency = (time.perf_counter() - started) * 1000
        content = (data.get("choices") or [{}])[0].get("message", {}).get("content") or ""
        try:
            answer = json.loads(content).get("answer")
        except (ValueError, AttributeError):
            answer = None
        if answer is None:
            chosen: list[str] = []
        elif isinstance(answer, list):
            chosen = [str(a) for a in answer]
        else:
            chosen = [str(answer)]
        return chosen, latency, data.get("usage") or {}

    async def systemone(
        self, identifier: str, state: str, questions: dict[str, dict[str, Any]]
    ) -> tuple[dict[str, Any], float]:
        """Ask a native decision model through the TypeSafe/Jev "System One" API."""
        started = time.perf_counter()
        data = await self._post("/v1/systemone", {"model": identifier, "state": state, "questions": questions})
        return data.get("answers") or {}, (time.perf_counter() - started) * 1000
