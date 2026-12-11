import copy
import json
import uuid
import os
import shutil
import time
import tempfile
import asyncio
from pathlib import Path
from typing import Dict, Any, List, Optional, Callable
import filelock

from server.core import config
from server.core.fs_utils import atomic_replace, get_path_lock
from server.core.models import UserProfile
from server.utils.logger import get_logger

logger = get_logger("storage")

_get_path_lock = get_path_lock


# --- Path Helpers ---


def get_user_dir(user_code: str) -> Optional[Path]:
    """Returns the directory path for a given user. Returns None if invalid."""
    try:
        uuid.UUID(user_code)
        return config.USERS_DIR / f"user_{user_code}"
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


# --- Generic Read/Write/Update with Locking and Atomic Updates ---


def _write_json_unlocked(file_path: Path, data: Any) -> None:
    file_path.parent.mkdir(parents=True, exist_ok=True)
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
        atomic_replace(tmp_path, file_path)
    except Exception:
        if os.path.exists(tmp_path):
            try:
                os.unlink(tmp_path)
            except OSError as cleanup_err:
                logger.warning("Failed to remove temporary file %s: %s", tmp_path, cleanup_err)
        raise


def read_json(file_path: Path) -> Optional[Any]:
    """
    Reads a JSON file with thread + file locking and returns its content.
    Returns None if file doesn't exist or is corrupted.
    """
    file_path = Path(file_path)
    if not file_path.exists():
        return None

    lock_path = file_path.with_suffix('.lock')
    file_lock = filelock.FileLock(str(lock_path), timeout=10.0)
    thread_lock = _get_path_lock(file_path)

    try:
        with thread_lock:
            with file_lock:
                if not file_path.exists():
                    return None
                with open(file_path, 'r', encoding='utf-8') as f:
                    return json.load(f)
    except (json.JSONDecodeError, OSError, filelock.Timeout) as exc:
        logger.warning("Failed to read JSON file %s: %s", file_path, exc)
        return None


def write_json(file_path: Path, data: Any):
    """
    Writes data to a JSON file atomically using a temporary file and thread + file locking
    to prevent race conditions and file corruption on crash.
    """
    file_path = Path(file_path)
    file_path.parent.mkdir(parents=True, exist_ok=True)
    lock_path = file_path.with_suffix('.lock')
    file_lock = filelock.FileLock(str(lock_path), timeout=10.0)
    thread_lock = _get_path_lock(file_path)

    with thread_lock:
        with file_lock:
            _write_json_unlocked(file_path, data)


def update_json(
    file_path: Path,
    updater: Callable[[Any], Any],
    default_factory: Optional[Callable[[], Any]] = None,
    raise_on_corrupt: bool = False,
) -> Any:
    """
    Atomically executes read -> updater(current) -> atomic write under a single
    thread lock and FileLock, preventing Lost Update race conditions.
    """
    file_path = Path(file_path)
    file_path.parent.mkdir(parents=True, exist_ok=True)
    lock_path = file_path.with_suffix('.lock')
    file_lock = filelock.FileLock(str(lock_path), timeout=10.0)
    thread_lock = _get_path_lock(file_path)

    with thread_lock:
        with file_lock:
            current = None
            if file_path.exists():
                try:
                    with open(file_path, 'r', encoding='utf-8') as f:
                        current = json.load(f)
                except json.JSONDecodeError as exc:
                    if raise_on_corrupt:
                        backup = _backup_corrupt_file(file_path)
                        logger.error("Corrupted JSON file %s backed up to %s: %s", file_path, backup, exc)
                        raise CorruptDataError(f"Corrupted JSON data in {file_path.name}; backup saved as {backup.name}") from exc
                    logger.warning("Failed to parse existing JSON during update of %s: %s", file_path, exc)
                    current = None
                except OSError as exc:
                    if raise_on_corrupt:
                        raise CorruptDataError(f"Failed to read {file_path.name}: {exc}") from exc
                    logger.warning("Failed to read existing JSON during update of %s: %s", file_path, exc)
                    current = None

            if current is None and default_factory is not None:
                current = default_factory()

            updated = updater(copy.deepcopy(current))
            _write_json_unlocked(file_path, updated)
            return updated


