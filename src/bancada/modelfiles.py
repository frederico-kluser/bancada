"""Models that are already on this computer: read their headers and copy them into the catalog.

Two shapes are supported, the same two Bancada can run:

* a single **GGUF** file, whose header carries the name, the architecture, the quantization,
  the license and the exact tensor shapes — the parameter count is the sum of their elements;
* a **GLiNER2** folder (``config.json`` + ``model.safetensors``), whose safetensors header
  carries the tensor shapes in the same way.

The original file is never moved: Bancada hard-links it into its own folder (or copies it when
the filesystem does not allow a link), so the user keeps the file where it is and removing
the model from Bancada does not delete it unless asked.
"""

from __future__ import annotations

import json
import logging
import os
import shutil
import struct
from dataclasses import dataclass, field
from pathlib import Path
from typing import Any, BinaryIO

from .hub import PARAMS_LIMIT, license_name, quant_label
from .schemas import ModelEntry, ModelFile

log = logging.getLogger(__name__)

GGUF_MAGIC = b"GGUF"
MAX_STRING = 1 << 24  # a GGUF string longer than 16 MiB is not metadata
MAX_ARRAY = 1 << 24
GLINER_CONFIGS = ("Gliner2ForSchemaExtraction",)
GLINER_WEIGHT_FILES = ("model.safetensors", "pytorch_model.bin")
GLINER_MODEL_TYPES = ("gliner2",)
SKIP_PARTS = (".cache", "__pycache__", ".git")

# `llama_ftype` → quantization name: the enum llama.cpp writes as `general.file_type`
# (it is not `ggml_type`: 7 is Q8_0 here, while 7 is Q5_1 in `ggml_type`).
GGUF_FORMATS = {
    0: "F32",
    1: "F16",
    2: "Q4_0",
    3: "Q4_1",
    7: "Q8_0",
    8: "Q5_0",
    9: "Q5_1",
    10: "Q2_K",
    11: "Q3_K_S",
    12: "Q3_K_M",
    13: "Q3_K_L",
    14: "Q4_K_S",
    15: "Q4_K_M",
    16: "Q5_K_S",
    17: "Q5_K_M",
    18: "Q6_K",
    19: "IQ2_XXS",
    20: "IQ2_XS",
    21: "IQ3_XXS",
    22: "IQ1_S",
    23: "IQ4_NL",
    24: "IQ3_S",
    25: "IQ2_S",
    26: "IQ4_XS",
    27: "I8",
    28: "I16",
    29: "I32",
    30: "I64",
    31: "F64",
    32: "IQ1_M",
    33: "BF16",
    34: "Q4_0_4_4",
    35: "Q4_0_4_8",
    36: "Q4_0_8_8",
    37: "TQ1_0",
    38: "TQ2_0",
    39: "MXFP4",
}

# GGUF metadata value types: 0..12 (scalars), 8 = string, 9 = array.
_FIXED_SIZES = {0: 1, 1: 1, 2: 2, 3: 2, 4: 4, 5: 4, 6: 4, 7: 1, 10: 8, 11: 8, 12: 8}

OTHER_LICENSES = ("other", "unknown", "none", "")


class ModelFileError(Exception):
    """A file Bancada cannot read as a model, with what to do about it."""


@dataclass
class FileFacts:
    """What Bancada read from a file or folder the user picked."""

    path: Path
    folder: bool
    name: str
    kind: str  # "llm" | "decision"
    params_b: float
    license: str
    quant: str
    size_bytes: int
    vendor: str = ""
    languages: list[str] = field(default_factory=list)
    warnings: list[str] = field(default_factory=list)


# ---------------------------------------------------------------------- GGUF header


def _read_exact(handle: BinaryIO, size: int) -> bytes:
    data = handle.read(size)
    if len(data) != size:
        raise ModelFileError("The file ends before the header does: it may be truncated or not a GGUF file.")
    return data


def _read_string(handle: BinaryIO, version: int) -> str:
    length = struct.unpack("<I" if version == 1 else "<Q", _read_exact(handle, 4 if version == 1 else 8))[0]
    if length > MAX_STRING:
        raise ModelFileError("The GGUF header declares an impossibly long string.")
    return _read_exact(handle, length).decode("utf-8", "replace")


