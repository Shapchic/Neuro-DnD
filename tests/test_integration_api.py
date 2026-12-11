import os
import sys
import json
from pathlib import Path
from unittest.mock import patch, AsyncMock
import httpx
import pytest
from fastapi.testclient import TestClient

sys.path.insert(0, os.path.abspath(os.path.join(os.path.dirname(__file__), '..')))

from server.main import app
from server.core import config
from server.utils.image_cache import ImageCacheManager


@pytest.fixture()
def isolated_env(tmp_path, monkeypatch):
    """Isolates all file storage paths (users, rooms, index, images, cache) to a temp directory."""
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
    monkeypatch.setattr(config, "IMAGE_CACHE_DIR", images_dir)
    monkeypatch.setattr(config, "IMAGE_CACHE_INDEX_FILE", images_dir / "cache_index.json")

    test_cache = ImageCacheManager(
        cache_dir=images_dir,
        index_file=images_dir / "cache_index.json",
        max_size_mb=128,
        enabled=True,
    )
    monkeypatch.setattr("server.utils.image_cache.default_cache", test_cache)
    monkeypatch.setattr("server.utils.image_cache.get_cached_image", test_cache.get)
    monkeypatch.setattr("server.utils.image_cache.save_to_cache", test_cache.save)
    monkeypatch.setattr("server.utils.image_cache.get_cache_stats", test_cache.get_stats)
    monkeypatch.setattr("server.utils.get_cached_image", test_cache.get)
    monkeypatch.setattr("server.utils.save_to_cache", test_cache.save)
    monkeypatch.setattr("server.utils.get_cache_stats", test_cache.get_stats)
    monkeypatch.setattr("server.api.images.image_cache.default_cache", test_cache)
    monkeypatch.setattr("server.api.images.image_cache.get_cached_image", test_cache.get)
    monkeypatch.setattr("server.api.images.image_cache.save_to_cache", test_cache.save)
    monkeypatch.setattr("server.api.images.image_cache.get_cache_stats", test_cache.get_stats)
    monkeypatch.setattr("server.api.ai.image_cache.get_cache_stats", test_cache.get_stats)

    # Also update the mounted /data/images StaticFiles directory for the test run
    for route in app.routes:
        if getattr(route, "name", None) == "images" and hasattr(route, "app"):
            route.app.directory = str(images_dir)
            route.app.all_directories = [str(images_dir)]

    return tmp_path


@pytest.fixture()
def client(isolated_env):
    return TestClient(app)


def _register_user(client: TestClient, username: str, email: str, password: str = "Secret123!"):
    resp = client.post("/api/auth/register", json={
        "username": username,
        "email": email,
        "password": password,
    })
    assert resp.status_code == 200, resp.text
    data = resp.json()
    return data["user_code"], data["profile"]


# =====================================================================
# 1. Auth & Username Uniqueness
# =====================================================================

def test_auth_unique_email_and_username(client: TestClient):
    code1, _ = _register_user(client, "Siegward", "siegward@catarina.org")

    # Duplicate email -> 409
    r_email = client.post("/api/auth/register", json={
        "username": "AnotherName",
        "email": "siegward@catarina.org",
        "password": "Password1!",
    })
    assert r_email.status_code == 409
    assert "email" in r_email.json()["detail"].lower()

    # Duplicate username (case-insensitive) -> 409 mentioning username
    r_user = client.post("/api/auth/register", json={
        "username": "siegward",
        "email": "other@catarina.org",
        "password": "Password1!",
    })
    assert r_user.status_code == 409
    assert "username" in r_user.json()["detail"].lower()

    # Second user cannot rename profile to first user's username
    code2, _ = _register_user(client, "Solaire", "solaire@astora.org")
    r_rename = client.put(
        "/api/users/profile",
        headers={"X-User-Code": code2},
        json={"username": "Siegward"},
    )
    assert r_rename.status_code == 409
    assert "username" in r_rename.json()["detail"].lower()

    # Valid rename works and updates index
    r_ok = client.put(
        "/api/users/profile",
        headers={"X-User-Code": code2},
        json={"username": "Solaire_Sun"},
    )
    assert r_ok.status_code == 200
    assert r_ok.json()["username"] == "Solaire_Sun"

    # Old username "Solaire" is now free
    r_reuse = client.post("/api/auth/register", json={
        "username": "Solaire",
        "email": "new@astora.org",
        "password": "Password1!",
    })
    assert r_reuse.status_code == 200


