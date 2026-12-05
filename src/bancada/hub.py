"""The Hugging Face Hub: what Bancada can learn from a link, and what it refuses to add.

`inspect()` turns a link (or ``owner/name``) into a :class:`~bancada.schemas.ModelDraft`:
the entry Bancada *would* add, the reasons it cannot, and what to use instead. Nothing is
written here: the caller decides. A repository without GGUF files is not an error — it is a
draft with ``problem`` set and ``suggestions`` listing GGUF repositories of the same weights,
so the site can offer one click to the right page.
"""

from __future__ import annotations

import re
from collections.abc import Callable, Iterable
from dataclasses import dataclass
from itertools import pairwise
from typing import Any
from urllib.parse import urlsplit

import httpx

from .schemas import ModelDraft, ModelEntry, ModelFile

HF = "https://huggingface.co"
CURRENT_YEAR = 2026
PARAMS_LIMIT = 2.0  # the built-in catalog rule; user models only get a warning
QUANT_ORDER = ("Q8_0", "Q6_K", "Q5_K_M", "Q4_K_M")
LARGE_MODEL_PARAMS = 4.0  # above this, Q4_K_M is the default instead of Q8_0
README_MAX = 420

# Quantization tags in a GGUF file name. The alternation is ordered: the longest forms first.
QUANT_RE = re.compile(
    r"\b(IQ\d+_[A-Z0-9]+|Q\d+_K_[SML]|Q\d+_K|Q\d+_\d+(?:_\d+_\d+)?|BF16|FP16|F16|F32|FP32|MXFP4|F64)\b",
    re.IGNORECASE,
)
SPLIT_RE = re.compile(r"-\d{5}-of-\d{5}\.gguf$", re.IGNORECASE)
REPO_RE = re.compile(r"^[A-Za-z0-9][A-Za-z0-9._-]*/[A-Za-z0-9][A-Za-z0-9._-]*$")
SIZE_TOKEN_RE = re.compile(r"\b\d+(?:\.\d+)?[BM]\b", re.IGNORECASE)

VENDORS = {
    "liquidai": "Liquid AI",
    "openbmb": "OpenBMB",
    "qwen": "Qwen",
    "qwenlm": "Qwen",
    "google": "Google",
    "microsoft": "Microsoft",
    "ibm-granite": "IBM",
    "ibm": "IBM",
    "meta-llama": "Meta",
    "mistralai": "Mistral AI",
    "huggingfacetb": "Hugging Face",
    "allenai": "Allen Institute for AI",
    "fastino": "Fastino",
    "nvidia": "NVIDIA",
    "coherelabs": "Cohere",
    "ifm": "IFM",
    "unsloth": "Unsloth",
    "bartowski": "Bartowski",
    "lmstudio-community": "LM Studio Community",
    "ggml-org": "ggml-org",
}

LICENSES = {
    "apache-2.0": "Apache-2.0",
    "mit": "MIT",
    "bsd-2-clause": "BSD-2-Clause",
    "bsd-3-clause": "BSD-3-Clause",
    "gemma": "Gemma Terms of Use",
    "cc-by-4.0": "CC BY 4.0",
    "cc-by-sa-4.0": "CC BY-SA 4.0",
    "cc-by-nc-4.0": "CC BY-NC 4.0",
    "cc-by-nc-sa-4.0": "CC BY-NC-SA 4.0",
    "cc-by-nd-4.0": "CC BY-ND 4.0",
    "lfm1.0": "LFM Open License v1.0",
    "lfm1.1": "LFM Open License v1.1",
    "llama3.1": "Llama 3.1 Community License",
    "llama3.2": "Llama 3.2 Community License",
    "llama4": "Llama 4 Community License",
    "openrail": "OpenRAIL",
    "openrail++": "OpenRAIL++",
    "creativeml-openrail-m": "CreativeML OpenRAIL-M",
    "other": "Other",
    "unknown": "Unknown",
}
NON_COMMERCIAL = re.compile(r"(^|[-_ ])nc($|[-_ ])|non[- ]?commercial", re.IGNORECASE)

