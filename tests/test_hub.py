"""The Hugging Face link parser and the draft made from the Hub API (no network: MockTransport)."""

from __future__ import annotations

import httpx
import pytest

from bancada import hub

REPO = "acme/Tiny-1B-GGUF"
BASE = "acme/Tiny-1B"

GGUF_MODEL = {
    "id": REPO,
    "createdAt": "2026-10-11T09:00:00.000Z",
    "tags": ["gguf", "text-generation", "region:us"],
    "cardData": {
        "license": "apache-2.0",
        "language": ["en", "pt"],
        "base_model": BASE,
        "base_model_relation": "quantized",
    },
    "gguf": {"total": 1_234_000_000, "architecture": "llama"},
}
BASE_MODEL = {
    "id": BASE,
    "createdAt": "2026-09-01T00:00:00.000Z",
    "tags": ["text-generation"],
    "cardData": {"license": "apache-2.0", "language": ["en"]},
}
TREE = [
    {"type": "file", "path": "Tiny-1B-Q8_0.gguf", "size": 1_306_000_000},
    {"type": "file", "path": "Tiny-1B-Q6_K.gguf", "size": 1_010_000_000},
    {"type": "file", "path": "Tiny-1B-Q4_K_M.gguf", "size": 740_000_000},
    {"type": "file", "path": "Tiny-1B-IQ4_XS.gguf", "size": 690_000_000},
    {"type": "file", "path": "Tiny-1B-Q4_K_M-00001-of-00002.gguf", "size": 400},
    {"type": "file", "path": "README.md", "size": 40},
]
PROJECTOR = {"type": "file", "path": "mmproj-Tiny-1B-f16.gguf", "size": 300}
README = "# Tiny 1B\n\nA very small model for tests, with a 128K context.\n\n## Details\n\nMore.\n"


def client_for(routes: dict[str, object]) -> httpx.AsyncClient:
    """An httpx client whose GET answers from `routes` (path → JSON | httpx.Response | text)."""

    def handler(request: httpx.Request) -> httpx.Response:
        for path, value in routes.items():
            if request.url.path == path:
                if isinstance(value, httpx.Response):
                    return value
                if isinstance(value, str):
                    return httpx.Response(200, text=value)
                return httpx.Response(200, json=value)
        return httpx.Response(404, json={"error": "Not Found"})

    return httpx.AsyncClient(transport=httpx.MockTransport(handler))


def routes_for(model=None, base=None, tree=None, readme: str | None = README, **extra: object) -> dict[str, object]:
    model = GGUF_MODEL if model is None else model
    routes: dict[str, object] = {
        f"/api/models/{REPO}": model,
        f"/api/models/{REPO}/tree/main": TREE if tree is None else tree,
    }
    if base is not None:
        routes[f"/api/models/{BASE}"] = base
    if readme is not None:
        routes[f"/{REPO}/raw/main/README.md"] = readme
        routes[f"/{BASE}/raw/main/README.md"] = readme
    routes.update(extra)
    return routes


async def inspect(routes: dict[str, object], text: str = REPO, **kwargs):
    async with client_for(routes) as client:
        return await hub.inspect(client, text, **kwargs)


# ---------------------------------------------------------------------- links


@pytest.mark.parametrize(
    ("text", "repo", "file"),
    [
        ("https://huggingface.co/LiquidAI/LFM3-1.7B-GGUF", "LiquidAI/LFM3-1.7B-GGUF", None),
        ("https://huggingface.co/LiquidAI/LFM3-1.7B-GGUF/", "LiquidAI/LFM3-1.7B-GGUF", None),
        ("huggingface.co/LiquidAI/LFM3-1.7B-GGUF", "LiquidAI/LFM3-1.7B-GGUF", None),
        ("hf.co/LiquidAI/LFM3-1.7B-GGUF", "LiquidAI/LFM3-1.7B-GGUF", None),
        ("LiquidAI/LFM3-1.7B-GGUF", "LiquidAI/LFM3-1.7B-GGUF", None),
        ("  LiquidAI/LFM3-1.7B-GGUF  ", "LiquidAI/LFM3-1.7B-GGUF", None),
        (
            "https://huggingface.co/LiquidAI/LFM3-1.7B-GGUF/blob/main/LFM3-1.7B-Q8_0.gguf",
            "LiquidAI/LFM3-1.7B-GGUF",
            "LFM3-1.7B-Q8_0.gguf",
        ),
        (
            "https://huggingface.co/LiquidAI/LFM3-1.7B-GGUF/resolve/main/sub/LFM3-1.7B-Q4_K_M.gguf?download=true",
            "LiquidAI/LFM3-1.7B-GGUF",
            "sub/LFM3-1.7B-Q4_K_M.gguf",
        ),
        ("https://huggingface.co/LiquidAI/LFM3-1.7B-GGUF/tree/main", "LiquidAI/LFM3-1.7B-GGUF", None),
    ],
)
def test_link_forms(text, repo, file):
    assert hub.parse_link(text) == hub.Link(repo, file)


