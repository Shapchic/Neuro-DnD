import asyncio
import hashlib
import secrets
import uuid
from dataclasses import dataclass
from datetime import datetime, timedelta, timezone
from pathlib import Path
from typing import Optional

from server.core import config
from server.core.models import UserProfile
from server.db.database import read_connection, write_transaction
from server.db.users_repo import _row_to_user_profile

_TOUCH_INTERVAL_SECONDS = 60.0


@dataclass(frozen=True)
class CreatedSession:
    session_id: str
    user_id: str
    raw_token: str
    created_at: datetime
    expires_at: datetime


def hash_session_token(raw_token: str) -> str:
    """Computes an irreversible SHA-256 digest of a raw session token for storage."""
    return hashlib.sha256(raw_token.encode("utf-8")).hexdigest()


def _parse_utc(iso_str: Optional[str]) -> Optional[datetime]:
    if not iso_str:
        return None
    dt = datetime.fromisoformat(iso_str)
    if dt.tzinfo is None:
        dt = dt.replace(tzinfo=timezone.utc)
    return dt


def create_session(
    user_id: str,
    ttl_days: Optional[int] = None,
    user_agent: Optional[str] = None,
    ip_address: Optional[str] = None,
    db_path: Optional[Path] = None,
) -> CreatedSession:
    """Creates a new persisted session in `user_sessions` and returns the raw bearer token once."""
    now = datetime.now(timezone.utc)
    effective_ttl = ttl_days if ttl_days is not None else config.SESSION_TTL_DAYS
    expires_at = now + timedelta(days=max(1, int(effective_ttl)))

    session_id = str(uuid.uuid4())
    raw_token = secrets.token_urlsafe(32)
    token_hash = hash_session_token(raw_token)
    ua = (user_agent or "").strip()[:255] or None
    ip = (ip_address or "").strip()[:64] or None

    with write_transaction(db_path) as conn:
        conn.execute(
            """
            INSERT INTO user_sessions (
                id, user_id, token_hash, created_at, expires_at,
                last_used_at, revoked_at, user_agent, ip_address
            )
            VALUES (?, ?, ?, ?, ?, ?, NULL, ?, ?)
            """,
            (
                session_id,
                str(user_id),
                token_hash,
                now.isoformat(),
                expires_at.isoformat(),
                now.isoformat(),
                ua,
                ip,
            ),
        )

    return CreatedSession(
        session_id=session_id,
        user_id=str(user_id),
        raw_token=raw_token,
        created_at=now,
        expires_at=expires_at,
    )


async def create_session_async(
    user_id: str,
    ttl_days: Optional[int] = None,
    user_agent: Optional[str] = None,
    ip_address: Optional[str] = None,
    db_path: Optional[Path] = None,
) -> CreatedSession:
    return await asyncio.to_thread(create_session, user_id, ttl_days, user_agent, ip_address, db_path)


def get_user_by_session_token(
    raw_token: str,
    touch: bool = True,
    db_path: Optional[Path] = None,
) -> Optional[UserProfile]:
    """
    Validates a raw session token against `user_sessions` (non-revoked & unexpired)
    and returns the linked UserProfile, or None if invalid.
    """
    cleaned = (raw_token or "").strip()
    if not cleaned:
        return None

    token_hash = hash_session_token(cleaned)
    now = datetime.now(timezone.utc)

    with read_connection(db_path) as conn:
        row = conn.execute(
            """
            SELECT
                s.id AS session_id,
                s.expires_at AS session_expires_at,
                s.last_used_at AS session_last_used_at,
                s.revoked_at AS session_revoked_at,
                u.*
            FROM user_sessions s
            JOIN users u ON u.id = s.user_id
            WHERE s.token_hash = ?
            LIMIT 1
            """,
            (token_hash,),
        ).fetchone()

    if row is None:
        return None

    if row["session_revoked_at"] is not None:
        return None

    expires_at = _parse_utc(row["session_expires_at"])
    if expires_at is None or expires_at <= now:
        return None

    if touch:
        last_used = _parse_utc(row["session_last_used_at"])
        if last_used is None or (now - last_used).total_seconds() >= _TOUCH_INTERVAL_SECONDS:
            try:
                with write_transaction(db_path) as conn:
                    conn.execute(
                        "UPDATE user_sessions SET last_used_at = ? WHERE id = ?",
                        (now.isoformat(), row["session_id"]),
                    )
            except Exception:
                # Best-effort last_used_at touch should never fail authentication
                pass

    return _row_to_user_profile(row)


async def get_user_by_session_token_async(
    raw_token: str,
    touch: bool = True,
    db_path: Optional[Path] = None,
) -> Optional[UserProfile]:
    return await asyncio.to_thread(get_user_by_session_token, raw_token, touch, db_path)


def revoke_session_token(raw_token: str, db_path: Optional[Path] = None) -> bool:
    """Marks the matching session as revoked. Returns True if an active session was revoked."""
    cleaned = (raw_token or "").strip()
    if not cleaned:
        return False

    token_hash = hash_session_token(cleaned)
    now_iso = datetime.now(timezone.utc).isoformat()

    with write_transaction(db_path) as conn:
        cur = conn.execute(
            """
            UPDATE user_sessions
            SET revoked_at = ?
            WHERE token_hash = ? AND revoked_at IS NULL
            """,
            (now_iso, token_hash),
        )
        return cur.rowcount > 0


async def revoke_session_token_async(raw_token: str, db_path: Optional[Path] = None) -> bool:
    return await asyncio.to_thread(revoke_session_token, raw_token, db_path)


def revoke_all_user_sessions(user_id: str, db_path: Optional[Path] = None) -> int:
    """Revokes all active sessions for the given user_id. Returns count of revoked sessions."""
    cleaned = (user_id or "").strip()
    if not cleaned:
        return 0
    now_iso = datetime.now(timezone.utc).isoformat()
    with write_transaction(db_path) as conn:
        cur = conn.execute(
            """
            UPDATE user_sessions
            SET revoked_at = ?
            WHERE user_id = ? AND revoked_at IS NULL
            """,
            (now_iso, cleaned),
        )
        return cur.rowcount


async def revoke_all_user_sessions_async(user_id: str, db_path: Optional[Path] = None) -> int:
    return await asyncio.to_thread(revoke_all_user_sessions, user_id, db_path)


def cleanup_expired_sessions(db_path: Optional[Path] = None) -> int:
    """Removes expired sessions from `user_sessions`. Returns deleted row count."""
    now_iso = datetime.now(timezone.utc).isoformat()
    with write_transaction(db_path) as conn:
        cur = conn.execute(
            "DELETE FROM user_sessions WHERE expires_at <= ?",
            (now_iso,),
        )
        return cur.rowcount


async def cleanup_expired_sessions_async(db_path: Optional[Path] = None) -> int:
    return await asyncio.to_thread(cleanup_expired_sessions, db_path)