# Rough bytes per parameter for a GGUF file, used only when the Hub reports no parameter count.
BYTES_PER_PARAM = {
    "Q8_0": 1.06,
    "Q6_K": 0.82,
    "Q5_K_M": 0.72,
    "Q4_K_M": 0.60,
    "BF16": 2.0,
    "F16": 2.0,
    "F32": 4.0,
}


class HubError(Exception):
    """A link or repository Bancada cannot use, with what to do about it."""

    def __init__(self, message: str, code: str = "hub_error", hint: str | None = None, status: int = 502) -> None:
        super().__init__(message)
        self.message = message
        self.code = code
        self.hint = hint
        self.status = status


@dataclass(frozen=True)
class Link:
    """A normalized Hugging Face link: a repository and, optionally, a file in it."""

    repo: str
    file: str | None = None


# ---------------------------------------------------------------------- links


def parse_link(text: str) -> Link:
    """``https://huggingface.co/org/repo``, ``hf.co/org/repo`` or ``org/repo`` → :class:`Link`."""
    raw = (text or "").strip().strip("'\"<>")
    if not raw:
        raise HubError(
            "Paste a Hugging Face link or type owner/name.",
            "bad_request",
            "For example: https://huggingface.co/LiquidAI/LFM3-1.7B-GGUF",
            400,
        )
    if "://" not in raw:
        lowered = raw.lstrip("/").lower()
        if lowered.startswith(("huggingface.co/", "www.huggingface.co/", "hf.co/", "www.hf.co/")):
            raw = "https://" + raw.lstrip("/")
        else:
            raw = "https://huggingface.co/" + raw.lstrip("/")
    parts = urlsplit(raw)
    host = (parts.hostname or "").lower()
    if host not in ("huggingface.co", "www.huggingface.co", "hf.co", "www.hf.co"):
        raise HubError(
            f"{host or 'That address'} is not the Hugging Face Hub.",
            "bad_request",
            "Use a link from huggingface.co, for example https://huggingface.co/LiquidAI/LFM3-1.7B-GGUF.",
            400,
        )
    segments = [segment for segment in parts.path.split("/") if segment]
    if not segments:
        raise HubError("That link has no model in it.", "bad_request", "Open the model page and copy its URL.", 400)
    if segments[0] in ("datasets", "spaces"):
        kind = "dataset" if segments[0] == "datasets" else "Space"
        raise HubError(
            f"That is a {kind}, not a model.",
            "bad_request",
            "Bancada benchmarks models: open the model page (huggingface.co/owner/name) and copy that link.",
            400,
        )
    if segments[0] in ("docs", "blog", "papers", "collections", "organizations", "tasks", "models"):
        raise HubError(
            "That link is not a model page.",
            "bad_request",
            "Use the model page: https://huggingface.co/owner/name.",
            400,
        )
    if len(segments) < 2:
        raise HubError(
            "The link needs both the owner and the model name.",
            "bad_request",
            "For example: https://huggingface.co/LiquidAI/LFM3-1.7B-GGUF.",
            400,
        )
    repo = f"{segments[0]}/{segments[1]}"
    if not REPO_RE.fullmatch(repo):
        raise HubError(
            f"'{repo}' is not a valid Hugging Face repository name.",
            "bad_request",
            "Repository names use letters, digits, '.', '_' and '-'.",
            400,
        )
    file = _file_from_segments(segments[2:])
    return Link(repo, file)


def _file_from_segments(rest: list[str]) -> str | None:
    """``['blob', 'main', 'sub', 'x.gguf']`` → ``sub/x.gguf`` (``tree`` and other pages → ``None``)."""
    if len(rest) < 3 or rest[0] not in ("blob", "resolve"):
        return None
    path = "/".join(rest[2:])
    return path if path.lower().endswith(".gguf") else None


# ---------------------------------------------------------------------- names


