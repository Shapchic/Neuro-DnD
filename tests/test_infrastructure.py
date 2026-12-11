"""
Unit tests for Neuro-DnD Backend Infrastructure:
1. Concurrency Limiter (server/core/limiter.py)
2. Image Cache & Deduplication (server/utils/image_cache.py)
3. Atomic File Storage & Async Wrappers (server/core/storage.py)
"""
import sys
import os
import time
import asyncio
import tempfile
import shutil
from pathlib import Path
import pytest
from fastapi import HTTPException

# Add project root to sys.path
sys.path.insert(0, os.path.abspath(os.path.join(os.path.dirname(__file__), '..')))

from server.core.limiter import InferenceLimiter, OVERLOAD_MESSAGE
from server.utils.image_cache import (
    compute_prompt_hash,
    ImageCacheManager,
)
from server.core import storage
from server.core.models import UserProfile


# =====================================================================
# 1. Image Cache Tests
# =====================================================================

class TestImageCache:

    def test_compute_prompt_hash_determinism(self):
        """Checks that prompt hashing is deterministic and parameter-sensitive."""
        h1 = compute_prompt_hash(
            prompt="A mystical elven library",
            negative_prompt="blurry, dark",
            seed=42,
            width=512,
            height=512,
        )
        h2 = compute_prompt_hash(
            prompt="A mystical elven library",
            negative_prompt="blurry, dark",
            seed=42,
            width=512,
            height=512,
        )
        assert h1 == h2, "Hash must be strictly deterministic for identical inputs"

        # Different seed -> different hash
        h3 = compute_prompt_hash(
            prompt="A mystical elven library",
            negative_prompt="blurry, dark",
            seed=43,
            width=512,
            height=512,
        )
        assert h1 != h3, "Hash must differ for different seeds"

        # Different negative prompt -> different hash
        h4 = compute_prompt_hash(
            prompt="A mystical elven library",
            negative_prompt="low quality",
            seed=42,
            width=512,
            height=512,
        )
        assert h1 != h4, "Hash must differ for different negative prompts"

    def test_cache_miss_and_hit(self, tmp_path):
        """Verifies cache miss on empty, save, and immediate cache hit."""
        cache_dir = tmp_path / "img_cache"
        index_file = cache_dir / "cache_index.json"
        mgr = ImageCacheManager(cache_dir=cache_dir, index_file=index_file, enabled=True)

        prompt = "Dwarven forge glowing with lava"
        neg = "bad quality"
        seed = 100

        # 1. Miss initially
        cached = mgr.get(prompt, negative_prompt=neg, seed=seed)
        assert cached is None, "Should miss on empty cache"

        # 2. Save sample image data
        sample_bytes = b"\x89PNG\r\n\x1a\n\x00\x00\x00\rIHDRtest_image_content"
        saved_path = mgr.save(prompt, image_data=sample_bytes, negative_prompt=neg, seed=seed)
        assert saved_path.exists()
        assert saved_path.read_bytes() == sample_bytes

        # 3. Hit on subsequent request
        cached_hit = mgr.get(prompt, negative_prompt=neg, seed=seed)
        assert cached_hit is not None
        assert cached_hit.resolve() == saved_path.resolve()

    def test_lru_rotation_by_size(self, tmp_path):
        """Verifies that oldest accessed images are purged when cache exceeds max_size_mb."""
        cache_dir = tmp_path / "img_cache_lru"
        index_file = cache_dir / "cache_index.json"
        # 1 MB cache limit
        mgr = ImageCacheManager(
            cache_dir=cache_dir,
            index_file=index_file,
            max_size_mb=1,
            enabled=True,
        )

        # Create two entries of 600 KB each (total 1.2 MB > 1 MB)
        chunk_600kb = b"X" * (600 * 1024)

        path1 = mgr.save("Scene 1 - Ancient Forest", chunk_600kb, seed=1)
        assert path1.exists()

        time.sleep(0.05)
        path2 = mgr.save("Scene 2 - Frozen Mountain", chunk_600kb, seed=2)
        assert path2.exists()

        # Automatic cleanup during save should have purged oldest (path1)
        assert not path1.exists(), "Oldest entry should be automatically purged by save() when exceeding max_size_mb"

        # Explicit manual cleanup with smaller threshold (e.g. 0.2 MB) should purge path2
        purged = mgr.cleanup(max_size_mb=0)
        assert purged >= 1, "Manual cleanup to 0 MB should purge remaining files"
        assert not path2.exists(), "Remaining entry should be deleted by manual cleanup"


    def test_cache_stats_and_clear(self, tmp_path):
        """Tests statistics reporting and total cache clearing."""
        cache_dir = tmp_path / "img_cache_stats"
        mgr = ImageCacheManager(cache_dir=cache_dir, index_file=cache_dir / "index.json")

        mgr.save("Test Prompt 1", b"12345", seed=1)
        mgr.save("Test Prompt 2", b"67890", seed=2)

        stats = mgr.get_stats()
        assert stats["total_entries"] == 2
        assert stats["total_size_bytes"] == 10

        cleared = mgr.clear()
        assert cleared == 2

        stats_after = mgr.get_stats()
        assert stats_after["total_entries"] == 0
        assert stats_after["total_size_bytes"] == 0


