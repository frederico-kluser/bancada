"""An idle server must stay small: PyTorch (~450 MB) only loads when a GLiNER2 run needs it."""

from __future__ import annotations

import pytest

from bancada.app import Services
from bancada.engines import gliner as G

TORCH_INFO = {"torch": "2.11.0+cu128", "cuda": "12.8", "device": "cuda", "gpu": "NVIDIA", "bf16": True}


def test_status_stays_cold_and_does_not_import_torch(monkeypatch):
    runtime = G.GlinerRuntime()
    monkeypatch.setattr(G, "_torch_loaded", lambda: False)
    calls: list[int] = []
    monkeypatch.setattr(runtime, "torch_info", lambda: calls.append(1) or TORCH_INFO)

    status = runtime.status()

    assert calls == []  # torch was never touched
    assert status.installed is True  # the gliner2 package itself is installed
    assert status.gpu_ready is None  # unknown until something probes
    assert status.backend is None
    assert "first GLiNER2 run" in (status.details or "")


def test_status_with_probe_reports_the_gpu(monkeypatch):
    runtime = G.GlinerRuntime()
    monkeypatch.setattr(G, "_torch_loaded", lambda: False)
    monkeypatch.setattr(runtime, "torch_info", lambda: TORCH_INFO)

    status = runtime.status(probe=True)

    assert status.gpu_ready is True
    assert status.backend == "PyTorch 2.11.0 · CUDA 12.8"


def test_status_uses_the_cached_torch_info_when_torch_is_warm(monkeypatch):
    runtime = G.GlinerRuntime()
    monkeypatch.setattr(G, "_torch_loaded", lambda: True)
    monkeypatch.setattr(runtime, "torch_info", lambda: TORCH_INFO)
    assert runtime.status().gpu_ready is True


def test_versions_does_not_import_torch(monkeypatch):
    runtime = G.GlinerRuntime()
    monkeypatch.setattr(G, "_torch_loaded", lambda: False)
    monkeypatch.setattr(runtime, "torch_info", lambda: pytest.fail("versions() must not import torch"))

    versions = runtime.versions()

    assert versions["gliner2"] and versions["gliner2"] != "-"
    # The version comes from the package metadata (or "-" when torch is not installed, as in CI);
    # what matters is that asking for it did not import torch.
    assert versions["torch"] == (G._version("torch") or "-")


async def test_services_start_does_not_import_torch(monkeypatch, tmp_path):
    monkeypatch.delenv("HF_TOKEN", raising=False)
    monkeypatch.setenv("LMSTUDIO_HOME", str(tmp_path / "lmstudio"))
    services = Services(home=tmp_path)
    monkeypatch.setattr(services.gliner, "torch_info", lambda: pytest.fail("start() must not import torch"))
    monkeypatch.setattr(services.telemetry, "start", lambda: None)

    async def offline(*_args, **_kwargs):
        return False

    monkeypatch.setattr(services.lmstudio, "reachable", offline)
    await services.start(telemetry=False)
    try:
        await services.runner.stop()
    finally:
        await services.aclose()
