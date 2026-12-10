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
    monkeypatch.setattr(config, "IMAGE_CACHE_INDEX_FILE", cache_dir / "image_cache_index.json")

    test_cache = ImageCacheManager(
        cache_dir=images_dir,
        index_file=cache_dir / "image_cache_index.json",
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

    # /api/rooms/public must only list the public room and must NOT expose user_code or lobby chat messages
    r_list = client.get("/api/rooms/public")
    assert r_list.status_code == 200
    listed = r_list.json()
    assert len(listed) == 1
    pub_summary = listed[0]
    assert pub_summary["room_code"] == room_code
    assert pub_summary["players_count"] == 1
    assert pub_summary["max_players"] == 4
    for forbidden_field in ("host_user_code", "players", "ready_players", "players_info", "messages"):
        assert forbidden_field not in pub_summary

    # Unauthenticated GET /api/rooms/{code} must return 401
    assert client.get(f"/api/rooms/{room_code}").status_code == 401

    # Authenticated non-member GET /api/rooms/{code} must return 403
    assert client.get(f"/api/rooms/{room_code}", headers={"X-User-Code": guest_code}).status_code == 403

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
    r_poll = client.get(f"/api/rooms/{room_code}", headers={"X-User-Code": host_code})
    assert r_poll.status_code == 200
    poll_data = r_poll.json()
    assert len(poll_data["players_info"]) == 2
    assert poll_data["ready_players"] == [guest_code]
    assert len(poll_data["messages"]) == 1
    assert poll_data["messages"][0]["text"] == "Praise the Sun!"

    # Empty chat rejected by Pydantic validation
    r_bad_chat = client.post(
        f"/api/rooms/{room_code}/chat",
        headers={"X-User-Code": host_code},
        json={"text": "   "},
    )
    assert r_bad_chat.status_code == 422

    # Guest leaves room -> removed from ready_players & players, host remains, guest gets 403 again
    r_leave = client.post(
        f"/api/rooms/{room_code}/leave",
        headers={"X-User-Code": guest_code},
    )
    assert r_leave.status_code == 200
    assert client.get(f"/api/rooms/{room_code}", headers={"X-User-Code": guest_code}).status_code == 403
    r_after_leave = client.get(f"/api/rooms/{room_code}", headers={"X-User-Code": host_code}).json()
    assert guest_code not in r_after_leave["players"]
    assert guest_code not in r_after_leave["ready_players"]
    assert host_code in r_after_leave["players"]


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
    assert all("/" not in (c.get("file") or "") and "\\" not in (c.get("file") or "") for c in cps)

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

        # Verify cache index file is NOT exposed via /data/images/
        assert client.get("/data/images/cache_index.json").status_code == 404
        assert client.get("/data/images/image_cache_index.json").status_code == 404


def test_image_portrait_custom_appearance_prioritized_over_default_knight(client: TestClient, isolated_env):
    user_code, _ = _register_user(client, "GoblinMaker", "goblin@astora.org")
    captured = {}

    def fake_generate_image(**kwargs):
        captured["prompt"] = kwargs["prompt"]
        captured["negative_prompt"] = kwargs.get("negative_prompt")
        out_dir = Path(kwargs.get("output_dir") or config.IMAGES_DIR)
        out_dir.mkdir(parents=True, exist_ok=True)
        out_file = out_dir / "fake_goblin.png"
        out_file.write_bytes(b"\x89PNG\r\n\x1a\n\x00\x00\x00\rIHDRgoblin")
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
        r = client.post(
            "/api/images/generate-portrait",
            headers={"X-User-Code": user_code},
            json={
                "name": "Snaggle",
                "race": "human",
                "classId": "knight",
                "appearance": "зелёный гоблин в капюшоне с кинжалом",
                "description": "Любит золото",
            },
        )
        assert r.status_code == 200, r.text
        assert captured["prompt"].startswith("зелёный гоблин в капюшоне с кинжалом")
        assert "solemn knight" not in captured["prompt"]
        assert "human adventurer" not in captured["prompt"]
        assert "dark fantasy RPG character portrait" in captured["prompt"]
        assert "deformed face" in (captured["negative_prompt"] or "")


def test_image_scene_generation_and_validation(client: TestClient, isolated_env):
    user_code, _ = _register_user(client, "SceneArtist", "scene@astora.org")

    def fake_generate_image(**kwargs):
        out_dir = Path(kwargs.get("output_dir") or config.IMAGES_DIR)
        out_dir.mkdir(parents=True, exist_ok=True)
        out_file = out_dir / "fake_scene.png"
        out_file.write_bytes(b"\x89PNG\r\n\x1a\n\x00\x00\x00\rIHDRscene")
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
        r_scene = client.post(
            "/api/images/generate-scene",
            headers={"X-User-Code": user_code},
            json={
                "prompt": "Ruined stone bridge in fog",
                "kind": "location",
                "title": "Stone Bridge",
                "width": 768,
                "height": 512,
            },
        )
        assert r_scene.status_code == 200
        body = r_scene.json()
        assert body["kind"] == "location"
        assert body["title"] == "Stone Bridge"
        assert body["url"].startswith("/data/images/")

    # Invalid dimensions -> 422
    r_too_big = client.post(
        "/api/images/generate-portrait",
        headers={"X-User-Code": user_code},
        json={"name": "Giant", "width": 4096, "height": 512},
    )
    assert r_too_big.status_code == 422

    r_too_small = client.post(
        "/api/images/generate-scene",
        headers={"X-User-Code": user_code},
        json={"prompt": "Tiny", "width": 64, "height": 64},
    )
    assert r_too_small.status_code == 422


def test_register_validation_rejects_short_password_and_bad_email(client: TestClient):
    r_bad_pass = client.post("/api/auth/register", json={
        "username": "WeakUser",
        "email": "weak@astora.org",
        "password": "123",
    })
    assert r_bad_pass.status_code == 422

    r_bad_email = client.post("/api/auth/register", json={
        "username": "BadEmailUser",
        "email": "not-an-email",
        "password": "Password123!",
    })
    assert r_bad_email.status_code == 422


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


def test_ai_complete_auto_generates_location_when_prompt_omitted_and_location_changes(client: TestClient):
    user_code, _ = _register_user(client, "SceneExplorer", "explorer@lordran.org")
    camp = client.post(
        "/api/campaigns",
        headers={"X-User-Code": user_code},
        json={"name": "Fortress", "tone": "dark_fantasy", "difficulty": "medium"},
    ).json()

    class FakeResp:
        status_code = 200

        def raise_for_status(self):
            pass

        def json(self):
            return {
                "response": (
                    "### Часть 1: Сцена\n"
                    "Окно балкона открывается в лунную спальню принцессы.\n"
                    "1. Осмотреть комнату.\n"
                    "```json\n"
                    '{"location": "Комната принцессы"}\n'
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
            return FakeResp()

    mock_gen = AsyncMock(return_value="/data/images/princess_room.png")
    with patch("httpx.AsyncClient", new=FakeJsonClient), \
         patch("server.api.ai.try_generate_scene_asset", new=mock_gen):
        r = client.post(
            "/api/ai/complete",
            headers={"X-User-Code": user_code, "Accept": "application/json"},
            json={
                "campaign_id": camp["id"],
                "messages": [{"role": "user", "content": "Влетаю в окно"}],
                "context": {"location": "Крепость", "has_scene_image": True},
            },
        )
    assert r.status_code == 200, r.text
    data = r.json()
    assert data["meta"]["location"] == "Комната принцессы"
    assert data["meta"]["location_image"] == "/data/images/princess_room.png"
    assert data["image"] == "/data/images/princess_room.png"
    mock_gen.assert_awaited_once()
    gen_prompt = mock_gen.await_args.args[0]
    assert "Комната принцессы" in gen_prompt
    assert "Осмотреть комнату" not in gen_prompt


def test_ai_complete_uses_hero_reference_portrait_when_hero_in_scene(client: TestClient, isolated_env):
    user_code, _ = _register_user(client, "RefHero", "refhero@lordran.org")
    camp = client.post(
        "/api/campaigns",
        headers={"X-User-Code": user_code},
        json={"name": "Ref Castle", "tone": "dark_fantasy", "difficulty": "medium"},
    ).json()

    # Create a real hero portrait file inside isolated IMAGES_DIR
    hero_png = config.IMAGES_DIR / "hero_portrait_test.png"
    hero_png.write_bytes(b"\x89PNG\r\n\x1a\n\x00\x00\x00\rIHDRhero_ref_bytes")

    captured_calls = []

    def fake_generate_image(**kwargs):
        captured_calls.append(kwargs)
        out_dir = Path(kwargs.get("output_dir") or config.IMAGES_DIR)
        out_file = out_dir / "fake_ref_scene.png"
        out_file.write_bytes(b"\x89PNG\r\n\x1a\n\x00\x00\x00\rIHDRref_scene")
        from server.utils import image_cache
        ref_p = kwargs.get("reference_image_path")
        cache_prompt = kwargs["prompt"]
        if ref_p:
            import image as comfy_image
            cache_prompt = f"[ref:{comfy_image._file_sha256(Path(ref_p))[:16]}] {cache_prompt}"
        cached = image_cache.save_to_cache(
            prompt=cache_prompt,
            image_data=out_file,
            negative_prompt=kwargs.get("negative_prompt"),
            seed=kwargs.get("seed"),
            width=kwargs.get("width"),
            height=kwargs.get("height"),
            steps=kwargs.get("steps"),
            cfg=kwargs.get("cfg"),
        )
        return [str(cached)]

    class FakeResp:
        status_code = 200
        def __init__(self, hero_in_scene_val: bool, loc_name: str):
            self._hero = hero_in_scene_val
            self._loc = loc_name
        def raise_for_status(self):
            pass
        def json(self):
            return {
                "response": (
                    "Ты входишь на балкон крепости с посохом в руках.\n"
                    "```json\n"
                    + json.dumps({
                        "location": self._loc,
                        "location_image_prompt": f"character on {self._loc} under moonlight",
                        "hero_in_scene": self._hero,
                    })
                    + "\n```"
                )
            }

    responses = [FakeResp(True, "Балкон"), FakeResp(False, "Пустой зал")]

    class FakeJsonClient:
        def __init__(self, timeout=None):
            pass
        async def __aenter__(self):
            return self
        async def __aexit__(self, exc_type, exc, tb):
            return False
        async def post(self, url, json=None):
            return responses.pop(0)

    with patch("httpx.AsyncClient", new=FakeJsonClient), \
         patch("server.api.images.comfy_image.generate_image", side_effect=fake_generate_image):
        r1 = client.post(
            "/api/ai/complete",
            headers={"X-User-Code": user_code, "Accept": "application/json"},
            json={
                "campaign_id": camp["id"],
                "messages": [{"role": "user", "content": "Выхожу на балкон"}],
                "context": {
                    "location": "Крепость",
                    "has_scene_image": True,
                    "hero": {
                        "name": "Лира",
                        "race": "Эльф",
                        "class": "Чародей",
                        "appearance": "рыжие кудрявые волосы, синий амулет, деревянный посох",
                        "avatar_url": "/data/images/hero_portrait_test.png",
                    },
                },
            },
        )
        r2 = client.post(
            "/api/ai/complete",
            headers={"X-User-Code": user_code, "Accept": "application/json"},
            json={
                "campaign_id": camp["id"],
                "messages": [{"role": "user", "content": "Осматриваю пустой зал"}],
                "context": {
                    "location": "Балкон",
                    "has_scene_image": True,
                    "hero": {
                        "name": "Лира",
                        "avatar_url": "/data/images/hero_portrait_test.png",
                    },
                },
            },
        )

    assert r1.status_code == 200, r1.text
    assert r2.status_code == 200, r2.text
    assert len(captured_calls) == 2
    assert captured_calls[0].get("reference_image_path") == hero_png.resolve()
    assert "reference image" in captured_calls[0]["prompt"]
    assert "рыжие кудрявые волосы" in captured_calls[0]["prompt"]
    assert captured_calls[1].get("reference_image_path") is None


def test_ai_complete_sse_retries_once_on_transient_500(client: TestClient, monkeypatch):
    import httpx
    import server.api.ai as ai_mod

    monkeypatch.setattr(ai_mod, "OLLAMA_TRANSIENT_RETRY_DELAY", 0.0)
    user_code, _ = _register_user(client, "RetryHero", "retry@lordran.org")
    camp = client.post(
        "/api/campaigns",
        headers={"X-User-Code": user_code},
        json={"name": "Retry Keep", "tone": "dark_fantasy", "difficulty": "medium"},
    ).json()

    attempts = 0

    class FakeStreamResponse:
        def __init__(self, should_fail: bool):
            self.status_code = 500 if should_fail else 200

        def raise_for_status(self):
            if self.status_code >= 400:
                req = httpx.Request("POST", "http://ollama.test/api/generate")
                resp = httpx.Response(self.status_code, request=req)
                raise httpx.HTTPStatusError("VRAM reload 500", request=req, response=resp)

        async def aiter_lines(self):
            yield json.dumps({"response": "Дверь открывается.\n", "done": False})
            yield json.dumps({"response": '```json\n{"location": "Зал"}\n```', "done": True})

    class FakeStreamCtx:
        def __init__(self, should_fail: bool):
            self.should_fail = should_fail

        async def __aenter__(self):
            return FakeStreamResponse(self.should_fail)

        async def __aexit__(self, exc_type, exc, tb):
            return False

    class FakeAsyncClient:
        def __init__(self, timeout=None):
            pass

        async def __aenter__(self):
            return self

        async def __aexit__(self, exc_type, exc, tb):
            return False

        def stream(self, method, url, json=None):
            nonlocal attempts
            attempts += 1
            return FakeStreamCtx(should_fail=(attempts == 1))

    with patch("httpx.AsyncClient", new=FakeAsyncClient), \
         patch("server.api.ai.try_generate_scene_asset", new=AsyncMock(return_value="/data/images/hall.png")):
        resp = client.post(
            "/api/ai/complete",
            headers={"X-User-Code": user_code, "Accept": "text/event-stream"},
            json={
                "campaign_id": camp["id"],
                "messages": [{"role": "user", "content": "Вхожу в зал"}],
                "context": {"location": "Порог", "has_scene_image": True},
            },
        )

    assert resp.status_code == 200
    assert attempts == 2
    events = [json.loads(line[6:]) for line in resp.text.splitlines() if line.startswith("data: ")]
    done_events = [e for e in events if e.get("done") is True]
    assert len(done_events) == 1
    assert "Дверь открывается." in done_events[0]["text"]
    assert done_events[0]["meta"]["location_image"] == "/data/images/hall.png"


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


def test_ai_sse_queue_overload_returns_503(client: TestClient, monkeypatch):
    from server.core.limiter import InferenceLimiter

    user_code, _ = _register_user(client, "OverloadUser", "overload@lordran.org")
    camp = client.post(
        "/api/campaigns",
        headers={"X-User-Code": user_code},
        json={"name": "Busy Keep", "tone": "dark_fantasy", "difficulty": "medium"},
    ).json()

    tiny_limiter = InferenceLimiter(max_concurrent_text=0, text_timeout=0.05)
    monkeypatch.setattr("server.api.ai.gpu_limiter", tiny_limiter)

    r = client.post(
        "/api/ai/complete",
        headers={"X-User-Code": user_code, "Accept": "text/event-stream"},
        json={
            "campaign_id": camp["id"],
            "messages": [{"role": "user", "content": "Hello"}],
        },
    )
    assert r.status_code == 503


@pytest.mark.asyncio
async def test_ai_sse_releases_limiter_on_early_abort_and_unstarted_close(isolated_env, monkeypatch):
    import asyncio
    from starlette.requests import Request
    from server.api.ai import get_ai_completion
    from server.core.limiter import InferenceLimiter
    from server.core.models import (
        AICompleteRequest,
        CampaignDetailsResponse,
        CampaignJournal,
        CampaignMeta,
        Message,
        UserSettings,
    )

    limiter = InferenceLimiter(max_concurrent_text=1, text_timeout=0.5)
    aexit_calls = 0
    orig_acquire = limiter.acquire_text_slot

    def spy_acquire_text_slot(timeout=None):
        inner_cm = orig_acquire(timeout=timeout)

        class SpySlotCM:
            async def __aenter__(self):
                return await inner_cm.__aenter__()

            async def __aexit__(self, exc_type, exc, tb):
                nonlocal aexit_calls
                aexit_calls += 1
                return await inner_cm.__aexit__(exc_type, exc, tb)

        return SpySlotCM()

    monkeypatch.setattr(limiter, "acquire_text_slot", spy_acquire_text_slot)
    monkeypatch.setattr("server.api.ai.gpu_limiter", limiter)

    mock_campaign = CampaignDetailsResponse(
        meta=CampaignMeta(name="SSE Leak Test", host_user_code="u1"),
        journal=CampaignJournal(entries=[]),
    )
    mock_settings = UserSettings(language="ru")

    class SlowStreamResponse:
        status_code = 200

        def raise_for_status(self):
            pass

        async def aiter_lines(self):
            yield json.dumps({"response": "First chunk ", "done": False})
            await asyncio.sleep(5)
            yield json.dumps({"response": "Second chunk", "done": True})

    class FastStreamResponse:
        status_code = 200

        def raise_for_status(self):
            pass

        async def aiter_lines(self):
            yield json.dumps({"response": "Done chunk", "done": True})

    class SlowStreamCtx:
        async def __aenter__(self):
            return SlowStreamResponse()

        async def __aexit__(self, exc_type, exc, tb):
            return False

    class FastStreamCtx:
        async def __aenter__(self):
            return FastStreamResponse()

        async def __aexit__(self, exc_type, exc, tb):
            return False

    class SlowClient:
        def __init__(self, timeout=None):
            pass

        async def __aenter__(self):
            return self

        async def __aexit__(self, exc_type, exc, tb):
            return False

        def stream(self, method, url, json=None):
            return SlowStreamCtx()

    class FastClient:
        def __init__(self, timeout=None):
            pass

        async def __aenter__(self):
            return self

        async def __aexit__(self, exc_type, exc, tb):
            return False

        def stream(self, method, url, json=None):
            return FastStreamCtx()

    def _make_sse_request() -> Request:
        scope = {
            "type": "http",
            "method": "POST",
            "path": "/api/ai/complete",
            "headers": [(b"accept", b"text/event-stream")],
        }
        return Request(scope)

    req_model = AICompleteRequest(
        campaign_id="11111111-1111-1111-1111-111111111111",
        messages=[Message(role="user", content="Step forward")],
    )

    with patch("server.api.ai.get_campaign_details", new=AsyncMock(return_value=mock_campaign)), \
         patch("server.api.ai.get_user_settings", new=AsyncMock(return_value=mock_settings)):
        # Case 0: normal full stream + background task
        with patch("httpx.AsyncClient", new=FastClient):
            aexit_calls = 0
            resp0 = await get_ai_completion(req_model, user_code="u1", http_request=_make_sse_request())
            assert limiter.get_stats()["text"]["active"] == 1
            chunks0 = [c async for c in resp0.body_iterator]
            assert any("Done chunk" in c for c in chunks0)
            if resp0.background is not None:
                await resp0.background()
            assert aexit_calls == 1
            assert limiter.get_stats()["text"]["active"] == 0
            assert limiter._get_text_semaphore()._value == limiter.max_concurrent_text

        with patch("httpx.AsyncClient", new=SlowClient):
            # Case 1: unstarted aclose() before first __anext__() + background task
            aexit_calls = 0
            resp1 = await get_ai_completion(req_model, user_code="u1", http_request=_make_sse_request())
            assert limiter.get_stats()["text"]["active"] == 1
            await resp1.body_iterator.aclose()
            if resp1.background is not None:
                await resp1.background()
            assert aexit_calls == 1
            assert limiter.get_stats()["text"]["active"] == 0
            assert limiter._get_text_semaphore()._value == limiter.max_concurrent_text

            # Case 2: mid-stream aclose() after receiving one chunk + background task
            aexit_calls = 0
            resp2 = await get_ai_completion(req_model, user_code="u1", http_request=_make_sse_request())
            assert limiter.get_stats()["text"]["active"] == 1
            first_chunk = await resp2.body_iterator.__anext__()
            assert "First" in first_chunk
            await resp2.body_iterator.aclose()
            if resp2.background is not None:
                await resp2.background()
            assert aexit_calls == 1
            assert limiter.get_stats()["text"]["active"] == 0
            assert limiter._get_text_semaphore()._value == limiter.max_concurrent_text

            # Case 3: task cancellation while waiting for next chunk + background task
            aexit_calls = 0
            resp3 = await get_ai_completion(req_model, user_code="u1", http_request=_make_sse_request())
            assert limiter.get_stats()["text"]["active"] == 1
            await resp3.body_iterator.__anext__()
            task = asyncio.create_task(resp3.body_iterator.__anext__())
            await asyncio.sleep(0.02)
            task.cancel()
            with pytest.raises(asyncio.CancelledError):
                await task
            await resp3.body_iterator.aclose()
            if resp3.background is not None:
                await resp3.background()
            assert aexit_calls == 1
            assert limiter.get_stats()["text"]["active"] == 0
            assert limiter._get_text_semaphore()._value == limiter.max_concurrent_text


def test_remaining_models_validation(client: TestClient):
    user_code, _ = _register_user(client, "Validator", "val@lordran.org")

    # Empty and whitespace-only campaign fields -> 422
    for bad_camp in (
        {"name": "", "tone": "dark_fantasy", "difficulty": "medium"},
        {"name": "   ", "tone": "dark_fantasy", "difficulty": "medium"},
        {"name": "Valid", "tone": "   ", "difficulty": "medium"},
        {"name": "Valid", "tone": "dark_fantasy", "difficulty": "   "},
    ):
        assert client.post(
            "/api/campaigns",
            headers={"X-User-Code": user_code},
            json=bad_camp,
        ).status_code == 422

    # Empty and whitespace-only username update -> 422; avatar_url only -> 200
    assert client.put(
        "/api/users/profile",
        headers={"X-User-Code": user_code},
        json={"username": ""},
    ).status_code == 422
    assert client.put(
        "/api/users/profile",
        headers={"X-User-Code": user_code},
        json={"username": "   "},
    ).status_code == 422
    assert client.put(
        "/api/users/profile",
        headers={"X-User-Code": user_code},
        json={"avatar_url": "https://example.com/avatar.webp"},
    ).status_code == 200

    # Explicit username=None with avatar_url must keep existing username intact and not corrupt profile
    r_null_user = client.put(
        "/api/users/profile",
        headers={"X-User-Code": user_code},
        json={"username": None, "avatar_url": "data:image/png;base64,AAAA"},
    )
    assert r_null_user.status_code == 200
    assert r_null_user.json()["username"] == "Validator"
    assert r_null_user.json()["avatar_url"] == "data:image/png;base64,AAAA"
    r_me = client.get("/api/auth/me", headers={"X-User-Code": user_code})
    assert r_me.status_code == 200
    assert r_me.json()["username"] == "Validator"
    assert r_me.json()["avatar_url"] == "data:image/png;base64,AAAA"

    # Empty/whitespace messages and invalid roles in AI complete -> 422
    assert client.post(
        "/api/ai/complete",
        headers={"X-User-Code": user_code},
        json={"campaign_id": "11111111-1111-1111-1111-111111111111", "messages": []},
    ).status_code == 422
    for bad_msg in (
        {"role": "user", "content": ""},
        {"role": "user", "content": "   "},
        {"role": "   ", "content": "Hello"},
        {"role": "admin", "content": "Hello"},
    ):
        assert client.post(
            "/api/ai/complete",
            headers={"X-User-Code": user_code},
            json={"campaign_id": "11111111-1111-1111-1111-111111111111", "messages": [bad_msg]},
        ).status_code == 422

    # Whitespace-only or overlong room name, and invalid join room_code -> 422; 110-char name -> 200
    assert client.post(
        "/api/rooms",
        headers={"X-User-Code": user_code},
        json={"is_public": True, "name": "   "},
    ).status_code == 422
    assert client.post(
        "/api/rooms",
        headers={"X-User-Code": user_code},
        json={"is_public": True, "name": "A" * 110},
    ).status_code == 200
    assert client.post(
        "/api/rooms",
        headers={"X-User-Code": user_code},
        json={"is_public": True, "name": "R" * 121},
    ).status_code == 422
    assert client.post(
        "/api/rooms/join",
        headers={"X-User-Code": user_code},
        json={"room_code": "   "},
    ).status_code == 422
    assert client.post(
        "/api/rooms/join",
        headers={"X-User-Code": user_code},
        json={"room_code": " a "},
    ).status_code == 422

    # Unified 422 validation for whitespace-only CharacterItem.name, CharacterPayload.name, RegisterRequest.username, GenerateSceneImageRequest.prompt
    assert client.post(
        "/api/characters",
        headers={"X-User-Code": user_code},
        json={"name": "ItemTest", "inventory": [{"name": "   ", "equipped": True}]},
    ).status_code == 422
    assert client.post(
        "/api/characters",
        headers={"X-User-Code": user_code},
        json={"name": "   "},
    ).status_code == 422
    assert client.post(
        "/api/auth/register",
        json={"username": "   ", "email": "ws@lordran.org", "password": "Password123!"},
    ).status_code == 422
    assert client.post(
        "/api/images/generate-scene",
        headers={"X-User-Code": user_code},
        json={"prompt": "   "},
    ).status_code == 422


@pytest.mark.asyncio
async def test_concurrent_registration_prevents_toctou_race(isolated_env):
    import asyncio

    transport = httpx.ASGITransport(app=app)
    async with httpx.AsyncClient(transport=transport, base_url="http://test") as async_client:
        # 5 concurrent registrations with identical email
        email_tasks = [
            async_client.post(
                "/api/auth/register",
                json={"username": f"RaceUser{i}", "email": "race@lordran.org", "password": "Password123!"},
            )
            for i in range(5)
        ]
        email_resps = await asyncio.gather(*email_tasks)
        email_codes = sorted(r.status_code for r in email_resps)
        assert email_codes == [200, 409, 409, 409, 409]

        # 5 concurrent registrations with identical username (different emails)
        user_tasks = [
            async_client.post(
                "/api/auth/register",
                json={"username": "SameKnight", "email": f"knight{i}@lordran.org", "password": "Password123!"},
            )
            for i in range(5)
        ]
        user_resps = await asyncio.gather(*user_tasks)
        user_codes = sorted(r.status_code for r in user_resps)
        assert user_codes == [200, 409, 409, 409, 409]


@pytest.mark.asyncio
async def test_concurrent_username_rename_prevents_toctou_race(isolated_env):
    import asyncio

    transport = httpx.ASGITransport(app=app)
    async with httpx.AsyncClient(transport=transport, base_url="http://test") as async_client:
        r_a = await async_client.post(
            "/api/auth/register",
            json={"username": "RenameA", "email": "rename_a@lordran.org", "password": "Password123!"},
        )
        r_b = await async_client.post(
            "/api/auth/register",
            json={"username": "RenameB", "email": "rename_b@lordran.org", "password": "Password123!"},
        )
        assert r_a.status_code == 200 and r_b.status_code == 200
        code_a = r_a.json()["user_code"]
        code_b = r_b.json()["user_code"]

        resps = await asyncio.gather(
            async_client.put(
                "/api/users/profile",
                headers={"X-User-Code": code_a},
                json={"username": "ContestedHero"},
            ),
            async_client.put(
                "/api/users/profile",
                headers={"X-User-Code": code_b},
                json={"username": "contestedhero"},
            ),
        )
        assert sorted(r.status_code for r in resps) == [200, 409]


def test_ai_status_endpoint(client: TestClient):
    r = client.get("/api/ai/status")
    assert r.status_code == 200
    data = r.json()
    assert data["status"] == "ready"
    assert "concurrency" in data
    assert "image_cache" in data


def test_logger_writes_to_rotating_file(isolated_env):
    import logging
    from server.utils import logger as logger_mod

    # Reset configuration so isolated_env DATA_DIR/logs is used
    base = logging.getLogger("neuro_dnd")
    for h in list(base.handlers):
        h.close()
        base.removeHandler(h)
    logger_mod._configured = False

    log = logger_mod.get_logger("test_audit")
    log.info("Structured logger test entry")
    for h in base.handlers:
        h.flush()

    log_file = isolated_env / "data" / "logs" / "server.log"
    assert log_file.exists()
    assert "Structured logger test entry" in log_file.read_text(encoding="utf-8")

    for h in list(base.handlers):
        h.close()
        base.removeHandler(h)
    logger_mod._configured = False


def test_patch_campaign_metadata_and_permissions(client: TestClient):
    owner_code, _ = _register_user(client, "CampOwner", "campowner@lordran.org")
    other_code, _ = _register_user(client, "CampStranger", "stranger@lordran.org")

    camp = client.post(
        "/api/campaigns",
        headers={"X-User-Code": owner_code},
        json={"name": "Undead Parish", "tone": "dark_fantasy", "difficulty": "medium"},
    ).json()
    camp_id = camp["id"]

    # Valid PATCH updates tone, difficulty, and name
    r_ok = client.patch(
        f"/api/campaigns/{camp_id}",
        headers={"X-User-Code": owner_code},
        json={"name": "Anor Londo", "tone": "epic_fantasy", "difficulty": "hard"},
    )
    assert r_ok.status_code == 200, r_ok.text
    updated = r_ok.json()
    assert updated["name"] == "Anor Londo"
    assert updated["tone"] == "epic_fantasy"
    assert updated["difficulty"] == "hard"

    # Persisted on disk
    r_get = client.get(f"/api/campaigns/{camp_id}", headers={"X-User-Code": owner_code})
    assert r_get.status_code == 200
    assert r_get.json()["meta"]["tone"] == "epic_fantasy"
    assert r_get.json()["meta"]["difficulty"] == "hard"

    # Empty / whitespace values -> 422
    for bad_payload in ({"name": "   "}, {"tone": ""}, {"difficulty": "   "}):
        r_bad = client.patch(
            f"/api/campaigns/{camp_id}",
            headers={"X-User-Code": owner_code},
            json=bad_payload,
        )
        assert r_bad.status_code == 422

    # Another user cannot patch owner's campaign
    r_other = client.patch(
        f"/api/campaigns/{camp_id}",
        headers={"X-User-Code": other_code},
        json={"difficulty": "easy"},
    )
    assert r_other.status_code in (403, 404)


def test_dice_roll_custom_range_and_bounds(client: TestClient):
    user_code, _ = _register_user(client, "DiceRoller", "dice@lordran.org")
    hdr = {"X-User-Code": user_code}

    for sides in (2, 3, 20, 100):
        r = client.post("/api/dice/roll", headers=hdr, json={"sides": sides})
        assert r.status_code == 200, r.text
        data = r.json()
        assert data["sides"] == sides
        assert 1 <= data["result"] <= sides

    for invalid_sides in (1, 0, -5, 101):
        r_bad = client.post("/api/dice/roll", headers=hdr, json={"sides": invalid_sides})
        assert r_bad.status_code == 400


def test_room_campaign_id_and_cleanup_on_host_leave(client: TestClient):
    host_code, _ = _register_user(client, "LobbyHost", "lhost@lordran.org")
    guest_code, _ = _register_user(client, "LobbyGuest", "lguest@lordran.org")

    camp = client.post(
        "/api/campaigns",
        headers={"X-User-Code": host_code},
        json={"name": "Painted World", "tone": "dark_fantasy", "difficulty": "medium"},
    ).json()

    r_create = client.post(
        "/api/rooms",
        headers={"X-User-Code": host_code},
        json={"is_public": True, "name": "Painted Lobby", "campaign_id": camp["id"]},
    )
    assert r_create.status_code == 200, r_create.text
    room = r_create.json()
    room_code = room["room_code"]
    assert room["campaign_id"] == camp["id"]

    # Guest joins
    r_join = client.post(
        "/api/rooms/join",
        headers={"X-User-Code": guest_code},
        json={"room_code": room_code},
    )
    assert r_join.status_code == 200
    assert r_join.json()["room"]["campaign_id"] == camp["id"]

    # Host leaves -> room is closed and removed from /api/rooms/public and /{room_code}
    r_leave = client.post(f"/api/rooms/{room_code}/leave", headers={"X-User-Code": host_code})
    assert r_leave.status_code == 200
    assert r_leave.json()["closed"] is True
    assert client.get("/api/rooms/public").json() == []
    assert client.get(f"/api/rooms/{room_code}", headers={"X-User-Code": host_code}).status_code == 404


def test_overload_message_contains_http_503():
    from server.core.limiter import OVERLOAD_MESSAGE
    assert "503" in OVERLOAD_MESSAGE


@pytest.mark.asyncio
async def test_generate_cached_image_asset_hashes_reference_via_to_thread(isolated_env, monkeypatch):
    import asyncio
    import threading
    from server.api import images as images_api

    ref_file = config.IMAGES_DIR / "hero_ref_async.png"
    ref_file.write_bytes(b"\x89PNG\r\n\x1a\n\x00\x00\x00\rIHDRasync_ref")

    thread_calls = []
    hash_threads = []
    real_to_thread = asyncio.to_thread
    real_sha256 = images_api.comfy_image._file_sha256

    async def spy_to_thread(func, /, *args, **kwargs):
        thread_calls.append(getattr(func, "__name__", str(func)))
        return await real_to_thread(func, *args, **kwargs)

    def spy_sha256(path):
        hash_threads.append(threading.current_thread() is threading.main_thread())
        return real_sha256(path)

    def fake_generate_image(**kwargs):
        out_file = config.IMAGES_DIR / "out_async_ref.png"
        out_file.write_bytes(b"\x89PNG\r\n\x1a\n\x00\x00\x00\rIHDRgenerated")
        return [str(out_file)]

    monkeypatch.setattr(images_api.asyncio, "to_thread", spy_to_thread)
    monkeypatch.setattr(images_api.comfy_image, "_file_sha256", spy_sha256)
    monkeypatch.setattr(images_api.comfy_image, "generate_image", fake_generate_image)

    url, cached = await images_api.generate_cached_image_asset(
        prompt="Moonlit keep",
        reference_image_path=ref_file,
    )
    assert cached is False
    assert url.startswith("/data/images/")
    assert "_read_ref_hash" in thread_calls
    assert "is_file" in thread_calls
    assert "fake_generate_image" in thread_calls
    assert hash_threads == [False]


def test_detect_hero_in_scene_avoids_false_positives():
    from server.api.ai import _detect_hero_in_scene, _HERO_IN_SCENE_HINTS

    for bad_token in ("вход", "метл", "лети", "вор", "тво", "маг"):
        assert bad_token not in _HERO_IN_SCENE_HINTS

    hero = {"name": "Лира", "appearance": "рыжие волосы"}
    # Empty cave entrance / dragon flying / palace courtyard must NOT trigger hero reference
    assert _detect_hero_in_scene({}, "Вход в пещеру зарос мхом", "Впереди тёмный провал.", hero) is False
    assert _detect_hero_in_scene({}, "Дракон летит над замком", "Во дворе царит тишина, древнее существо спит.", hero) is False
    # Direct hero mention or second-person pronouns MUST trigger hero reference
    assert _detect_hero_in_scene({}, "Ты стоишь у алтаря", "Факел освещает стены.", hero) is True
    assert _detect_hero_in_scene({}, "Лира осматривает зал", "На столе лежит книга.", hero) is True
    # Explicit boolean flag always wins
    assert _detect_hero_in_scene({"hero_in_scene": False}, "Ты входишь в зал", "Лира держит факел.", hero) is False


def test_system_prompt_documents_item_and_ability_image_prompts():
    prompt_text = (Path(__file__).resolve().parent.parent / "server" / "game_logic" / "prompts" / "system_prompt.txt").read_text(encoding="utf-8")
    assert "item_image_prompt" in prompt_text
    assert "ability_image_prompt" in prompt_text