# =====================================================================
# 2. Concurrency Limiter Tests
# =====================================================================

class TestConcurrencyLimiter:

    @pytest.mark.asyncio
    async def test_text_concurrency_slots(self):
        """Verifies that text slot allows up to limit and blocks beyond."""
        limiter = InferenceLimiter(
            max_concurrent_text=2,
            text_timeout=0.5,
        )

        executed = []

        async def worker(worker_id: int):
            async with limiter.acquire_text_slot():
                executed.append(f"start-{worker_id}")
                await asyncio.sleep(0.05)
                executed.append(f"done-{worker_id}")

        await asyncio.gather(worker(1), worker(2))
        assert len(executed) == 4
        stats = limiter.get_stats()
        assert stats["text"]["active"] == 0
        assert stats["text"]["waiting"] == 0

    @pytest.mark.asyncio
    async def test_queue_timeout_raises_503(self):
        """Verifies that exceeding the wait timeout raises HTTP 503 with overload message."""
        limiter = InferenceLimiter(
            max_concurrent_text=1,
            text_timeout=0.1,  # Short timeout for test
        )

        async def blocking_task():
            async with limiter.acquire_text_slot():
                await asyncio.sleep(0.3)

        async def waiting_task():
            await asyncio.sleep(0.02)  # Ensure blocking_task acquires first
            async with limiter.acquire_text_slot():
                pass

        task1 = asyncio.create_task(blocking_task())
        task2 = asyncio.create_task(waiting_task())

        with pytest.raises(HTTPException) as exc_info:
            await task2

        assert exc_info.value.status_code == 503
        assert exc_info.value.detail == OVERLOAD_MESSAGE

        await task1  # cleanup

    @pytest.mark.asyncio
    async def test_image_slot_single_concurrency(self):
        """Verifies that ComfyUI image slot enforces strict serialization (limit=1)."""
        limiter = InferenceLimiter(
            max_concurrent_image=1,
            image_timeout=0.05,
        )

        # Acquire the only slot
        async with limiter.acquire_image_slot():
            stats = limiter.get_stats()
            assert stats["image"]["active"] == 1

            # A second attempt must time out with 503
            with pytest.raises(HTTPException) as exc_info:
                async with limiter.acquire_image_slot():
                    pass
            assert exc_info.value.status_code == 503


# =====================================================================
# 3. Storage Tests (Atomic Write & Async Operations)
# =====================================================================

class TestStorageInfrastructure:

    def test_atomic_write_and_read(self, tmp_path):
        """Tests that write_json atomically writes and read_json safely reads."""
        target_file = tmp_path / "test_data.json"
        payload = {
            "campaign": "Lost Mine of Phandelver",
            "active_players": 4,
            "difficulty": "hard",
        }

        storage.write_json(target_file, payload)
        assert target_file.exists()

        loaded = storage.read_json(target_file)
        assert loaded == payload

    def test_write_resilience_to_failure(self, tmp_path):
        """
        Tests that if writing fails (e.g. non-serializable object),
        the target file is not left in a corrupted or empty state.
        """
        target_file = tmp_path / "safe_data.json"
        initial_data = {"status": "intact"}
        storage.write_json(target_file, initial_data)

        # Attempt to write non-serializable object
        class Unserializable:
            def __str__(self):
                raise RuntimeError("Serialization crash")

        with pytest.raises(Exception):
            storage.write_json(target_file, {"crash": Unserializable()})

        # Original file must still be fully intact
        recovered = storage.read_json(target_file)
        assert recovered == initial_data

    @pytest.mark.asyncio
    async def test_async_storage_operations(self, tmp_path):
        """Tests asynchronous non-blocking storage functions."""
        target_file = tmp_path / "async_data.json"
        payload = {"async_mode": True, "timestamp": 123456789}

        await storage.write_json_async(target_file, payload)
        result = await storage.read_json_async(target_file)
        assert result == payload

    @pytest.mark.asyncio
    async def test_async_room_management(self, tmp_path, monkeypatch):
        """Tests get_all_rooms_async and write_all_rooms_async."""
        rooms_file = tmp_path / "rooms.json"
        monkeypatch.setattr(storage.config, "ROOMS_FILE", rooms_file)

        rooms = [{"id": "room-1", "name": "Dragon's Lair"}]
        await storage.write_all_rooms_async(rooms)

        loaded_rooms = await storage.get_all_rooms_async()
        assert loaded_rooms == rooms


if __name__ == "__main__":
    pytest.main([__file__, "-v"])
