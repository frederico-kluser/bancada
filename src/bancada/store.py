"""Run persistence (one JSON file per run) and the leaderboard derived from it."""

from __future__ import annotations

import json
import re
import threading
from pathlib import Path

from .schemas import LeaderboardEntry, LeaderboardScore, RunDetail, RunSummary

_RUN_ID = re.compile(r"^[A-Za-z0-9_-]{4,64}$")


def valid_run_id(run_id: str) -> bool:
    return bool(_RUN_ID.match(run_id))


class RunStore:
    def __init__(self, root: Path) -> None:
        self.root = root
        self._lock = threading.Lock()
        self._summaries: dict[str, RunSummary] = {}
        self._leaderboard: list[LeaderboardEntry] | None = None
        for path in root.glob("*.json"):
            try:
                run = RunDetail.model_validate_json(path.read_text(encoding="utf-8"))
            except (ValueError, OSError):
                continue
            if run.status in ("queued", "running"):  # interrupted by a previous shutdown
                run.status = "failed"
                run.error = run.error or "Interrupted: Bancada was closed while this run was active."
                run.current_step = None
                self._write(run)
            self._summaries[run.id] = run.summary()

    def _path(self, run_id: str) -> Path:
        if not valid_run_id(run_id):
            raise KeyError(f"Unknown run '{run_id}'")
        return self.root / f"{run_id}.json"

    def _write(self, run: RunDetail) -> None:
        path = self._path(run.id)
        tmp = path.with_suffix(".tmp")
        tmp.write_text(run.model_dump_json(by_alias=True, exclude_none=True), encoding="utf-8")
        tmp.replace(path)

    def save(self, run: RunDetail) -> None:
        with self._lock:
            self._write(run)
            self._summaries[run.id] = run.summary()
            self._leaderboard = None

    def load(self, run_id: str) -> RunDetail:
        path = self._path(run_id)
        if not path.exists():
            raise KeyError(f"Unknown run '{run_id}'")
        return RunDetail.model_validate_json(path.read_text(encoding="utf-8"))

    def delete(self, run_id: str) -> None:
        with self._lock:
            path = self._path(run_id)
            if not path.exists():
                raise KeyError(f"Unknown run '{run_id}'")
            path.unlink()
            self._summaries.pop(run_id, None)
            self._leaderboard = None

    def summaries(self) -> list[RunSummary]:
        return sorted(self._summaries.values(), key=lambda r: r.created_at, reverse=True)

    # ------------------------------------------------------------------ leaderboard

    def leaderboard(self, params_of: dict[str, float]) -> list[LeaderboardEntry]:
        """Latest finished score per (model, task) across all runs, newest run first."""
        with self._lock:
            if self._leaderboard is not None:
                return self._leaderboard
        entries: dict[str, LeaderboardEntry] = {}
        for summary in self.summaries():
            if summary.status not in ("completed", "failed", "canceled"):
                continue
            try:
                run = self.load(summary.id)
            except (KeyError, ValueError, OSError):
                continue
            at = run.finished_at or run.created_at
            for result in run.results:
                entry = entries.get(result.model_id)
                if entry is None:
                    entry = LeaderboardEntry(
                        model_id=result.model_id,
                        model_name=result.model_name,
                        kind=result.kind,
                        params_b=params_of.get(result.model_id, 0.0),
                        quant=result.quant,
                    )
                    entries[result.model_id] = entry
                for task in result.tasks:
                    if task.status != "done":
                        continue
                    if task.task_id == "speed":
                        if entry.speed is None and task.metrics:
                            entry.speed = dict(task.metrics)
                            # Runs before the batch sweep only had the batch-32 figure.
                            if "items_per_sec_b32" in entry.speed:
                                entry.speed.setdefault("items_per_sec", entry.speed["items_per_sec_b32"])
                            entry.speed_run_id = run.id
                        continue
                    if task.score is None or task.task_id in entry.scores:
                        continue
                    entry.scores[task.task_id] = LeaderboardScore(
                        value=task.score, ci95=task.ci95, n=task.n or 0, run_id=run.id, at=at
                    )
        board = [e for e in entries.values() if e.scores or e.speed]
        with self._lock:
            self._leaderboard = board
        return board


def export_csv(run: RunDetail) -> str:
    import csv
    import io

    out = io.StringIO()
    writer = csv.writer(out)
    writer.writerow(
        [
            "run_id",
            "model_id",
            "model",
            "kind",
            "quant",
            "task_id",
            "status",
            "metric",
            "score",
            "ci95_low",
            "ci95_high",
            "n",
            "correct",
            "duration_ms",
            "items_per_sec",
            "metrics_json",
        ]
    )
    for result in run.results:
        for task in result.tasks:
            low, high = task.ci95 or (None, None)
            writer.writerow(
                [
                    run.id,
                    result.model_id,
                    result.model_name,
                    result.kind,
                    result.quant or "",
                    task.task_id,
                    task.status,
                    task.metric,
                    _fmt(task.score),
                    _fmt(low),
                    _fmt(high),
                    task.n or "",
                    task.correct if task.correct is not None else "",
                    task.duration_ms or "",
                    _fmt(task.items_per_sec),
                    json.dumps(task.metrics, sort_keys=True),
                ]
            )
    return out.getvalue()


def export_markdown(run: RunDetail, task_names: dict[str, str]) -> str:
    env = run.environment
    lines = [
        f"# {run.name}",
        "",
        f"- Run: `{run.id}` · status **{run.status}** · seed {run.seed} · samples {run.samples or 'all'}",
        f"- Created: {run.created_at}" + (f" · finished: {run.finished_at}" if run.finished_at else ""),
        f"- Machine: {env.cpu} · {env.gpu or 'no GPU'} · {env.os} · power: {env.power_source}",
        "- Engines: " + ", ".join(f"{k} {v}" for k, v in env.engines.items()),
        "",
    ]
    quality = [t for t in run.tasks if t != "speed"]
    if quality:
        lines += ["| Model | " + " | ".join(task_names.get(t, t) for t in quality) + " |"]
        lines += ["|---|" + "---|" * len(quality)]
        for result in run.results:
            cells = []
            by_id = {t.task_id: t for t in result.tasks}
            for task_id in quality:
                t = by_id.get(task_id)
                if t is None or t.status == "skipped":
                    cells.append("—")
                elif t.score is None:
                    cells.append(t.status)
                else:
                    ci = f" ±{(t.ci95[1] - t.ci95[0]) * 50:.1f}" if t.ci95 else ""
                    cells.append(f"{t.score * 100:.1f}%{ci}")
            lines.append(f"| {result.model_name} ({result.quant or '-'}) | " + " | ".join(cells) + " |")
        lines.append("")
    if "speed" in run.tasks:
        lines += ["## Speed", ""]
        for result in run.results:
            speed = next((t for t in result.tasks if t.task_id == "speed" and t.status == "done"), None)
            if speed:
                metrics = ", ".join(f"{k}={_fmt(v)}" for k, v in sorted(speed.metrics.items()))
                lines.append(f"- **{result.model_name}**: {metrics}")
        lines.append("")
    lines.append("Generated by [Bancada](https://github.com/frederico-kluser/bancada).")
    return "\n".join(lines) + "\n"


def _fmt(value: float | None) -> str:
    if value is None:
        return ""
    if abs(value) >= 1000:
        return f"{value:.0f}"
    return f"{value:.4g}"