# =====================================================================
# 2. Rooms Route Ordering, Lobby Players Info, Ready & Chat
# =====================================================================

def test_rooms_public_route_and_lobby_sync(client: TestClient):
    host_code, _ = _register_user(client, "HostKnight", "host@lordran.org")
    guest_code, _ = _register_user(client, "GuestMage", "guest@vinheim.org")

    # Empty public rooms should return 200 [] (NOT 404!)
    r_empty = client.get("/api/rooms/public")
    assert r_empty.status_code == 200
    assert r_empty.json() == []

    # Create one public and one private room
    r_pub = client.post(
        "/api/rooms",
        headers={"X-User-Code": host_code},
        json={"is_public": True, "name": "Firelink Shrine", "hero_name": "Oscar", "hero_class": "Рыцарь"},
    )
    assert r_pub.status_code == 200
    pub_room = r_pub.json()
    room_code = pub_room["room_code"]

    r_priv = client.post(
        "/api/rooms",
        headers={"X-User-Code": host_code},
        json={"is_public": False, "name": "Secret Crypt"},
    )
    assert r_priv.status_code == 200

    # /api/rooms/public must only list the public room
    r_list = client.get("/api/rooms/public")
    assert r_list.status_code == 200
    listed = r_list.json()
    assert len(listed) == 1
    assert listed[0]["room_code"] == room_code

    # Guest joins with hero metadata
    r_join = client.post(
        "/api/rooms/join",
        headers={"X-User-Code": guest_code},
        json={"room_code": room_code, "hero_name": "Logan", "hero_class": "Чародей"},
    )
    assert r_join.status_code == 200

    # Guest toggles ready
    r_ready = client.post(
        f"/api/rooms/{room_code}/ready",
        headers={"X-User-Code": guest_code},
        json={"ready": True, "hero_name": "Logan", "hero_class": "Чародей"},
    )
    assert r_ready.status_code == 200
    room_after_ready = r_ready.json()
    assert guest_code in room_after_ready["ready_players"]
    players_by_code = {p["user_code"]: p for p in room_after_ready["players_info"]}
    assert players_by_code[host_code]["hero_name"] == "Oscar"
    assert players_by_code[host_code]["ready"] is False
    assert players_by_code[guest_code]["hero_name"] == "Logan"
    assert players_by_code[guest_code]["ready"] is True

    # Host sends lobby chat message
    r_chat = client.post(
        f"/api/rooms/{room_code}/chat",
        headers={"X-User-Code": host_code},
        json={"text": "Praise the Sun!"},
    )
    assert r_chat.status_code == 200
    assert r_chat.json()["message"]["sender"] == "Oscar"
    assert r_chat.json()["message"]["text"] == "Praise the Sun!"

    # Polling GET /api/rooms/{code} returns players_info, ready_players, messages
    r_poll = client.get(f"/api/rooms/{room_code}")
    assert r_poll.status_code == 200
    poll_data = r_poll.json()
    assert len(poll_data["players_info"]) == 2
    assert poll_data["ready_players"] == [guest_code]
    assert len(poll_data["messages"]) == 1
    assert poll_data["messages"][0]["text"] == "Praise the Sun!"

    # Empty chat rejected
    r_bad_chat = client.post(
        f"/api/rooms/{room_code}/chat",
        headers={"X-User-Code": host_code},
        json={"text": "   "},
    )
    assert r_bad_chat.status_code == 400


# =====================================================================
# 3. Characters CRUD & Campaign Checkpoints
# =====================================================================

