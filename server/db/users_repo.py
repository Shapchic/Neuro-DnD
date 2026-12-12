import asyncio
import sqlite3
import uuid
from datetime import datetime, timezone
from pathlib import Path
from typing import Any, Dict, Optional

from server.core.models import UserProfile, UserSettings
from server.db.database import read_connection, write_transaction


class UserConflictError(ValueError):
    """Raised when registering or renaming a user conflicts with an existing email or username."""


def _utc_now_iso() -> str:
    return datetime.now(timezone.utc).isoformat()


def _format_dt(dt: Any) -> str:
    if isinstance(dt, datetime):
        if dt.tzinfo is None:
            dt = dt.replace(tzinfo=timezone.utc)
        return dt.isoformat()
    if isinstance(dt, str) and dt.strip():
        return dt.strip()
    return _utc_now_iso()


def _row_to_user_profile(row: sqlite3.Row) -> UserProfile:
    return UserProfile(
        id=uuid.UUID(str(row["id"])),
        user_code=str(row["user_code"]),
        username=str(row["username"]),
        email=str(row["email"]),
        hashed_password=str(row["hashed_password"]),
        avatar_url=row["avatar_url"],
        created_at=row["created_at"],
    )


def _row_to_user_settings(row: sqlite3.Row) -> UserSettings:
    return UserSettings(
        theme=str(row["theme"] or "dark"),
        language=str(row["language"] or "ru"),
    )


def create_user(
    user_profile: UserProfile,
    theme: str = "dark",
    language: str = "ru",
    db_path: Optional[Path] = None,
) -> UserProfile:
    """
    Atomically inserts a new user into the SQLite `users` table.
    Raises UserConflictError if email or username already exists (case-insensitive).
    """
    email = user_profile.email.strip()
    username = user_profile.username.strip()
    email_norm = email.lower()
    username_norm = username.lower()
    created_iso = _format_dt(user_profile.created_at)
    now_iso = _utc_now_iso()

    with write_transaction(db_path) as conn:
        existing_email = conn.execute(
            "SELECT 1 FROM users WHERE email_normalized = ? LIMIT 1",
            (email_norm,),
        ).fetchone()
        if existing_email is not None:
            raise UserConflictError("Email already registered")

        existing_username = conn.execute(
            "SELECT 1 FROM users WHERE username_normalized = ? LIMIT 1",
            (username_norm,),
        ).fetchone()
        if existing_username is not None:
            raise UserConflictError("Username already taken")

        try:
            conn.execute(
                """
                INSERT INTO users (
                    id, user_code, username, username_normalized,
                    email, email_normalized, hashed_password, avatar_url,
                    theme, language, created_at, updated_at
                )
                VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                """,
                (
                    str(user_profile.id),
                    str(user_profile.user_code),
                    username,
                    username_norm,
                    email,
                    email_norm,
                    user_profile.hashed_password,
                    user_profile.avatar_url,
                    theme or "dark",
                    language or "ru",
                    created_iso,
                    now_iso,
                ),
            )
        except sqlite3.IntegrityError as exc:
            msg = str(exc).lower()
            if "email" in msg:
                raise UserConflictError("Email already registered") from exc
            if "username" in msg:
                raise UserConflictError("Username already taken") from exc
            raise

    return user_profile.model_copy(update={"email": email, "username": username})


async def create_user_async(
    user_profile: UserProfile,
    theme: str = "dark",
    language: str = "ru",
    db_path: Optional[Path] = None,
) -> UserProfile:
    return await asyncio.to_thread(create_user, user_profile, theme, language, db_path)


def get_user_by_code(user_code: str, db_path: Optional[Path] = None) -> Optional[UserProfile]:
    cleaned = (user_code or "").strip()
    if not cleaned:
        return None
    with read_connection(db_path) as conn:
        row = conn.execute(
            "SELECT * FROM users WHERE user_code = ? LIMIT 1",
            (cleaned,),
        ).fetchone()
        return _row_to_user_profile(row) if row is not None else None


async def get_user_by_code_async(user_code: str, db_path: Optional[Path] = None) -> Optional[UserProfile]:
    return await asyncio.to_thread(get_user_by_code, user_code, db_path)


def get_user_by_id(user_id: str, db_path: Optional[Path] = None) -> Optional[UserProfile]:
    cleaned = (user_id or "").strip()
    if not cleaned:
        return None
    with read_connection(db_path) as conn:
        row = conn.execute(
            "SELECT * FROM users WHERE id = ? LIMIT 1",
            (cleaned,),
        ).fetchone()
        return _row_to_user_profile(row) if row is not None else None


async def get_user_by_id_async(user_id: str, db_path: Optional[Path] = None) -> Optional[UserProfile]:
    return await asyncio.to_thread(get_user_by_id, user_id, db_path)


def get_user_by_email(email: str, db_path: Optional[Path] = None) -> Optional[UserProfile]:
    target = (email or "").strip().lower()
    if not target:
        return None
    with read_connection(db_path) as conn:
        row = conn.execute(
            "SELECT * FROM users WHERE email_normalized = ? LIMIT 1",
            (target,),
        ).fetchone()
        return _row_to_user_profile(row) if row is not None else None


async def get_user_by_email_async(email: str, db_path: Optional[Path] = None) -> Optional[UserProfile]:
    return await asyncio.to_thread(get_user_by_email, email, db_path)


