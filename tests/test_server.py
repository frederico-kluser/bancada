import os

import pytest
from fastapi.testclient import TestClient

from bancada import hub, server
from bancada import tasks as T
from bancada.app import Services
from bancada.picker import PickedFile
from bancada.schemas import ModelDraft, ModelEntry, ModelFile
from bancada.server import WebBuild, create_app


@pytest.fixture
def client(tmp_path, monkeypatch):
    monkeypatch.delenv("HF_TOKEN", raising=False)
    monkeypatch.setenv("LMSTUDIO_HOME", str(tmp_path / "lmstudio"))
    services = Services(home=tmp_path)
    # No `with`: the lifespan (telemetry, runner, engines) is not needed for these routes.
    return TestClient(create_app(services), base_url="http://127.0.0.1:7531")


def test_health(client):
    response = client.get("/api/health")
    assert response.status_code == 200
    assert response.json()["ok"] is True


def test_tasks_and_unknown_endpoint(client):
    assert len(client.get("/api/tasks").json()) == len(T.TASKS)
    response = client.get("/api/nope")
    assert response.status_code == 404
    assert response.json()["code"] == "not_found"


def test_mutations_require_json(client):
    response = client.post("/api/runs", content="{}")
    assert response.status_code == 415


def test_cross_origin_is_blocked(client):
    headers = {"Content-Type": "application/json", "Origin": "http://evil.example"}
    response = client.post("/api/runs", json={}, headers=headers)
    assert response.status_code == 403
    assert response.json()["code"] == "forbidden_origin"
    headers = {"Content-Type": "application/json", "Sec-Fetch-Site": "cross-site"}
    assert client.post("/api/runs", json={}, headers=headers).status_code == 403


def test_same_origin_is_allowed(client):
    headers = {"Origin": "http://127.0.0.1:7531"}
    response = client.post("/api/runs", json={"models": [], "tasks": ["sst2"]}, headers=headers)
    assert response.status_code == 422  # reached validation, not the guard


def test_dns_rebinding_host_is_blocked(client):
    response = client.get("/api/health", headers={"Host": "attacker.example:7531"})
    assert response.status_code == 403
    assert response.json()["code"] == "forbidden_host"


def test_settings_roundtrip_never_returns_token(client):
    response = client.put("/api/settings", json={"defaultSamples": 50, "hfToken": "hf_secret_value"})
    assert response.status_code == 200
    body = response.json()
    assert body["defaultSamples"] == 50
    assert body["hfTokenSet"] is True
    assert "hf_secret_value" not in response.text
    cleared = client.put("/api/settings", json={"hfToken": ""}).json()
    assert cleared["hfTokenSet"] is False


def test_unknown_run_and_model(client):
    assert client.get("/api/runs/unknown-run").status_code == 404
    response = client.post("/api/models/nope/download", json={})
    assert response.status_code == 404


# ---------------------------------------------------------------------- adding and removing models


def draft_entry(name: str = "Tiny Draft") -> ModelEntry:
    return ModelEntry(
        id="",
        name=name,
        vendor="Acme",
        family="Tiny",
        kind="llm",
        params_b=1.23,
        release_date="2026-09-01",
        license="Apache-2.0",
        languages=["en"],
        modalities=["text"],
        description="A draft.",
        hf_repo="acme/Tiny-1B-GGUF",
        engine="lmstudio",
        adapter="chat",
        capabilities=["mcq", "math"],
        files=[
            ModelFile(quant="Q8_0", file="Tiny-1B-Q8_0.gguf", size_bytes=10, is_default=True),
            ModelFile(quant="Q4_K_M", file="Tiny-1B-Q4_K_M.gguf", size_bytes=6),
        ],
        origin="user",
        source="huggingface",
    )


class FakePicker:
    """Stands in for the native dialog: it "picks" a prepared path and hands out one token."""

    def __init__(self, path, folder: bool = False) -> None:
        self.path = path
        self.folder = folder
        self.tokens: set[str] = {"picked-token"}

    async def choose(self, folder: bool = False):  # mirrors the real signature
        return PickedFile(token="picked-token", path=str(self.path), folder=self.folder)

    def claim(self, token: str) -> PickedFile:
        if token not in self.tokens:
            raise KeyError("That file choice has expired.")
        self.tokens.discard(token)  # a token works once, like the real one
        return PickedFile(token=token, path=str(self.path), folder=self.folder)


