"""`bancada` command line: starts the web app and runs headless benchmarks."""

from __future__ import annotations

import argparse
import asyncio
import contextlib
import logging
import socket
import sys
import threading
import time
import webbrowser
from logging.handlers import RotatingFileHandler
from pathlib import Path

import httpx
from rich.console import Console
from rich.progress import BarColumn, DownloadColumn, Progress, TextColumn, TimeRemainingColumn, TransferSpeedColumn
from rich.table import Table

from . import __version__
from . import tasks as T
from .config import DEFAULT_PORT, Paths

console = Console(highlight=False, soft_wrap=True)
LOOPBACK = ("127.0.0.1", "localhost", "::1")


def _setup_logging(verbose: bool) -> None:
    paths = Paths.resolve()
    handler = RotatingFileHandler(paths.logs / "bancada.log", maxBytes=2_000_000, backupCount=3, encoding="utf-8")
    handler.setFormatter(logging.Formatter("%(asctime)s %(levelname)s %(name)s: %(message)s"))
    root = logging.getLogger()
    root.setLevel(logging.DEBUG if verbose else logging.INFO)
    root.addHandler(handler)
    for noisy in ("httpx", "httpcore", "urllib3", "filelock", "huggingface_hub"):
        logging.getLogger(noisy).setLevel(logging.WARNING)


def _port_free(host: str, port: int) -> bool:
    with socket.socket(socket.AF_INET6 if ":" in host else socket.AF_INET) as sock:
        try:
            sock.bind((host, port))
        except OSError:
            return False
    return True


def _is_bancada(url: str) -> bool:
    try:
        return httpx.get(f"{url}/api/health", timeout=1.5).json().get("ok") is True
    except (httpx.HTTPError, ValueError):
        return False


def _console_guard() -> str | None:
    """Give stdout/stderr a sink when there is no console (``pythonw -m bancada``).

    A service started with ``pythonw`` gets ``sys.stdout = sys.stderr = None``; the first
    ``print`` (rich, uvicorn logging) then raises and the server dies without a trace. Returns
    the path of the console log when one was opened.
    """
    if sys.stdout is not None and sys.stderr is not None:
        return None
    sink: object = None
    path: Path | None = None
    try:
        path = Paths.resolve().logs / "console.log"
        path.parent.mkdir(parents=True, exist_ok=True)
        sink = open(path, "a", encoding="utf-8", buffering=1)  # noqa: SIM115 - lives for the process
    except OSError:
        import os

        sink = open(os.devnull, "w", encoding="utf-8")  # noqa: SIM115 - lives for the process
    if sys.stdout is None:
        sys.stdout = sink  # type: ignore[assignment]
    if sys.stderr is None:
        sys.stderr = sink  # type: ignore[assignment]
    return str(path) if path is not None else None


# ---------------------------------------------------------------------- serve


def serve(args: argparse.Namespace) -> int:
    import uvicorn

    from .app import Services
    from .server import create_app, web_root

    host, port = args.host, args.port
    shown_host = "127.0.0.1" if host in ("0.0.0.0", "::", "localhost") else host  # noqa: S104 - display only
    url = f"http://{shown_host}:{port}"
    if not _port_free(host, port):
        if _is_bancada(url):
            console.print(f"[bold]Bancada[/] is already running at [link={url}]{url}[/link]")
            if not args.no_browser:
                webbrowser.open(url)
            return 0
        for candidate in range(port + 1, port + 20):
            if _port_free(host, candidate):
                console.print(f"[yellow]Port {port} is busy; using {candidate}.[/]")
                port = candidate
                url = f"http://{shown_host}:{port}"
                break
        else:
            console.print(f"[red]Ports {port}–{port + 19} are busy.[/] Pass --port.")
            return 1

    services = Services(url=url)
    app = create_app(services, dev=args.dev, allow_remote=args.public or host not in LOOPBACK)
    console.print()
    console.print(f"  [bold]Bancada[/] {__version__}  ·  local benchmark lab for tiny LLMs and decision models")
    console.print(f"  [bold cyan]→ {url}[/]")
    if args.public:
        console.print("  [yellow]Public mode: any Host is accepted (put a tunnel in front, never the open network).[/]")
    if web_root() is None:
        console.print("  [yellow]The web app is not built: run `npm ci && npm run build` in web/.[/]")
    if host not in LOOPBACK:
        console.print("  [yellow]Listening beyond this machine: anyone on your network can use it.[/]")
    console.print("  [dim]Ctrl+C to stop · data in " + str(services.paths.home) + "[/]")
    console.print()
    if not args.no_browser:
        threading.Timer(1.2, webbrowser.open, args=(url,)).start()
    config = uvicorn.Config(
        app,
        host=host,
        port=port,
        log_level="warning",
        timeout_graceful_shutdown=3,
        access_log=False,
    )
    uvicorn.Server(config).run()
    return 0


