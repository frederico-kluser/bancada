"""Model catalog: Bancada's curated list (``data/models.toml``) plus the models the user added.

The user's part is a folder, ``~/.bancada/catalog`` by default. Every ``*.toml`` file in it uses the
built-in format: ``[[models]]`` entries, and optionally ``hidden = [...]`` with ids of built-in models
to leave out. `bancada add` writes one file per model; `bancada remove` deletes that file, or lists a
built-in model in ``hidden.toml``. Files are re-read whenever they change, so hand edits show up
without a restart.
"""

from __future__ import annotations

import json
import logging
import os
import re
import threading
import tomllib
from collections.abc import Iterable, Iterator
from dataclasses import dataclass
from pathlib import Path
from typing import Any

from pydantic import ValidationError

from .schemas import ModelEntry, ModelFile

log = logging.getLogger(__name__)

CATALOG_FILE = Path(__file__).parent / "data" / "models.toml"
GLINER_WEIGHTS = ("model.safetensors", "pytorch_model.bin")
HIDDEN_FILE = "hidden.toml"
ID_PATTERN = re.compile(r"[a-z0-9][a-z0-9._-]{0,62}")
LOCAL_PUBLISHER = "local"  # the folder that holds models imported from a file: local/<id>/

# Field order in the files Bancada writes; the same order as data/models.toml.
FIELD_ORDER = (
    "id",
    "name",
    "vendor",
    "family",
    "kind",
    "params_b",
    "release_date",
    "license",
    "languages",
    "modalities",
    "description",
    "hf_repo",
    "homepage",
    "tags",
    "engine",
    "adapter",
    "deep_link",
    "capabilities",
    "source",
    "why_included",
)


@dataclass(frozen=True)
class CatalogModel:
    entry: ModelEntry  # static fields; state fields are filled per request
    source_file: Path | None = None  # the user's catalog file that defines it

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


# ---------------------------------------------------------------------- reading


def parse_entry(raw: dict[str, Any], origin: str = "builtin") -> ModelEntry:
    """One ``[[models]]`` table → a validated entry (``default = true`` marks the default file)."""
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
    raw["origin"] = origin
    entry = ModelEntry.model_validate(raw)
    if not ID_PATTERN.fullmatch(entry.id):
        raise ValueError(f"invalid id '{entry.id}': use lowercase letters, digits, '.', '_' and '-' (at most 63)")
    if not entry.files:
        raise ValueError(f"model {entry.id} lists no files")
    if "/" not in entry.hf_repo or entry.hf_repo.startswith("/") or ".." in entry.hf_repo.split("/"):
        raise ValueError(f"model {entry.id}: hf_repo must look like 'owner/name'")
    return entry


def load_catalog(path: Path = CATALOG_FILE) -> dict[str, CatalogModel]:
    data = tomllib.loads(path.read_text(encoding="utf-8"))
    models: dict[str, CatalogModel] = {}
    for raw in data.get("models", []):
        entry = parse_entry(raw)
        if entry.id in models:
            raise ValueError(f"Duplicate model id in catalog: {entry.id}")
        models[entry.id] = CatalogModel(entry)
    return models


def _brief(exc: Exception) -> str:
    if isinstance(exc, ValidationError):
        first = exc.errors()[0]
        where = ".".join(str(part) for part in first.get("loc", ()))
        return f"{where}: {first.get('msg', 'invalid')}" if where else str(first.get("msg", "invalid"))
    if isinstance(exc, KeyError):
        return f"missing {exc.args[0]!r}"
    return str(exc)


def _repo_key(repo: str) -> str:
    """``https://huggingface.co/org/name`` and ``org/name`` compare equal."""
    key = repo.strip().lower()
    for prefix in ("https://huggingface.co/", "http://huggingface.co/", "https://hf.co/", "hf.co/"):
        key = key.removeprefix(prefix)
    return key.strip("/")


