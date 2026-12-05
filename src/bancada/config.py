"""Paths and persisted settings."""

from __future__ import annotations

import json
import os
import threading
from dataclasses import dataclass
from pathlib import Path

from pydantic import BaseModel

from .schemas import Gliner2Settings, LmStudioSettings, Settings, SettingsUpdate

DEFAULT_PORT = 7531


@dataclass(frozen=True)
class Paths:
    home: Path
    models: Path
    datasets: Path
    runs: Path
    logs: Path
    catalog: Path  # models the user added, and built-in models they hid
    settings_file: Path

    @classmethod
    def resolve(cls, home: str | os.PathLike[str] | None = None) -> Paths:
        root = Path(home or os.environ.get("BANCADA_HOME") or Path.home() / ".bancada").expanduser()
        paths = cls(
            home=root,
            models=root / "models",
            datasets=root / "datasets",
            runs=root / "runs",
            logs=root / "logs",
            catalog=root / "catalog",
            settings_file=root / "settings.json",
        )
        for directory in (paths.home, paths.models, paths.datasets, paths.runs, paths.logs, paths.catalog):
            directory.mkdir(parents=True, exist_ok=True)
        return paths


class _Stored(BaseModel):
    """On-disk settings (includes the secret token, never sent to the UI)."""

    hf_token: str | None = None
    default_samples: int = 100
    seed: int = 1234
    lmstudio: LmStudioSettings = LmStudioSettings()
    gliner2: Gliner2Settings = Gliner2Settings()
    language: str = "auto"


class SettingsStore:
    def __init__(self, path: Path) -> None:
        self._path = path
        self._lock = threading.Lock()
        self._data = self._load()

    def _load(self) -> _Stored:
        if self._path.exists():
            try:
                return _Stored.model_validate(json.loads(self._path.read_text(encoding="utf-8")))
            except (ValueError, OSError):
                pass
        return _Stored()

    def _save(self) -> None:
        tmp = self._path.with_suffix(".tmp")
        tmp.write_text(self._data.model_dump_json(indent=2), encoding="utf-8")
        tmp.replace(self._path)

    @property
    def hf_token(self) -> str | None:
        return self._data.hf_token or os.environ.get("HF_TOKEN") or None

    def get(self) -> Settings:
        d = self._data
        return Settings(
            hf_token_set=bool(self.hf_token),
            default_samples=d.default_samples,
            seed=d.seed,
            lmstudio=d.lmstudio,
            gliner2=d.gliner2,
            language=d.language if d.language in ("auto", "en", "pt-BR") else "auto",
        )

    def update(self, upd: SettingsUpdate) -> Settings:
        with self._lock:
            d = self._data
            if upd.default_samples is not None:
                d.default_samples = upd.default_samples
            if upd.seed is not None:
                d.seed = upd.seed
            if upd.lmstudio is not None:
                d.lmstudio = upd.lmstudio
            if upd.gliner2 is not None:
                d.gliner2 = upd.gliner2
            if upd.language is not None:
                d.language = upd.language
            if upd.hf_token is not None:
                d.hf_token = upd.hf_token.strip() or None
            self._save()
        return self.get()