# ---------------------------------------------------------------------- doctor


def doctor(_: argparse.Namespace) -> int:
    from .app import Services

    async def check() -> int:
        services = Services()
        info = await services.system()
        lm = await services.lmstudio.status()
        gliner = await asyncio.to_thread(services.gliner.status, True)
        await services.lmstudio.aclose()
        table = Table(title="Bancada doctor", show_lines=False, expand=False)
        table.add_column("Check")
        table.add_column("Status")
        table.add_column("Details")

        def row(name: str, ok: bool | None, details: str) -> None:
            mark = "[green]✓[/]" if ok else ("[yellow]![/]" if ok is None else "[red]✗[/]")
            table.add_row(name, mark, details)

        row("OS", True, f"{info.os.name} {info.os.version} ({info.os.arch})")
        row("CPU", True, f"{info.cpu.name} · {info.cpu.cores}C/{info.cpu.threads}T")
        row("Memory", True, f"{info.memory.total_bytes / 1024**3:.1f} GB")
        if info.gpus:
            for gpu in info.gpus:
                row(
                    f"GPU {gpu.index}",
                    True,
                    f"{gpu.name} · {gpu.vram_total_bytes / 1024**3:.1f} GB · driver {gpu.driver_version or '?'}"
                    + (f" · CUDA {gpu.cuda_version}" if gpu.cuda_version else ""),
                )
        else:
            row("GPU", False, "No supported GPU found: models would run on the CPU.")
        row(
            "Power",
            info.power.source != "battery",
            info.power.source
            + (f" ({info.power.battery_percent:.0f}%)" if info.power.battery_percent is not None else ""),
        )
        row(
            "LM Studio",
            lm.installed and lm.running if lm.installed else False,
            " · ".join(
                x for x in [lm.version, lm.backend, "server on" if lm.running else "server off", lm.details] if x
            ),
        )
        row(
            "GLiNER2",
            gliner.installed and bool(gliner.gpu_ready),
            " · ".join(x for x in [gliner.version, gliner.backend, gliner.details] if x),
        )
        row("Data", True, str(services.paths.home) + f" · {info.disk.data_dir_free_bytes / 1024**3:.0f} GB free")
        for warning in info.warnings:
            row("Warning", None, warning.message + (f" {warning.hint}" if warning.hint else ""))
        console.print(table)
        return 0 if info.gpus and lm.installed and gliner.installed else 1

    return asyncio.run(check())


# ---------------------------------------------------------------------- catalog


