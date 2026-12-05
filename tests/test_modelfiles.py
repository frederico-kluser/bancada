"""Reading GGUF and safetensors headers, and importing a file into the catalog's own folder."""

from __future__ import annotations

import json
import math
import os
import struct
from pathlib import Path

import pytest

from bancada import modelfiles

# ---------------------------------------------------------------------- builders


def _string(text: str) -> bytes:
    data = text.encode("utf-8")
    return struct.pack("<Q", len(data)) + data


_FMT = {0: "<B", 1: "<b", 2: "<H", 3: "<h", 4: "<I", 5: "<i", 6: "<f", 7: "<?", 10: "<Q", 11: "<q", 12: "<d"}


def _value(kind: int, value: object) -> bytes:
    if kind == 8:
        return _string(str(value))
    if kind == 9:
        inner, items = value  # type: ignore[misc]
        out = struct.pack("<I", inner) + struct.pack("<Q", len(items))
        return out + b"".join(_value(inner, item) for item in items)
    return struct.pack(_FMT[kind], value)


def write_gguf(path: Path, metadata: list[tuple[str, int, object]], shapes: dict[str, tuple[int, ...]]) -> Path:
    out = bytearray(b"GGUF")
    out += struct.pack("<I", 3)
    out += struct.pack("<Q", len(shapes))
    out += struct.pack("<Q", len(metadata))
    for key, kind, value in metadata:
        out += _string(key) + struct.pack("<I", kind) + _value(kind, value)
    offset = 0
    for name, shape in shapes.items():
        out += _string(name) + struct.pack("<I", len(shape))
        for dim in shape:
            out += struct.pack("<Q", dim)
        out += struct.pack("<I", 1)  # ggml_type F16
        out += struct.pack("<Q", offset)
        offset += 2 * math.prod(shape)
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_bytes(bytes(out))
    return path


def write_safetensors(path: Path, shapes: dict[str, tuple[int, ...]]) -> Path:
    header = {"__metadata__": {"format": "pt"}}
    offset = 0
    for name, shape in shapes.items():
        size = 4 * math.prod(shape)
        header[name] = {"dtype": "F32", "shape": list(shape), "data_offsets": [offset, offset + size]}
        offset += size
    encoded = json.dumps(header).encode("utf-8")
    path.write_bytes(struct.pack("<Q", len(encoded)) + encoded)
    return path


GGUF_METADATA = [
    ("general.architecture", 8, "llama"),
    ("general.name", 8, "Tiny Test 1B"),
    ("general.file_type", 4, 15),
    ("general.license", 8, "other"),
    ("general.license.name", 8, "lfm1.0"),
    ("general.languages", 9, (8, ["en", "pt", "ja"])),
    ("general.base_model.0.organization", 8, "LiquidAI"),
    ("tokenizer.ggml.tokens", 9, (8, [f"tok{i}" for i in range(4000)])),  # skipped without being read
    ("tokenizer.ggml.scores", 9, (6, [0.5] * 4000)),
]
GGUF_SHAPES = {
    "token_embd.weight": (1_000_000_000,),
    "blk.0.ffn.weight": (730_000_000,),
}


# ---------------------------------------------------------------------- GGUF


def test_read_gguf_reads_metadata_and_parameter_count(tmp_path):
    path = write_gguf(tmp_path / "tiny-Q4_K_M.gguf", GGUF_METADATA, GGUF_SHAPES)
    header = modelfiles.read_gguf(path)
    assert header["params"] == 1_730_000_000
    assert header["version"] == 3
    assert header["metadata"]["general.name"] == "Tiny Test 1B"
    assert header["metadata"]["general.languages"] == ["en", "pt", "ja"]


def test_inspect_gguf_builds_the_facts(tmp_path):
    path = write_gguf(tmp_path / "tiny-Q4_K_M.gguf", GGUF_METADATA, GGUF_SHAPES)
    facts = modelfiles.inspect_path(path)
    assert facts.folder is False
    assert facts.name == "Tiny Test 1B"
    assert facts.kind == "llm"
    assert facts.params_b == pytest.approx(1.73)
    assert facts.quant == "Q4_K_M"
    assert facts.license == "LFM Open License v1.0"
    assert facts.languages == ["en", "pt", "ja"]
    assert facts.vendor == "LiquidAI"
    assert facts.size_bytes == path.stat().st_size
    assert facts.warnings == []