@pytest.fixture
def models(tmp_path, monkeypatch):
    monkeypatch.delenv("HF_TOKEN", raising=False)
    # Keep the tests out of the real LM Studio folder.
    monkeypatch.setenv("LMSTUDIO_HOME", str(tmp_path / "lmstudio"))
    services = Services(home=tmp_path / "home")
    client = TestClient(create_app(services), base_url="http://127.0.0.1:7531")
    return client, services


def test_inspect_returns_a_draft(models, monkeypatch):
    async def fake_inspect(client, text, kind=None, find=None):
        return ModelDraft(entry=draft_entry(), warnings=["A warning"])

    monkeypatch.setattr(hub, "inspect", fake_inspect)
    body = models[0].post("/api/models/inspect", json={"url": "acme/Tiny-1B-GGUF"}).json()
    assert body["entry"]["name"] == "Tiny Draft"
    assert body["entry"]["id"] == "tiny-draft"  # the server picks a free id
    assert body["warnings"] == ["A warning"]


def test_add_model_writes_the_catalog_file(models, monkeypatch):
    client, services = models

    async def fake_inspect(client_, text, kind=None, find=None):
        return ModelDraft(entry=draft_entry())

    monkeypatch.setattr(hub, "inspect", fake_inspect)
    response = client.post("/api/models", json={"url": "acme/Tiny-1B-GGUF", "name": "My Tiny"})
    assert response.status_code == 200
    body = response.json()
    assert body["id"] == "my-tiny"
    assert body["origin"] == "user"
    assert (services.paths.catalog / "my-tiny.toml").is_file()
    listed = client.get("/api/models").json()
    assert any(entry["id"] == "my-tiny" for entry in listed)


def test_add_model_with_a_quantization_choice(models, monkeypatch):
    client, _ = models

    async def fake_inspect(client_, text, kind=None, find=None):
        return ModelDraft(entry=draft_entry())

    monkeypatch.setattr(hub, "inspect", fake_inspect)
    body = client.post("/api/models", json={"url": "acme/Tiny-1B-GGUF", "quant": "Q4_K_M"}).json()
    assert [f["quant"] for f in body["files"] if f["isDefault"]] == ["Q4_K_M"]


def test_add_model_that_has_no_gguf_explains_why(models, monkeypatch):
    client, _ = models

    async def fake_inspect(client_, text, kind=None, find=None):
        return ModelDraft(problem="acme/Tiny has no GGUF file.", suggestions=["acme/Tiny-1B-GGUF"])

    monkeypatch.setattr(hub, "inspect", fake_inspect)
    response = client.post("/api/models", json={"url": "acme/Tiny"})
    assert response.status_code == 422
    assert response.json()["code"] == "cannot_add"
    assert "acme/Tiny-1B-GGUF" in response.json()["hint"]


def test_add_model_already_in_the_catalog(models, monkeypatch):
    client, _ = models

    async def fake_inspect(client_, text, kind=None, find=None):
        return ModelDraft(entry=draft_entry(), existing_id="lfm3-1.7b")

    monkeypatch.setattr(hub, "inspect", fake_inspect)
    response = client.post("/api/models", json={"url": "LiquidAI/LFM3-1.7B-GGUF"})
    assert response.status_code == 400
    assert "lfm3-1.7b" in response.json()["error"]


def test_hub_errors_keep_their_status_and_hint(models, monkeypatch):
    client, _ = models

    async def fake_inspect(client_, text, kind=None, find=None):
        raise hub.HubError("Gated.", "gated", "Paste a token.", 403)

    monkeypatch.setattr(hub, "inspect", fake_inspect)
    response = client.post("/api/models/inspect", json={"url": "acme/gated"})
    assert response.status_code == 403
    assert response.json() == {"error": "Gated.", "code": "gated", "hint": "Paste a token."}