class CorruptDataError(RuntimeError):
    """Raised when a critical persisted JSON file is corrupted and backed up."""


def _backup_corrupt_file(file_path: Path) -> Path:
    ts = int(time.time())
    candidate = file_path.with_name(f"{file_path.name}.corrupt.{ts}")
    counter = 1
    while candidate.exists():
        candidate = file_path.with_name(f"{file_path.name}.corrupt.{ts}.{counter}")
        counter += 1
    shutil.copy2(file_path, candidate)
    return candidate


def read_json_strict(file_path: Path) -> Optional[Any]:
    """Reads JSON strictly: returns None only if absent, or backs up and raises CorruptDataError if invalid JSON."""
    file_path = Path(file_path)
    if not file_path.exists():
        return None
    lock_path = file_path.with_suffix('.lock')
    file_lock = filelock.FileLock(str(lock_path), timeout=10.0)
    thread_lock = _get_path_lock(file_path)
    with thread_lock:
        with file_lock:
            if not file_path.exists():
                return None
            try:
                with open(file_path, 'r', encoding='utf-8') as f:
                    return json.load(f)
            except json.JSONDecodeError as exc:
                backup = _backup_corrupt_file(file_path)
                logger.error("Corrupted JSON file %s backed up to %s: %s", file_path, backup, exc)
                raise CorruptDataError(f"Corrupted JSON data in {file_path.name}; backup saved as {backup.name}") from exc


# --- Asynchronous Non-Blocking Wrappers ---


async def path_exists_async(file_path: Path) -> bool:
    return await asyncio.to_thread(Path(file_path).exists)


async def read_json_async(file_path: Path) -> Optional[Any]:
    return await asyncio.to_thread(read_json, file_path)


async def read_json_strict_async(file_path: Path) -> Optional[Any]:
    return await asyncio.to_thread(read_json_strict, file_path)


async def write_json_async(file_path: Path, data: Any) -> None:
    await asyncio.to_thread(write_json, file_path, data)


async def update_json_async(
    file_path: Path,
    updater: Callable[[Any], Any],
    default_factory: Optional[Callable[[], Any]] = None,
    raise_on_corrupt: bool = False,
) -> Any:
    return await asyncio.to_thread(update_json, file_path, updater, default_factory, raise_on_corrupt)


def ensure_data_files() -> None:
    """Initializes empty INDEX_FILE and ROOMS_FILE on clean startup if missing."""
    config.DATA_DIR.mkdir(parents=True, exist_ok=True)
    config.USERS_DIR.mkdir(parents=True, exist_ok=True)
    config.IMAGES_DIR.mkdir(parents=True, exist_ok=True)
    config.CACHE_DIR.mkdir(parents=True, exist_ok=True)
    if not config.INDEX_FILE.exists():
        write_json(config.INDEX_FILE, {"users": {}, "campaigns": {}})
    if not config.ROOMS_FILE.exists():
        write_json(config.ROOMS_FILE, [])


async def ensure_data_files_async() -> None:
    await asyncio.to_thread(ensure_data_files)


# --- User Management ---


class UserConflictError(ValueError):
    """Raised when registering a user conflicts with an existing email or username."""


def _find_user_by_email_in_index(index: Optional[Dict[str, Any]], email: str) -> Optional[UserProfile]:
    if not index or "users" not in index:
        return None

    user_email_map = index["users"]
    target = email.strip().lower()
    for stored_email, meta in user_email_map.items():
        if stored_email.strip().lower() == target:
            user_code = meta.get("user_code") if isinstance(meta, dict) else None
            profile_path = get_user_profile_file(user_code) if user_code else None
            if profile_path:
                profile_data = read_json(profile_path)
                if profile_data:
                    return UserProfile(**profile_data)
    return None