def get_user_by_username(
    username: str,
    exclude_user_code: Optional[str] = None,
    db_path: Optional[Path] = None,
) -> Optional[UserProfile]:
    target = (username or "").strip().lower()
    if not target:
        return None
    with read_connection(db_path) as conn:
        if exclude_user_code:
            row = conn.execute(
                "SELECT * FROM users WHERE username_normalized = ? AND user_code != ? LIMIT 1",
                (target, exclude_user_code),
            ).fetchone()
        else:
            row = conn.execute(
                "SELECT * FROM users WHERE username_normalized = ? LIMIT 1",
                (target,),
            ).fetchone()
        return _row_to_user_profile(row) if row is not None else None


async def get_user_by_username_async(
    username: str,
    exclude_user_code: Optional[str] = None,
    db_path: Optional[Path] = None,
) -> Optional[UserProfile]:
    return await asyncio.to_thread(get_user_by_username, username, exclude_user_code, db_path)


def user_exists_by_code(user_code: str, db_path: Optional[Path] = None) -> bool:
    cleaned = (user_code or "").strip()
    if not cleaned:
        return False
    with read_connection(db_path) as conn:
        row = conn.execute(
            "SELECT 1 FROM users WHERE user_code = ? LIMIT 1",
            (cleaned,),
        ).fetchone()
        return row is not None


async def user_exists_by_code_async(user_code: str, db_path: Optional[Path] = None) -> bool:
    return await asyncio.to_thread(user_exists_by_code, user_code, db_path)


def update_user_profile(
    user_code: str,
    update_data: Dict[str, Any],
    db_path: Optional[Path] = None,
) -> UserProfile:
    """
    Atomically updates a user's profile fields (username, avatar_url) in SQLite.
    Raises FileNotFoundError if user does not exist, UserConflictError if username is taken.
    """
    cleaned_code = (user_code or "").strip()
    if not cleaned_code:
        raise FileNotFoundError("User profile not found.")

    with write_transaction(db_path) as conn:
        row = conn.execute(
            "SELECT * FROM users WHERE user_code = ? LIMIT 1",
            (cleaned_code,),
        ).fetchone()
        if row is None:
            raise FileNotFoundError("User profile not found.")

        new_username = row["username"]
        new_username_norm = row["username_normalized"]
        if "username" in update_data and update_data["username"] is not None:
            candidate = str(update_data["username"]).strip()
            candidate_norm = candidate.lower()
            conflict = conn.execute(
                "SELECT 1 FROM users WHERE username_normalized = ? AND user_code != ? LIMIT 1",
                (candidate_norm, cleaned_code),
            ).fetchone()
            if conflict is not None:
                raise UserConflictError("Username already taken")
            new_username = candidate
            new_username_norm = candidate_norm

        new_avatar = row["avatar_url"]
        if "avatar_url" in update_data:
            new_avatar = update_data["avatar_url"]

        now_iso = _utc_now_iso()
        try:
            conn.execute(
                """
                UPDATE users
                SET username = ?, username_normalized = ?, avatar_url = ?, updated_at = ?
                WHERE user_code = ?
                """,
                (new_username, new_username_norm, new_avatar, now_iso, cleaned_code),
            )
        except sqlite3.IntegrityError as exc:
            if "username" in str(exc).lower():
                raise UserConflictError("Username already taken") from exc
            raise

        updated_row = conn.execute(
            "SELECT * FROM users WHERE user_code = ? LIMIT 1",
            (cleaned_code,),
        ).fetchone()
        return _row_to_user_profile(updated_row)


async def update_user_profile_async(
    user_code: str,
    update_data: Dict[str, Any],
    db_path: Optional[Path] = None,
) -> UserProfile:
    return await asyncio.to_thread(update_user_profile, user_code, update_data, db_path)


def get_user_settings(user_code: str, db_path: Optional[Path] = None) -> Optional[UserSettings]:
    cleaned = (user_code or "").strip()
    if not cleaned:
        return None
    with read_connection(db_path) as conn:
        row = conn.execute(
            "SELECT theme, language FROM users WHERE user_code = ? LIMIT 1",
            (cleaned,),
        ).fetchone()
        return _row_to_user_settings(row) if row is not None else None


async def get_user_settings_async(user_code: str, db_path: Optional[Path] = None) -> Optional[UserSettings]:
    return await asyncio.to_thread(get_user_settings, user_code, db_path)


def update_user_settings(
    user_code: str,
    settings: UserSettings,
    db_path: Optional[Path] = None,
) -> UserSettings:
    cleaned = (user_code or "").strip()
    if not cleaned:
        raise FileNotFoundError("User not found.")
    with write_transaction(db_path) as conn:
        cur = conn.execute(
            """
            UPDATE users
            SET theme = ?, language = ?, updated_at = ?
            WHERE user_code = ?
            """,
            (settings.theme, settings.language, _utc_now_iso(), cleaned),
        )
        if cur.rowcount == 0:
            raise FileNotFoundError("User not found.")
    return settings


async def update_user_settings_async(
    user_code: str,
    settings: UserSettings,
    db_path: Optional[Path] = None,
) -> UserSettings:
    return await asyncio.to_thread(update_user_settings, user_code, settings, db_path)
