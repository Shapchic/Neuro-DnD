import os
import sys
import uuid
import asyncio
import pytest
from fastapi.testclient import TestClient

sys.path.insert(0, os.path.abspath(os.path.join(os.path.dirname(__file__), '..')))

from server.main import app
from server.core import config, storage
from server.core.models import (
    AddJournalEntryRequest,
    CharacterPayload,
    CreateCampaignRequest,
    CreateRoomRequest,
    JoinRoomRequest,
    Message,
    RegisterRequest,
    RoomChatRequest,
    RoomReadyRequest,
)
from server.api.auth import register_user
from server.api.campaigns import create_campaign, add_journal_entry, get_campaign_details
from server.api.characters import create_character, list_characters
from server.api.rooms import create_room, join_room, toggle_room_ready, post_room_chat, get_room_details


@pytest.fixture()
def isolated_storage(tmp_path, monkeypatch):
    data_dir = tmp_path / "data"
    users_dir = data_dir / "users"
    images_dir = data_dir / "images"
    cache_dir = data_dir / "cache"
    data_dir.mkdir(parents=True, exist_ok=True)
    users_dir.mkdir(parents=True, exist_ok=True)
    images_dir.mkdir(parents=True, exist_ok=True)
    cache_dir.mkdir(parents=True, exist_ok=True)

    monkeypatch.setattr(config, "DATA_DIR", data_dir)
    monkeypatch.setattr(config, "USERS_DIR", users_dir)
    monkeypatch.setattr(config, "ROOMS_FILE", data_dir / "rooms.json")
    monkeypatch.setattr(config, "INDEX_FILE", data_dir / "index.json")
    monkeypatch.setattr(config, "IMAGES_DIR", images_dir)
    monkeypatch.setattr(config, "CACHE_DIR", cache_dir)
    storage.room_store.reset()
    yield tmp_path
    storage.room_store.reset()


@pytest.mark.asyncio
async def test_update_json_async_prevents_lost_updates(isolated_storage):
    target_file = isolated_storage / "data" / "counter.json"

    async def increment(worker_id: int):
        def _upd(data):
            data["count"] += 1
            data["workers"].append(worker_id)
            return data

        await storage.update_json_async(
            target_file,
            _upd,
            default_factory=lambda: {"count": 0, "workers": []},
        )

    await asyncio.gather(*(increment(i) for i in range(25)))

    final = await storage.read_json_async(target_file)
    assert final["count"] == 25
    assert sorted(final["workers"]) == list(range(25))


@pytest.mark.asyncio
async def test_concurrent_journal_and_characters_no_lost_updates(isolated_storage):
    auth = await register_user(
        RegisterRequest(username="ConcurrentHero", email="conc@lordran.org", password="Password1!")
    )
    user_code = auth.user_code

    camp = await create_campaign(
        CreateCampaignRequest(name="Race Test", tone="dark_fantasy", difficulty="medium"),
        user_code=user_code,
    )
    camp_id = str(camp.id)

    # 15 concurrent journal appends must all persist
    await asyncio.gather(*(
        add_journal_entry(
            camp_id,
            AddJournalEntryRequest(message=Message(role="user", content=f"Turn {i}")),
            user_code=user_code,
        )
        for i in range(15)
    ))

    details = await get_campaign_details(camp_id, user_code=user_code)
    assert len(details.journal.entries) == 15
    contents = {e.content for e in details.journal.entries}
    assert contents == {f"Turn {i}" for i in range(15)}

    # 12 concurrent character creations must all persist
    await asyncio.gather(*(
        create_character(
            CharacterPayload(name=f"Knight_{i}", race="human", classId="knight"),
            user_code=user_code,
        )
        for i in range(12)
    ))

    chars = await list_characters(user_code=user_code)
    assert len(chars) == 12
    assert {c.name for c in chars} == {f"Knight_{i}" for i in range(12)}


@pytest.mark.asyncio
async def test_in_memory_room_store_concurrency_and_flush(isolated_storage):
    users = []
    for idx in range(4):
        res = await register_user(
            RegisterRequest(username=f"Player{idx}", email=f"p{idx}@astora.org", password="Password1!")
        )
        users.append(res.user_code)

    room = await create_room(
        CreateRoomRequest(is_public=True, name="Concurrent Lobby"),
        user_code=users[0],
    )
    code = room.room_code

    # Remaining 3 players join concurrently
    await asyncio.gather(*(
        join_room(JoinRoomRequest(room_code=code, hero_name=f"Hero{i}"), user_code=users[i])
        for i in range(1, 4)
    ))

    # All 4 players toggle ready and send 3 chat messages each concurrently
    tasks = [
        toggle_room_ready(code, RoomReadyRequest(ready=True), user_code=u)
        for u in users
    ]
    for u_idx, u in enumerate(users):
        for m_idx in range(3):
            tasks.append(
                post_room_chat(code, RoomChatRequest(text=f"msg-{u_idx}-{m_idx}"), user_code=u)
            )
    await asyncio.gather(*tasks)

    from server.core.security import derive_public_player_id
    expected_pids = {derive_public_player_id(u) for u in users}

    live_room = await get_room_details(code, user_code=users[0])
    assert len(live_room.players) == 4
    assert set(live_room.ready_players) == expected_pids
    assert len(live_room.messages) == 12

    # Force flush to disk, clear RAM cache, and verify full recovery from rooms.json
    flushed = await storage.room_store.flush()
    assert flushed is True
    storage.room_store.reset()

    reloaded = await get_room_details(code, user_code=users[0])
    assert len(reloaded.players) == 4
    assert set(reloaded.ready_players) == expected_pids
    assert len(reloaded.messages) == 12


def test_lifespan_flushes_rooms_on_shutdown(isolated_storage):
    with TestClient(app) as client:
        reg = client.post("/api/auth/register", json={
            "username": "LifespanHost",
            "email": "life@lordran.org",
            "password": "Password1!",
        })
        user_code = reg.json()["user_code"]
        created = client.post(
            "/api/rooms",
            headers={"X-User-Code": user_code},
            json={"is_public": True, "name": "Shutdown Flush Room"},
        )
        assert created.status_code == 200
        room_code = created.json()["room_code"]

    # Exiting TestClient triggers FastAPI lifespan shutdown -> room_store.flush()
    persisted = storage.read_json(config.ROOMS_FILE)
    assert isinstance(persisted, list)
    assert any(r["room_code"] == room_code for r in persisted)


def test_atomic_replace_retries_permission_error(tmp_path, monkeypatch):
    import os
    src = tmp_path / "src.tmp"
    dst = tmp_path / "dst.json"
    src.write_text('{"ok": true}', encoding="utf-8")
    dst.write_text('{"ok": false}', encoding="utf-8")

    real_replace = os.replace
    attempts = 0

    def flaky_replace(s, d):
        nonlocal attempts
        attempts += 1
        if attempts <= 3:
            raise PermissionError(5, "Access is denied")
        return real_replace(s, d)

    monkeypatch.setattr(os, "replace", flaky_replace)
    storage.atomic_replace(src, dst, retries=6, delay=0.005)
    assert attempts == 4
    assert dst.read_text(encoding="utf-8") == '{"ok": true}'
