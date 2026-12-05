"""Benchmark datasets from the Hugging Face Hub, cached locally as JSONL.

Each split is fetched once. The primary path downloads the Parquet export that the
Hub publishes for every public dataset and reads it with pyarrow; the dataset viewer
rows API is the fallback. Class names (ClassLabel) come from the dataset metadata.
"""

from __future__ import annotations

import asyncio
import io
import json
import logging
import re
from pathlib import Path
from typing import Any

import httpx

log = logging.getLogger(__name__)

HUB = "https://huggingface.co"
ROWS_URL = "https://datasets-server.huggingface.co/rows"
PAGE = 100
RETRY_STATUS = (429, 500, 502, 503, 504)


class DatasetError(RuntimeError):
    pass


def _slug(value: str) -> str:
    return re.sub(r"[^A-Za-z0-9._-]+", "__", value)


def _jsonable(value: Any) -> Any:
    """pyarrow rows can hold bytes, dates or decimals: make them JSON-safe."""
    if isinstance(value, dict):
        return {k: _jsonable(v) for k, v in value.items()}
    if isinstance(value, list):
        return [_jsonable(v) for v in value]
    if isinstance(value, (str, int, float, bool)) or value is None:
        return value
    if isinstance(value, bytes):
        return value.decode("utf-8", errors="replace")
    return str(value)


class DatasetCache:
    def __init__(self, root: Path, token: Any = None) -> None:
        self.root = root
        self._token = token  # callable returning the HF token or None
        self._locks: dict[str, asyncio.Lock] = {}

    def _paths(self, dataset: str, config: str, split: str) -> tuple[Path, Path]:
        base = self.root / _slug(dataset) / _slug(config)
        return base / f"{_slug(split)}.jsonl", base / f"{_slug(split)}.features.json"

    def cached(self, dataset: str, config: str, split: str) -> bool:
        rows, features = self._paths(dataset, config, split)
        return rows.exists() and features.exists()

    def _headers(self) -> dict[str, str]:
        token = self._token() if callable(self._token) else None
        return {"Authorization": f"Bearer {token}"} if token else {}

    async def load(self, dataset: str, config: str, split: str) -> tuple[list[dict[str, Any]], dict[str, Any]]:
        """Return (rows, features) for one split, downloading it on first use."""
        rows_path, features_path = self._paths(dataset, config, split)
        lock = self._locks.setdefault(f"{dataset}|{config}|{split}", asyncio.Lock())
        async with lock:
            if not (rows_path.exists() and features_path.exists()):
                rows, features = await self._download(dataset, config, split)
                rows_path.parent.mkdir(parents=True, exist_ok=True)
                tmp = rows_path.with_suffix(".tmp")
                with tmp.open("w", encoding="utf-8") as fh:
                    for row in rows:
                        fh.write(json.dumps(row, ensure_ascii=False) + "\n")
                tmp.replace(rows_path)
                features_path.write_text(json.dumps(features, ensure_ascii=False), encoding="utf-8")
        return await asyncio.to_thread(self._read, rows_path, features_path)

    @staticmethod
    def _read(rows_path: Path, features_path: Path) -> tuple[list[dict[str, Any]], dict[str, Any]]:
        with rows_path.open(encoding="utf-8") as fh:
            rows = [json.loads(line) for line in fh if line.strip()]
        return rows, json.loads(features_path.read_text(encoding="utf-8"))

    async def _download(self, dataset: str, config: str, split: str) -> tuple[list[dict[str, Any]], dict[str, Any]]:
        async with httpx.AsyncClient(
            timeout=httpx.Timeout(120, connect=20), headers=self._headers(), follow_redirects=True
        ) as client:
            try:
                return await self._from_parquet(client, dataset, config, split)
            except (DatasetError, httpx.HTTPError, OSError, ValueError) as exc:
                log.warning("Parquet export failed for %s/%s/%s (%s); using the rows API", dataset, config, split, exc)
            return await self._from_rows_api(client, dataset, config, split)

    # ------------------------------------------------------------------ parquet

    async def _from_parquet(
        self, client: httpx.AsyncClient, dataset: str, config: str, split: str
    ) -> tuple[list[dict[str, Any]], dict[str, Any]]:
        listing = await _get(client, f"{HUB}/api/datasets/{dataset}/parquet/{config}/{split}")
        urls = listing.json()
        if not isinstance(urls, list) or not urls:
            raise DatasetError(f"No Parquet export for {dataset}/{config}/{split}")
        blobs = [(await _get(client, url)).content for url in urls]
        return await asyncio.to_thread(_read_parquet, blobs)

    # ------------------------------------------------------------------ rows API

    async def _from_rows_api(
        self, client: httpx.AsyncClient, dataset: str, config: str, split: str
    ) -> tuple[list[dict[str, Any]], dict[str, Any]]:
        params = {"dataset": dataset, "config": config, "split": split, "length": PAGE}
        first = (await _get(client, ROWS_URL, {**params, "offset": 0})).json()
        total = int(first.get("num_rows_total") or len(first.get("rows", [])))
        features = {f["name"]: f.get("type") for f in first.get("features", [])}
        pages: dict[int, list[dict[str, Any]]] = {0: [r["row"] for r in first.get("rows", [])]}
        semaphore = asyncio.Semaphore(3)

        async def fetch(offset: int) -> None:
            async with semaphore:
                data = (await _get(client, ROWS_URL, {**params, "offset": offset})).json()
            pages[offset] = [r["row"] for r in data.get("rows", [])]

        await asyncio.gather(*(fetch(o) for o in range(PAGE, total, PAGE)))
        rows = [row for offset in sorted(pages) for row in pages[offset]]
        if len(rows) != total:
            raise DatasetError(f"{dataset}/{config}/{split}: expected {total} rows, got {len(rows)}")
        return rows, features