def test_characters_crud_and_isolation(client: TestClient):
    code_a, _ = _register_user(client, "HeroOwner", "owner@astora.org")
    code_b, _ = _register_user(client, "OtherPlayer", "other@astora.org")

    # Unauthenticated -> 401
    assert client.get("/api/characters").status_code == 401

    payload = {
        "name": "Artorias",
        "race": "human",
        "classId": "knight",
        "level": 5,
        "description": "Abysswalker",
        "stats": {"vitality": 14, "attunement": 10, "endurance": 12, "strength": 13, "dexterity": 11, "intelligence": 9, "faith": 11},
        "inventory": [{"name": "Greatsword", "equipped": True}],
        "traits": ["Обет рыцаря"],
        "abilities": [{"name": "Удар эфесом"}],
    }

    r_create = client.post("/api/characters", headers={"X-User-Code": code_a}, json=payload)
    assert r_create.status_code == 201, r_create.text
    created = r_create.json()
    char_id = created["id"]
    assert created["name"] == "Artorias"

    # List returns created character
    r_list = client.get("/api/characters", headers={"X-User-Code": code_a})
    assert r_list.status_code == 200
    assert len(r_list.json()) == 1

    # Isolation: user B cannot see or update user A's character
    assert client.get(f"/api/characters/{char_id}", headers={"X-User-Code": code_b}).status_code == 404
    assert client.delete(f"/api/characters/{char_id}", headers={"X-User-Code": code_b}).status_code == 404

    # Update character
    payload["level"] = 6
    payload["inventory"].append({"name": "Silver Pendant", "equipped": False})
    r_upd = client.put(f"/api/characters/{char_id}", headers={"X-User-Code": code_a}, json=payload)
    assert r_upd.status_code == 200
    assert r_upd.json()["level"] == 6
    assert len(r_upd.json()["inventory"]) == 2

    # Delete character
    r_del = client.delete(f"/api/characters/{char_id}", headers={"X-User-Code": code_a})
    assert r_del.status_code == 204
    assert client.get("/api/characters", headers={"X-User-Code": code_a}).json() == []


def test_campaign_checkpoints_crud(client: TestClient):
    user_code, _ = _register_user(client, "Chronicler", "camp@lordran.org")
    r_camp = client.post(
        "/api/campaigns",
        headers={"X-User-Code": user_code},
        json={"name": "Anor Londo", "tone": "dark_fantasy", "difficulty": "hard"},
    )
    assert r_camp.status_code == 200
    camp_id = r_camp.json()["id"]

    # Empty-body checkpoint remains supported
    r_cp1 = client.post(f"/api/campaigns/{camp_id}/checkpoint", headers={"X-User-Code": user_code})
    assert r_cp1.status_code == 200

    # Snapshot checkpoint
    r_cp2 = client.post(
        f"/api/campaigns/{camp_id}/checkpoint",
        headers={"X-User-Code": user_code},
        json={
            "id": "cp_bonfire_1",
            "label": "Перед боссом",
            "is_auto": False,
            "snapshot": {"heroCurrentHp": 24, "currentLocationName": "Зал Орнштейна"},
        },
    )
    assert r_cp2.status_code == 200
    assert r_cp2.json()["id"] == "cp_bonfire_1"

    r_list = client.get(f"/api/campaigns/{camp_id}/checkpoints", headers={"X-User-Code": user_code})
    assert r_list.status_code == 200
    cps = r_list.json()
    assert any(c["id"] == "cp_bonfire_1" and c["snapshot"]["heroCurrentHp"] == 24 for c in cps)

    r_del = client.delete(f"/api/campaigns/{camp_id}/checkpoints/cp_bonfire_1", headers={"X-User-Code": user_code})
    assert r_del.status_code == 204

    r_list_after = client.get(f"/api/campaigns/{camp_id}/checkpoints", headers={"X-User-Code": user_code})
    assert not any(c["id"] == "cp_bonfire_1" for c in r_list_after.json())


# =====================================================================
# 4. Image Portrait Generation, Caching & Static Serving
# =====================================================================