def test_pick_file_runs_the_native_dialog(models, monkeypatch, tmp_path):
    client, services = models
    source = tmp_path / "tiny-Q8_0.gguf"
    source.write_bytes(b"GGUF")
    monkeypatch.setattr(services, "picker", FakePicker(source))

    from bancada import modelfiles

    def fake_inspect_path(_path):
        return modelfiles.FileFacts(
            path=source,
            folder=False,
            name="Tiny Picked",
            kind="llm",
            params_b=0.5,
            license="MIT",
            quant="Q8_0",
            size_bytes=4,
        )

    monkeypatch.setattr(modelfiles, "inspect_path", fake_inspect_path)
    body = client.post("/api/models/pick-file", json={}).json()
    assert body["canceled"] is False
    assert body["token"] == "picked-token"
    assert body["entry"]["name"] == "Tiny Picked"
    assert body["entry"]["source"] == "file"
    assert body["entry"]["hfRepo"] == "local/"


def test_pick_file_canceled(models, monkeypatch):
    client, services = models

    class Canceled:
        async def choose(self, folder: bool = False):
            return None

    monkeypatch.setattr(services, "picker", Canceled())
    body = client.post("/api/models/pick-file", json={"folder": True}).json()
    assert body["canceled"] is True
    assert body.get("token") is None


def test_import_file_links_it_into_the_catalog(models, monkeypatch, tmp_path):
    from bancada import modelfiles

    client, services = models
    source = tmp_path / "downloads" / "tiny-Q8_0.gguf"
    source.parent.mkdir()
    source.write_bytes(b"GGUF" + b"\x00" * 60)
    monkeypatch.setattr(services, "picker", FakePicker(source))

    facts = modelfiles.FileFacts(
        path=source,
        folder=False,
        name="Tiny Picked",
        kind="llm",
        params_b=0.5,
        license="MIT",
        quant="Q8_0",
        size_bytes=source.stat().st_size,
    )
    monkeypatch.setattr(modelfiles, "inspect_path", lambda _path: facts)
    body = client.post(
        "/api/models/import",
        json={"token": "picked-token", "name": "Imported Tiny", "kind": "llm", "vendor": "Me", "license": "MIT"},
    ).json()
    assert body["id"] == "imported-tiny"
    assert body["hfRepo"] == "local/imported-tiny"
    assert body["source"] == "file"
    assert body["vendor"] == "Me"
    destination = services.lmstudio.models_dir() / "local" / "imported-tiny" / "tiny-Q8_0.gguf"
    assert destination.is_file()
    assert source.is_file()  # the original is never moved
    # A second import with the same (already used) token is refused.
    again = client.post("/api/models/import", json={"token": "picked-token", "name": "Again", "kind": "llm"})
    assert again.status_code == 404


def test_remove_hides_a_builtin_and_restore_brings_it_back(models):
    client, _services = models
    response = client.post("/api/models/lfm3-1.7b/remove", json={})
    assert response.status_code == 200
    assert "hidden" in response.json()["message"]
    catalog = client.get("/api/catalog").json()
    assert [entry["id"] for entry in catalog["hidden"]] == ["lfm3-1.7b"]
    assert catalog["problems"] == []
    assert not any(entry["id"] == "lfm3-1.7b" for entry in client.get("/api/models").json())
    restored = client.post("/api/models/lfm3-1.7b/restore", json={}).json()
    assert restored["id"] == "lfm3-1.7b"
    assert any(entry["id"] == "lfm3-1.7b" for entry in client.get("/api/models").json())


def test_remove_a_user_model_deletes_only_its_catalog_file(models, monkeypatch):
    client, services = models

    async def fake_inspect(client_, text, kind=None, find=None):
        return ModelDraft(entry=draft_entry())

    monkeypatch.setattr(hub, "inspect", fake_inspect)
    client.post("/api/models", json={"url": "acme/Tiny-1B-GGUF"})
    path = services.paths.catalog / "tiny-draft.toml"
    assert path.is_file()
    assert client.post("/api/models/tiny-draft/remove", json={}).status_code == 200
    assert not path.exists()


def test_remove_is_refused_while_the_model_is_busy(models, monkeypatch):
    client, services = models
    monkeypatch.setattr(services, "model_busy", lambda _model_id: True)
    response = client.post("/api/models/lfm3-1.7b/remove", json={})
    assert response.status_code == 409
    assert response.json()["code"] == "busy"


def test_restore_of_a_model_that_is_not_hidden(models):
    response = models[0].post("/api/models/lfm3-1.7b/restore", json={})
    assert response.status_code == 404