def _repo_name(repo: str) -> str:
    """The display name of a repository: ``LiquidAI/LFM3-1.7B-GGUF`` → ``LFM3 1.7B``."""
    name = re.sub(r"[-_.]?gguf$", "", repo.rsplit("/", 1)[-1], flags=re.IGNORECASE)
    parts = [part for part in re.split(r"[-_]+", name) if part]
    if not parts:
        return repo
    display = parts[0]
    for previous, part in pairwise(parts):
        # Keep the hyphen between two words ("LFM3-VL 2B"), use a space before a size ("2B").
        display += ("-" if previous[-1:].isalpha() and part[:1].isalpha() else " ") + part
    return display


def _family(name: str) -> str:
    """``LFM3 1.7B`` → ``LFM3``: everything before the parameter-size token."""
    match = SIZE_TOKEN_RE.search(name)
    return (name[: match.start()] if match else name).strip(" -_·") or name


def _vendor(repo: str, base_repo: str | None = None) -> str:
    owner = (base_repo or repo).split("/")[0]
    known = VENDORS.get(owner.lower())
    if known:
        return known
    return re.sub(r"[-_]+", " ", owner).title()


def license_name(raw: Any) -> str:
    """A Hugging Face license id as it should be displayed (``lfm1.0`` → ``LFM Open License v1.0``)."""
    if isinstance(raw, list):
        raw = raw[0] if raw else None
    if not isinstance(raw, str) or not raw.strip():
        return "Unknown"
    key = raw.strip().lower()
    return LICENSES.get(key, raw.strip()) or "Unknown"


def _license(card: dict[str, Any]) -> str:
    raw = card.get("license")
    if isinstance(raw, str) and raw.strip().lower() in ("other", "unknown"):
        named = card.get("license_name")
        if isinstance(named, str) and named.strip():
            return license_name(named)
    return license_name(raw)


def is_non_commercial(license_name: str) -> bool:
    return bool(NON_COMMERCIAL.search(license_name))


def _languages(card: dict[str, Any]) -> list[str]:
    raw = card.get("language")
    if isinstance(raw, str):
        return [raw]
    if isinstance(raw, list):
        return [item for item in raw if isinstance(item, str) and item.strip()]
    return []


def _base_models(card: dict[str, Any]) -> list[str]:
    raw = card.get("base_model")
    items = raw if isinstance(raw, list) else [raw]
    return [item for item in items if isinstance(item, str) and "/" in item]


# ---------------------------------------------------------------------- the API


async def _json(client: httpx.AsyncClient, url: str, params: dict[str, Any] | None = None) -> Any:
    response: httpx.Response | None = None
    for attempt in range(2):  # the first TLS handshake on a cold connection can time out
        try:
            response = await client.get(url, params=params)
            break
        except httpx.TransportError as exc:
            if attempt == 1:
                raise HubError(
                    "Could not reach Hugging Face.",
                    "offline",
                    "Check the internet connection and try again.",
                    502,
                ) from exc
    assert response is not None
    if response.status_code == 404:
        raise HubError(
            "This repository does not exist on Hugging Face.",
            "not_found",
            "Check the link: owner/name, exactly as it appears in the model page URL.",
            404,
        )
    if response.status_code in (401, 403):
        detail = ""
        try:
            detail = str(response.json().get("error") or "")
        except ValueError:
            detail = ""
        if "not found" in detail.lower() or "invalid username" in detail.lower():
            # Hugging Face answers 401 "Invalid username or password" for a repository that does not
            # exist, so it cannot reveal which private repositories exist.
            raise HubError(
                "That repository does not exist on Hugging Face, or it is private or gated.",
                "not_found",
                "Check the link: owner/name, exactly as it appears in the model page URL.",
                404,
            )
        raise HubError(
            "Hugging Face refused: this repository is private or gated.",
            "gated",
            "Accept the model's terms on its page, then paste a Hugging Face token in Settings.",
            403,
        )
    if response.status_code >= 400:
        raise HubError(
            f"Hugging Face returned HTTP {response.status_code}.",
            "hub_error",
            "Try again in a moment; if it keeps failing, open the model page in a browser.",
            502,
        )
    try:
        return response.json()
    except ValueError as exc:
        raise HubError("Hugging Face answered with something that is not JSON.", "hub_error", None, 502) from exc