def test_image_portrait_generation_and_cache(client: TestClient, isolated_env):
    user_code, _ = _register_user(client, "Artist", "art@astora.org")
    call_count = 0

    def fake_generate_image(**kwargs):
        nonlocal call_count
        call_count += 1
        out_dir = Path(kwargs.get("output_dir") or config.IMAGES_DIR)
        out_dir.mkdir(parents=True, exist_ok=True)
        out_file = out_dir / "fake_portrait.png"
        png_bytes = b"\x89PNG\r\n\x1a\n\x00\x00\x00\rIHDRfake_png"
        out_file.write_bytes(png_bytes)
        from server.utils import image_cache
        cached = image_cache.save_to_cache(
            prompt=kwargs["prompt"],
            image_data=out_file,
            negative_prompt=kwargs.get("negative_prompt"),
            seed=kwargs.get("seed"),
            width=kwargs.get("width"),
            height=kwargs.get("height"),
            steps=kwargs.get("steps"),
            cfg=kwargs.get("cfg"),
        )
        return [str(cached)]

    with patch("server.api.images.comfy_image.generate_image", side_effect=fake_generate_image):
        r1 = client.post(
            "/api/images/generate-portrait",
            headers={"X-User-Code": user_code},
            json={"name": "Siegmeyer", "race": "human", "classId": "knight", "description": "Onion armor"},
        )
        assert r1.status_code == 200, r1.text
        d1 = r1.json()
        assert d1["cached"] is False
        assert d1["url"].startswith("/data/images/")
        assert call_count == 1

        # Second call with identical hero params must hit disk cache without invoking ComfyUI
        r2 = client.post(
            "/api/images/generate-portrait",
            headers={"X-User-Code": user_code},
            json={"name": "Siegmeyer", "race": "human", "classId": "knight", "description": "Onion armor"},
        )
        assert r2.status_code == 200
        d2 = r2.json()
        assert d2["cached"] is True
        assert d2["url"] == d1["url"]
        assert call_count == 1

        # Verify FastAPI serves the image URL at /data/images/...
        r_static = client.get(d1["url"])
        assert r_static.status_code == 200
        assert r_static.content.startswith(b"\x89PNG")


def test_image_portrait_offline_returns_503(client: TestClient):
    user_code, _ = _register_user(client, "OfflineArt", "offline@astora.org")
    with patch("server.api.images.comfy_image.generate_image", side_effect=ConnectionError("ComfyUI offline")):
        r = client.post(
            "/api/images/generate-portrait",
            headers={"X-User-Code": user_code},
            json={"name": "Test", "race": "elf", "classId": "sorcerer"},
        )
        assert r.status_code == 503


# =====================================================================
# 5. AI Completion: Context, Meta Contract & SSE Streaming
# =====================================================================

