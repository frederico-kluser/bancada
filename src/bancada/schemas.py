"""Pydantic models mirroring the HTTP contract in ``web/src/api/types.ts``.

Field names are snake_case in Python and camelCase on the wire (alias generator).
Dictionary keys (for example ``metrics``) are never renamed.
"""

from __future__ import annotations

from typing import Any, Literal

from pydantic import BaseModel, ConfigDict, Field
from pydantic.alias_generators import to_camel

ModelKind = Literal["llm", "decision"]
EngineId = Literal["lmstudio", "gliner2"]
ModelAdapter = Literal["chat", "systemone", "gliner2"]
# Where a catalog entry comes from: Bancada's curated list, or a model the user added.
ModelOrigin = Literal["builtin", "user"]
# Where its weights come from: downloaded from Hugging Face, or imported from a file on this computer.
ModelSource = Literal["huggingface", "file"]
TaskKind = Literal["mcq", "math", "classification", "decision", "ner", "speed"]
TaskCategory = Literal["knowledge", "reasoning", "math", "portuguese", "decision", "extraction", "speed"]
RunStatus = Literal["queued", "running", "completed", "failed", "canceled"]


class Model(BaseModel):
    model_config = ConfigDict(alias_generator=to_camel, populate_by_name=True, extra="ignore")

    def dump(self) -> dict[str, Any]:
        return self.model_dump(by_alias=True, exclude_none=True, mode="json")


class Ack(Model):
    ok: Literal[True] = True
    message: str | None = None


class ApiError(Model):
    error: str
    code: str
    hint: str | None = None


class Health(Model):
    ok: bool
    version: str


# ---------------------------------------------------------------- system


class Warning(Model):
    code: Literal["on_battery", "no_gpu", "low_disk", "engine_missing", "thermal", "other"]
    message: str
    hint: str | None = None


class GpuInfo(Model):
    index: int
    name: str
    vendor: Literal["nvidia", "amd", "intel", "apple", "unknown"] = "unknown"
    vram_total_bytes: int = 0
    vram_used_bytes: int = 0
    driver_version: str | None = None
    cuda_version: str | None = None
    compute_capability: str | None = None
    power_limit_w: float | None = None


class PowerInfo(Model):
    source: Literal["ac", "battery", "unknown"] = "unknown"
    battery_percent: float | None = None


class AppInfo(Model):
    version: str
    data_dir: str
    url: str


class OsInfo(Model):
    name: str
    version: str
    arch: str


class CpuInfo(Model):
    name: str
    cores: int
    threads: int


class MemoryInfo(Model):
    total_bytes: int
    available_bytes: int


class DiskInfo(Model):
    data_dir_free_bytes: int
    data_dir_total_bytes: int


class SystemInfo(Model):
    app: AppInfo
    os: OsInfo
    cpu: CpuInfo
    memory: MemoryInfo
    gpus: list[GpuInfo]
    power: PowerInfo
    disk: DiskInfo
    warnings: list[Warning]


class TelemetrySample(Model):
    t: int
    gpu_util: float | None = None
    mem_util: float | None = None
    vram_used_bytes: int | None = None
    vram_total_bytes: int | None = None
    power_w: float | None = None
    power_limit_w: float | None = None
    temp_c: float | None = None
    sm_clock_m_hz: float | None = Field(default=None, alias="smClockMHz")
    cpu_util: float | None = None
    ram_used_bytes: int | None = None


# ---------------------------------------------------------------- engines


class EngineStatus(Model):
    id: EngineId
    name: str
    purpose: str
    installed: bool
    running: bool
    busy: bool = False
    version: str | None = None
    backend: str | None = None
    gpu_ready: bool | None = None
    url: str | None = None
    path: str | None = None
    download_url: str | None = None
    details: str | None = None


# ---------------------------------------------------------------- models


class ModelFile(Model):
    quant: str
    file: str
    size_bytes: int | None = None
    downloaded: bool = False
    is_default: bool = False


