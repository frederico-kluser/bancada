"""Host information: OS, CPU, memory, GPUs, power source and disk."""

from __future__ import annotations

import functools
import logging
import platform
import subprocess
import sys
from pathlib import Path

import psutil

from . import __version__
from .schemas import (
    AppInfo,
    CpuInfo,
    DiskInfo,
    GpuInfo,
    MemoryInfo,
    OsInfo,
    PowerInfo,
    SystemInfo,
    Warning,
)
from .telemetry import Nvml

LOW_DISK_BYTES = 20 * 1024**3
log = logging.getLogger(__name__)


@functools.cache
def cpu_name() -> str:
    try:
        if sys.platform == "win32":
            import winreg

            key = winreg.OpenKey(winreg.HKEY_LOCAL_MACHINE, r"HARDWARE\DESCRIPTION\System\CentralProcessor\0")
            return str(winreg.QueryValueEx(key, "ProcessorNameString")[0]).strip()
        if sys.platform == "darwin":
            out = subprocess.run(
                ["sysctl", "-n", "machdep.cpu.brand_string"], capture_output=True, text=True, timeout=5
            )
            if out.stdout.strip():
                return out.stdout.strip()
        if Path("/proc/cpuinfo").exists():
            for line in Path("/proc/cpuinfo").read_text(encoding="utf-8", errors="ignore").splitlines():
                if line.lower().startswith("model name"):
                    return line.split(":", 1)[1].strip()
    except Exception as exc:  # noqa: BLE001 - best effort, never fatal
        log.debug("CPU name lookup failed: %s", exc)
    return platform.processor() or platform.machine()


def os_info() -> OsInfo:
    if sys.platform == "win32":
        release, version, _, _ = platform.win32_ver()
        build = int(version.split(".")[-1]) if version.split(".")[-1].isdigit() else 0
        name = "Windows 11" if release == "10" and build >= 22000 else f"Windows {release}"
        return OsInfo(name=name, version=version, arch=platform.machine())
    if sys.platform == "darwin":
        return OsInfo(name="macOS", version=platform.mac_ver()[0], arch=platform.machine())
    return OsInfo(name=platform.system(), version=platform.release(), arch=platform.machine())


def power_info() -> PowerInfo:
    try:
        battery = psutil.sensors_battery()
    except Exception:  # noqa: BLE001
        battery = None
    if battery is None:
        return PowerInfo(source="ac" if sys.platform != "darwin" else "unknown")
    return PowerInfo(
        source="ac" if battery.power_plugged else "battery",
        battery_percent=round(battery.percent, 1) if battery.percent is not None else None,
    )


def gpus(nvml: Nvml) -> list[GpuInfo]:
    found = [GpuInfo(**d) for d in nvml.devices()]
    if not found and sys.platform == "darwin" and platform.machine() == "arm64":
        found.append(GpuInfo(index=0, name="Apple Silicon GPU", vendor="apple"))
    return found


def collect(nvml: Nvml, data_dir: Path, url: str, engine_warnings: list[Warning]) -> SystemInfo:
    vm = psutil.virtual_memory()
    disk = psutil.disk_usage(str(data_dir))
    power = power_info()
    gpu_list = gpus(nvml)
    warnings: list[Warning] = []
    if power.source == "battery":
        warnings.append(
            Warning(
                code="on_battery",
                message="Running on battery: the GPU is power-limited and results will be lower than normal.",
                hint="Plug in the charger and use the maximum performance mode before benchmarking.",
            )
        )
    if not any(g.vendor in ("nvidia", "apple") for g in gpu_list):
        warnings.append(
            Warning(
                code="no_gpu",
                message="No supported GPU detected: models will run on the CPU.",
                hint="Install the NVIDIA driver, or run on a machine with a CUDA GPU or Apple Silicon.",
            )
        )
    if disk.free < LOW_DISK_BYTES:
        warnings.append(
            Warning(
                code="low_disk",
                message=f"Only {disk.free / 1024**3:.1f} GB free where models are stored.",
                hint="Free some space before downloading more models.",
            )
        )
    warnings.extend(engine_warnings)
    return SystemInfo(
        app=AppInfo(version=__version__, data_dir=str(data_dir), url=url),
        os=os_info(),
        cpu=CpuInfo(
            name=cpu_name(),
            cores=psutil.cpu_count(logical=False) or 0,
            threads=psutil.cpu_count(logical=True) or 0,
        ),
        memory=MemoryInfo(total_bytes=vm.total, available_bytes=vm.available),
        gpus=gpu_list,
        power=power,
        disk=DiskInfo(data_dir_free_bytes=disk.free, data_dir_total_bytes=disk.total),
        warnings=warnings,
    )
