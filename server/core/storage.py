import json
import uuid
import os
import tempfile
import asyncio
from pathlib import Path
from typing import Dict, Any, List, Optional
import filelock

from server.core import config
from server.core.models import UserProfile

# --- Path Helpers ---


def get_user_dir(user_code: str) -> Optional[Path]:
    """Returns the directory path for a given user. Returns None if invalid."""
    try:
        # Validate that user_code is a valid UUID format to prevent directory traversal
        uuid.UUID(user_code)
        user_dir = config.USERS_DIR / f"user_{user_code}"
        return user_dir
    except ValueError:
        return None


def get_user_profile_file(user_code: str) -> Optional[Path]:
    user_dir = get_user_dir(user_code)
    return user_dir / "profile.json" if user_dir else None


def get_user_settings_file(user_code: str) -> Optional[Path]:
    user_dir = get_user_dir(user_code)
    return user_dir / "settings.json" if user_dir else None


def get_user_characters_file(user_code: str) -> Optional[Path]:
    user_dir = get_user_dir(user_code)
    return user_dir / "characters.json" if user_dir else None


def get_campaigns_dir(user_code: str) -> Optional[Path]:
    user_dir = get_user_dir(user_code)
    return user_dir / "campaigns" if user_dir else None


def get_campaign_meta_file(user_code: str, campaign_id: str) -> Optional[Path]:
    try:
        uuid.UUID(campaign_id)
        campaigns_dir = get_campaigns_dir(user_code)
        return campaigns_dir / f"camp_{campaign_id}" / "meta.json" if campaigns_dir else None
    except ValueError:
        return None


def get_campaign_journal_file(user_code: str, campaign_id: str) -> Optional[Path]:
    try:
        uuid.UUID(campaign_id)
        campaigns_dir = get_campaigns_dir(user_code)
        return campaigns_dir / f"camp_{campaign_id}" / "journal.json" if campaigns_dir else None
    except ValueError:
        return None


def get_campaign_checkpoints_dir(user_code: str, campaign_id: str) -> Optional[Path]:
    try:
        uuid.UUID(campaign_id)
        campaigns_dir = get_campaigns_dir(user_code)
        return campaigns_dir / f"camp_{campaign_id}" / "checkpoints" if campaigns_dir else None
    except ValueError:
        return None


# --- Generic Read/Write with Locking and Atomic Updates ---


def read_json(file_path: Path) -> Optional[Any]:
    """
    Reads a JSON file with file locking and returns its content.
    Returns None if file doesn't exist or is corrupted.
    """
    file_path = Path(file_path)
    if not file_path.exists():
        return None

    lock_path = file_path.with_suffix('.lock')
    lock = filelock.FileLock(str(lock_path), timeout=10.0)

    try:
        with lock:
            if not file_path.exists():
                return None
            with open(file_path, 'r', encoding='utf-8') as f:
                return json.load(f)
    except (json.JSONDecodeError, OSError, filelock.Timeout):
        return None


def write_json(file_path: Path, data: Any):
    """
    Writes data to a JSON file atomically using a temporary file and file locking
    to prevent race conditions and file corruption on crash.
    """
    file_path = Path(file_path)
    file_path.parent.mkdir(parents=True, exist_ok=True)
    lock_path = file_path.with_suffix('.lock')
    lock = filelock.FileLock(str(lock_path), timeout=10.0)

    with lock:
        tmp_fd, tmp_path = tempfile.mkstemp(
            dir=file_path.parent,
            prefix=f".{file_path.stem}_",
            suffix=".tmp",
            text=True,
        )
        try:
            with open(tmp_fd, 'w', encoding='utf-8') as f:
                json.dump(data, f, indent=2, default=str, ensure_ascii=False)
                f.flush()
                os.fsync(f.fileno())
            os.replace(tmp_path, file_path)
        except Exception:
            if os.path.exists(tmp_path):
                try:
                    os.unlink(tmp_path)
                except OSError:
                    pass
            raise