def test_quantization_falls_back_to_the_header(tmp_path):
    metadata = [(key, kind, value) for key, kind, value in GGUF_METADATA if key != "general.file_type"]
    metadata.append(("general.file_type", 4, 7))
    path = write_gguf(tmp_path / "tiny.gguf", metadata, GGUF_SHAPES)
    assert modelfiles.inspect_path(path).quant == "Q8_0"


def test_a_file_that_is_not_gguf_is_rejected(tmp_path):
    path = tmp_path / "notes.txt"
    path.write_text("hello", encoding="utf-8")
    with pytest.raises(modelfiles.ModelFileError, match=r"not a \.gguf"):
        modelfiles.inspect_path(path)


def test_a_truncated_gguf_is_rejected(tmp_path):
    path = write_gguf(tmp_path / "tiny.gguf", GGUF_METADATA, GGUF_SHAPES)
    path.write_bytes(path.read_bytes()[:40])
    with pytest.raises(modelfiles.ModelFileError):
        modelfiles.read_gguf(path)


def test_a_file_with_a_bad_magic_is_rejected(tmp_path):
    path = tmp_path / "tiny.gguf"
    path.write_bytes(b"NOPE" + b"\x00" * 40)
    with pytest.raises(modelfiles.ModelFileError, match="not a GGUF file"):
        modelfiles.read_gguf(path)


def test_large_models_only_warn(tmp_path):
    shapes = {"huge.weight": (3_000_000_000,)}
    path = write_gguf(tmp_path / "huge-Q8_0.gguf", GGUF_METADATA, shapes)
    facts = modelfiles.inspect_path(path)
    assert facts.params_b == pytest.approx(3.0)
    assert any("over the ~2B" in warning for warning in facts.warnings)


# ---------------------------------------------------------------------- safetensors and GLiNER2


def test_read_safetensors_sums_the_shapes(tmp_path):
    path = write_safetensors(tmp_path / "model.safetensors", {"a": (10, 10), "b": (5,)})
    assert modelfiles.read_safetensors(path)["params"] == 105


def gliner_folder(tmp_path: Path, **config) -> Path:
    folder = tmp_path / "gliner2-tiny"
    folder.mkdir()
    data = {"model_type": "gliner2", "architectures": ["Gliner2ForSchemaExtraction"], "license": "apache-2.0"}
    data.update(config)
    (folder / "config.json").write_text(json.dumps(data), encoding="utf-8")
    write_safetensors(folder / "model.safetensors", {"encoder.weight": (1_000_000, 490), "head": (10,)})
    (folder / ".cache").mkdir()
    (folder / ".cache" / "junk.bin").write_bytes(b"x" * 1000)
    return folder


def test_inspect_gliner_folder(tmp_path):
    folder = gliner_folder(tmp_path)
    facts = modelfiles.inspect_path(folder)
    assert facts.folder is True
    assert facts.kind == "decision"
    assert facts.quant == "F32"
    assert facts.params_b == pytest.approx(0.49)
    assert facts.license == "Apache-2.0"
    assert facts.size_bytes < 2_000_000  # the .cache folder is not counted


def test_a_folder_without_config_is_rejected(tmp_path):
    folder = tmp_path / "plain"
    folder.mkdir()
    with pytest.raises(modelfiles.ModelFileError, match=r"config\.json"):
        modelfiles.inspect_path(folder)


def test_a_folder_that_is_not_gliner_is_rejected(tmp_path):
    folder = tmp_path / "llama"
    folder.mkdir()
    (folder / "config.json").write_text(json.dumps({"model_type": "llama"}), encoding="utf-8")
    with pytest.raises(modelfiles.ModelFileError, match="not a GLiNER2 folder"):
        modelfiles.inspect_path(folder)


def test_a_gliner_folder_without_weights_is_rejected(tmp_path):
    folder = tmp_path / "gliner"
    folder.mkdir()
    (folder / "config.json").write_text(json.dumps({"model_type": "gliner2"}), encoding="utf-8")
    with pytest.raises(modelfiles.ModelFileError, match=r"model\.safetensors"):
        modelfiles.inspect_path(folder)


# ---------------------------------------------------------------------- importing