async def fetch_model(client: httpx.AsyncClient, repo: str) -> dict[str, Any]:
    data = await _json(client, f"{HF}/api/models/{repo}")
    if not isinstance(data, dict):
        raise HubError(f"Hugging Face returned no data for '{repo}'.", "not_found", None, 404)
    return data


async def fetch_tree(client: httpx.AsyncClient, repo: str) -> list[dict[str, Any]]:
    data = await _json(client, f"{HF}/api/models/{repo}/tree/main", {"recursive": "true"})
    return [item for item in data if isinstance(item, dict)] if isinstance(data, list) else []


async def fetch_readme(client: httpx.AsyncClient, repo: str) -> str:
    try:
        response = await client.get(f"{HF}/{repo}/raw/main/README.md")
        return response.text if response.status_code == 200 else ""
    except httpx.TransportError:
        return ""


async def suggest_gguf(client: httpx.AsyncClient, repo: str) -> list[str]:
    """GGUF repositories made from this one, the manufacturer first."""
    try:
        data = await _json(
            client,
            f"{HF}/api/models",
            {
                "filter": f"base_model:quantized:{repo}",
                "sort": "downloads",
                "direction": -1,
                "limit": 8,
            },
        )
    except HubError:
        return []
    ids = [item["id"] for item in data if isinstance(item, dict) and isinstance(item.get("id"), str)]
    return _rank_suggestions(ids, repo)


SUGGESTION_OWNERS = ("lmstudio-community", "ggml-org", "unsloth", "bartowski")


def _rank_suggestions(repos: Iterable[str], repo: str) -> list[str]:
    """Keep the GGUF repositories of the same model, the manufacturer and the usual converters first."""
    owner, name = repo.split("/")[0], repo.split("/")[-1].removesuffix("-GGUF").lower()

    def rank(repo: str) -> tuple[int, int, str]:
        repo_owner = repo.split("/")[0].lower()
        if repo_owner == owner.lower():
            return (0, 0, repo)
        for index, preferred in enumerate(SUGGESTION_OWNERS):
            if repo_owner == preferred:
                return (1, index, repo)
        return (2, 0, repo)

    usable = {
        candidate
        for candidate in repos
        if candidate and candidate.upper().endswith("-GGUF") and name in candidate.lower()
    }
    return sorted(usable, key=rank)


# ---------------------------------------------------------------------- GGUF files


def _stem(path: str) -> str:
    return path.rsplit("/", 1)[-1]


def quant_label(path: str) -> str:
    """The quantization a GGUF file name advertises (``LFM3-1.7B-Q8_0.gguf`` → ``Q8_0``)."""
    matches = QUANT_RE.findall(_stem(path))
    return matches[-1].upper() if matches else ""


def is_gguf_weights(item: dict[str, Any]) -> bool:
    """A `.gguf` file Bancada can use: no vision projector, no split part."""
    path = str(item.get("path") or "")
    if item.get("type") != "file" or not path.lower().endswith(".gguf"):
        return False
    name = _stem(path).lower()
    return not name.startswith("mmproj") and not SPLIT_RE.search(name)


def labels_for(paths: list[str]) -> dict[str, str]:
    """One label per file; duplicates get their common prefix removed (``QAD-Q4_0`` vs ``Q4_0``)."""
    labels = {path: quant_label(path) or _stem(path).removesuffix(".gguf") for path in paths}
    groups: dict[str, list[str]] = {}
    for path, label in labels.items():
        groups.setdefault(label, []).append(path)
    for label, members in groups.items():
        if label and len(members) < 2:
            continue
        stems = [_stem(path).removesuffix(".gguf") for path in members]
        prefix = _common_prefix(stems)
        cut = max(prefix.rfind("-"), prefix.rfind("_"), prefix.rfind(".")) + 1
        prefix = prefix[:cut]
        for path, stem in zip(members, stems, strict=True):
            trimmed = stem[len(prefix) :] if prefix and stem.startswith(prefix) else stem
            if trimmed:
                labels[path] = trimmed
    return labels