def _find_user_by_username_in_index(
    index: Optional[Dict[str, Any]],
    username: str,
    exclude_user_code: Optional[str] = None,
) -> Optional[UserProfile]:
    target = username.strip().lower()
    if not target:
        return None

    user_email_map = (index or {}).get("users", {})
    checked_codes = set()

    for _, meta in user_email_map.items():
        if not isinstance(meta, dict):
            continue
        user_code = meta.get("user_code")
        if not user_code or user_code == exclude_user_code:
            checked_codes.add(user_code)
            continue
        checked_codes.add(user_code)
        stored_name = str(meta.get("username", "")).strip().lower()
        profile_path = get_user_profile_file(user_code)
        if stored_name == target and profile_path:
            profile_data = read_json(profile_path)
            if profile_data:
                return UserProfile(**profile_data)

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


def _upsert_user_in_index(index: Dict[str, Any], user_profile: UserProfile) -> Dict[str, Any]:
    users_map = index.setdefault("users", {})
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
    return index


def find_user_by_email(email: str) -> Optional[UserProfile]:
    """Finds a user by email (case-insensitive) by checking the global index."""
    index = read_json(config.INDEX_FILE)
    return _find_user_by_email_in_index(index, email)


async def find_user_by_email_async(email: str) -> Optional[UserProfile]:
    return await asyncio.to_thread(find_user_by_email, email)


def find_user_by_username(username: str, exclude_user_code: Optional[str] = None) -> Optional[UserProfile]:
    """Finds a user by username (case-insensitive) across index and user directories."""
    index = read_json(config.INDEX_FILE)
    return _find_user_by_username_in_index(index, username, exclude_user_code)


async def find_user_by_username_async(
    username: str,
    exclude_user_code: Optional[str] = None,
) -> Optional[UserProfile]:
    return await asyncio.to_thread(find_user_by_username, username, exclude_user_code)


def add_user_to_index(user_profile: UserProfile):
    """Atomically adds or updates a user's email, code, and username in the global index."""
    def _updater(index: Dict[str, Any]) -> Dict[str, Any]:
        return _upsert_user_in_index(index, user_profile)

    update_json(config.INDEX_FILE, _updater, default_factory=lambda: {"users": {}, "campaigns": {}})


async def add_user_to_index_async(user_profile: UserProfile) -> None:
    await asyncio.to_thread(add_user_to_index, user_profile)


def register_user_atomically(user_profile: UserProfile) -> UserProfile:
    """
    Atomically checks email/username uniqueness, writes profile.json, and updates INDEX_FILE
    under a single INDEX_FILE thread + file lock to prevent TOCTOU registration races.
    """
    def _updater(index: Dict[str, Any]) -> Dict[str, Any]:
        if _find_user_by_email_in_index(index, user_profile.email):
            raise UserConflictError("Email already registered")
        if _find_user_by_username_in_index(index, user_profile.username):
            raise UserConflictError("Username already taken")

        profile_path = get_user_profile_file(user_profile.user_code)
        if not profile_path:
            raise ValueError("Invalid generated user code")

        write_json(profile_path, user_profile.model_dump())
        return _upsert_user_in_index(index, user_profile)

    update_json(config.INDEX_FILE, _updater, default_factory=lambda: {"users": {}, "campaigns": {}})
    return user_profile


async def register_user_atomically_async(user_profile: UserProfile) -> UserProfile:
    return await asyncio.to_thread(register_user_atomically, user_profile)


def update_user_profile_atomically(user_code: str, update_data: Dict[str, Any]) -> UserProfile:
    """
    Atomically checks username uniqueness (if changing username), writes updated profile.json,
    and updates INDEX_FILE under a single INDEX_FILE lock to prevent TOCTOU rename races.
    """
    profile_path = get_user_profile_file(user_code)
    if not profile_path:
        raise FileNotFoundError("User profile file not found.")

    result_holder: Dict[str, UserProfile] = {}

    def _updater(index: Dict[str, Any]) -> Dict[str, Any]:
        profile_data = read_json(profile_path)
        if not profile_data:
            raise FileNotFoundError("User profile file not found.")

        latest_user = UserProfile(**profile_data)
        new_username = update_data.get("username")
        if new_username is not None:
            if _find_user_by_username_in_index(index, new_username, exclude_user_code=user_code):
                raise UserConflictError("Username already taken")

        updated_user = latest_user.model_copy(update=update_data)
        write_json(profile_path, updated_user.model_dump())
        result_holder["user"] = updated_user
        return _upsert_user_in_index(index, updated_user)

    update_json(config.INDEX_FILE, _updater, default_factory=lambda: {"users": {}, "campaigns": {}})
    return result_holder["user"]


