"""End-to-end checks on real engines. Run with `uv run pytest -m gpu`.

Needs an NVIDIA GPU, LM Studio with LFM3 1.7B (Q8_0) downloaded, and GLiNER2.5-Decide
downloaded (`bancada pull lfm3-1.7b`, `bancada pull gliner2.5-decide`).
"""

import pytest

from bancada.app import Services
from bancada.schemas import RunRequest

pytestmark = pytest.mark.gpu


async def _run(services: Services, request: RunRequest):
    await services.start()
    try:
        summary = await services.runner.submit(request)
        while services.runner.get(summary.id).status in ("queued", "running"):
            import asyncio

            await asyncio.sleep(0.5)
        return services.runner.get(summary.id)
    finally:
        await services.stop()


async def test_gliner_decides_on_gpu():
    services = Services()
    detail = await _run(services, RunRequest(models=["gliner2.5-decide"], tasks=["fast-decisions", "speed"], samples=3))
    result = detail.results[0]
    assert detail.status == "completed", detail.error
    assert result.engine.config and result.engine.config["device"] == "cuda"
    quality = next(t for t in result.tasks if t.task_id == "fast-decisions")
    assert quality.score is not None and quality.score > 0.2
    speed = next(t for t in result.tasks if t.task_id == "speed")
    assert speed.metrics["items_per_sec_b32"] > 20
    assert speed.metrics.get("gpu_util_avg", 0) > 0


async def test_lfm3_answers_through_lmstudio():
    services = Services()
    detail = await _run(services, RunRequest(models=["lfm3-1.7b"], tasks=["arc-challenge", "speed"], samples=10))
    result = detail.results[0]
    assert detail.status == "completed", detail.error
    assert result.engine.config and result.engine.config["gpu_offload"] == "max"
    arc = next(t for t in result.tasks if t.task_id == "arc-challenge")
    assert arc.score is not None and arc.score >= 0.3
    speed = next(t for t in result.tasks if t.task_id == "speed")
    assert speed.metrics["tg_tps"] > 20
