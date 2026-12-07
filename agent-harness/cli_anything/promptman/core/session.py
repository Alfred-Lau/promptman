"""Undo/redo session state for cli-anything-promptman.

Mutation commands (create/update/delete/delete_group) push an op record onto
the undo stack; undo moves it to the redo stack after applying the inverse
operation against the real PromptMan API.

State lives in ~/.cli-anything-promptman/session.json (override the directory
with the CLI_ANYTHING_PROMPTMAN_HOME env var — used by the test-suite).

Concurrency: every read-modify-write happens under an exclusive file lock
(<dir>/session.lock, fcntl.flock on POSIX; best-effort no-op fallback) and the
JSON file is replaced atomically (tmp + os.replace) so a crash mid-write can
never truncate the session file.
"""

from __future__ import annotations

import contextlib
import json
import os
import time
from pathlib import Path

try:
    import fcntl  # POSIX
except ImportError:  # pragma: no cover - Windows fallback
    fcntl = None

ENV_HOME = "CLI_ANYTHING_PROMPTMAN_HOME"
SESSION_FILE = "session.json"
LOCK_FILE = "session.lock"
MAX_STACK = 100

# Op record schema (all dicts):
#   kind:  "prompt" | "skill"
#   op:    "create" | "update" | "delete" | "delete_group"
#   ts:    epoch seconds (float)
#   label: human-readable one-liner for `history`
#   group_id: promptId / skillId of the version group
#   current_id:  id of the version as it exists NOW (remapped on recreate)
#   snapshot:    full metadata (create/delete), None for delete_group
#   snapshots:   [metadata,...] for delete_group, sorted by version asc
#   before/after: full metadata for update


def state_dir() -> Path:
    override = os.environ.get(ENV_HOME)
    if override:
        return Path(override).expanduser()
    return Path.home() / ".cli-anything-promptman"


def session_path() -> Path:
    return state_dir() / SESSION_FILE


@contextlib.contextmanager
def _locked():
    """Hold the session lock for one read-modify-write cycle."""
    d = state_dir()
    d.mkdir(parents=True, exist_ok=True)
    with open(d / LOCK_FILE, "a+b") as fh:
        if fcntl is not None:
            fcntl.flock(fh.fileno(), fcntl.LOCK_EX)
        try:
            yield
        finally:
            if fcntl is not None:
                fcntl.flock(fh.fileno(), fcntl.LOCK_UN)


def _read_unlocked() -> dict:
    p = session_path()
    try:
        data = json.loads(p.read_text(encoding="utf-8"))
    except (OSError, json.JSONDecodeError):
        return {"version": 1, "undo": [], "redo": []}
    if not isinstance(data, dict):
        return {"version": 1, "undo": [], "redo": []}
    undo = data.get("undo") if isinstance(data.get("undo"), list) else []
    redo = data.get("redo") if isinstance(data.get("redo"), list) else []
    return {"version": 1, "undo": undo, "redo": redo}


def _write_unlocked(state: dict) -> None:
    p = session_path()
    tmp = p.with_suffix(".tmp")
    tmp.write_text(json.dumps(state, ensure_ascii=False, indent=2), encoding="utf-8")
    os.replace(tmp, p)  # atomic on POSIX and Windows


# ------------------------------------------------------------------ public

def push_undo(op: dict) -> None:
    """Record a freshly executed mutation. Clears the redo stack."""
    op = dict(op)
    op.setdefault("ts", time.time())
    with _locked():
        state = _read_unlocked()
        state["undo"].append(op)
        state["undo"] = state["undo"][-MAX_STACK:]
        state["redo"] = []  # a new action invalidates redo history
        _write_unlocked(state)


def peek_undo() -> dict | None:
    with _locked():
        state = _read_unlocked()
        return state["undo"][-1] if state["undo"] else None


def peek_redo() -> dict | None:
    with _locked():
        state = _read_unlocked()
        return state["redo"][-1] if state["redo"] else None


def commit_undo(op: dict) -> None:
    """After a successful undo: pop undo top, push the (possibly mutated) op to redo."""
    with _locked():
        state = _read_unlocked()
        if state["undo"]:
            state["undo"].pop()
        state["redo"].append(op)
        state["redo"] = state["redo"][-MAX_STACK:]
        _write_unlocked(state)


def commit_redo(op: dict) -> None:
    """After a successful redo: pop redo top, push the op back to undo."""
    with _locked():
        state = _read_unlocked()
        if state["redo"]:
            state["redo"].pop()
        state["undo"].append(op)
        state["undo"] = state["undo"][-MAX_STACK:]
        _write_unlocked(state)


def history(limit: int = 20) -> dict:
    """Return {'undo': [...newest first...], 'redo': [...newest first...]}."""
    with _locked():
        state = _read_unlocked()
    undo = list(reversed(state["undo"]))[:limit]
    redo = list(reversed(state["redo"]))[:limit]
    return {"undo": undo, "redo": redo}


def clear() -> None:
    with _locked():
        _write_unlocked({"version": 1, "undo": [], "redo": []})


def make_op(kind: str, op: str, label: str, **fields) -> dict:
    """Convenience constructor for op records."""
    rec = {"kind": kind, "op": op, "label": label, "ts": time.time()}
    rec.update(fields)
    return rec