# --- Asynchronous Non-Blocking Wrappers ---


async def read_json_async(file_path: Path) -> Optional[Any]:
    return await asyncio.to_thread(read_json, file_path)


async def write_json_async(file_path: Path, data: Any) -> None:
    await asyncio.to_thread(write_json, file_path, data)


# --- User Management ---


def find_user_by_email(email: str) -> Optional[UserProfile]:
    """Finds a user by email (case-insensitive) by checking the global index."""
    index = read_json(config.INDEX_FILE)
    if not index or 'users' not in index:
        return None

    user_email_map = index['users']
    target = email.strip().lower()
    for stored_email, meta in user_email_map.items():
        if stored_email.strip().lower() == target:
            user_code = meta.get("user_code")
            profile_path = get_user_profile_file(user_code)
            if profile_path:
                profile_data = read_json(profile_path)
                if profile_data:
                    return UserProfile(**profile_data)
    return None


async def find_user_by_email_async(email: str) -> Optional[UserProfile]:
    return await asyncio.to_thread(find_user_by_email, email)


def find_user_by_username(username: str, exclude_user_code: Optional[str] = None) -> Optional[UserProfile]:
    """Finds a user by username (case-insensitive) across index and user directories."""
    target = username.strip().lower()
    if not target:
        return None

    index = read_json(config.INDEX_FILE) or {}
    user_email_map = index.get('users', {})
    checked_codes = set()

    for _, meta in user_email_map.items():
        user_code = meta.get("user_code")
        if not user_code or user_code == exclude_user_code:
            checked_codes.add(user_code)
            continue
        checked_codes.add(user_code)
        stored_name = str(meta.get("username", "")).strip().lower()
        profile_path = get_user_profile_file(user_code)
        if stored_name == target:
            if profile_path:
                profile_data = read_json(profile_path)
                if profile_data:
                    return UserProfile(**profile_data)

    # Fallback check for profiles not listed in index
    if config.USERS_DIR.exists():
        for user_dir in config.USERS_DIR.iterdir():
            if not user_dir.is_dir() or not user_dir.name.startswith("user_"):
                continue
            code = user_dir.name[len("user_"):]
            if code in checked_codes or code == exclude_user_code:
                continue
            profile_data = read_json(user_dir / "profile.json")
            if profile_data and str(profile_data.get("username", "")).strip().lower() == target:
                return UserProfile(**profile_data)

    return None


def add_user_to_index(user_profile: UserProfile):
    """Adds or updates a user's email, code, and username in the global index."""
    index = read_json(config.INDEX_FILE) or {"users": {}, "campaigns": {}}
    users_map = index.setdefault("users", {})
    # Remove any stale entries for the same user_code (e.g. email/username changes)
    stale_keys = [
        k for k, v in users_map.items()
        if isinstance(v, dict) and v.get("user_code") == user_profile.user_code and k != user_profile.email
    ]
    for k in stale_keys:
        del users_map[k]
    users_map[user_profile.email] = {
        "user_code": user_profile.user_code,
        "username": user_profile.username,
    }
    write_json(config.INDEX_FILE, index)


async def add_user_to_index_async(user_profile: UserProfile) -> None:
    await asyncio.to_thread(add_user_to_index, user_profile)


# --- Room Management ---


def get_all_rooms() -> List[Dict]:
    """Reads the list of all rooms."""
    return read_json(config.ROOMS_FILE) or []


async def get_all_rooms_async() -> List[Dict]:
    return await asyncio.to_thread(get_all_rooms)


def write_all_rooms(rooms: List[Dict]):
    """Writes the list of all rooms."""
    write_json(config.ROOMS_FILE, rooms)


async def write_all_rooms_async(rooms: List[Dict]) -> None:
    await asyncio.to_thread(write_all_rooms, rooms)
