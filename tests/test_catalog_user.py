"""The user's catalog folder: their own models, hidden built-ins, and files that do not parse."""

from __future__ import annotations

import tomllib
from pathlib import Path

import pytest

from bancada.catalog import CATALOG_FILE, Catalog, model_file_text
from bancada.schemas import ModelEntry, ModelFile


def make_catalog(tmp_path: Path, user_dir: Path | None = None) -> Catalog:
    return Catalog(
        gliner_root=tmp_path / "models",
        lmstudio_models_dir=lambda: tmp_path / "lmstudio",
        user_dir=user_dir,
    )


def entry(model_id: str = "my-model", **overrides) -> ModelEntry:
    data = {
        "id": model_id,
        "name": "My Model",
        "vendor": "Me",
        "family": "Mine",
        "kind": "llm",
        "params_b": 0.5,
        "release_date": "2026-11-01",
        "license": "Apache-2.0",
        "languages": ["en"],
        "modalities": ["text"],
        "description": "A model of my own.",
        "hf_repo": "me/my-model-GGUF",
        "engine": "lmstudio",
        "adapter": "chat",
        "capabilities": ["mcq", "math"],
        "files": [ModelFile(quant="Q8_0", file="my-model-Q8_0.gguf", size_bytes=1234, is_default=True)],
        "origin": "user",
        "source": "huggingface",
    }
    data.update(overrides)
    return ModelEntry.model_validate(data)


def test_user_folder_is_read_and_listed(tmp_path):
    user = tmp_path / "catalog"
    user.mkdir()
    (user / "mine.toml").write_text(model_file_text(entry()), encoding="utf-8")
    catalog = make_catalog(tmp_path, user)
    assert "my-model" in catalog.models
    assert catalog.models["my-model"].entry.origin == "user"
    assert catalog.models["lfm3-1.7b"].entry.origin == "builtin"


def test_invalid_file_becomes_a_problem_and_does_not_crash(tmp_path):
    user = tmp_path / "catalog"
    user.mkdir()
    (user / "broken.toml").write_text("[[models]\nid = 1", encoding="utf-8")
    catalog = make_catalog(tmp_path, user)
    assert catalog.models  # the built-in catalog still loads
    assert any("broken.toml" in problem for problem in catalog.problems)


def test_duplicate_id_is_a_problem(tmp_path):
    user = tmp_path / "catalog"
    user.mkdir()
    text = model_file_text(entry())
    (user / "one.toml").write_text(text, encoding="utf-8")
    (user / "two.toml").write_text(text, encoding="utf-8")
    catalog = make_catalog(tmp_path, user)
    assert catalog.models["my-model"].source_file is not None
    assert any("used twice" in problem for problem in catalog.problems)


def test_user_model_cannot_shadow_a_builtin_id(tmp_path):
    user = tmp_path / "catalog"
    user.mkdir()
    (user / "shadow.toml").write_text(model_file_text(entry("lfm3-1.7b")), encoding="utf-8")
    catalog = make_catalog(tmp_path, user)
    assert catalog.models["lfm3-1.7b"].entry.origin == "builtin"
    assert any("built-in" in problem for problem in catalog.problems)


def test_hidden_toml_hides_a_builtin(tmp_path):
    user = tmp_path / "catalog"
    user.mkdir()
    (user / "hidden.toml").write_text('hidden = ["lfm3-1.7b"]\n', encoding="utf-8")
    catalog = make_catalog(tmp_path, user)
    assert "lfm3-1.7b" not in catalog.models
    assert "lfm3-1.7b" in catalog.hidden
    assert catalog.params()["lfm3-1.7b"] == pytest.approx(1.73)