@pytest.mark.parametrize(
    "text", ["", "   ", "https://huggingface.co/datasets/acme/data", "https://huggingface.co/spaces/acme/app", "acme"]
)
def test_links_that_are_not_models(text):
    with pytest.raises(hub.HubError) as caught:
        hub.parse_link(text)
    assert caught.value.status == 400


def test_link_to_another_site():
    with pytest.raises(hub.HubError, match="not the Hugging Face Hub"):
        hub.parse_link("https://example.com/acme/model")


def test_repository_names_are_checked():
    with pytest.raises(hub.HubError, match="not a valid Hugging Face repository"):
        hub.parse_link("acme/../etc")


# ---------------------------------------------------------------------- quantizations


def test_quantization_labels():
    assert hub.quant_label("LFM3-1.7B-Q8_0.gguf") == "Q8_0"
    assert hub.quant_label("model-BF16.gguf") == "BF16"
    assert hub.quant_label("model-IQ4_XS.gguf") == "IQ4_XS"
    assert hub.quant_label("model-Q4_K_M.gguf") == "Q4_K_M"
    assert hub.quant_label("weird.gguf") == ""


def test_same_label_twice_loses_the_common_prefix():
    labels = hub.labels_for(["x/LFM3-1.7B-QAD-Q4_0.gguf", "x/LFM3-1.7B-Q4_0.gguf", "x/LFM3-1.7B-Q8_0.gguf"])
    assert labels["x/LFM3-1.7B-QAD-Q4_0.gguf"] == "QAD-Q4_0"
    assert labels["x/LFM3-1.7B-Q4_0.gguf"] == "Q4_0"
    assert labels["x/LFM3-1.7B-Q8_0.gguf"] == "Q8_0"


def test_default_quantization_is_q8_then_q4_km_for_large_models():
    files = [
        hub.ModelFile(quant="Q4_K_M", file="a"),
        hub.ModelFile(quant="Q8_0", file="b"),
        hub.ModelFile(quant="BF16", file="c"),
    ]
    assert hub.pick_default(files, 1.7).quant == "Q8_0"
    assert hub.pick_default(files, 8.0).quant == "Q4_K_M"


def test_select_file_by_suffix():
    files = [hub.ModelFile(quant="QAD-Q4_K_M", file="a"), hub.ModelFile(quant="Q8_0", file="b")]
    assert hub.select_file(files, "q4_k_m").file == "a"
    with pytest.raises(ValueError, match="available"):
        hub.select_file(files, "BF16")


# ---------------------------------------------------------------------- drafts


async def test_common_gguf_repository():
    draft = await inspect(routes_for(base=BASE_MODEL))
    assert draft.problem is None
    entry = draft.entry
    assert entry is not None
    assert entry.name == "Tiny 1B"
    assert entry.family == "Tiny"
    assert entry.vendor == "Acme"
    assert entry.kind == "llm"
    assert entry.engine == "lmstudio" and entry.adapter == "chat"
    assert entry.params_b == pytest.approx(1.23)
    assert entry.release_date == "2026-09-01"  # the base model's date, not the GGUF conversion
    assert entry.license == "Apache-2.0"
    assert entry.languages == ["en", "pt"]
    assert entry.modalities == ["text"]
    assert entry.homepage == f"https://huggingface.co/{BASE}"
    assert entry.description.startswith("A very small model for tests")
    assert [f.quant for f in entry.files] == ["Q8_0", "Q6_K", "Q4_K_M", "IQ4_XS"]
    assert [f.file for f in entry.files if f.is_default] == ["Tiny-1B-Q8_0.gguf"]
    assert entry.files[0].size_bytes == 1_306_000_000
    assert entry.source == "huggingface" and entry.origin == "user"
    assert draft.warnings == []