def test_ai_complete_sse_streaming_and_meta_contract(client: TestClient):
    user_code, _ = _register_user(client, "DungeonDelver", "dm@lordran.org")
    camp = client.post(
        "/api/campaigns",
        headers={"X-User-Code": user_code},
        json={"name": "Undead Burg", "tone": "dark_fantasy", "difficulty": "medium"},
    ).json()

    chunks = [
        {"response": "Туман сгущается ", "done": False},
        {"response": "над каменным мостом.\n", "done": False},
        {"response": "1. Атаковать стража.\n", "done": False},
        {"response": "```json\n", "done": False},
        {"response": '{"hp_delta": -3, "roll_sides": 20, "roll_reason": "Ловкость", "roll_dc": 13, "location": "Мост Нежити", "location_image_prompt": "foggy stone bridge"}\n', "done": False},
        {"response": "```", "done": True},
    ]
    captured_payload = {}

    class FakeStreamResponse:
        status_code = 200

        def raise_for_status(self):
            pass

        async def aiter_lines(self):
            for c in chunks:
                yield json.dumps(c)

    class FakeStreamCtx:
        async def __aenter__(self):
            return FakeStreamResponse()

        async def __aexit__(self, exc_type, exc, tb):
            return False

    class FakeAsyncClient:
        def __init__(self, timeout=None):
            self.timeout = timeout

        async def __aenter__(self):
            return self

        async def __aexit__(self, exc_type, exc, tb):
            return False

        def stream(self, method, url, json=None):
            captured_payload["json"] = json
            return FakeStreamCtx()

    with patch("httpx.AsyncClient", new=FakeAsyncClient), \
         patch("server.api.ai.try_generate_scene_asset", new=AsyncMock(return_value="/data/images/bridge.png")):
        resp = client.post(
            "/api/ai/complete",
            headers={
                "X-User-Code": user_code,
                "Accept": "text/event-stream, application/json",
            },
            json={
                "campaign_id": camp["id"],
                "messages": [{"role": "user", "content": "Осматриваю мост"}],
                "context": {
                    "location": "Башня",
                    "hero": {
                        "name": "Оскар",
                        "race": "Человек",
                        "class": "Рыцарь",
                        "hp": 22,
                        "max_hp": 26,
                        "stats": {"vitality": 14},
                        "equipped": ["Палаш"],
                        "traits": ["Обет рыцаря"],
                        "abilities": ["Удар эфесом"],
                    },
                },
            },
        )

    assert resp.status_code == 200
    assert "text/event-stream" in resp.headers.get("content-type", "")
    assert captured_payload["json"]["stream"] is True
    assert "Оскар" in captured_payload["json"]["prompt"]
    assert "Башня" in captured_payload["json"]["prompt"]

    events = []
    for line in resp.text.splitlines():
        if line.startswith("data: "):
            events.append(json.loads(line[6:]))

    tokens_text = "".join(e.get("token", "") for e in events if "token" in e)
    assert "Туман сгущается" in tokens_text
    assert "```json" not in tokens_text

    done_events = [e for e in events if e.get("done") is True]
    assert len(done_events) == 1
    done_ev = done_events[0]
    assert done_ev["meta"]["hp_delta"] == -3
    assert done_ev["meta"]["roll_sides"] == 20
    assert done_ev["meta"]["roll_dc"] == 13
    assert done_ev["meta"]["location"] == "Мост Нежити"
    assert done_ev["meta"]["location_image"] == "/data/images/bridge.png"
    assert done_ev["image"] == "/data/images/bridge.png"


def test_ai_complete_json_mode_and_hp_change_mapping(client: TestClient):
    user_code, _ = _register_user(client, "JsonDelver", "json@lordran.org")
    camp = client.post(
        "/api/campaigns",
        headers={"X-User-Code": user_code},
        json={"name": "Blighttown", "tone": "dark_fantasy", "difficulty": "hard"},
    ).json()

    class FakeResp:
        status_code = 200

        def raise_for_status(self):
            pass

        def json(self):
            return {
                "response": (
                    "Ядовитый дротик задевает ваше плечо.\n"
                    "```json\n"
                    '{"hp_change": -5, "location": "Чумной город", "inventory_add": ["Противоядие"]}\n'
                    "```"
                )
            }

    class FakeJsonClient:
        def __init__(self, timeout=None):
            pass

        async def __aenter__(self):
            return self

        async def __aexit__(self, exc_type, exc, tb):
            return False

        async def post(self, url, json=None):
            assert json["stream"] is False
            return FakeResp()

    with patch("httpx.AsyncClient", new=FakeJsonClient):
        r = client.post(
            "/api/ai/complete",
            headers={"X-User-Code": user_code, "Accept": "application/json"},
            json={
                "campaign_id": camp["id"],
                "messages": [{"role": "user", "content": "Иду вперёд"}],
            },
        )
    assert r.status_code == 200
    data = r.json()
    assert "Ядовитый дротик" in data["text"]
    assert data["meta"]["hp_delta"] == -5
    assert data["meta"]["location"] == "Чумной город"
    assert data["meta"]["inventory_add"] == ["Противоядие"]


def test_ai_status_endpoint(client: TestClient):
    r = client.get("/api/ai/status")
    assert r.status_code == 200
    data = r.json()
    assert data["status"] == "ready"
    assert "concurrency" in data
    assert "image_cache" in data