def list_models(_: argparse.Namespace) -> int:
    from .app import Services

    services = Services()
    services.catalog.refresh()
    table = Table(title="Models")
    for column in ("id", "name", "kind", "params", "released", "engine", "origin", "quant", "on disk"):
        table.add_column(column)
    for entry in services.models():
        default = next((f for f in entry.files if f.is_default), entry.files[0])
        table.add_row(
            entry.id,
            entry.name,
            entry.kind,
            f"{entry.params_b:g}B",
            entry.release_date or "—",
            entry.engine,
            "embutido" if entry.origin == "builtin" else "seu",
            default.quant,
            "[green]yes[/]" if entry.downloaded else "[dim]no[/]",
        )
    console.print(table)
    hidden = services.catalog.hidden
    if hidden:
        names = ", ".join(sorted(hidden))
        console.print(f"[dim]{len(hidden)} hidden: {names}[/]")
        console.print("[dim]Bring one back with `bancada restore <id>`.[/]")
    for problem in services.catalog.problems:
        console.print(f"[yellow]Catalog problem:[/] {problem}")
    console.print(f"[dim]Your models and hidden built-ins live in {services.paths.catalog}[/]")
    return 0


def _looks_like_path(text: str) -> bool:
    from pathlib import Path

    candidate = Path(text).expanduser()
    return text.lower().endswith(".gguf") or candidate.exists()


def _overrides(args: argparse.Namespace) -> dict:
    """The flags that correct what Bancada detected, for both the link and the file."""
    values: dict = {}
    if args.name:
        values["name"] = args.name.strip()
    if args.kind:
        values["kind"] = args.kind
        values["capabilities"] = (
            ["classification", "decision", "speed"]
            if args.kind == "decision"
            else [
                "mcq",
                "math",
                "classification",
                "decision",
                "speed",
            ]
        )
    if args.vendor:
        values["vendor"] = args.vendor.strip()
    if args.params is not None:
        values["params_b"] = args.params
    if args.license:
        values["license"] = args.license.strip()
    if args.released:
        values["release_date"] = args.released
    if args.description:
        values["description"] = args.description.strip()
    if args.languages:
        values["languages"] = [item.strip() for item in args.languages.split(",") if item.strip()]
    return values


def _print_added(entry, what: str) -> None:  # type: ignore[no-untyped-def]
    default = next((f for f in entry.files if f.is_default), entry.files[0])
    console.print(f"[green]✓[/] {entry.name} [dim]({entry.id})[/] added from {what}.")
    console.print(
        f"  {entry.kind} · {entry.params_b:g}B · {entry.license} · "
        f"{default.quant}{f' ({default.size_bytes:,} bytes)' if default.size_bytes else ''}"
    )
    for file in entry.files:
        if file is not default:
            size = f" ({file.size_bytes:,} bytes)" if file.size_bytes else ""
            console.print(f"  [dim]also: {file.quant}{size}[/]")
    console.print(f"  [dim]Remove it with `bancada remove {entry.id}`.[/]")


