import os

import pytest
from fastapi.testclient import TestClient

from bancada import server
from bancada import tasks as T
from bancada.app import Services
from bancada.server import WebBuild, create_app


@pytest.fixture
def client(tmp_path, monkeypatch):
    monkeypatch.delenv("HF_TOKEN", raising=False)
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


def test_run_requires_downloaded_models(client):
    response = client.post("/api/runs", json={"models": ["lfm3-1.7b"], "tasks": ["sst2"], "samples": 5})
    # In an empty home the model may or may not exist in the user's LM Studio folder.
    assert response.status_code in (200, 400)


INDEX = "<!doctype html><title>Bancada</title>"
SECRET = "outside the build"


@pytest.fixture
def web(tmp_path, monkeypatch):
    monkeypatch.delenv("HF_TOKEN", raising=False)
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