def _read_meta_value(handle: BinaryIO, kind: int, version: int, wanted: bool) -> Any:
    """One metadata value; big string arrays are skipped without being materialized."""
    if kind == 8:
        return _read_string(handle, version) if wanted else _skip_string(handle, version)
    if kind == 9:
        inner = struct.unpack("<I", _read_exact(handle, 4))[0]
        count = struct.unpack("<I" if version == 1 else "<Q", _read_exact(handle, 4 if version == 1 else 8))[0]
        if count > MAX_ARRAY:
            raise ModelFileError("The GGUF header declares an implausibly large array.")
        if not wanted:
            _skip_array(handle, inner, count, version)
            return None
        return [_read_meta_value(handle, inner, version, True) for _ in range(count)]
    size = _FIXED_SIZES.get(kind)
    if size is None:
        raise ModelFileError(f"The GGUF header uses an unknown value type ({kind}).")
    raw = _read_exact(handle, size)
    if kind == 7:
        return raw != b"\x00"
    fmt = {0: "<B", 1: "<b", 2: "<H", 3: "<h", 4: "<I", 5: "<i", 6: "<f", 10: "<Q", 11: "<q", 12: "<d"}[kind]
    return struct.unpack(fmt, raw)[0]


def _skip_string(handle: BinaryIO, version: int) -> None:
    length = struct.unpack("<I" if version == 1 else "<Q", _read_exact(handle, 4 if version == 1 else 8))[0]
    if length > MAX_STRING:
        raise ModelFileError("The GGUF header declares an impossibly long string.")
    handle.seek(length, os.SEEK_CUR)


def _skip_array(handle: BinaryIO, inner: int, count: int, version: int) -> None:
    if inner in _FIXED_SIZES:
        handle.seek(_FIXED_SIZES[inner] * count, os.SEEK_CUR)
        return
    for _ in range(count):
        if inner == 8:
            _skip_string(handle, version)
        elif inner == 9:
            nested_inner = struct.unpack("<I", _read_exact(handle, 4))[0]
            length_size = 4 if version == 1 else 8
            nested_count = struct.unpack("<I" if version == 1 else "<Q", _read_exact(handle, length_size))[0]
            _skip_array(handle, nested_inner, nested_count, version)
        else:
            raise ModelFileError(f"The GGUF header uses an unknown array type ({inner}).")


def read_gguf(path: Path) -> dict[str, Any]:
    """Metadata and parameter count of a GGUF file, read from its header only."""
    with open(path, "rb") as handle:
        if _read_exact(handle, 4) != GGUF_MAGIC:
            raise ModelFileError(f"'{path.name}' is not a GGUF file (its first bytes are not 'GGUF').")
        version = struct.unpack("<I", _read_exact(handle, 4))[0]
        if version not in (1, 2, 3):
            raise ModelFileError(f"'{path.name}' uses GGUF version {version}, which Bancada does not read.")
        tensor_count = struct.unpack("<Q", _read_exact(handle, 8))[0]
        pair_count = struct.unpack("<Q", _read_exact(handle, 8))[0]
        if pair_count > 100_000 or tensor_count > 100_000:
            raise ModelFileError(f"'{path.name}' has an implausible GGUF header.")
        metadata: dict[str, Any] = {}
        for _ in range(pair_count):
            key = _read_string(handle, version)
            kind = struct.unpack("<I", _read_exact(handle, 4))[0]
            wanted = key.startswith("general.") or key == "tokenizer.ggml.model"
            value = _read_meta_value(handle, kind, version, wanted)
            if wanted:
                metadata[key] = value
        params = 0
        for _ in range(tensor_count):
            _read_string(handle, version)  # tensor name
            dims = struct.unpack("<I", _read_exact(handle, 4))[0]
            shape = struct.unpack(f"<{dims}Q", _read_exact(handle, 8 * dims)) if dims else ()
            struct.unpack("<I", _read_exact(handle, 4))  # ggml type
            struct.unpack("<Q", _read_exact(handle, 8))  # offset
            elements = 1
            for size in shape:
                elements *= size
            params += elements
    return {"metadata": metadata, "params": params, "version": version}