def add(args: argparse.Namespace) -> int:
    from . import hub, modelfiles
    from .app import Services
    from .catalog import CatalogModel

    async def go() -> int:
        services = Services()
        source = args.source
        if _looks_like_path(source):
            facts = await asyncio.to_thread(modelfiles.inspect_path, source)
            name = (args.name or facts.name).strip() or facts.name
            model_id = args.id or services.catalog.new_id(name)
            entry = modelfiles.entry_for(facts, model_id, **_overrides(args))
            if not entry.release_date:
                entry = entry.model_copy(update={"release_date": ""})
            entry = entry.model_copy(update={"files": []})
            destination = services.catalog.root(CatalogModel(entry))
            files = await asyncio.to_thread(modelfiles.import_files, facts, destination)
            entry = entry.model_copy(update={"files": files})
            added = services.catalog.add(entry, "Imported from a file on this computer.")
            _print_added(services.snapshot(added), f"the file {facts.path}")
            return 0

        draft = await hub.inspect(services.hub_client(), source, kind=args.kind, find=services.find_in_catalog)
        if draft.problem or draft.entry is None:
            console.print(f"[red]{draft.problem or 'Bancada cannot add that model.'}[/]")
            if draft.suggestions:
                console.print("Try one of these GGUF repositories instead:")
                for suggestion in draft.suggestions[:5]:
                    console.print(f"  · {suggestion}")
            return 5
        if draft.existing_id:
            where = "hidden in" if draft.existing_hidden else "already in"
            console.print(f"[yellow]{draft.existing_id} is {where} the catalog.[/] Remove it first to add it again.")
            return 1
        entry = draft.entry
        name = (args.name or entry.name).strip() or entry.name
        entry = entry.model_copy(update={"id": args.id or services.catalog.new_id(name), "name": name})
        entry = entry.model_copy(update=_overrides(args))
        if args.quant:
            chosen = hub.select_file(entry.files, args.quant)
            entry = entry.model_copy(
                update={"files": [f.model_copy(update={"is_default": f is chosen}) for f in entry.files]}
            )
        added = services.catalog.add(entry, f"Added from {entry.hf_repo}.")
        snapshot = services.snapshot(added)
        _print_added(snapshot, entry.hf_repo)
        for warning in draft.warnings:
            console.print(f"[yellow]![/] {warning}")
        if args.download:
            return await _download(services, added, args.quant)
        return 0

    try:
        return asyncio.run(go())
    except (ValueError, RuntimeError) as exc:
        console.print(f"[red]{exc}[/]")
        return 2
    except hub.HubError as exc:
        console.print(f"[red]{exc.message}[/]" + (f" {exc.hint}" if exc.hint else ""))
        return 1
    except modelfiles.ModelFileError as exc:
        console.print(f"[red]{exc}[/]")
        return 2


async def _download(services, model, quant: str | None) -> int:  # type: ignore[no-untyped-def]
    file = model.file(quant)
    if services.catalog.file_downloaded(model, file):
        console.print(f"{model.entry.name} ({file.quant}) is already downloaded.")
        return 0
    await services.downloads.start(model, quant)
    columns = (
        TextColumn("{task.description}"),
        BarColumn(),
        DownloadColumn(),
        TransferSpeedColumn(),
        TimeRemainingColumn(),
    )
    with Progress(*columns, console=console) as progress:
        bar = progress.add_task(f"{model.entry.name} {file.quant}", total=None)
        while True:
            job = services.downloads.jobs.get(model.id)
            state = job.state if job else None
            if state:
                progress.update(bar, total=state.total_bytes or None, completed=state.received_bytes)
            if job is None or (state and state.state != "running"):
                break
            await asyncio.sleep(0.25)
    state = services.downloads.state(model.id)
    if state and state.state == "error":
        console.print(f"[red]Download failed:[/] {state.error}")
        return 1
    console.print(f"[green]✓[/] {model.entry.name} ({file.quant}) downloaded.")
    return 0


def remove(args: argparse.Namespace) -> int:
    from .app import Services
    from .schemas import RemoveModelRequest

    async def go() -> int:
        services = Services()
        ack = await services.remove_model(args.model, RemoveModelRequest(delete_files=args.delete_files))
        console.print(f"[green]✓[/] {ack.message}")
        return 0

    try:
        return asyncio.run(go())
    except (KeyError, ValueError, RuntimeError) as exc:
        console.print(f"[red]{exc.args[0] if exc.args else exc}[/]")
        return 2


def restore(args: argparse.Namespace) -> int:
    from .app import Services

    try:
        services = Services()
        entry = services.restore_model(args.model)
    except (KeyError, ValueError, RuntimeError) as exc:
        console.print(f"[red]{exc.args[0] if exc.args else exc}[/]")
        return 2
    console.print(f"[green]✓[/] {entry.name} [dim]({entry.id})[/] is back in the catalog.")
    return 0


def list_tasks(_: argparse.Namespace) -> int:
    table = Table(title="Benchmarks")
    for column in ("id", "name", "category", "for", "metric", "dataset"):
        table.add_column(column)
    for task in T.TASKS:
        table.add_row(task.id, task.name, task.category, ", ".join(task.applies_to), task.metric, task.dataset or "—")
    console.print(table)
    return 0