# ---------------------------------------------------------------------- writing


def slugify(text: str) -> str:
    """A model id from free text: lowercase letters, digits, '.', '_' and '-'."""
    slug = re.sub(r"[^a-z0-9._-]+", "-", text.strip().lower())
    slug = re.sub(r"-{2,}", "-", slug).strip("-._")
    return slug[:63].rstrip("-._")


def _toml_value(value: Any) -> str:
    if isinstance(value, bool):
        return "true" if value else "false"
    if isinstance(value, int | float):
        return json.dumps(value)
    if isinstance(value, str):
        # A JSON string is a valid TOML basic string (same escapes).
        return json.dumps(value, ensure_ascii=False)
    if isinstance(value, list):
        return "[" + ", ".join(_toml_value(item) for item in value) + "]"
    raise TypeError(f"cannot write {type(value).__name__} to TOML")


def model_file_text(entry: ModelEntry, comment: str = "") -> str:
    """The TOML Bancada writes for one model, in the built-in catalog format."""
    lines = [f"# {line}".rstrip() for line in comment.strip().splitlines()]
    if lines:
        lines.append("")
    lines.append("[[models]]")
    data = entry.model_dump()
    for key in FIELD_ORDER:
        value = data.get(key)
        if value is None or (key == "tags" and not value) or (key == "source" and value == "huggingface"):
            continue
        lines.append(f"{key} = {_toml_value(value)}")
    for f in entry.files:
        lines += ["", "[[models.files]]", f"quant = {_toml_value(f.quant)}", f"file = {_toml_value(f.file)}"]
        if f.size_bytes is not None:
            lines.append(f"size_bytes = {f.size_bytes}")
        if f.is_default:
            lines.append("default = true")
    for ref in entry.reference:
        lines += ["", "[[models.reference]]", f"benchmark = {_toml_value(ref.benchmark)}"]
        if ref.task_id:
            lines.append(f"task_id = {_toml_value(ref.task_id)}")
        lines += [f"value = {_toml_value(ref.value)}", f"source = {_toml_value(ref.source)}"]
        if ref.note:
            lines.append(f"note = {_toml_value(ref.note)}")
    text = "\n".join(lines) + "\n"
    # Never write a file Bancada could not read back.
    parse_entry(tomllib.loads(text)["models"][0], "user")
    return text


def write_text_atomic(path: Path, text: str) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    temp = path.with_name(path.name + ".tmp")
    with open(temp, "w", encoding="utf-8", newline="\n") as fh:
        fh.write(text)
    os.replace(temp, path)


# ---------------------------------------------------------------------- catalog