def _gguf_quant(metadata: dict[str, Any], path: Path) -> str:
    """The quantization in the file name (trustworthy), else the header's `general.file_type`."""
    label = quant_label(path.name)
    if label:
        return label
    file_type = metadata.get("general.file_type")
    if isinstance(file_type, int) and file_type in GGUF_FORMATS:
        return GGUF_FORMATS[file_type]
    return "GGUF"


def _gguf_license(metadata: dict[str, Any]) -> str:
    raw = str(metadata.get("general.license") or "")
    named = metadata.get("general.license.name")
    if raw.strip().lower() in OTHER_LICENSES and isinstance(named, str) and named.strip():
        return license_name(named)
    return license_name(raw)


def _gguf_languages(metadata: dict[str, Any]) -> list[str]:
    raw = metadata.get("general.languages")
    if isinstance(raw, list):
        return [item for item in raw if isinstance(item, str) and item.strip()]
    return []


# ---------------------------------------------------------------------- safetensors header


def read_safetensors(path: Path) -> dict[str, Any]:
    """The tensor shapes of a safetensors file, read from its JSON header only."""
    with open(path, "rb") as handle:
        size = struct.unpack("<Q", _read_exact(handle, 8))[0]
        if size > 100 * 1024 * 1024:
            raise ModelFileError(f"'{path.name}' declares an implausible safetensors header.")
        try:
            header = json.loads(_read_exact(handle, size).decode("utf-8"))
        except (UnicodeDecodeError, ValueError) as exc:
            raise ModelFileError(f"'{path.name}' has a safetensors header Bancada cannot read.") from exc
    if not isinstance(header, dict):
        raise ModelFileError(f"'{path.name}' has an unexpected safetensors header.")
    params = 0
    for name, tensor in header.items():
        if name == "__metadata__" or not isinstance(tensor, dict):
            continue
        shape = tensor.get("shape")
        if not isinstance(shape, list):
            continue
        elements = 1
        for size in shape:
            if isinstance(size, int):
                elements *= size
        params += elements
    return {"params": params, "tensors": len(header)}


# ---------------------------------------------------------------------- inspection


def _gliner_folder(path: Path) -> FileFacts:
    config_path = path / "config.json"
    if not config_path.is_file():
        raise ModelFileError(f"'{path.name}' has no config.json: a GLiNER2 folder needs one.")
    try:
        config = json.loads(config_path.read_text(encoding="utf-8"))
    except (OSError, ValueError) as exc:
        raise ModelFileError(f"'{path.name}/config.json' is not valid JSON.") from exc
    if not isinstance(config, dict):
        raise ModelFileError(f"'{path.name}/config.json' is not a JSON object.")
    architectures = config.get("architectures") or []
    model_type = str(config.get("model_type") or "").lower()
    is_gliner = model_type in GLINER_MODEL_TYPES or any(
        str(arch) in GLINER_CONFIGS for arch in architectures if isinstance(arch, str)
    )
    if not is_gliner:
        raise ModelFileError(
            f"'{path.name}' is not a GLiNER2 folder: config.json must say model_type 'gliner2' "
            "or list Gliner2ForSchemaExtraction in architectures."
        )
    weights = next((name for name in GLINER_WEIGHT_FILES if (path / name).is_file()), None)
    if weights is None:
        raise ModelFileError(f"'{path.name}' has no model.safetensors.")
    size = sum(
        item.stat().st_size for item in path.rglob("*") if item.is_file() and not set(SKIP_PARTS) & set(item.parts)
    )
    params = 0
    if weights == "model.safetensors":
        params = read_safetensors(path / weights)["params"]
    name = str(config.get("model_name") or config.get("_name_or_path") or path.name).rsplit("/", 1)[-1]
    return FileFacts(
        path=path,
        folder=True,
        name=name,
        kind="decision",
        params_b=round(params / 1e9, 2),
        license=license_name(config.get("license")),
        quant="F32",
        size_bytes=size,
    )