def list_runs(_: argparse.Namespace) -> int:
    from .store import RunStore

    store = RunStore(Paths.resolve().runs)
    table = Table(title="Runs")
    for column in ("id", "name", "status", "created", "models", "tasks"):
        table.add_column(column)
    for run in store.summaries():
        table.add_row(run.id, run.name, run.status, run.created_at, ", ".join(run.models), ", ".join(run.tasks))
    console.print(table)
    return 0


# ---------------------------------------------------------------------- pull


def pull(args: argparse.Namespace) -> int:
    from .app import Services

    async def go() -> int:
        services = Services()
        model = services.catalog.get(args.model)
        return await _download(services, model, args.quant)

    try:
        return asyncio.run(go())
    except KeyError as exc:
        console.print(f"[red]{exc.args[0]}[/]")
        return 2


# ---------------------------------------------------------------------- run


def run(args: argparse.Namespace) -> int:
    from .app import Services
    from .schemas import RunRequest

    async def go() -> int:
        services = Services()
        settings = services.settings.get()
        request = RunRequest(
            models=[m.strip() for m in args.models.split(",") if m.strip()],
            tasks=[t.strip() for t in args.tasks.split(",") if t.strip()],
            samples=args.samples if args.samples is not None else settings.default_samples,
            seed=args.seed,
            name=args.name,
        )
        await services.start()
        try:
            summary = await services.runner.submit(request)
            console.print(f"Run [bold]{summary.id}[/] · {summary.name}")
            last_log = 0
            with console.status("Starting…") as status:
                while True:
                    detail = services.runner.get(summary.id)
                    for line in detail.log[last_log:]:
                        color = {"warn": "yellow", "error": "red"}.get(line.level, "white")
                        stamp = time.strftime("%H:%M:%S", time.localtime(line.t / 1000))
                        console.print(f"[dim]{stamp}[/] [{color}]{line.message}[/]")
                    last_log = len(detail.log)
                    if detail.status in ("completed", "failed", "canceled"):
                        break
                    status.update(f"{detail.current_step or detail.status} · {detail.progress * 100:.0f}%")
                    await asyncio.sleep(0.4)
            detail = services.runner.get(summary.id)
            _print_results(detail)
            return 0 if detail.status == "completed" else 1
        finally:
            await services.stop()

    try:
        return asyncio.run(go())
    except (KeyError, ValueError) as exc:
        console.print(f"[red]{exc.args[0] if exc.args else exc}[/]")
        return 2
    except KeyboardInterrupt:
        console.print("[yellow]Interrupted.[/]")
        return 130


def _print_results(detail) -> None:  # type: ignore[no-untyped-def]
    table = Table(title=f"{detail.name} · {detail.status}")
    table.add_column("Model")
    for task_id in detail.tasks:
        table.add_column(T.BY_ID[task_id].name, justify="right")
    for result in detail.results:
        cells = []
        by_id = {t.task_id: t for t in result.tasks}
        for task_id in detail.tasks:
            task = by_id.get(task_id)
            if task is None or task.status == "skipped":
                cells.append("[dim]—[/]")
            elif task.status == "failed":
                cells.append("[red]failed[/]")
            elif task.score is not None:
                cells.append(f"{task.score * 100:.1f}%")
            elif task.metrics:
                key = "tg_tps" if "tg_tps" in task.metrics else "items_per_sec"
                unit = "tok/s" if key == "tg_tps" else "items/s"
                cells.append(f"{task.metrics.get(key, 0):.0f} {unit}")
            else:
                cells.append(task.status)
        table.add_row(f"{result.model_name} ({result.quant})", *cells)
    console.print(table)


# ---------------------------------------------------------------------- main


