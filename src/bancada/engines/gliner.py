"""GLiNER2 decision models, run in-process through the official ``gliner2`` library.

Neither LM Studio nor Ollama can run GLiNER (it is a DeBERTa-style encoder with
span/classification heads, not a GGUF decoder), so Bancada calls the library that
Fastino ships for it. All heavy calls are synchronous and must run in a worker
thread (``asyncio.to_thread``).
"""

from __future__ import annotations

import gc
import importlib.metadata
import logging
import sys
import threading
import time
from dataclasses import dataclass
from typing import Any

from ..schemas import EngineStatus

log = logging.getLogger(__name__)


@dataclass
class Head:
    """One decision to make about a text (a 'classification head')."""

    name: str
    labels: list[str]
    multi_label: bool = False
    prompt: str | None = None
    threshold: float = 0.5  # gliner2's default cls_threshold, as in Fastino's reference scoring


def _version(package: str) -> str | None:
    try:
        return importlib.metadata.version(package)
    except importlib.metadata.PackageNotFoundError:
        return None


def _torch_loaded() -> bool:
    """True when PyTorch is already in memory (it costs ~450 MB; a long-lived server should not pay it idle)."""
    return "torch" in sys.modules


class GlinerRuntime:
    def __init__(self) -> None:
        self._lock = threading.Lock()
        self.model: Any = None
        self.model_id: str | None = None
        self.device: str | None = None
        self.dtype: str | None = None
        self._torch_info: dict[str, Any] | None = None
        self.busy = False

    # ------------------------------------------------------------------ status

    def torch_info(self) -> dict[str, Any]:
        """Import torch lazily (2-3 s) and describe the accelerator."""
        if self._torch_info is not None:
            return self._torch_info
        info: dict[str, Any] = {"torch": None, "cuda": None, "device": "cpu", "gpu": None, "bf16": False}
        try:
            import torch

            info["torch"] = torch.__version__
            info["cuda"] = torch.version.cuda
            if torch.cuda.is_available():
                info["device"] = "cuda"
                info["gpu"] = torch.cuda.get_device_name(0)
                info["bf16"] = bool(torch.cuda.is_bf16_supported())
            elif getattr(torch.backends, "mps", None) and torch.backends.mps.is_available():
                info["device"] = "mps"
                info["gpu"] = "Apple Silicon (MPS)"
        except Exception as exc:  # noqa: BLE001
            info["error"] = str(exc)
        self._torch_info = info
        return info

    def status(self, probe: bool = False) -> EngineStatus:
        """Engine state. Without ``probe`` it never imports PyTorch, so an idle server stays small."""
        gliner = _version("gliner2")
        warm = probe or _torch_loaded()
        info = self.torch_info() if (gliner and warm) else {}
        installed = bool(gliner)
        backend = None
        if info.get("torch"):
            accel = f"CUDA {info['cuda']}" if info.get("device") == "cuda" else info.get("device", "cpu").upper()
            backend = f"PyTorch {str(info['torch']).split('+')[0]} · {accel}"
        details = None
        if not installed:
            details = "Install the Python dependencies with `uv sync` (gliner2 + PyTorch)."
        elif not warm:
            details = "Idle: PyTorch loads on the first GLiNER2 run."
        elif info.get("device") == "cpu":
            details = "PyTorch has no GPU here: GLiNER models will run on the CPU."
        elif self.model_id:
            details = f"Loaded: {self.model_id} ({self.device}, {self.dtype})"
        return EngineStatus(
            id="gliner2",
            name="GLiNER2 · PyTorch",
            purpose="GLiNER decision models (in-process)",
            installed=installed,
            running=installed,
            busy=self.busy,
            version=gliner,
            backend=backend,
            gpu_ready=(info.get("device") in ("cuda", "mps")) if warm else None,
            details=details,
        )

    def versions(self) -> dict[str, str]:
        info = self._torch_info if _torch_loaded() else {}
        out = {
            "gliner2": _version("gliner2") or "-",
            # The package version is enough here; importing torch just to print its version would cost 450 MB.
            "torch": str(info.get("torch") or _version("torch") or "-"),
            "transformers": _version("transformers") or "-",
        }
        if info.get("cuda"):
            out["torch CUDA"] = str(info["cuda"])
        return out

    # ------------------------------------------------------------------ lifecycle

    def _resolve_dtype(self, preference: str) -> Any:
        import torch

        info = self.torch_info()
        if info["device"] == "cpu":
            return torch.float32
        if preference == "fp32":
            return torch.float32
        if preference == "fp16":
            return torch.float16
        if preference == "bf16":
            return torch.bfloat16
        return torch.bfloat16 if info.get("bf16") else torch.float16

    def load(self, model_id: str, path: str, dtype_preference: str = "auto") -> dict[str, Any]:
        with self._lock:
            self._unload_locked()
            import torch
            from gliner2 import AutoExtractor

            info = self.torch_info()
            device = info["device"]
            if device == "cuda":
                torch.cuda.reset_peak_memory_stats()
                before = torch.cuda.memory_allocated()
            started = time.perf_counter()
            _quiet_transformers()
            model = AutoExtractor.from_pretrained(path)
            dtype = self._resolve_dtype(dtype_preference)
            model = model.to(device)
            if dtype != torch.float32:
                model = model.to(dtype=dtype)
            model.eval()
            elapsed = time.perf_counter() - started
            self.model, self.model_id, self.device = model, model_id, device
            self.dtype = str(dtype).replace("torch.", "")
            vram = None
            if device == "cuda":
                vram = int(torch.cuda.memory_allocated() - before)
            return {"ms": int(elapsed * 1000), "device": device, "dtype": self.dtype, "vram_bytes": vram}

    def _unload_locked(self) -> None:
        if self.model is None:
            return
        self.model = None
        self.model_id = None
        gc.collect()
        try:
            import torch

            if torch.cuda.is_available():
                torch.cuda.empty_cache()
        except Exception as exc:  # noqa: BLE001 - freeing memory is best effort
            log.debug("empty_cache failed: %s", exc)

    def unload(self) -> None:
        with self._lock:
            self._unload_locked()

    # ------------------------------------------------------------------ inference

    def _schema(self, heads: list[Head]) -> Any:
        schema = self.model.create_schema()
        for head in heads:
            kwargs: dict[str, Any] = {}
            if head.multi_label:
                kwargs["multi_label"] = True
                kwargs["cls_threshold"] = head.threshold
            if head.prompt:
                kwargs["prompt"] = head.prompt
            schema.classification(head.name, head.labels, **kwargs)
        return schema

    def classify(self, batch: list[tuple[str, list[Head]]], batch_size: int) -> list[dict[str, list[str]]]:
        """Classify texts, each with its own heads. Returns {head: [labels]} per text."""
        with self._lock:
            if self.model is None:
                raise RuntimeError("No GLiNER model is loaded.")
            # Similar input sizes (text + label set) share a batch: less padding, more throughput.
            order = sorted(range(len(batch)), key=lambda i: _input_size(*batch[i]))
            texts = [batch[i][0] for i in order]
            schemas = [self._schema(batch[i][1]) for i in order]
            raw = self.model.batch_extract(texts, schemas, batch_size=batch_size, threshold=0.5)
            results: list[dict[str, list[str]]] = [{} for _ in batch]
            for position, index in enumerate(order):
                out = raw[position]
                results[index] = {
                    head.name: _labels(out.get(head.name) if isinstance(out, dict) else None)
                    for head in batch[index][1]
                }
            return results

    def time_batches(
        self, batch: list[tuple[str, list[Head]]], batch_size: int, repeats: int, min_seconds: float = 0.0
    ) -> float:
        """Items per second over at least `repeats` passes (and `min_seconds`), GPU-synchronised."""
        import torch

        sync = torch.cuda.synchronize if self.device == "cuda" else (lambda: None)
        self.classify(batch[: max(1, min(len(batch), batch_size))], batch_size)  # warm-up
        sync()
        started = time.perf_counter()
        passes = 0
        while passes < repeats or time.perf_counter() - started < min_seconds:
            self.classify(batch, batch_size)
            passes += 1
        sync()
        elapsed = time.perf_counter() - started
        return (len(batch) * passes) / elapsed if elapsed > 0 else 0.0

    def latencies(self, batch: list[tuple[str, list[Head]]]) -> list[float]:
        """Per-item latency in ms at batch size 1."""
        import torch

        sync = torch.cuda.synchronize if self.device == "cuda" else (lambda: None)
        out: list[float] = []
        for item in batch:
            sync()
            started = time.perf_counter()
            self.classify([item], 1)
            sync()
            out.append((time.perf_counter() - started) * 1000)
        return out


def _input_size(text: str, heads: list[Head]) -> int:
    """Rough encoder input length in characters: GLiNER2 encodes the label set with the text."""
    return len(text) + sum(len(head.name) + sum(len(label) + 2 for label in head.labels) for head in heads)


def _quiet_transformers() -> None:
    """gliner2 checkpoints trip a harmless config-type warning in transformers: hide it."""
    try:
        from transformers.utils import logging as hf_logging

        hf_logging.set_verbosity_error()
    except ImportError:  # pragma: no cover - transformers ships with gliner2
        pass


def _labels(value: Any) -> list[str]:
    """Normalise gliner2 output shapes ("x", {"label": "x"}, [..]) to a list of labels."""
    if value is None:
        return []
    if isinstance(value, str):
        return [value]
    if isinstance(value, dict):
        label = value.get("label")
        return [str(label)] if label is not None else []
    if isinstance(value, list):
        out: list[str] = []
        for v in value:
            out.extend(_labels(v))
        return out
    return [str(value)]