class ReferenceScore(Model):
    benchmark: str
    task_id: str | None = None
    value: float
    source: str
    note: str | None = None


class DownloadState(Model):
    file: str
    received_bytes: int = 0
    total_bytes: int = 0
    bytes_per_sec: float | None = None
    state: Literal["running", "done", "error", "canceled"] = "running"
    error: str | None = None


class ModelEntry(Model):
    id: str
    name: str
    vendor: str
    family: str
    kind: ModelKind
    params_b: float
    release_date: str
    license: str
    languages: list[str]
    modalities: list[str]
    description: str
    hf_repo: str
    homepage: str | None = None
    tags: list[str] = []
    engine: EngineId
    adapter: ModelAdapter
    deep_link: str | None = None
    capabilities: list[TaskKind]
    files: list[ModelFile]
    reference: list[ReferenceScore] = []
    downloaded: bool = False
    size_on_disk_bytes: int = 0
    download: DownloadState | None = None
    why_included: str | None = None
    origin: ModelOrigin = "builtin"
    source: ModelSource = "huggingface"


class ModelDraft(Model):
    """What Bancada would add for a Hugging Face link (or why it cannot)."""

    entry: ModelEntry | None = None
    warnings: list[str] = []
    problem: str | None = None  # set when the link cannot be added as it is
    suggestions: list[str] = []  # GGUF repositories to use instead, best first
    existing_id: str | None = None  # the catalog already has this model
    existing_hidden: bool = False


class AddModelRequest(Model):
    url: str = Field(min_length=1, max_length=500)
    kind: ModelKind | None = None
    name: str | None = Field(default=None, max_length=120)
    quant: str | None = Field(default=None, max_length=64)


class FileDraft(Model):
    """A file or folder the user picked, with what Bancada read from it."""

    canceled: bool = False
    token: str | None = None
    path: str | None = None
    folder: bool = False
    size_bytes: int = 0
    entry: ModelEntry | None = None
    warnings: list[str] = []


class PickFileRequest(Model):
    folder: bool = False


class ImportFileRequest(Model):
    token: str = Field(min_length=1, max_length=64)
    name: str = Field(min_length=1, max_length=120)
    kind: ModelKind
    vendor: str | None = Field(default=None, max_length=80)
    params_b: float | None = Field(default=None, gt=0, le=2000)
    license: str | None = Field(default=None, max_length=80)
    release_date: str | None = Field(default=None, pattern=r"^\d{4}-\d{2}-\d{2}$")
    description: str | None = Field(default=None, max_length=600)
    languages: list[str] | None = Field(default=None, max_length=200)


class RemoveModelRequest(Model):
    delete_files: bool = False


class CatalogInfo(Model):
    folder: str
    hidden: list[ModelEntry]
    problems: list[str]


# ---------------------------------------------------------------- tasks


class DatasetInfo(Model):
    id: str
    config: str | None = None
    split: str
    url: str
    license: str | None = None
    rows: int | None = None


class TaskInfo(Model):
    id: str
    name: str
    description: str
    category: TaskCategory
    kind: TaskKind
    applies_to: list[ModelKind]
    metric: str
    language: str
    dataset: DatasetInfo | None = None
    default_samples: int
    seconds_per_item: float


# ---------------------------------------------------------------- runs


class RunRequest(Model):
    models: list[str] = Field(min_length=1)
    tasks: list[str] = Field(min_length=1)
    samples: int = Field(default=100, ge=0, le=100_000)
    seed: int | None = None
    quant: dict[str, str] | None = None
    name: str | None = None


class RunSummary(Model):
    id: str
    name: str
    created_at: str
    started_at: str | None = None
    finished_at: str | None = None
    status: RunStatus = "queued"
    models: list[str]
    tasks: list[str]
    samples: int
    seed: int
    progress: float = 0.0
    current_step: str | None = None
    duration_ms: int | None = None
    error: str | None = None