def _serve_args(parser: argparse.ArgumentParser) -> None:
    parser.add_argument("--host", default="127.0.0.1", help="Interface to listen on (default: 127.0.0.1)")
    parser.add_argument("--port", type=int, default=DEFAULT_PORT, help=f"Port (default: {DEFAULT_PORT})")
    parser.add_argument("--no-browser", action="store_true", help="Do not open the browser")
    parser.add_argument("--dev", action="store_true", help="Accept API calls from the Vite dev server")
    parser.add_argument(
        "--public",
        action="store_true",
        help="Accept requests whose Host is not loopback, behind a tunnel or proxy that preserves Host",
    )


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(
        prog="bancada", description="Local benchmark lab for tiny LLMs and decision models, on your GPU."
    )
    parser.add_argument("--version", action="version", version=f"bancada {__version__}")
    parser.add_argument("-v", "--verbose", action="store_true", help="Verbose log file")
    _serve_args(parser)
    sub = parser.add_subparsers(dest="command", metavar="command")
    _serve_args(sub.add_parser("serve", help="Start the web app (default)"))
    sub.add_parser("doctor", help="Check the GPU, engines and folders")
    sub.add_parser("models", help="List the model catalog")
    add_parser = sub.add_parser(
        "add",
        help="Add a model from a Hugging Face link or a file on this computer",
        description=(
            "Add a model from https://huggingface.co/owner/name, from hf.co/owner/name, from owner/name, "
            "from a .gguf file or from a GLiNER2 folder. The flags correct what Bancada detected."
        ),
    )
    add_parser.add_argument("source", help="Hugging Face link, owner/name, a .gguf file, or a GLiNER2 folder")
    add_parser.add_argument("--name", help="Display name (default: read from the repository or the file)")
    add_parser.add_argument("--kind", choices=("llm", "decision"), help="Model kind")
    add_parser.add_argument("--quant", help="Default quantization, e.g. Q4_K_M")
    add_parser.add_argument("--id", help="Model id (default: made from the name)")
    add_parser.add_argument("--vendor", help="Who made it")
    add_parser.add_argument("--params", type=float, help="Parameters, in billions")
    add_parser.add_argument("--license", help="License name")
    add_parser.add_argument("--released", help="Release date, YYYY-MM-DD")
    add_parser.add_argument("--description", help="One or two sentences about it")
    add_parser.add_argument("--languages", help="Comma-separated language codes")
    add_parser.add_argument("--download", action="store_true", help="Download it right after adding")
    remove_parser = sub.add_parser("remove", help="Remove a model from the catalog")
    remove_parser.add_argument("model")
    remove_parser.add_argument("--delete-files", action="store_true", help="Delete the downloaded files too")
    restore_parser = sub.add_parser("restore", help="Bring back a built-in model you removed")
    restore_parser.add_argument("model")
    sub.add_parser("tasks", help="List the benchmarks")
    sub.add_parser("runs", help="List past runs")
    pull_parser = sub.add_parser("pull", help="Download a model")
    pull_parser.add_argument("model")
    pull_parser.add_argument("--quant")
    run_parser = sub.add_parser("run", help="Run benchmarks without the web app")
    run_parser.add_argument("--models", required=True, help="Comma-separated model ids")
    run_parser.add_argument("--tasks", required=True, help="Comma-separated task ids")
    run_parser.add_argument("--samples", type=int, help="Items per task (0 = all)")
    run_parser.add_argument("--seed", type=int)
    run_parser.add_argument("--name")
    args = parser.parse_args(argv)
    _console_guard()
    _setup_logging(args.verbose)
    if sys.platform == "win32":
        with contextlib.suppress(Exception):
            sys.stdout.reconfigure(encoding="utf-8")  # type: ignore[union-attr]
    commands = {
        None: serve,
        "serve": serve,
        "doctor": doctor,
        "models": list_models,
        "add": add,
        "remove": remove,
        "restore": restore,
        "tasks": list_tasks,
        "runs": list_runs,
        "pull": pull,
        "run": run,
    }
    try:
        return commands[args.command](args)
    except KeyboardInterrupt:
        return 130


if __name__ == "__main__":  # pragma: no cover
    sys.exit(main())