def _common_prefix(strings: list[str]) -> str:
    """The characters every string starts with (not a path operation, despite the name)."""
    first = strings[0]
    for index, char in enumerate(first):
        if any(len(other) <= index or other[index] != char for other in strings[1:]):
            return first[:index]
    return first


def pick_default(files: list[ModelFile], params_b: float | None) -> ModelFile:
    """The file Bancada downloads by default: Q8_0, or Q4_K_M above 4B."""
    order = list(QUANT_ORDER)
    if params_b and params_b > LARGE_MODEL_PARAMS:
        order = ["Q4_K_M", *[q for q in order if q != "Q4_K_M"]]
    for wanted in order:
        for file in files:
            label = file.quant.upper()
            if label == wanted or label.endswith(wanted):
                return file
    return files[0]


def _gguf_files(tree: list[dict[str, Any]], linked: str | None) -> list[ModelFile]:
    chosen = [item for item in tree if is_gguf_weights(item)]
    paths = [str(item["path"]) for item in chosen]
    sizes = {str(item["path"]): int(item.get("size") or 0) for item in chosen}
    labels = labels_for(paths)
    files = [
        ModelFile(quant=labels[path], file=path, size_bytes=sizes[path] or None)
        for path in sorted(paths, key=_file_order)
    ]
    if linked:
        for file in files:
            if file.file == linked:
                file.is_default = True
                return files
    if files:
        pick_default(files, None).is_default = True
    return files


def _file_order(path: str) -> tuple[int, str]:
    ranks = {quant: index for index, quant in enumerate(QUANT_ORDER)}
    return (ranks.get(quant_label(path), len(QUANT_ORDER)), path)


def select_file(files: list[ModelFile], quant: str) -> ModelFile:
    """The file a ``--quant``/``quant`` choice names (exact, or a suffix such as ``Q4_K_M``)."""
    wanted = quant.strip().lower()
    for file in files:
        if file.quant.lower() == wanted:
            return file
    for file in files:
        if file.quant.lower().endswith(wanted):
            return file
    available = ", ".join(file.quant for file in files)
    raise ValueError(f"'{quant}' is not one of this model's files (available: {available}).")


# ---------------------------------------------------------------------- description


def _clean_markdown(text: str) -> str:
    text = re.sub(r"!\[[^\]]*\]\([^)]*\)", "", text)  # images
    text = re.sub(r"\[([^\]]*)\]\([^)]*\)", r"\1", text)  # links keep their text
    text = re.sub(r"[*_`>]", "", text)
    text = re.sub(r"\s+", " ", text).strip()
    if len(text) > README_MAX:
        cut = max(text.rfind(". ", 0, README_MAX), text.rfind("! ", 0, README_MAX))
        text = text[: cut + 1] if cut > 80 else text[:README_MAX].rsplit(" ", 1)[0] + "…"
    return text


def first_paragraph(readme: str) -> str:
    """The first prose paragraph of a model card, without badges, headings or code."""
    body = re.sub(r"\A---\n.*?\n---\n", "", readme, flags=re.DOTALL)
    for block in re.split(r"\n\s*\n", body):
        block = block.strip()
        if not block or block[0] in "#!<[|`-" or block.startswith("```"):
            continue
        if block.startswith("---") or re.fullmatch(r"[-=*_\s]+", block):
            continue
        cleaned = _clean_markdown(block)
        if cleaned:
            return cleaned
    return ""


# ---------------------------------------------------------------------- the draft


@dataclass
class _Facts:
    repo: str
    info: dict[str, Any]
    tree: list[dict[str, Any]]
    readme: str
    base_repo: str | None
    base_info: dict[str, Any] | None
    release_date: str