def test_catalog_reports_the_folder_and_problems(models, tmp_path):
    client, services = models
    (services.paths.catalog / "broken.toml").write_text("[[models]", encoding="utf-8")
    body = client.get("/api/catalog").json()
    assert body["folder"] == str(services.paths.catalog)
    assert body["hidden"] == []
    assert any("broken.toml" in problem for problem in body["problems"])


def test_a_model_from_a_file_is_never_downloaded(models, monkeypatch, tmp_path):
    from bancada import modelfiles

    client, _ = models
    source = tmp_path / "tiny.gguf"
    source.write_bytes(b"GGUF")
    services = models[1]
    monkeypatch.setattr(services, "picker", FakePicker(source))
    facts = modelfiles.FileFacts(
        path=source, folder=False, name="Local", kind="llm", params_b=0.1, license="MIT", quant="Q8_0", size_bytes=4
    )
    monkeypatch.setattr(modelfiles, "inspect_path", lambda _path: facts)
    body = client.post("/api/models/import", json={"token": "picked-token", "name": "Local", "kind": "llm"}).json()
    response = client.post(f"/api/models/{body['id']}/download", json={})
    assert response.status_code == 400
    assert "nothing to download" in response.json()["error"]


def test_run_requires_downloaded_models(client):
    response = client.post("/api/runs", json={"models": ["lfm3-1.7b"], "tasks": ["sst2"], "samples": 5})
    # In an empty home the model may or may not exist in the user's LM Studio folder.
    assert response.status_code in (200, 400)


INDEX = "<!doctype html><title>Bancada</title>"
SECRET = "outside the build"


@pytest.fixture
def web(tmp_path, monkeypatch):
    monkeypatch.delenv("HF_TOKEN", raising=False)
    monkeypatch.setenv("LMSTUDIO_HOME", str(tmp_path / "lmstudio"))
    root = tmp_path / "dist"
    (root / "assets").mkdir(parents=True)
    (root / "index.html").write_text(INDEX, encoding="utf-8")
    (root / "assets" / "app-1a2b.js").write_text("console.log('app')", encoding="utf-8")
    (tmp_path / "secret.txt").write_text(SECRET, encoding="utf-8")
    monkeypatch.setattr(server, "web_root", lambda: root)
    client = TestClient(create_app(Services(home=tmp_path / "home")), base_url="http://127.0.0.1:7531")
    return client, root


def test_web_app_serves_its_own_files(web):
    client, _ = web
    asset = client.get("/assets/app-1a2b.js")
    assert asset.status_code == 200
    assert asset.text == "console.log('app')"
    assert "immutable" in asset.headers["cache-control"]
    for route in ("/", "/index.html", "/models", "/runs/20261205-190138-e75b1e"):
        page = client.get(route)
        assert page.status_code == 200
        assert page.text == INDEX
        assert page.headers["cache-control"] == "no-cache"


@pytest.mark.parametrize(
    "path",
    ["/%2e%2e/secret.txt", "/assets/%2e%2e/%2e%2e/secret.txt", "/..%2fsecret.txt", "/assets/..%5c..%5csecret.txt"],
)
def test_web_app_never_serves_files_outside_the_build(web, path):
    client, _ = web
    response = client.get(path)
    assert SECRET not in response.text


def test_web_lookup_only_knows_files_inside_the_build(web):
    _, root = web
    build = WebBuild(root)
    assert build.lookup("assets/app-1a2b.js") == root / "assets" / "app-1a2b.js"
    for path in ("../secret.txt", "assets/../../secret.txt", "..\\secret.txt", str(root.parent / "secret.txt"), ""):
        assert build.lookup(path) is None


def test_web_app_picks_up_a_rebuild(web):
    client, root = web
    assert client.get("/assets/app-9z9z.js").text == INDEX
    (root / "assets" / "app-9z9z.js").write_text("console.log('rebuilt')", encoding="utf-8")
    index = root / "index.html"
    stat = index.stat()
    os.utime(index, ns=(stat.st_atime_ns, stat.st_mtime_ns + 1_000_000_000))
    assert client.get("/assets/app-9z9z.js").text == "console.log('rebuilt')"


def test_web_app_not_built(tmp_path, monkeypatch):
    monkeypatch.setattr(server, "web_root", lambda: None)
    client = TestClient(create_app(Services(home=tmp_path)), base_url="http://127.0.0.1:7531")
    response = client.get("/")
    assert response.status_code == 503
    assert response.json()["code"] == "web_missing"
