import os
import json
import time
import hashlib
import shutil
import tempfile
from contextlib import contextmanager
from pathlib import Path
from typing import Optional, Dict, Any, Union
import filelock

from server.core import config
from server.core.fs_utils import atomic_replace, get_path_lock
from server.utils.logger import get_logger

logger = get_logger("image_cache")


def compute_prompt_hash(
    prompt: str,
    negative_prompt: Optional[str] = None,
    seed: Optional[int] = None,
    width: Optional[int] = None,
    height: Optional[int] = None,
    steps: Optional[int] = None,
    cfg: Optional[float] = None,
) -> str:
    """Computes a deterministic SHA256 hash for a given image generation configuration."""
    payload: Dict[str, Any] = {
        "prompt": (prompt or "").strip(),
        "negative_prompt": (negative_prompt or "").strip(),
        "seed": seed if seed is not None else 0,
    }
    if width is not None:
        payload["width"] = width
    if height is not None:
        payload["height"] = height
    if steps is not None:
        payload["steps"] = steps
    if cfg is not None:
        payload["cfg"] = round(cfg, 4)

    serialized = json.dumps(payload, sort_keys=True, ensure_ascii=False)
    return hashlib.sha256(serialized.encode("utf-8")).hexdigest()


class ImageCacheManager:
    """
    Thread-safe and multi-process safe image cache manager with metadata indexing,
    prompt hash deduplication, and LRU size-based rotation.
    """

    def __init__(
        self,
        cache_dir: Optional[Path] = None,
        index_file: Optional[Path] = None,
        max_size_mb: Optional[int] = None,
        enabled: Optional[bool] = None,
    ):
        self.cache_dir = Path(cache_dir) if cache_dir else config.IMAGE_CACHE_DIR
        self.index_file = Path(index_file) if index_file else config.IMAGE_CACHE_INDEX_FILE
        self.max_size_mb = max_size_mb if max_size_mb is not None else config.MAX_IMAGE_CACHE_MB
        self.enabled = enabled if enabled is not None else config.ENABLE_IMAGE_CACHE

        self.cache_dir.mkdir(parents=True, exist_ok=True)
        self.index_file.parent.mkdir(parents=True, exist_ok=True)
        self.lock_path = self.index_file.with_suffix(".lock")

    def _get_lock(self) -> filelock.FileLock:
        return filelock.FileLock(str(self.lock_path), timeout=10.0)

    @contextmanager
    def _lock_index(self):
        with get_path_lock(self.index_file):
            with self._get_lock():
                yield

    def _read_index_unlocked(self) -> Dict[str, Any]:
        if not self.index_file.exists():
            return {"version": 1, "entries": {}}
        try:
            with open(self.index_file, "r", encoding="utf-8") as f:
                data = json.load(f)
                if isinstance(data, dict) and "entries" in data:
                    return data
                return {"version": 1, "entries": {}}
        except (json.JSONDecodeError, OSError) as exc:
            logger.warning("Failed to read image cache index %s: %s", self.index_file, exc)
            return {"version": 1, "entries": {}}

    def _write_index_unlocked(self, data: Dict[str, Any]):
        """Writes the cache index atomically to prevent corruption."""
        self.index_file.parent.mkdir(parents=True, exist_ok=True)
        tmp_fd, tmp_path = tempfile.mkstemp(
            dir=self.index_file.parent,
            prefix=".cache_idx_",
            suffix=".tmp",
            text=True,
        )
        try:
            with open(tmp_fd, "w", encoding="utf-8") as f:
                json.dump(data, f, indent=2, ensure_ascii=False)
                f.flush()
                os.fsync(f.fileno())
            atomic_replace(tmp_path, self.index_file)
        except Exception:
            if os.path.exists(tmp_path):
                try:
                    os.unlink(tmp_path)
                except OSError as cleanup_err:
                    logger.warning("Failed to remove temp index file %s: %s", tmp_path, cleanup_err)
            raise

    def get(
        self,
        prompt: str,
        negative_prompt: Optional[str] = None,
        seed: Optional[int] = None,
        **kwargs,
    ) -> Optional[Path]:
        if not self.enabled:
            return None

        prompt_hash = compute_prompt_hash(prompt, negative_prompt, seed, **kwargs)

        with self._lock_index():
            index = self._read_index_unlocked()
            entries = index.get("entries", {})

            if prompt_hash in entries:
                entry = entries[prompt_hash]
                file_path = Path(entry.get("file_path", self.cache_dir / f"{prompt_hash}.png"))

                if file_path.exists() and file_path.is_file():
                    entry["last_accessed_at"] = time.time()
                    self._write_index_unlocked(index)
                    return file_path
                else:
                    del entries[prompt_hash]
                    self._write_index_unlocked(index)

            default_path = self.cache_dir / f"{prompt_hash}.png"
            if default_path.exists() and default_path.is_file():
                file_size = default_path.stat().st_size
                now = time.time()
                entries[prompt_hash] = {
                    "hash": prompt_hash,
                    "filename": default_path.name,
                    "file_path": str(default_path),
                    "prompt": prompt,
                    "negative_prompt": negative_prompt or "",
                    "seed": seed,
                    "created_at": now,
                    "last_accessed_at": now,
                    "size_bytes": file_size,
                }
                self._write_index_unlocked(index)
                return default_path

        return None

    def save(
        self,
        prompt: str,
        image_data: Union[bytes, str, Path],
        negative_prompt: Optional[str] = None,
        seed: Optional[int] = None,
        meta: Optional[Dict[str, Any]] = None,
        **kwargs,
    ) -> Path:
        prompt_hash = compute_prompt_hash(prompt, negative_prompt, seed, **kwargs)
        target_path = self.cache_dir / f"{prompt_hash}.png"

        with get_path_lock(target_path):
            tmp_fd, tmp_path = tempfile.mkstemp(
                dir=self.cache_dir,
                prefix=".img_tmp_",
                suffix=".png",
            )
            try:
                if isinstance(image_data, bytes):
                    with open(tmp_fd, "wb") as f:
                        f.write(image_data)
                        f.flush()
                        os.fsync(f.fileno())
                else:
                    os.close(tmp_fd)
                    source_path = Path(image_data)
                    shutil.copy2(source_path, tmp_path)

                atomic_replace(tmp_path, target_path)
            except Exception:
                if os.path.exists(tmp_path):
                    try:
                        os.unlink(tmp_path)
                    except OSError as cleanup_err:
                        logger.warning("Failed to remove temp image file %s: %s", tmp_path, cleanup_err)
                raise

            file_size = target_path.stat().st_size
        now = time.time()

        with self._lock_index():
            index = self._read_index_unlocked()
            entries = index.setdefault("entries", {})
            entries[prompt_hash] = {
                "hash": prompt_hash,
                "filename": target_path.name,
                "file_path": str(target_path),
                "prompt": prompt,
                "negative_prompt": negative_prompt or "",
                "seed": seed,
                "created_at": now,
                "last_accessed_at": now,
                "size_bytes": file_size,
                "meta": meta or {},
            }
            self._write_index_unlocked(index)

        self.cleanup(max_size_mb=self.max_size_mb)
        return target_path

    def cleanup(self, max_size_mb: Optional[int] = None) -> int:
        limit_mb = max_size_mb if max_size_mb is not None else self.max_size_mb
        limit_bytes = limit_mb * 1024 * 1024
        deleted_count = 0

        with self._lock_index():
            index = self._read_index_unlocked()
            entries = index.get("entries", {})
            if not entries:
                return 0

            valid_entries = {}
            total_size = 0
            for h, entry in entries.items():
                p = Path(entry.get("file_path", ""))
                if p.exists() and p.is_file():
                    actual_size = p.stat().st_size
                    entry["size_bytes"] = actual_size
                    total_size += actual_size
                    valid_entries[h] = entry

            entries = valid_entries
            index["entries"] = entries

            if total_size <= limit_bytes:
                self._write_index_unlocked(index)
                return 0

            sorted_entries = sorted(
                entries.items(),
                key=lambda item: item[1].get("last_accessed_at", 0),
            )

            for h, entry in sorted_entries:
                if total_size <= limit_bytes:
                    break
                p = Path(entry.get("file_path", ""))
                entry_size = entry.get("size_bytes", 0)
                try:
                    with get_path_lock(p):
                        if p.exists():
                            p.unlink()
                    del entries[h]
                    total_size -= entry_size
                    deleted_count += 1
                except OSError as exc:
                    logger.warning("Failed to delete evicted cache image %s: %s", p, exc)

            self._write_index_unlocked(index)

        return deleted_count

    def clear(self) -> int:
        deleted_count = 0
        with self._lock_index():
            index = self._read_index_unlocked()
            entries = index.get("entries", {})
            for h, entry in list(entries.items()):
                p = Path(entry.get("file_path", ""))
                try:
                    with get_path_lock(p):
                        if p.exists():
                            p.unlink()
                            deleted_count += 1
                except OSError as exc:
                    logger.warning("Failed to clear cached image %s: %s", p, exc)
            self._write_index_unlocked({"version": 1, "entries": {}})
        return deleted_count

    def get_stats(self) -> Dict[str, Any]:
        with self._lock_index():
            index = self._read_index_unlocked()
            entries = index.get("entries", {})
            total_bytes = sum(e.get("size_bytes", 0) for e in entries.values())
            return {
                "enabled": self.enabled,
                "cache_dir": str(self.cache_dir),
                "total_entries": len(entries),
                "total_size_bytes": total_bytes,
                "total_size_mb": round(total_bytes / (1024 * 1024), 2),
                "max_size_mb": self.max_size_mb,
            }


default_cache = ImageCacheManager()


def get_cached_image(
    prompt: str,
    negative_prompt: Optional[str] = None,
    seed: Optional[int] = None,
    **kwargs,
) -> Optional[Path]:
    return default_cache.get(prompt, negative_prompt, seed, **kwargs)


def save_to_cache(
    prompt: str,
    image_data: Union[bytes, str, Path],
    negative_prompt: Optional[str] = None,
    seed: Optional[int] = None,
    meta: Optional[Dict[str, Any]] = None,
    **kwargs,
) -> Path:
    return default_cache.save(prompt, image_data, negative_prompt, seed, meta, **kwargs)


def cleanup_cache(max_size_mb: Optional[int] = None) -> int:
    return default_cache.cleanup(max_size_mb)


def clear_cache() -> int:
    return default_cache.clear()


def get_cache_stats() -> Dict[str, Any]:
    return default_cache.get_stats()