async def update_user_profile_atomically_async(user_code: str, update_data: Dict[str, Any]) -> UserProfile:
    return await asyncio.to_thread(update_user_profile_atomically, user_code, update_data)


# --- Campaign Index Management ---


def register_campaign_in_index(campaign_id: str, host_user_code: str) -> None:
    """Records campaign_id -> host_user_code in INDEX_FILE atomically."""
    def _updater(index: Dict[str, Any]) -> Dict[str, Any]:
        campaigns_map = index.setdefault("campaigns", {})
        campaigns_map[str(campaign_id)] = str(host_user_code)
        return index

    update_json(config.INDEX_FILE, _updater, default_factory=lambda: {"users": {}, "campaigns": {}})


async def register_campaign_in_index_async(campaign_id: str, host_user_code: str) -> None:
    await asyncio.to_thread(register_campaign_in_index, campaign_id, host_user_code)


def remove_campaign_from_index(campaign_id: str) -> None:
    """Removes a deleted campaign from INDEX_FILE atomically."""
    if not config.INDEX_FILE.exists():
        return

    def _updater(index: Dict[str, Any]) -> Dict[str, Any]:
        campaigns_map = index.get("campaigns")
        if isinstance(campaigns_map, dict):
            campaigns_map.pop(str(campaign_id), None)
        return index

    update_json(config.INDEX_FILE, _updater, default_factory=lambda: {"users": {}, "campaigns": {}})


async def remove_campaign_from_index_async(campaign_id: str) -> None:
    await asyncio.to_thread(remove_campaign_from_index, campaign_id)


def resolve_campaign_owner(campaign_id: str) -> Optional[str]:
    """Resolves the host_user_code owning campaign_id via INDEX_FILE with legacy directory scan fallback."""
    try:
        uuid.UUID(campaign_id)
    except ValueError:
        return None

    index = read_json(config.INDEX_FILE)
    campaigns_map = (index or {}).get("campaigns", {}) if isinstance(index, dict) else {}
    indexed_owner = campaigns_map.get(str(campaign_id))
    if isinstance(indexed_owner, str):
        meta_file = get_campaign_meta_file(indexed_owner, campaign_id)
        if meta_file and meta_file.exists():
            return indexed_owner

    if config.USERS_DIR.exists():
        for user_dir in config.USERS_DIR.iterdir():
            if not user_dir.is_dir() or not user_dir.name.startswith("user_"):
                continue
            code = user_dir.name[len("user_"):]
            meta_file = get_campaign_meta_file(code, campaign_id)
            if meta_file and meta_file.exists():
                register_campaign_in_index(campaign_id, code)
                return code

    return None


async def resolve_campaign_owner_async(campaign_id: str) -> Optional[str]:
    return await asyncio.to_thread(resolve_campaign_owner, campaign_id)


# --- Room Management (Disk helpers + In-Memory Store) ---


def get_all_rooms() -> List[Dict]:
    """Reads the list of all rooms from disk."""
    return read_json(config.ROOMS_FILE) or []


async def get_all_rooms_async() -> List[Dict]:
    return await asyncio.to_thread(get_all_rooms)


def write_all_rooms(rooms: List[Dict]):
    """Writes the list of all rooms to disk."""
    write_json(config.ROOMS_FILE, rooms)


async def write_all_rooms_async(rooms: List[Dict]) -> None:
    await asyncio.to_thread(write_all_rooms, rooms)