async def _get(client: httpx.AsyncClient, url: str, params: dict[str, Any] | None = None) -> httpx.Response:
    """GET with patient retries: the Hub rate-limits bursts (HTTP 429)."""
    delay = 2.0
    for attempt in range(8):
        try:
            response = await client.get(url, params=params)
        except httpx.TransportError:
            if attempt == 7:
                raise
            await asyncio.sleep(delay)
            delay = min(delay * 2, 30)
            continue
        if response.status_code == 200:
            return response
        if response.status_code in RETRY_STATUS and attempt < 7:
            retry_after = response.headers.get("Retry-After", "")
            wait = float(retry_after) if retry_after.isdigit() else delay
            await asyncio.sleep(min(wait, 60))
            delay = min(delay * 2, 30)
            continue
        if response.status_code == 429:
            raise DatasetError("Hugging Face is rate-limiting downloads (HTTP 429). Wait a minute and retry.")
        if response.status_code in (401, 403):
            raise DatasetError("Hugging Face refused the dataset (gated or private). Add a token in Settings.")
        raise DatasetError(f"Hugging Face returned HTTP {response.status_code} for {url.split('?')[0]}")
    raise DatasetError(f"Could not download {url}")


def _read_parquet(blobs: list[bytes]) -> tuple[list[dict[str, Any]], dict[str, Any]]:
    import pyarrow.parquet as pq

    rows: list[dict[str, Any]] = []
    features: dict[str, Any] = {}
    for blob in blobs:
        table = pq.read_table(io.BytesIO(blob))
        if not features:
            features = _features_from_metadata(table.schema.metadata or {})
        rows.extend(_jsonable(row) for row in table.to_pylist())
    return rows, features


def _features_from_metadata(metadata: dict[bytes, bytes]) -> dict[str, Any]:
    raw = metadata.get(b"huggingface")
    if not raw:
        return {}
    try:
        info = json.loads(raw)
    except ValueError:
        return {}
    features = (info.get("info") or {}).get("features") or {}
    return features if isinstance(features, dict) else {}


def class_names(features: dict[str, Any], column: str) -> list[str]:
    """Names of a ClassLabel column, as published in the dataset schema."""
    spec = features.get(column) or {}
    names = spec.get("names") if isinstance(spec, dict) else None
    return [str(n) for n in names] if names else []
