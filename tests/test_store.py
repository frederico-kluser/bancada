from bancada.schemas import EngineRef, ModelRunResult, RunDetail, RunEnvironment, TaskResult
from bancada.store import RunStore, export_csv, export_markdown


def _run(run_id: str, created: str, score: float, status: str = "completed") -> RunDetail:
    return RunDetail(
        id=run_id,
        name=f"Run {run_id}",
        created_at=created,
        finished_at=created,
        status=status,
        models=["m1"],
        tasks=["sst2", "speed"],
        samples=10,
        seed=1,
        environment=RunEnvironment(app_version="0", os="x", cpu="y", ram_bytes=1),
        results=[
            ModelRunResult(
                model_id="m1",
                model_name="Model 1",
                kind="llm",
                quant="Q8_0",
                engine=EngineRef(id="lmstudio"),
                status="done",
                tasks=[
                    TaskResult(task_id="sst2", metric="accuracy", status="done", score=score, ci95=(0.1, 0.9), n=10),
                    TaskResult(task_id="speed", metric="tokens_per_sec", status="done", metrics={"tg_tps": 80.0}),
                ],
            )
        ],
    )


def test_save_load_delete_roundtrip(tmp_path):
    store = RunStore(tmp_path)
    run = _run("run-0001", "2026-12-01T00:00:00Z", 0.5)
    store.save(run)
    assert store.load("run-0001").results[0].tasks[0].score == 0.5
    assert [s.id for s in store.summaries()] == ["run-0001"]
    store.delete("run-0001")
    assert store.summaries() == []


def test_interrupted_runs_are_marked_failed(tmp_path):
    RunStore(tmp_path).save(_run("run-0002", "2026-12-01T00:00:00Z", 0.5, status="running"))
    reopened = RunStore(tmp_path)
    assert reopened.load("run-0002").status == "failed"


def test_leaderboard_keeps_latest_scores(tmp_path):
    store = RunStore(tmp_path)
    store.save(_run("run-old1", "2026-12-01T00:00:00Z", 0.4))
    store.save(_run("run-new1", "2026-12-02T00:00:00Z", 0.7))
    board = store.leaderboard({"m1": 1.7})
    assert len(board) == 1
    entry = board[0]
    assert entry.params_b == 1.7
    assert entry.scores["sst2"].value == 0.7 and entry.scores["sst2"].run_id == "run-new1"
    assert entry.speed == {"tg_tps": 80.0}


def test_exports(tmp_path):
    run = _run("run-0003", "2026-12-01T00:00:00Z", 0.5)
    csv_text = export_csv(run)
    assert "sst2" in csv_text and "0.5" in csv_text
    md = export_markdown(run, {"sst2": "SST-2", "speed": "Speed"})
    assert "SST-2" in md and "50.0%" in md and "tg_tps" in md


def test_rejects_bad_ids(tmp_path):
    store = RunStore(tmp_path)
    try:
        store.load("../etc/passwd")
    except KeyError:
        pass
    else:  # pragma: no cover
        raise AssertionError("path traversal accepted")
