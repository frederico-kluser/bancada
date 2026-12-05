"""Curated model catalog (``data/models.toml``) plus the on-disk state of each model."""

from __future__ import annotations

import tomllib
from dataclasses import dataclass
from pathlib import Path
from typing import Any

from .schemas import ModelEntry, ModelFile

CATALOG_FILE = Path(__file__).parent / "data" / "models.toml"
GLINER_WEIGHTS = ("model.safetensors", "pytorch_model.bin")


@dataclass(frozen=True)
class CatalogModel:
    entry: ModelEntry  # static fields; state fields are filled per request

    @property
    def id(self) -> str:
        return self.entry.id

    def file(self, quant: str | None = None) -> ModelFile:
        files = self.entry.files
        if quant:
            for f in files:
                if f.quant.lower() == quant.lower():
                    return f
            raise KeyError(f"{self.id} has no '{quant}' file (available: {', '.join(f.quant for f in files)})")
        return next((f for f in files if f.is_default), files[0])


def load_catalog(path: Path = CATALOG_FILE) -> dict[str, CatalogModel]:
    data = tomllib.loads(path.read_text(encoding="utf-8"))
    models: dict[str, CatalogModel] = {}
    for raw in data.get("models", []):
        raw = dict(raw)
        raw["files"] = [
            {
                "quant": f["quant"],
                "file": f["file"],
                "size_bytes": f.get("size_bytes"),
                "is_default": f.get("default", False),
            }
            for f in raw.get("files", [])
        ]
        entry = ModelEntry.model_validate(raw)
        if entry.id in models:
            raise ValueError(f"Duplicate model id in catalog: {entry.id}")
        if not entry.files:
            raise ValueError(f"Model {entry.id} lists no files")
        models[entry.id] = CatalogModel(entry)
    return models


class Catalog:
    """Static catalog + where each model lives on disk."""

    def __init__(self, gliner_root: Path, lmstudio_models_dir: Any, path: Path = CATALOG_FILE) -> None:
        self.models = load_catalog(path)
        self.gliner_root = gliner_root
        self._lmstudio_dir = lmstudio_models_dir  # callable -> Path (LM Studio can move its folder)

    def get(self, model_id: str) -> CatalogModel:
        try:
            return self.models[model_id]
        except KeyError:
            raise KeyError(f"Unknown model '{model_id}'") from None

    def __iter__(self):
        return iter(self.models.values())

    # ------------------------------------------------------------------ disk state

    def root(self, model: CatalogModel) -> Path:
        if model.entry.engine == "gliner2":
            return self.gliner_root / model.entry.hf_repo
        return Path(self._lmstudio_dir()) / model.entry.hf_repo

    def file_path(self, model: CatalogModel, file: ModelFile) -> Path:
        return self.root(model) / file.file

    def file_downloaded(self, model: CatalogModel, file: ModelFile) -> bool:
        if model.entry.engine == "gliner2":
            root = self.root(model)
            weights = any((root / name).exists() for name in GLINER_WEIGHTS)
            return weights and (root / "config.json").exists() and not any(root.rglob("*.part"))
        path = self.file_path(model, file)
        if not path.is_file():
            return False
        return file.size_bytes is None or path.stat().st_size == file.size_bytes

    def size_on_disk(self, model: CatalogModel) -> int:
        root = self.root(model)
        if model.entry.engine == "gliner2":
            if not root.exists():
                return 0
            return sum(p.stat().st_size for p in root.rglob("*") if p.is_file() and ".cache" not in p.parts)
        total = 0
        for f in model.entry.files:
            path = self.file_path(model, f)
            if path.is_file():
                total += path.stat().st_size
        return total

    def snapshot(self, model: CatalogModel) -> ModelEntry:
        entry = model.entry.model_copy(deep=True)
        for f in entry.files:
            f.downloaded = self.file_downloaded(model, f)
        entry.downloaded = any(f.downloaded for f in entry.files)
        entry.size_on_disk_bytes = self.size_on_disk(model) if entry.downloaded else 0
        return entry