async def test_a_vision_repository_ignores_the_projector_file():
    draft = await inspect(routes_for(base=BASE_MODEL, tree=[*TREE, PROJECTOR]))
    assert draft.entry is not None
    assert entry_quants(draft) == ["Q8_0", "Q6_K", "Q4_K_M", "IQ4_XS"]
    assert draft.entry.modalities == ["text", "image"]


def entry_quants(draft) -> list[str]:
    assert draft.entry is not None
    return [file.quant for file in draft.entry.files]


async def test_a_link_to_a_file_makes_that_file_the_default():
    draft = await inspect(routes_for(base=BASE_MODEL), f"https://huggingface.co/{REPO}/blob/main/Tiny-1B-Q4_K_M.gguf")
    assert draft.entry is not None
    assert [f.quant for f in draft.entry.files if f.is_default] == ["Q4_K_M"]


async def test_large_model_defaults_to_q4_km_and_warns():
    model = {**GGUF_MODEL, "gguf": {"total": 9_000_000_000, "architecture": "llama"}}
    draft = await inspect(routes_for(model=model, base=BASE_MODEL))
    assert draft.entry is not None
    assert [f.quant for f in draft.entry.files if f.is_default] == ["Q4_K_M"]
    assert any("over the ~2B" in warning for warning in draft.warnings)


async def test_old_and_non_commercial_models_only_warn():
    model = {
        **GGUF_MODEL,
        "cardData": {
            "license": "cc-by-nc-4.0",
            "language": ["en"],
            "base_model": BASE,
            "base_model_relation": "quantized",
        },
    }
    base = {**BASE_MODEL, "createdAt": "2025-05-05T00:00:00.000Z"}
    draft = await inspect(routes_for(model=model, base=base))
    assert draft.problem is None
    assert any("before 2026" in warning for warning in draft.warnings)
    assert any("not for commercial use" in warning for warning in draft.warnings)


async def test_decision_model_system_one():
    model = {
        **GGUF_MODEL,
        "gguf": {"total": 1_900_000_000, "architecture": "lfm3", "decision_type": "lfm3-d1"},
    }
    draft = await inspect(routes_for(model=model, base=BASE_MODEL))
    assert draft.entry is not None
    assert draft.entry.kind == "decision"
    assert draft.entry.adapter == "systemone"
    assert draft.entry.capabilities == ["classification", "decision", "speed"]


async def test_gliner2_repository():
    model = {
        "id": "acme/gliner2-tiny",
        "createdAt": "2026-04-04T00:00:00.000Z",
        "tags": ["gliner2", "pytorch"],
        "config": {"model_type": "gliner2"},
        "safetensors": {"total": 490_000_000},
        "cardData": {"license": "apache-2.0", "language": ["en"]},
    }
    tree = [
        {"type": "file", "path": "model.safetensors", "size": 1_900_000_000},
        {"type": "file", "path": "config.json", "size": 900},
    ]
    draft = await inspect(
        {
            "/api/models/acme/gliner2-tiny": model,
            "/api/models/acme/gliner2-tiny/tree/main": tree,
            "/acme/gliner2-tiny/raw/main/README.md": README,
        },
        "acme/gliner2-tiny",
    )
    assert draft.problem is None
    assert draft.entry is not None
    assert draft.entry.kind == "decision"
    assert draft.entry.engine == "gliner2" and draft.entry.adapter == "gliner2"
    assert draft.entry.params_b == pytest.approx(0.49)
    assert [f.quant for f in draft.entry.files] == ["F32"]