class LogLine(Model):
    t: int
    level: Literal["debug", "info", "warn", "error"] = "info"
    message: str


class RunEnvironment(Model):
    app_version: str
    os: str
    cpu: str
    ram_bytes: int
    gpu: str | None = None
    vram_bytes: int | None = None
    driver: str | None = None
    cuda: str | None = None
    power_source: str = "unknown"
    engines: dict[str, str] = {}


class SampleRecord(Model):
    id: str
    input: str
    expected: str
    predicted: str
    correct: bool
    latency_ms: float | None = None
    group: str | None = None


class Breakdown(Model):
    key: str
    label: str
    score: float
    n: int


class TaskResult(Model):
    task_id: str
    status: Literal["pending", "running", "done", "failed", "skipped"] = "pending"
    metric: str
    score: float | None = None
    ci95: tuple[float, float] | None = None
    n: int | None = None
    correct: int | None = None
    duration_ms: int | None = None
    items_per_sec: float | None = None
    metrics: dict[str, float] = {}
    breakdown: list[Breakdown] | None = None
    samples: list[SampleRecord] | None = None
    error: str | None = None
    skipped_reason: str | None = None


class EngineRef(Model):
    id: EngineId
    version: str | None = None
    backend: str | None = None
    config: dict[str, str | int | float | bool] | None = None


class LoadInfo(Model):
    ms: int
    placement: str | None = None
    vram_bytes: int | None = None


class ModelRunResult(Model):
    model_id: str
    model_name: str
    kind: ModelKind
    quant: str | None = None
    engine: EngineRef
    status: Literal["pending", "loading", "running", "done", "failed", "skipped"] = "pending"
    load: LoadInfo | None = None
    tasks: list[TaskResult] = []
    error: str | None = None


class RunDetail(RunSummary):
    environment: RunEnvironment
    results: list[ModelRunResult] = []
    telemetry: list[TelemetrySample] = []
    log: list[LogLine] = []

    def summary(self) -> RunSummary:
        return RunSummary.model_validate(self.model_dump(include=set(RunSummary.model_fields)))


# ---------------------------------------------------------------- leaderboard


class LeaderboardScore(Model):
    value: float
    ci95: tuple[float, float] | None = None
    n: int
    run_id: str
    at: str


class LeaderboardEntry(Model):
    model_id: str
    model_name: str
    kind: ModelKind
    params_b: float
    quant: str | None = None
    scores: dict[str, LeaderboardScore] = {}
    speed: dict[str, float] | None = None
    speed_run_id: str | None = None


# ---------------------------------------------------------------- settings


class LmStudioSettings(Model):
    base_url: str = "http://127.0.0.1:1234"
    context_length: int = Field(default=8192, ge=1024, le=262_144)
    concurrency: int = Field(default=4, ge=1, le=32)


class Gliner2Settings(Model):
    # Measured on fast-decisions (RTX 4070 Laptop, bf16): throughput peaks at 4–8 and falls
    # beyond, because every input in a batch is padded to the longest text + label set.
    batch_size: int = Field(default=8, ge=1, le=1024)
    dtype: Literal["auto", "fp16", "bf16", "fp32"] = "auto"


class Settings(Model):
    hf_token_set: bool = False
    default_samples: int = Field(default=100, ge=0, le=100_000)
    seed: int = 1234
    lmstudio: LmStudioSettings = LmStudioSettings()
    gliner2: Gliner2Settings = Gliner2Settings()
    language: Literal["auto", "en", "pt-BR"] = "auto"


class SettingsUpdate(Model):
    default_samples: int | None = Field(default=None, ge=0, le=100_000)
    seed: int | None = None
    lmstudio: LmStudioSettings | None = None
    gliner2: Gliner2Settings | None = None
    language: Literal["auto", "en", "pt-BR"] | None = None
    hf_token: str | None = None


class DownloadRequest(Model):
    quant: str | None = None