class InMemoryRoomStore:
    """
    In-memory store for high-frequency multiplayer room lobby state (polling, ready status, chat).
    Protected by loop-aware asyncio.Lock with coalesced deferred disk persistence.
    """

    def __init__(self, flush_delay: float = 1.5):
        self.flush_delay = flush_delay
        self._rooms: Optional[List[Dict[str, Any]]] = None
        self._loaded_path: Optional[Path] = None
        self._dirty: bool = False
        self._dirty_path: Optional[Path] = None
        self._locks: Dict[asyncio.AbstractEventLoop, asyncio.Lock] = {}
        self._flush_tasks: Dict[asyncio.AbstractEventLoop, asyncio.Task] = {}

    def _get_lock(self) -> asyncio.Lock:
        loop = asyncio.get_running_loop()
        lock = self._locks.get(loop)
        if lock is None:
            lock = asyncio.Lock()
            self._locks[loop] = lock
        return lock

    def _sync_path_unlocked(self) -> Path:
        current_path = Path(config.ROOMS_FILE).resolve()
        if self._loaded_path != current_path:
            # Target file changed (e.g. pytest monkeypatching config.ROOMS_FILE)
            for task in list(self._flush_tasks.values()):
                if not task.done():
                    task.cancel()
            self._flush_tasks.clear()
            self._rooms = None
            self._dirty = False
            self._dirty_path = None
            self._loaded_path = current_path
        return current_path

    async def _ensure_loaded_unlocked(self) -> List[Dict[str, Any]]:
        target_path = self._sync_path_unlocked()
        if self._rooms is None:
            loaded = await read_json_async(target_path)
            self._rooms = copy.deepcopy(loaded) if isinstance(loaded, list) else []
        return self._rooms

    def _schedule_flush_unlocked(self) -> None:
        loop = asyncio.get_running_loop()
        existing = self._flush_tasks.get(loop)
        if existing and not existing.done():
            existing.cancel()

        async def _delayed():
            try:
                await asyncio.sleep(self.flush_delay)
                await self.flush()
            except asyncio.CancelledError:
                pass

        self._flush_tasks[loop] = loop.create_task(_delayed())

    async def list_rooms(self) -> List[Dict[str, Any]]:
        async with self._get_lock():
            rooms = await self._ensure_loaded_unlocked()
            return copy.deepcopy(rooms)

    async def get_room(self, room_code: str) -> Optional[Dict[str, Any]]:
        target_code = room_code.strip().upper()
        async with self._get_lock():
            rooms = await self._ensure_loaded_unlocked()
            found = next((r for r in rooms if str(r.get("room_code", "")).upper() == target_code), None)
            return copy.deepcopy(found) if found is not None else None

    async def mutate(
        self,
        mutator: Callable[[List[Dict[str, Any]]], Any],
        flush_immediately: bool = False,
    ) -> Any:
        """
        Executes mutator(rooms) atomically under the room store lock.
        Schedules a debounced background flush to disk (or flushes immediately if requested).
        """
        async with self._get_lock():
            rooms = await self._ensure_loaded_unlocked()
            working_copy = copy.deepcopy(rooms)
            result = mutator(working_copy)
            self._rooms = working_copy
            self._dirty = True
            self._dirty_path = Path(config.ROOMS_FILE).resolve()

            if flush_immediately:
                await self._flush_unlocked()
            else:
                self._schedule_flush_unlocked()

            return copy.deepcopy(result)

    async def _flush_unlocked(self) -> bool:
        if not self._dirty or self._rooms is None:
            return False
        target_path = self._dirty_path or Path(config.ROOMS_FILE).resolve()
        snapshot = copy.deepcopy(self._rooms)
        await write_json_async(target_path, snapshot)
        self._dirty = False
        return True

    async def flush(self) -> bool:
        """Forces an immediate write of pending in-memory room state to disk."""
        async with self._get_lock():
            # Ensure path sync only resets if config changed; do not drop dirty data for current path
            current_path = Path(config.ROOMS_FILE).resolve()
            if self._loaded_path != current_path and not self._dirty:
                return False
            return await self._flush_unlocked()

    def reset(self) -> None:
        """Clears in-memory cache (mainly for testing)."""
        for task in list(self._flush_tasks.values()):
            if not task.done():
                task.cancel()
        self._flush_tasks.clear()
        self._rooms = None
        self._loaded_path = None
        self._dirty = False
        self._dirty_path = None


room_store = InMemoryRoomStore()