def test_add_writes_one_file_per_model_and_round_trips(tmp_path):
    catalog = make_catalog(tmp_path, tmp_path / "catalog")
    saved = catalog.add(entry(), "Added from a test.")
    path = saved.source_file
    assert path is not None and path.name == "my-model.toml"
    data = tomllib.loads(path.read_text(encoding="utf-8"))
    assert data["models"][0]["id"] == "my-model"
    assert data["models"][0]["files"][0]["default"] is True
    assert path.read_text(encoding="utf-8").startswith("# Added from a test.")
    # A hand edit shows up without a restart.
    text = path.read_text(encoding="utf-8").replace("My Model", "Renamed Model")
    path.write_text(text, encoding="utf-8")
    assert catalog.get("my-model").entry.name == "Renamed Model"


def test_add_refuses_a_taken_id(tmp_path):
    catalog = make_catalog(tmp_path, tmp_path / "catalog")
    catalog.add(entry())
    with pytest.raises(ValueError, match="already has a model"):
        catalog.add(entry())


def test_remove_deletes_the_user_file(tmp_path):
    catalog = make_catalog(tmp_path, tmp_path / "catalog")
    saved = catalog.add(entry())
    path = saved.source_file
    removed, action = catalog.remove("my-model")
    assert action == "deleted"
    assert removed.entry.id == "my-model"
    assert path is not None and not path.exists()
    assert "my-model" not in catalog.models


def test_remove_hides_a_builtin_and_restore_brings_it_back(tmp_path):
    catalog = make_catalog(tmp_path, tmp_path / "catalog")
    removed, action = catalog.remove("lfm3-1.7b")
    assert action == "hidden"
    assert removed.entry.id == "lfm3-1.7b"
    hidden = tomllib.loads((tmp_path / "catalog" / "hidden.toml").read_text(encoding="utf-8"))
    assert hidden["hidden"] == ["lfm3-1.7b"]
    restored = catalog.restore("lfm3-1.7b")
    assert restored.entry.id == "lfm3-1.7b"
    assert "lfm3-1.7b" in catalog.models
    assert not (tmp_path / "catalog" / "hidden.toml").exists()


def test_restore_of_a_model_that_is_not_hidden_raises(tmp_path):
    catalog = make_catalog(tmp_path, tmp_path / "catalog")
    with pytest.raises(KeyError):
        catalog.restore("lfm3-1.7b")


def test_new_id_avoids_taken_ids(tmp_path):
    catalog = make_catalog(tmp_path, tmp_path / "catalog")
    assert catalog.new_id("My Model!") == "my-model"
    catalog.add(entry("my-model"))
    assert catalog.new_id("My Model!") == "my-model-2"


def test_find_sees_visible_and_hidden_models(tmp_path):
    catalog = make_catalog(tmp_path, tmp_path / "catalog")
    found = catalog.find(["LiquidAI/LFM3-1.7B-GGUF"])
    assert found is not None and found.entry.id == "lfm3-1.7b"
    assert catalog.find(["https://huggingface.co/LiquidAI/LFM3-1.7B-GGUF"]) is not None
    catalog.remove("lfm3-1.7b")
    assert catalog.find(["LiquidAI/LFM3-1.7B-GGUF"]).entry.id == "lfm3-1.7b"
    assert catalog.find(["nobody/nothing"]) is None


def test_file_model_is_written_with_its_source(tmp_path):
    catalog = make_catalog(tmp_path, tmp_path / "catalog")
    local = entry("local-model", hf_repo="local/local-model", source="file")
    saved = catalog.add(local)
    assert saved.source_file is not None
    data = tomllib.loads(saved.source_file.read_text(encoding="utf-8"))
    assert data["models"][0]["source"] == "file"
    assert data["models"][0]["hf_repo"] == "local/local-model"


def test_the_builtin_catalog_is_still_valid():
    catalog = Catalog(gliner_root=Path("/nonexistent"), lmstudio_models_dir=lambda: Path("/nonexistent"))
    assert catalog.problems == []
    assert len(catalog.models) >= 10
    assert CATALOG_FILE.is_file()