async def _collect(client: httpx.AsyncClient, repo: str) -> _Facts:
    info = await fetch_model(client, repo)
    card = info.get("cardData") if isinstance(info.get("cardData"), dict) else {}
    base_models = _base_models(card)
    base_repo = base_models[0] if base_models else None
    base_info = None
    if base_repo:
        try:
            base_info = await fetch_model(client, base_repo)
        except HubError:
            base_info = None
    tree = await fetch_tree(client, repo)
    # The base model's card describes the model; the GGUF repository's card usually just says "GGUF version".
    readme = (await fetch_readme(client, base_repo) if base_repo else "") or await fetch_readme(client, repo)
    # A GGUF repository is a re-upload: its own creation date is the conversion date, not the release.
    quantized = str(card.get("base_model_relation") or "").lower() == "quantized" or repo.lower().endswith("-gguf")
    release = (_created_at(base_info) if quantized else "") or _created_at(info) or ""
    return _Facts(repo, info, tree, readme, base_repo, base_info, release)


def _created_at(info: dict[str, Any] | None) -> str:
    if not isinstance(info, dict):
        return ""
    raw = str(info.get("createdAt") or "")
    return raw[:10] if re.match(r"^\d{4}-\d{2}-\d{2}", raw) else ""


def _params_b(info: dict[str, Any], files: list[ModelFile], is_gliner: bool) -> tuple[float, bool]:
    """(parameters in billions, whether it is an estimate)."""
    gguf = info.get("gguf") if isinstance(info.get("gguf"), dict) else {}
    safetensors = info.get("safetensors") if isinstance(info.get("safetensors"), dict) else {}
    total = gguf.get("total") or safetensors.get("total")
    if isinstance(total, int | float) and total > 0:
        return round(float(total) / 1e9, 2), False
    if is_gliner:
        return 0.0, True
    default = next((file for file in files if file.is_default), files[0] if files else None)
    if default and default.size_bytes:
        per_param = BYTES_PER_PARAM.get(quant_label(default.file), 0.0)
        if per_param:
            return round(default.size_bytes / per_param / 1e9, 2), True
    return 0.0, True


def _modalities(info: dict[str, Any], tree: list[dict[str, Any]]) -> list[str]:
    tags = {str(tag).lower() for tag in info.get("tags", []) if isinstance(tag, str)}
    has_projector = any(_stem(str(item.get("path") or "")).lower().startswith("mmproj") for item in tree)
    if has_projector or {"image-text-to-text", "vision", "multimodal"} & tags:
        return ["text", "image"]
    return ["text"]


def _tags(info: dict[str, Any]) -> list[str]:
    wanted = {
        "reasoning",
        "tool-use",
        "function-calling",
        "multilingual",
        "vision",
        "code",
        "math",
        "long-context",
        "moe",
        "apache-2.0",
        "encoder",
        "zero-shot",
        "fast",
    }
    tags = [str(tag).lower() for tag in info.get("tags", []) if isinstance(tag, str)]
    return [tag for tag in tags if tag in wanted][:8]


def _adapter(info: dict[str, Any]) -> tuple[str, str, str]:
    """(kind, engine, adapter) from the Hub metadata."""
    gguf = info.get("gguf") if isinstance(info.get("gguf"), dict) else {}
    config = info.get("config") if isinstance(info.get("config"), dict) else {}
    tags = {str(tag).lower() for tag in info.get("tags", []) if isinstance(tag, str)}
    model_type = str(config.get("model_type") or "").lower()
    if model_type == "gliner2" or "gliner2" in tags or "gliner2" in str(info.get("library_name") or "").lower():
        return "decision", "gliner2", "gliner2"
    if gguf.get("decision_type") or "system-one" in tags or "systemone" in tags:
        return "decision", "lmstudio", "systemone"
    return "llm", "lmstudio", "chat"


