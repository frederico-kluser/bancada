"""The native file picker used by the web app.

The browser never sends a path. The server opens the operating system's own dialog in a
separate, isolated Python process (tkinter), keeps the chosen path on its side behind a random
token, and the import request carries only that token. A crafted request therefore cannot make
Bancada read an arbitrary file: the path always comes from a human clicking in the dialog.

The CLI does not need any of this — it takes the path on the command line.
"""

from __future__ import annotations

import asyncio
import logging
import secrets
import subprocess
import sys
import time
from dataclasses import dataclass

log = logging.getLogger(__name__)

TOKEN_TTL = 30 * 60  # seconds a picked file stays importable
DIALOG_TIMEOUT = 15 * 60
# Runs with `-I`: no user site-packages, no PYTHONPATH, no current directory on sys.path.
DIALOG_SCRIPT = r"""
import sys

try:
    import tkinter as tk
    from tkinter import filedialog
except Exception as exc:  # no tkinter installed (some Linux distributions)
    sys.stderr.write("tkinter: " + str(exc))
    sys.exit(3)

folder = sys.argv[1] == "1" if len(sys.argv) > 1 else False
try:
    root = tk.Tk()
    root.withdraw()
    root.attributes("-topmost", True)
    root.update()
    root.focus_force()
    if folder:
        chosen = filedialog.askdirectory(parent=root, title="Choose a GLiNER2 folder", mustexist=True)
    else:
        chosen = filedialog.askopenfilename(
            parent=root, title="Choose a GGUF model", filetypes=[("GGUF model", "*.gguf")]
        )
    root.destroy()
except Exception as exc:
    sys.stderr.write("dialog: " + str(exc))
    sys.exit(4)

if chosen:
    sys.stdout.write(chosen)
    sys.stdout.flush()
"""


class PickerError(Exception):
    """The picker could not run, with what to do instead."""

    def __init__(self, message: str, code: str = "picker_error", hint: str | None = None, status: int = 503) -> None:
        super().__init__(message)
        self.message = message
        self.code = code
        self.hint = hint
        self.status = status


@dataclass(frozen=True)
class PickedFile:
    token: str
    path: str
    folder: bool


class Picker:
    """One native dialog at a time, and the files it produced behind tokens."""

    def __init__(self, python: str | None = None) -> None:
        self._python = python or sys.executable
        self._lock = asyncio.Lock()
        self._picked: dict[str, tuple[PickedFile, float]] = {}

    # ------------------------------------------------------------------ dialog

    async def choose(self, folder: bool = False) -> PickedFile | None:
        """Open the system dialog. ``None`` when the user closed it without choosing."""
        if self._lock.locked():
            raise PickerError(
                "A file dialog is already open.",
                "busy",
                "Finish or close the dialog that is already on screen, then try again.",
                409,
            )
        async with self._lock:
            chosen = await asyncio.to_thread(self._run_dialog, folder)
        if not chosen:
            return None
        picked = PickedFile(token=secrets.token_urlsafe(24), path=chosen, folder=folder)
        self._prune()
        self._picked[picked.token] = (picked, time.monotonic())
        return picked

    def _run_dialog(self, folder: bool) -> str:
        command = [self._python, "-I", "-c", DIALOG_SCRIPT, "1" if folder else "0"]
        kwargs: dict[str, object] = {}
        if sys.platform == "win32":  # no console window flashing over the browser
            kwargs["creationflags"] = getattr(subprocess, "CREATE_NO_WINDOW", 0)
        try:
            done = subprocess.run(
                command,
                capture_output=True,
                timeout=DIALOG_TIMEOUT,
                check=False,
                **kwargs,  # type: ignore[arg-type]
            )
        except FileNotFoundError as exc:
            raise PickerError(
                "The file dialog could not start.",
                "no_file_dialog",
                "Use the command line instead: bancada add <path to the .gguf or GLiNER2 folder>.",
                503,
            ) from exc
        except subprocess.TimeoutExpired as exc:
            raise PickerError(
                "The file dialog was open for too long and was closed.",
                "timeout",
                "Try again, or use the command line: bancada add <path>.",
                504,
            ) from exc
        if done.returncode == 3:
            raise PickerError(
                "This Python has no tkinter, so Bancada cannot open a file dialog.",
                "no_file_dialog",
                "Import from the command line instead: bancada add <path to the .gguf or GLiNER2 folder>.",
                503,
            )
        if done.returncode == 4:
            raise PickerError(
                "The file dialog could not open a window.",
                "no_file_dialog",
                "Run the desktop session with a display, or import from the command line: bancada add <path>.",
                503,
            )
        if done.returncode != 0:
            detail = done.stderr.decode("utf-8", "replace").strip()
            raise PickerError(
                f"The file dialog failed{': ' + detail if detail else '.'}",
                "no_file_dialog",
                "Use the command line instead: bancada add <path>.",
                503,
            )
        return done.stdout.decode("utf-8", "replace").strip()

    # ------------------------------------------------------------------ tokens

    def _prune(self) -> None:
        now = time.monotonic()
        for token, (_, created) in list(self._picked.items()):
            if now - created > TOKEN_TTL:
                del self._picked[token]

    def claim(self, token: str) -> PickedFile:
        """Consume a token: it works once, and only for a file this server picked."""
        self._prune()
        entry = self._picked.pop(token, None)
        if entry is None:
            raise PickerError(
                "That file choice has expired.",
                "not_found",
                "Choose the file again in the dialog.",
                404,
            )
        return entry[0]
