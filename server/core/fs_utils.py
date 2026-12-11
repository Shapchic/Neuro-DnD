import os
import time
import threading
from pathlib import Path
from typing import Dict

# Per-path in-process locks to prevent Windows file contention across to_thread workers
_path_locks_guard = threading.Lock()
_path_locks: Dict[Path, threading.Lock] = {}


def get_path_lock(file_path: Path | str) -> threading.Lock:
    """Returns a process-local threading.Lock keyed by the resolved path."""
    resolved = Path(file_path).resolve()
    with _path_locks_guard:
        lock = _path_locks.get(resolved)
        if lock is None:
            lock = threading.Lock()
            _path_locks[resolved] = lock
        return lock


def atomic_replace(
    src: str | Path,
    dst: str | Path,
    retries: int = 8,
    delay: float = 0.02,
) -> None:
    """Replaces dst with src atomically, retrying transient Windows PermissionError (WinError 5)."""
    for attempt in range(max(1, retries)):
        try:
            os.replace(src, dst)
            return
        except PermissionError:
            if attempt >= retries - 1:
                raise
            time.sleep(delay * (attempt + 1))