def _capabilities(kind: str) -> list[str]:
    if kind == "decision":
        return ["classification", "decision", "speed"]
    return ["mcq", "math", "classification", "decision", "speed"]


def _snapshot_files(tree: list[dict[str, Any]]) -> list[ModelFile]:
    """The weights of a GLiNER2 checkpoint, which LM Studio cannot load."""
    for name in ("model.safetensors", "pytorch_model.bin"):
        for item in tree:
            if item.get("type") == "file" and item.get("path") == name:
                size = int(item.get("size") or 0) or None
                return [ModelFile(quant="F32", file=name, size_bytes=size, is_default=True)]
    return []


def _warnings(entry: ModelEntry, release_date: str, estimated: bool) -> list[str]:
    warnings: list[str] = []
    if release_date[:4].isdigit() and int(release_date[:4]) < CURRENT_YEAR:
        year = release_date[:4]
        warnings.append(f"Released in {year}, before {CURRENT_YEAR}: the catalog rule asks for {CURRENT_YEAR} models.")
    if entry.params_b > PARAMS_LIMIT:
        warnings.append(
            f"{entry.params_b:g}B parameters, over the ~2B Bancada uses for its own catalog. "
            "It can still run, but it is a different class."
        )
    if is_non_commercial(entry.license):
        warnings.append(f"The license ({entry.license}) is not for commercial use.")
    if estimated:
        warnings.append("Hugging Face does not publish the parameter count: it is estimated from the file size.")
    return warnings


async def inspect(
    client: httpx.AsyncClient,
    text: str,
    kind: str | None = None,
    find: Callable[[Iterable[str]], tuple[str, bool] | None] | None = None,
) -> ModelDraft:
    """What Bancada would add for this link (or why it cannot).

    ``find`` receives the repositories to look for (the GGUF repo and its base model) and
    returns ``(model id, whether it is hidden)`` when the catalog already has it.
    """
    link = parse_link(text)
    facts = await _collect(client, link.repo)
    info, card = facts.info, facts.info.get("cardData") if isinstance(facts.info.get("cardData"), dict) else {}
    detected_kind, engine, adapter = _adapter(info)
    final_kind = kind if kind in ("llm", "decision") else detected_kind
    is_gliner = engine == "gliner2"

    files = _snapshot_files(facts.tree) if is_gliner else _gguf_files(facts.tree, link.file)
    name = _repo_name(link.repo)
    params_b, estimated = _params_b(info, files, is_gliner)
    if files and not is_gliner and not link.file:
        for file in files:
            file.is_default = False
        pick_default(files, params_b).is_default = True

    draft = ModelDraft()
    existing = find([link.repo, facts.base_repo] if facts.base_repo else [link.repo]) if find else None
    if existing is not None:
        draft.existing_id, draft.existing_hidden = existing

    if not files:
        draft.problem = (
            f"{link.repo} has no GGUF file, so LM Studio cannot load it."
            if not is_gliner
            else f"{link.repo} has no model.safetensors."
        )
        if not is_gliner:
            draft.suggestions = await suggest_gguf(client, link.repo)
        return draft

    description = first_paragraph(facts.readme)
    if not description:
        description = f"{name} from Hugging Face ({link.repo}). No description on the model card."
    homepage = f"{HF}/{facts.base_repo}" if facts.base_repo else f"{HF}/{link.repo}"
    entry = ModelEntry(
        id="",
        name=name,
        vendor=_vendor(link.repo, facts.base_repo),
        family=_family(name),
        kind=final_kind,
        params_b=params_b,
        release_date=facts.release_date,
        license=_license(card),
        languages=_languages(card),
        modalities=_modalities(info, facts.tree),
        description=description,
        hf_repo=link.repo,
        homepage=homepage,
        tags=_tags(info),
        engine=engine,
        adapter=adapter,
        capabilities=_capabilities(final_kind),
        files=files,
        origin="user",
        source="huggingface",
    )
    draft.entry = entry
    draft.warnings = _warnings(entry, facts.release_date, estimated)
    return draft