async def test_repository_without_gguf_gets_suggestions():
    model = {
        "id": "acme/Tiny-1B",
        "createdAt": "2026-09-01T00:00:00.000Z",
        "tags": ["text-generation"],
        "safetensors": {"total": 1_234_000_000},
        "cardData": {"license": "apache-2.0", "language": ["en"]},
    }
    suggestions = [
        {"id": "nobody/Other-7B-GGUF"},
        {"id": "bartowski/Acme_Tiny-1B-GGUF"},
        {"id": "lmstudio-community/Tiny-1B-GGUF"},
        {"id": "acme/Tiny-1B-GGUF"},
        {"id": "acme/Tiny-1B-ONNX"},
    ]
    tree = [{"type": "file", "path": "model.safetensors", "size": 5_000}]
    routes = {
        "/api/models/acme/Tiny-1B": model,
        "/api/models/acme/Tiny-1B/tree/main": tree,
        "/api/models": suggestions,
        "/acme/Tiny-1B/raw/main/README.md": README,
    }
    draft = await inspect(routes, "acme/Tiny-1B")
    assert draft.entry is None
    assert "no GGUF" in draft.problem
    assert draft.suggestions == [
        "acme/Tiny-1B-GGUF",
        "lmstudio-community/Tiny-1B-GGUF",
        "bartowski/Acme_Tiny-1B-GGUF",
    ]


async def test_missing_repository_is_a_404():
    routes = {f"/api/models/{REPO}": httpx.Response(404, json={"error": "Not Found"})}
    with pytest.raises(hub.HubError) as caught:
        await inspect(routes)
    assert caught.value.status == 404
    assert caught.value.code == "not_found"


async def test_gated_repository_explains_the_token():
    routes = {f"/api/models/{REPO}": httpx.Response(403, json={"error": "Access to this resource is forbidden."})}
    with pytest.raises(hub.HubError) as caught:
        await inspect(routes)
    assert caught.value.status == 403
    assert caught.value.code == "gated"
    assert "token" in (caught.value.hint or "").lower()


async def test_hugging_face_answers_401_for_unknown_repositories():
    routes = {f"/api/models/{REPO}": httpx.Response(401, json={"error": "Invalid username or password."})}
    with pytest.raises(hub.HubError) as caught:
        await inspect(routes)
    assert caught.value.status == 404


async def test_network_failure_is_a_502():
    def handler(_: httpx.Request) -> httpx.Response:
        raise httpx.ConnectError("offline")

    async with httpx.AsyncClient(transport=httpx.MockTransport(handler)) as client:
        with pytest.raises(hub.HubError) as caught:
            await hub.inspect(client, REPO)
    assert caught.value.status == 502
    assert caught.value.code == "offline"


async def test_existing_model_is_reported():
    seen: list[list[str]] = []

    def find(repos):
        seen.append(list(repos))
        return ("tiny-1b", True)

    draft = await inspect(routes_for(base=BASE_MODEL), find=find)
    assert draft.existing_id == "tiny-1b"
    assert draft.existing_hidden is True
    assert seen == [[REPO, BASE]]


async def test_unknown_parameters_are_estimated_from_the_file():
    model = {key: value for key, value in GGUF_MODEL.items() if key != "gguf"}
    draft = await inspect(routes_for(model=model, base=BASE_MODEL))
    assert draft.entry is not None
    assert draft.entry.params_b > 0
    assert any("estimated" in warning for warning in draft.warnings)


async def test_readme_that_is_only_a_badge_falls_back_to_a_plain_description():
    readme = '<div align="center">\n<img src="banner.png">\n</div>\n\n# Title\n'
    draft = await inspect(routes_for(base=BASE_MODEL, readme=readme))
    assert draft.entry is not None
    assert "No description on the model card" in draft.entry.description


def test_license_names():
    assert hub.license_name("lfm1.0") == "LFM Open License v1.0"
    assert hub.license_name("apache-2.0") == "Apache-2.0"
    assert hub.license_name(["mit"]) == "MIT"
    assert hub.license_name(None) == "Unknown"
    assert hub.is_non_commercial("CC BY-NC 4.0")
    assert not hub.is_non_commercial("Apache-2.0")


async def test_a_response_that_is_not_json_is_a_hub_error():
    routes = {f"/api/models/{REPO}": "not json at all"}
    with pytest.raises(hub.HubError, match="not JSON"):
        async with client_for(routes) as client:
            await hub.inspect(client, REPO)
