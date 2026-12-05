"""GPU/CPU telemetry sampled through NVML (NVIDIA) and psutil.

Sampling is cheap (well under a millisecond per call), so it runs on the event
loop. When no NVIDIA GPU or driver is present the GPU fields stay empty.
"""

from __future__ import annotations

import asyncio
import contextlib
import logging
import time
from collections import deque
from collections.abc import Callable
from typing import Any

import psutil

from .events import EventBus
from .schemas import TelemetrySample

log = logging.getLogger(__name__)

try:  # nvidia-ml-py
    import pynvml
except ImportError:  # pragma: no cover - dependency is declared, but be defensive
    pynvml = None  # type: ignore[assignment]


class Nvml:
    """Thin, failure-tolerant wrapper around NVML for GPU 0."""

    def __init__(self) -> None:
        self.ok = False
        self.handle: Any = None
        if pynvml is None:
            return
        try:
            pynvml.nvmlInit()
            if pynvml.nvmlDeviceGetCount() > 0:
                self.handle = pynvml.nvmlDeviceGetHandleByIndex(0)
                self.ok = True
        except Exception as exc:  # noqa: BLE001 - NVML raises many error types
            log.info("NVML unavailable: %s", exc)

    def _call(self, fn: Callable[..., Any], *args: Any) -> Any:
        try:
            return fn(*args)
        except Exception:  # noqa: BLE001
            return None

    def device_count(self) -> int:
        if not self.ok:
            return 0
        return self._call(pynvml.nvmlDeviceGetCount) or 0

    def devices(self) -> list[dict[str, Any]]:
        out: list[dict[str, Any]] = []
        if not self.ok:
            return out
        driver = self._call(pynvml.nvmlSystemGetDriverVersion)
        cuda_raw = self._call(pynvml.nvmlSystemGetCudaDriverVersion_v2)
        cuda = f"{cuda_raw // 1000}.{(cuda_raw % 1000) // 10}" if cuda_raw else None
        for index in range(self.device_count()):
            handle = self._call(pynvml.nvmlDeviceGetHandleByIndex, index)
            if handle is None:
                continue
            mem = self._call(pynvml.nvmlDeviceGetMemoryInfo, handle)
            cc = self._call(pynvml.nvmlDeviceGetCudaComputeCapability, handle)
            limit = self._call(pynvml.nvmlDeviceGetEnforcedPowerLimit, handle)
            out.append(
                {
                    "index": index,
                    "name": _text(self._call(pynvml.nvmlDeviceGetName, handle)) or "NVIDIA GPU",
                    "vendor": "nvidia",
                    "vram_total_bytes": int(mem.total) if mem else 0,
                    "vram_used_bytes": int(mem.used) if mem else 0,
                    "driver_version": _text(driver),
                    "cuda_version": cuda,
                    "compute_capability": f"{cc[0]}.{cc[1]}" if cc else None,
                    "power_limit_w": round(limit / 1000, 1) if limit else None,
                }
            )
        return out

    def sample(self) -> dict[str, Any]:
        if not self.ok:
            return {}
        h = self.handle
        util = self._call(pynvml.nvmlDeviceGetUtilizationRates, h)
        mem = self._call(pynvml.nvmlDeviceGetMemoryInfo, h)
        power = self._call(pynvml.nvmlDeviceGetPowerUsage, h)
        limit = self._call(pynvml.nvmlDeviceGetEnforcedPowerLimit, h)
        temp = self._call(pynvml.nvmlDeviceGetTemperature, h, 0)  # NVML_TEMPERATURE_GPU
        clock = self._call(pynvml.nvmlDeviceGetClockInfo, h, 1)  # NVML_CLOCK_SM
        return {
            "gpu_util": float(util.gpu) if util else None,
            "mem_util": float(util.memory) if util else None,
            "vram_used_bytes": int(mem.used) if mem else None,
            "vram_total_bytes": int(mem.total) if mem else None,
            "power_w": round(power / 1000, 2) if power else None,
            "power_limit_w": round(limit / 1000, 1) if limit else None,
            "temp_c": float(temp) if temp is not None else None,
            "sm_clock_m_hz": float(clock) if clock else None,
        }

    def vram_used(self) -> int | None:
        if not self.ok:
            return None
        mem = self._call(pynvml.nvmlDeviceGetMemoryInfo, self.handle)
        return int(mem.used) if mem else None


def _text(value: Any) -> str | None:
    if value is None:
        return None
    return value.decode() if isinstance(value, bytes) else str(value)


class Recorder:
    """Collects samples for one run (or one measurement window)."""

    def __init__(self) -> None:
        self.samples: list[TelemetrySample] = []

    def add(self, sample: TelemetrySample) -> None:
        self.samples.append(sample)

    def window(self, start_ms: int, end_ms: int) -> list[TelemetrySample]:
        return [s for s in self.samples if start_ms <= s.t <= end_ms]


class Telemetry:
    """Background sampler: 2 Hz into recorders, 1 Hz to the UI, 5 minutes of history."""

    def __init__(self, bus: EventBus, nvml: Nvml | None = None) -> None:
        self.bus = bus
        self.nvml = nvml or Nvml()
        self.history: deque[TelemetrySample] = deque(maxlen=300)
        self.recorders: set[Recorder] = set()
        self._task: asyncio.Task[None] | None = None
        psutil.cpu_percent(interval=None)  # prime the CPU counter

    def read(self) -> TelemetrySample:
        vm = psutil.virtual_memory()
        return TelemetrySample(
            t=int(time.time() * 1000),
            cpu_util=psutil.cpu_percent(interval=None),
            ram_used_bytes=int(vm.total - vm.available),
            **self.nvml.sample(),
        )

    def start(self) -> None:
        if self._task is None:
            self._task = asyncio.create_task(self._loop(), name="telemetry")

    async def stop(self) -> None:
        if self._task:
            self._task.cancel()
            with contextlib.suppress(asyncio.CancelledError):
                await self._task
            self._task = None

    async def _loop(self) -> None:
        tick = 0
        while True:
            sample = self.read()
            for recorder in list(self.recorders):
                recorder.add(sample)
            if tick % 2 == 0:
                self.history.append(sample)
                if self.bus.subscriber_count:
                    self.bus.publish({"type": "telemetry", "sample": sample.dump()})
            tick += 1
            await asyncio.sleep(0.5)


def summarize(samples: list[TelemetrySample]) -> dict[str, float]:
    """Average power/utilisation and peak VRAM over a window."""
    out: dict[str, float] = {}
    power = [s.power_w for s in samples if s.power_w is not None]
    util = [s.gpu_util for s in samples if s.gpu_util is not None]
    vram = [s.vram_used_bytes for s in samples if s.vram_used_bytes is not None]
    if power:
        out["avg_power_w"] = round(sum(power) / len(power), 2)
    if util:
        out["gpu_util_avg"] = round(sum(util) / len(util), 1)
    if vram:
        out["vram_peak_bytes"] = float(max(vram))
    return out


def downsample(samples: list[TelemetrySample], limit: int = 600) -> list[TelemetrySample]:
    if len(samples) <= limit:
        return samples
    step = len(samples) / limit
    return [samples[int(i * step)] for i in range(limit)]