class Catalog:
    """Built-in catalog + the user's folder + where each model lives on disk."""

    def __init__(
        self,
        gliner_root: Path,
        lmstudio_models_dir: Any,
        path: Path = CATALOG_FILE,
        user_dir: Path | None = None,
    ) -> None:
        self.builtin = load_catalog(path)
        self.user_dir = user_dir
        self.gliner_root = gliner_root
        self._lmstudio_dir = lmstudio_models_dir  # callable -> Path (LM Studio can move its folder)
        self._lock = threading.Lock()
        self._stamp: tuple[tuple[str, int, int], ...] | None = None
        self.models: dict[str, CatalogModel] = dict(self.builtin)
        self.hidden: dict[str, CatalogModel] = {}
        self.hidden_by: dict[str, Path] = {}
        self.problems: list[str] = []
        self.refresh()

    # ------------------------------------------------------------------ loading

    def _user_files(self) -> list[Path]:
        if self.user_dir is None or not self.user_dir.is_dir():
            return []
        return sorted(p for p in self.user_dir.glob("*.toml") if p.is_file())

    def _signature(self) -> tuple[tuple[str, int, int], ...]:
        stamp = []
        for path in self._user_files():
            try:
                stat = path.stat()
            except OSError:
                continue
            stamp.append((path.name, stat.st_mtime_ns, stat.st_size))
        return tuple(stamp)

    def refresh(self, force: bool = False) -> None:
        """Re-read the user's folder when a file in it changed."""
        stamp = self._signature()
        if not force and stamp == self._stamp:
            return
        with self._lock:
            problems: list[str] = []
            user: list[CatalogModel] = []
            hidden_by: dict[str, Path] = {}
            for path in self._user_files():
                try:
                    data = tomllib.loads(path.read_text(encoding="utf-8"))
                except (OSError, UnicodeDecodeError, tomllib.TOMLDecodeError) as exc:
                    problems.append(f"{path.name}: not valid TOML ({exc})")
                    continue
                hidden = data.get("hidden", [])
                for model_id in hidden if isinstance(hidden, list) else []:
                    if isinstance(model_id, str):
                        hidden_by.setdefault(model_id, path)
                raw_models = data.get("models", [])
                if not isinstance(raw_models, list):
                    problems.append(f"{path.name}: `models` must be a list of [[models]] tables")
                    continue
                for index, raw in enumerate(raw_models, start=1):
                    label = raw.get("id") if isinstance(raw, dict) and raw.get("id") else f"model {index}"
                    try:
                        if not isinstance(raw, dict):
                            raise ValueError("not a table")
                        user.append(CatalogModel(parse_entry(raw, "user"), path))
                    except (ValidationError, ValueError, KeyError, TypeError) as exc:
                        problems.append(f"{path.name} ({label}): {_brief(exc)}")

            models: dict[str, CatalogModel] = {}
            hidden_models: dict[str, CatalogModel] = {}
            for model_id, model in self.builtin.items():
                (hidden_models if model_id in hidden_by else models)[model_id] = model
            for model in user:
                name = model.source_file.name if model.source_file else "?"
                if model.id in self.builtin:
                    problems.append(f"{name}: '{model.id}' is a built-in model id. Give your model another id.")
                elif model.id in models:
                    problems.append(f"{name}: the id '{model.id}' is used twice. Model ids must be unique.")
                else:
                    models[model.id] = model
            for problem in problems:
                log.warning("Catalog: %s", problem)
            self.models, self.hidden, self.hidden_by, self.problems = models, hidden_models, hidden_by, problems
            self._stamp = stamp

    def get(self, model_id: str) -> CatalogModel:
        self.refresh()
        try:
            return self.models[model_id]
        except KeyError:
            raise KeyError(f"Unknown model '{model_id}'") from None

    def __iter__(self) -> Iterator[CatalogModel]:
        self.refresh()
        return iter(list(self.models.values()))

    def params(self) -> dict[str, float]:
        """Parameter counts of every model Bancada knows, hidden ones included (for old results)."""
        self.refresh()
        return {m.id: m.entry.params_b for m in [*self.hidden.values(), *self.models.values()]}

    # ------------------------------------------------------------------ the user's folder

    def known_ids(self) -> set[str]:
        self.refresh()
        return set(self.builtin) | set(self.models) | set(self.hidden)

    def new_id(self, text: str) -> str:
        """A free model id derived from a name."""
        stem = slugify(text) or "model"
        taken = self.known_ids()
        candidate, n = stem, 2
        while candidate in taken:
            suffix = f"-{n}"
            candidate = stem[: 63 - len(suffix)].rstrip("-._") + suffix
            n += 1
        return candidate

    def find(self, repos: Iterable[str]) -> CatalogModel | None:
        """A model, shown or hidden, whose weights or homepage are one of these Hugging Face repos."""
        wanted = {_repo_key(repo) for repo in repos if repo}
        self.refresh()
        for model in [*self.models.values(), *self.hidden.values()]:
            if model.entry.source != "huggingface":
                continue
            if _repo_key(model.entry.hf_repo) in wanted or _repo_key(model.entry.homepage or "") in wanted:
                return model
        return None

    def _require_folder(self) -> Path:
        if self.user_dir is None:
            raise RuntimeError("This catalog has no folder for your own models.")
        self.user_dir.mkdir(parents=True, exist_ok=True)
        return self.user_dir

    def _file_for(self, model_id: str) -> Path:
        """A new file in the user's folder for this id; never a path outside that folder."""
        if not ID_PATTERN.fullmatch(model_id):
            raise ValueError(f"Invalid model id '{model_id}'.")
        base = os.path.realpath(self._require_folder())
        for n in range(1, 1000):
            name = f"{model_id}.toml" if n == 1 else f"{model_id}-{n}.toml"
            target = os.path.realpath(os.path.join(base, name))
            if not target.startswith(base + os.sep):
                raise ValueError(f"Invalid model id '{model_id}'.")
            if not os.path.exists(target):
                return Path(target)
        raise RuntimeError(f"Too many files named after '{model_id}'.")

    def add(self, entry: ModelEntry, comment: str = "") -> CatalogModel:
        """Save a new model as its own file in the user's folder."""
        if entry.id in self.known_ids():
            raise ValueError(f"The catalog already has a model with the id '{entry.id}'.")
        entry = entry.model_copy(update={"origin": "user"})
        write_text_atomic(self._file_for(entry.id), model_file_text(entry, comment))
        self.refresh(force=True)
        return self.get(entry.id)

    def _own_hidden(self) -> list[str]:
        path = self._require_folder() / HIDDEN_FILE
        if not path.is_file():
            return []
        try:
            hidden = tomllib.loads(path.read_text(encoding="utf-8")).get("hidden", [])
        except (OSError, UnicodeDecodeError, tomllib.TOMLDecodeError) as exc:
            raise ValueError(f"{HIDDEN_FILE} is not valid TOML ({exc}). Fix or delete it.") from exc
        return [i for i in hidden if isinstance(i, str)] if isinstance(hidden, list) else []

    def _write_hidden(self, ids: list[str]) -> None:
        path = self._require_folder() / HIDDEN_FILE
        ids = sorted(dict.fromkeys(ids))
        if not ids:
            path.unlink(missing_ok=True)
            return
        text = (
            "# Built-in models you removed from Bancada's catalog.\n"
            "# Delete an id (or run `bancada restore <id>`) to bring the model back.\n\n"
            f"hidden = {_toml_value(ids)}\n"
        )
        write_text_atomic(path, text)

    def remove(self, model_id: str) -> tuple[CatalogModel, str]:
        """Take a model out of the catalog: delete the user's file, or hide a built-in model.

        Returns the model and what happened: ``"deleted"`` or ``"hidden"``.
        """
        model = self.get(model_id)
        if model.entry.origin == "builtin":
            self._write_hidden([*self._own_hidden(), model.id])
            self.refresh(force=True)
            return model, "hidden"
        path = model.source_file
        if path is None:
            raise RuntimeError(f"'{model.id}' has no file to delete.")
        data = tomllib.loads(path.read_text(encoding="utf-8"))
        if len(data.get("models", [])) > 1 or data.get("hidden"):
            raise ValueError(f"{path.name} defines more than '{model.id}'. Edit that file to remove it.")
        path.unlink()
        self.refresh(force=True)
        return model, "deleted"

    def restore(self, model_id: str) -> CatalogModel:
        """Bring back a built-in model that was hidden."""
        self.refresh()
        if model_id not in self.hidden:
            raise KeyError(f"'{model_id}' is not a hidden built-in model.")
        path = self.hidden_by[model_id]
        if path.name != HIDDEN_FILE:
            raise ValueError(f"{path.name} hides '{model_id}': remove it from that file's `hidden` list.")
        self._write_hidden([i for i in self._own_hidden() if i != model_id])
        self.refresh(force=True)
        return self.get(model_id)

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