def test_import_links_the_file_and_keeps_the_original(tmp_path):
    source = write_gguf(tmp_path / "downloads" / "tiny-Q4_K_M.gguf", GGUF_METADATA, GGUF_SHAPES)
    facts = modelfiles.inspect_path(source)
    destination = tmp_path / "catalog" / "tiny-test"
    files = modelfiles.import_files(facts, destination)
    assert [f.file for f in files] == ["tiny-Q4_K_M.gguf"]
    assert files[0].size_bytes == source.stat().st_size
    copied = destination / "tiny-Q4_K_M.gguf"
    assert copied.is_file()
    assert source.is_file()
    assert os.stat(copied).st_ino == os.stat(source).st_ino


def test_import_copies_when_a_link_is_impossible(tmp_path, monkeypatch):
    source = write_gguf(tmp_path / "tiny-Q8_0.gguf", GGUF_METADATA, GGUF_SHAPES)
    facts = modelfiles.inspect_path(source)

    def refuse(*_args, **_kwargs):
        raise OSError("hard links are not supported here")

    monkeypatch.setattr(modelfiles.os, "link", refuse)
    files = modelfiles.import_files(facts, tmp_path / "catalog" / "tiny")
    copied = tmp_path / "catalog" / "tiny" / "tiny-Q8_0.gguf"
    assert copied.is_file()
    assert files[0].file == "tiny-Q8_0.gguf"
    assert copied.read_bytes() == source.read_bytes()


def test_import_a_gliner_folder_skips_the_cache(tmp_path):
    folder = gliner_folder(tmp_path)
    facts = modelfiles.inspect_path(folder)
    destination = tmp_path / "catalog" / "local-gliner"
    files = modelfiles.import_files(facts, destination)
    assert (destination / "config.json").is_file()
    assert (destination / "model.safetensors").is_file()
    assert not (destination / ".cache").exists()
    assert files[0].file == "model.safetensors"
    assert files[0].quant == "F32"


def test_entry_for_uses_the_local_publisher(tmp_path):
    source = write_gguf(tmp_path / "tiny-Q8_0.gguf", GGUF_METADATA, GGUF_SHAPES)
    facts = modelfiles.inspect_path(source)
    entry = modelfiles.entry_for(facts, "tiny-test")
    assert entry.id == "tiny-test"
    assert entry.hf_repo == "local/tiny-test"
    assert entry.source == "file"
    assert entry.origin == "user"
    assert entry.engine == "lmstudio" and entry.adapter == "chat"
    assert entry.params_b == pytest.approx(1.73)
    assert entry.languages == ["en", "pt", "ja"]


def test_entry_for_takes_the_users_corrections(tmp_path):
    source = write_gguf(tmp_path / "tiny-Q8_0.gguf", GGUF_METADATA, GGUF_SHAPES)
    facts = modelfiles.inspect_path(source)
    entry = modelfiles.entry_for(
        facts,
        "corrected",
        name="Corrected Name",
        kind="decision",
        vendor="Someone Else",
        params_b=0.5,
        license="MIT",
        release_date="2026-01-02",
        description="Mine.",
        languages=["pt"],
    )
    assert entry.name == "Corrected Name"
    assert entry.kind == "decision"
    assert entry.vendor == "Someone Else"
    assert entry.params_b == 0.5
    assert entry.license == "MIT"
    assert entry.release_date == "2026-01-02"
    assert entry.description == "Mine."
    assert entry.languages == ["pt"]
    assert entry.capabilities == ["classification", "decision", "speed"]


def test_entry_for_accepts_capabilities_from_the_cli(tmp_path):
    """`bancada add --kind decision` passes its own capability list; it must not be duplicated."""
    source = write_gguf(tmp_path / "tiny-Q8_0.gguf", GGUF_METADATA, GGUF_SHAPES)
    facts = modelfiles.inspect_path(source)
    entry = modelfiles.entry_for(
        facts,
        "from-cli",
        kind="decision",
        capabilities=["classification", "decision", "speed"],
    )
    assert entry.kind == "decision"
    assert entry.capabilities == ["classification", "decision", "speed"]


def test_entry_for_a_gliner_folder_runs_on_gliner2(tmp_path):
    facts = modelfiles.inspect_path(gliner_folder(tmp_path))
    entry = modelfiles.entry_for(facts, "local-gliner")
    assert entry.engine == "gliner2"
    assert entry.adapter == "gliner2"
    assert entry.kind == "decision"
