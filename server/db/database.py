import asyncio
import sqlite3
import threading
from contextlib import contextmanager
from pathlib import Path
from typing import Iterator, Optional, Set

from server.core import config
from server.core.fs_utils import get_path_lock
from server.utils.logger import get_logger

logger = get_logger("db")

_INITIALIZED_LOCK = threading.Lock()
_INITIALIZED_PATHS: Set[Path] = set()

SCHEMA_SQL = """
CREATE TABLE IF NOT EXISTS users (
    id TEXT PRIMARY KEY,
    user_code TEXT NOT NULL UNIQUE,
    username TEXT NOT NULL,
    username_normalized TEXT NOT NULL UNIQUE,
    email TEXT NOT NULL,
    email_normalized TEXT NOT NULL UNIQUE,
    hashed_password TEXT NOT NULL,
    avatar_url TEXT,
    theme TEXT NOT NULL DEFAULT 'dark',
    language TEXT NOT NULL DEFAULT 'ru',
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS user_sessions (
    id TEXT PRIMARY KEY,
    user_id TEXT NOT NULL,
    token_hash TEXT NOT NULL UNIQUE,
    created_at TEXT NOT NULL,
    expires_at TEXT NOT NULL,
    last_used_at TEXT NOT NULL,
    revoked_at TEXT,
    user_agent TEXT,
    ip_address TEXT,
    FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS idx_user_sessions_user_id
    ON user_sessions(user_id);

CREATE INDEX IF NOT EXISTS idx_user_sessions_expires_at
    ON user_sessions(expires_at);

CREATE TABLE IF NOT EXISTS campaigns (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    tone TEXT NOT NULL DEFAULT 'epic_fantasy',
    difficulty TEXT NOT NULL DEFAULT 'medium',
    host_user_code TEXT NOT NULL,
    players_json TEXT NOT NULL DEFAULT '[]',
    status TEXT NOT NULL DEFAULT 'active',
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL,
    FOREIGN KEY (host_user_code) REFERENCES users(user_code) ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS idx_campaigns_host_user_code
    ON campaigns(host_user_code);

CREATE TABLE IF NOT EXISTS journal_entries (
    seq INTEGER PRIMARY KEY AUTOINCREMENT,
    campaign_id TEXT NOT NULL,
    role TEXT NOT NULL,
    content TEXT NOT NULL,
    sender TEXT,
    timestamp TEXT NOT NULL,
    FOREIGN KEY (campaign_id) REFERENCES campaigns(id) ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS idx_journal_entries_campaign_seq
    ON journal_entries(campaign_id, seq);

CREATE TABLE IF NOT EXISTS checkpoints (
    campaign_id TEXT NOT NULL,
    id TEXT NOT NULL,
    label TEXT NOT NULL,
    is_auto INTEGER NOT NULL DEFAULT 0,
    saved_at TEXT NOT NULL,
    meta_json TEXT NOT NULL,
    journal_json TEXT NOT NULL,
    snapshot_json TEXT,
    PRIMARY KEY (campaign_id, id),
    FOREIGN KEY (campaign_id) REFERENCES campaigns(id) ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS idx_checkpoints_campaign_saved
    ON checkpoints(campaign_id, saved_at DESC);

CREATE TABLE IF NOT EXISTS characters (
    user_code TEXT NOT NULL,
    id TEXT NOT NULL,
    schema_version INTEGER NOT NULL DEFAULT 2,
    name TEXT NOT NULL,
    race TEXT NOT NULL DEFAULT 'human',
    class_id TEXT NOT NULL DEFAULT 'knight',
    level INTEGER NOT NULL DEFAULT 1,
    avatar_url TEXT,
    appearance TEXT,
    description TEXT,
    details_json TEXT NOT NULL DEFAULT '{}',
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL,
    PRIMARY KEY (user_code, id),
    FOREIGN KEY (user_code) REFERENCES users(user_code) ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS idx_characters_user_created
    ON characters(user_code, created_at DESC);
"""


def get_db_path() -> Path:
    """
    Returns the active SQLite database file path.
    Uses `DATABASE_PATH` (`config.DB_FILE`) if explicitly set; otherwise resolves
    dynamically to `config.DATA_DIR / config.DATABASE_NAME` so changing `DATABASE_NAME`
    in `.env` (or isolating `config.DATA_DIR` in tests) works automatically.
    """
    if config.DB_FILE is not None:
        return Path(config.DB_FILE)
    raw_name = (getattr(config, "DATABASE_NAME", "") or "neuro_dnd.db").strip() or "neuro_dnd.db"
    db_name = raw_name if Path(raw_name).suffix else f"{raw_name}.db"
    return Path(config.DATA_DIR) / db_name


def reset_initialized_cache() -> None:
    """Clears the in-memory schema initialization cache (useful for tests)."""
    with _INITIALIZED_LOCK:
        _INITIALIZED_PATHS.clear()


def _open_connection(db_path: Path) -> sqlite3.Connection:
    db_path.parent.mkdir(parents=True, exist_ok=True)
    conn = sqlite3.connect(
        str(db_path),
        timeout=15.0,
        isolation_level=None,
        check_same_thread=False,
    )
    conn.row_factory = sqlite3.Row
    conn.execute("PRAGMA foreign_keys = ON;")
    conn.execute("PRAGMA busy_timeout = 5000;")
    return conn


def init_db(db_path: Optional[Path] = None) -> Path:
    """
    Initializes the SQLite database file in WAL mode and ensures the
    `users` and `user_sessions` tables exist. Safe to call repeatedly.
    """
    target = (Path(db_path) if db_path is not None else get_db_path()).resolve()
    with get_path_lock(target):
        conn = _open_connection(target)
        try:
            conn.execute("PRAGMA journal_mode = WAL;")
            conn.execute("PRAGMA synchronous = NORMAL;")
            conn.executescript(SCHEMA_SQL)
        finally:
            conn.close()

        with _INITIALIZED_LOCK:
            _INITIALIZED_PATHS.add(target)

    return target


async def init_db_async(db_path: Optional[Path] = None) -> Path:
    return await asyncio.to_thread(init_db, db_path)


def _ensure_initialized(db_path: Optional[Path] = None) -> Path:
    target = (Path(db_path) if db_path is not None else get_db_path()).resolve()
    with _INITIALIZED_LOCK:
        already_ready = target in _INITIALIZED_PATHS
    if not already_ready or not target.exists():
        init_db(target)
    return target


@contextmanager
def read_connection(db_path: Optional[Path] = None) -> Iterator[sqlite3.Connection]:
    """Provides a short-lived read connection with foreign keys and busy_timeout enabled."""
    target = _ensure_initialized(db_path)
    conn = _open_connection(target)
    try:
        yield conn
    finally:
        conn.close()


@contextmanager
def write_transaction(db_path: Optional[Path] = None) -> Iterator[sqlite3.Connection]:
    """
    Provides an atomic BEGIN IMMEDIATE write transaction serialized by a per-path lock
    to prevent SQLite write lock contention under concurrent asyncio.to_thread calls.
    """
    target = _ensure_initialized(db_path)
    with get_path_lock(target):
        conn = _open_connection(target)
        try:
            conn.execute("BEGIN IMMEDIATE;")
            yield conn
            if conn.in_transaction:
                conn.commit()
        except Exception:
            if conn.in_transaction:
                conn.rollback()
            raise
        finally:
            conn.close()