def inspect_path(path: str | Path) -> FileFacts:
    """Read a picked path: a GGUF file or a GLiNER2 folder."""
    target = Path(path).expanduser()
    if not target.exists():
        raise ModelFileError(f"'{target}' does not exist.")
    if target.is_dir():
        return _gliner_folder(target.resolve())
    if target.suffix.lower() != ".gguf":
        raise ModelFileError(f"'{target.name}' is not a .gguf file. Pick a GGUF file or a GLiNER2 folder.")
    if not target.is_file():
        raise ModelFileError(f"'{target}' is not a file.")
    resolved = target.resolve()
    header = read_gguf(resolved)
    metadata = header["metadata"]
    name = str(metadata.get("general.name") or resolved.stem)
    params_b = round(header["params"] / 1e9, 2)
    warnings: list[str] = []
    if not header["params"]:
        warnings.append("The GGUF header lists no tensors: the parameter count is unknown.")
    if not name.strip():
        name = resolved.stem
    facts = FileFacts(
        path=resolved,
        folder=False,
        name=name.strip(),
        kind="llm",
        params_b=params_b,
        license=_gguf_license(metadata),
        quant=_gguf_quant(metadata, resolved),
        size_bytes=resolved.stat().st_size,
        vendor=str(
            metadata.get("general.organization")
            or metadata.get("general.author")
            or metadata.get("general.base_model.0.organization")
            or ""
        ).strip(),
        languages=_gguf_languages(metadata),
        warnings=warnings,
    )
    if params_b > PARAMS_LIMIT:
        facts.warnings.append(
            f"{params_b:g}B parameters, over the ~2B Bancada uses for its own catalog. "
            "It can still run, but it is a different class."
        )
    return facts


# ---------------------------------------------------------------------- importing


def _link_or_copy(source: Path, target: Path) -> str:
    """Hard-link the file (or copy it when the filesystem refuses); returns "link" or "copy"."""
    target.parent.mkdir(parents=True, exist_ok=True)
    if target.exists():
        target.unlink()
    try:
        os.link(source, target)
        return "link"
    except OSError:
        shutil.copy2(source, target)
        return "copy"


def import_files(facts: FileFacts, destination: Path) -> list[ModelFile]:
    """Put the model's files under ``destination``, linking them when the filesystem allows it."""
    if facts.folder:
        return _import_folder(facts.path, destination)
    target = destination / facts.path.name
    _link_or_copy(facts.path, target)
    return [
        ModelFile(quant=facts.quant, file=target.name, size_bytes=facts.size_bytes, is_default=True),
    ]


def _import_folder(source: Path, destination: Path) -> list[ModelFile]:
    destination.mkdir(parents=True, exist_ok=True)
    for item in sorted(source.rglob("*")):
        if not item.is_file():
            continue
        relative = item.relative_to(source)
        if set(SKIP_PARTS) & set(relative.parts):
            continue
        _link_or_copy(item, destination / relative)
    weights = next((name for name in GLINER_WEIGHT_FILES if (destination / name).is_file()), "model.safetensors")
    size = (destination / weights).stat().st_size if (destination / weights).is_file() else 0
    return [ModelFile(quant="F32", file=weights, size_bytes=size or None, is_default=True)]


def entry_for(facts: FileFacts, model_id: str, **overrides: Any) -> ModelEntry:
    """A catalog entry for a local file, with the user's corrections on top of what was read."""
    vendor = overrides.pop("vendor", None) or facts.vendor or "Local"
    name = overrides.pop("name", None) or facts.name
    kind = overrides.pop("kind", None) or facts.kind
    description = overrides.pop("description", None) or f"{name}, imported from a file on this computer."
    languages = overrides.pop("languages", None) or facts.languages or ["en"]
    # `bancada add --kind decision` sends its own list; take it, so it is never passed twice.
    capabilities = overrides.pop("capabilities", None) or (
        ["classification", "decision", "speed"]
        if kind == "decision"
        else [
            "mcq",
            "math",
            "classification",
            "decision",
            "speed",
        ]
    )
    return ModelEntry(
        id=model_id,
        name=name,
        vendor=vendor,
        family=name.split(" ")[0] or name,
        kind=kind,
        params_b=overrides.pop("params_b", None) or facts.params_b,
        release_date=overrides.pop("release_date", None) or "",
        license=overrides.pop("license", None) or facts.license,
        languages=languages,
        modalities=["text"],
        description=description,
        hf_repo=f"local/{model_id}",
        engine="gliner2" if facts.folder else "lmstudio",
        adapter="gliner2" if facts.folder else "chat",
        capabilities=capabilities,  # type: ignore[arg-type]
        files=[],
        origin="user",
        source="file",
        **overrides,
    )
