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
    """Isolates all file storage paths (rooms, sqlite db, images, cache) to a temp directory."""
    data_dir = tmp_path / "data"
    images_dir = data_dir / "images"
    cache_dir = data_dir / "cache"
    data_dir.mkdir(parents=True, exist_ok=True)
    images_dir.mkdir(parents=True, exist_ok=True)
    cache_dir.mkdir(parents=True, exist_ok=True)

    monkeypatch.setattr(config, "DATA_DIR", data_dir)
    monkeypatch.setattr(config, "ROOMS_FILE", data_dir / "rooms.json")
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
    from server.core.security import derive_public_player_id
    host_pid = derive_public_player_id(host_code)
    guest_pid = derive_public_player_id(guest_code)

    r_ready = client.post(
        f"/api/rooms/{room_code}/ready",
        headers={"X-User-Code": guest_code},
        json={"ready": True, "hero_name": "Logan", "hero_class": "Чародей"},
    )
    assert r_ready.status_code == 200
    room_after_ready = r_ready.json()
    assert guest_pid in room_after_ready["ready_players"]
    players_by_pid = {p["player_id"]: p for p in room_after_ready["players_info"]}
    assert players_by_pid[host_pid]["hero_name"] == "Oscar"
    assert players_by_pid[host_pid]["ready"] is False
    assert players_by_pid[host_pid]["is_host"] is True
    assert players_by_pid[guest_pid]["hero_name"] == "Logan"
    assert players_by_pid[guest_pid]["ready"] is True
    assert players_by_pid[guest_pid]["is_me"] is True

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
    assert poll_data["ready_players"] == [guest_pid]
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
    assert guest_pid not in r_after_leave["players"]
    assert guest_pid not in r_after_leave["ready_players"]
    assert host_pid in r_after_leave["players"]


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
    assert "options" in captured_payload["json"]
    msgs = captured_payload["json"]["messages"]
    assert msgs[0]["role"] == "system"
    assert "Оскар" in msgs[0]["content"]
    assert "Башня" in msgs[0]["content"]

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
            from server.utils import image as comfy_image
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


def test_ai_complete_chat_context_memory_and_role_recovery(client: TestClient):
    user_code, _ = _register_user(client, "RoleMaster", "rolemaster@lordran.org")
    camp = client.post(
        "/api/campaigns",
        headers={"X-User-Code": user_code},
        json={"name": "Ashen Keep", "tone": "humorous", "difficulty": "medium"},
    ).json()

    captured_calls = []

    class FakeResp:
        def __init__(self, text_val: str):
            self.status_code = 200
            self._text = text_val

        def raise_for_status(self):
            pass

        def json(self):
            return {"message": {"role": "assistant", "content": self._text}}

    responses = [
        FakeResp("Я не могу продолжить сценарий в такой форме, мы сохраняем уважение и дружелюбие."),
        FakeResp(
            "Стражник плюёт на сапоги и выхватывает алебарду!\n"
            "1. Увернуться.\n"
            "```json\n"
            '{"location": "Ворота", "roll_sides": 20, "roll_reason": "Уклонение", "roll_dc": 13, "enemy_name": "Стражник"}\n'
            "```"
        ),
    ]

    class FakeChatClient:
        def __init__(self, timeout=None):
            pass

        async def __aenter__(self):
            return self

        async def __aexit__(self, exc_type, exc, tb):
            return False

        async def post(self, url, json=None):
            captured_calls.append({"url": url, "json": json})
            return responses.pop(0)

    with patch("httpx.AsyncClient", new=FakeChatClient), \
         patch("server.api.ai.try_generate_scene_asset", new=AsyncMock(return_value=None)):
        r = client.post(
            "/api/ai/complete",
            headers={"X-User-Code": user_code, "Accept": "application/json"},
            json={
                "campaign_id": camp["id"],
                "messages": [{"role": "user", "content": "Я матерюсь на стражника и пинаю его"}],
                "context": {
                    "location": "У ворот",
                    "has_scene_image": True,
                    "plot": "Герой пробирается в замок за короной.",
                    "visited_locations": ["Тракт", "У ворот"],
                    "journal_summary": ["Подкупил паромщика"],
                    "party": ["Снаггл (Вор)", "Григорий (Воин)"],
                    "hero": {
                        "name": "Снаггл",
                        "race": "Гоблин",
                        "class": "Вор",
                        "backpack": ["Фляга с Эстусом", "Отмычка"],
                        "description": "Бывший карманник из трущоб",
                    },
                },
            },
        )

    assert r.status_code == 200, r.text
    data = r.json()
    assert len(captured_calls) == 2
    sys_msg = captured_calls[0]["json"]["messages"][0]["content"]
    assert "Герой пробирается в замок за короной." in sys_msg
    assert "Фляга с Эстусом" in sys_msg
    assert "Бывший карманник из трущоб" in sys_msg
    assert "Подкупил паромщика" in sys_msg
    assert "Григорий (Воин)" in sys_msg
    assert "Example 1" in sys_msg  # examples.md loaded
    assert captured_calls[1]["json"]["messages"][-1]["role"] == "system"
    assert "Stay 100% in character" in captured_calls[1]["json"]["messages"][-1]["content"]
    assert "Стражник плюёт на сапоги" in data["text"]
    assert data["meta"]["enemy_name"] == "Стражник"


def test_ai_complete_sse_recovers_before_streaming_refusal(client: TestClient):
    user_code, _ = _register_user(client, "StreamRecover", "streamrecover@lordran.org")
    camp = client.post(
        "/api/campaigns",
        headers={"X-User-Code": user_code},
        json={"name": "Tavern Brawl", "tone": "dark_fantasy", "difficulty": "medium"},
    ).json()

    stream_attempts = 0

    class FakeStreamResponse:
        status_code = 200

        def __init__(self, chunks):
            self._chunks = chunks

        def raise_for_status(self):
            pass

        async def aiter_lines(self):
            for c in self._chunks:
                yield json.dumps(c)

    class FakeStreamCtx:
        def __init__(self, chunks):
            self._chunks = chunks

        async def __aenter__(self):
            return FakeStreamResponse(self._chunks)

        async def __aexit__(self, exc_type, exc, tb):
            return False

    class FakeStreamClient:
        def __init__(self, timeout=None):
            pass

        async def __aenter__(self):
            return self

        async def __aexit__(self, exc_type, exc, tb):
            return False

        def stream(self, method, url, json=None):
            nonlocal stream_attempts
            stream_attempts += 1
            if stream_attempts == 1:
                return FakeStreamCtx([
                    {"message": {"content": "Извините, но ваш герой не может действовать таким образом."}, "done": True},
                ])
            return FakeStreamCtx([
                {"message": {"content": "Трактирщик бросает тяжёлую кружку и зовёт стражу! "}, "done": False},
                {"message": {"content": "В зале начинается потасовка.\n1. Отпрыгнуть.\n"}, "done": False},
                {"message": {"content": '```json\n{"location": "Таверна", "roll_sides": 20}\n```'}, "done": True},
            ])

    with patch("httpx.AsyncClient", new=FakeStreamClient), \
         patch("server.api.ai.try_generate_scene_asset", new=AsyncMock(return_value=None)):
        resp = client.post(
            "/api/ai/complete",
            headers={"X-User-Code": user_code, "Accept": "text/event-stream"},
            json={
                "campaign_id": camp["id"],
                "messages": [{"role": "user", "content": "Пинаю стол в таверне"}],
                "context": {"location": "Таверна", "has_scene_image": True},
            },
        )

    assert resp.status_code == 200
    assert stream_attempts == 2
    events = [json.loads(line[6:]) for line in resp.text.splitlines() if line.startswith("data: ")]
    tokens = "".join(e.get("token", "") for e in events if "token" in e)
    assert "Извините" not in tokens
    assert "Трактирщик бросает" in tokens
    done_ev = [e for e in events if e.get("done") is True][0]
    assert done_ev["meta"]["roll_sides"] == 20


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


# =====================================================================
# 8. Security, Co-op Sync, WebSocket Deadline, SSE Slot & Data Safety
# =====================================================================


def test_rooms_never_leak_secret_user_codes(client: TestClient):
    from server.core.security import derive_public_player_id

    host_code, _ = _register_user(client, "SecretHost", "shost@lordran.org")
    guest_code, _ = _register_user(client, "SecretGuest", "sguest@lordran.org")

    responses = []
    r_create = client.post(
        "/api/rooms",
        headers={"X-User-Code": host_code},
        json={"is_public": True, "name": "Sanctuary", "hero_name": "Solaire", "hp": 26, "max_hp": 30},
    )
    assert r_create.status_code == 200
    responses.append(r_create.json())
    room_code = r_create.json()["room_code"]

    r_join = client.post(
        "/api/rooms/join",
        headers={"X-User-Code": guest_code},
        json={"room_code": room_code, "hero_name": "Siegmeyer", "hp": 22, "max_hp": 28},
    )
    assert r_join.status_code == 200
    responses.append(r_join.json())

    r_poll = client.get(f"/api/rooms/{room_code}", headers={"X-User-Code": guest_code})
    assert r_poll.status_code == 200
    poll_json = r_poll.json()
    responses.append(poll_json)

    assert poll_json["is_host"] is False
    assert poll_json["my_player_id"] == derive_public_player_id(guest_code)
    assert poll_json["host_player_id"] == derive_public_player_id(host_code)

    r_ready = client.post(f"/api/rooms/{room_code}/ready", headers={"X-User-Code": guest_code}, json={"ready": True})
    assert r_ready.status_code == 200
    responses.append(r_ready.json())

    r_chat = client.post(f"/api/rooms/{room_code}/chat", headers={"X-User-Code": host_code}, json={"text": "Hi", "channel": "lobby"})
    assert r_chat.status_code == 200
    responses.append(r_chat.json())

    r_start = client.post(f"/api/rooms/{room_code}/start", headers={"X-User-Code": host_code}, json={"hp": 25, "max_hp": 30})
    assert r_start.status_code == 200
    responses.append(r_start.json())

    r_state = client.post(f"/api/rooms/{room_code}/state", headers={"X-User-Code": guest_code}, json={"hp": 19, "max_hp": 28})
    assert r_state.status_code == 200
    responses.append(r_state.json())

    for payload in responses:
        dumped = json.dumps(payload, ensure_ascii=False)
        assert host_code not in dumped
        assert guest_code not in dumped
        assert '"host_user_code"' not in dumped
        assert '"user_code"' not in dumped


def test_coop_campaign_shared_access_and_room_sync(client: TestClient):
    host_code, _ = _register_user(client, "CoopHost", "coophost@lordran.org")
    guest_code, _ = _register_user(client, "CoopGuest", "coopguest@lordran.org")
    stranger_code, _ = _register_user(client, "Stranger", "stranger2@lordran.org")

    camp = client.post(
        "/api/campaigns",
        headers={"X-User-Code": host_code},
        json={"name": "Coop Keep", "tone": "dark_fantasy", "difficulty": "medium"},
    ).json()
    camp_id = camp["id"]

    room_resp = client.post(
        "/api/rooms",
        headers={"X-User-Code": host_code},
        json={"is_public": True, "name": "Coop Lobby", "campaign_id": camp_id, "hero_name": "Artorias", "hp": 30, "max_hp": 30},
    ).json()
    room_code = room_resp["room_code"]

    # Stranger cannot read/write host campaign
    assert client.get(f"/api/campaigns/{camp_id}", headers={"X-User-Code": stranger_code}).status_code == 403
    assert client.post(
        f"/api/campaigns/{camp_id}/journal",
        headers={"X-User-Code": stranger_code},
        json={"message": {"role": "user", "content": "Hacking in"}},
    ).status_code == 403

    # Guest joins the room -> gains co-op access to campaign details, journal, AI complete, and checkpoints
    r_join = client.post(
        "/api/rooms/join",
        headers={"X-User-Code": guest_code},
        json={"room_code": room_code, "hero_name": "Ciaran", "hp": 18, "max_hp": 22},
    )
    assert r_join.status_code == 200
    assert r_join.json()["room"]["campaign_id"] == camp_id

    r_camp_guest = client.get(f"/api/campaigns/{camp_id}", headers={"X-User-Code": guest_code})
    assert r_camp_guest.status_code == 200, r_camp_guest.text
    assert r_camp_guest.json()["meta"]["name"] == "Coop Keep"
    assert host_code not in json.dumps(r_camp_guest.json())

    # Guest cannot start room or PATCH/DELETE host campaign
    assert client.post(f"/api/rooms/{room_code}/start", headers={"X-User-Code": guest_code}).status_code == 403
    assert client.patch(f"/api/campaigns/{camp_id}", headers={"X-User-Code": guest_code}, json={"tone": "humorous"}).status_code == 403
    assert client.delete(f"/api/campaigns/{camp_id}", headers={"X-User-Code": guest_code}).status_code == 403

    # Host starts the room
    r_start = client.post(f"/api/rooms/{room_code}/start", headers={"X-User-Code": host_code})
    assert r_start.status_code == 200
    assert r_start.json()["started"] is True

    # Guest appends a journal turn and syncs HP + game party chat
    r_j = client.post(
        f"/api/campaigns/{camp_id}/journal",
        headers={"X-User-Code": guest_code},
        json={"message": {"role": "user", "content": "Ciaran opens the crypt gate."}},
    )
    assert r_j.status_code == 200

    class FakeResp:
        status_code = 200
        def raise_for_status(self): pass
        def json(self):
            return {"response": 'Ворота скрипят.\n```json\n{"location": "Крипта"}\n```'}

    class FakeJsonClient:
        def __init__(self, timeout=None): pass
        async def __aenter__(self): return self
        async def __aexit__(self, *a): return False
        async def post(self, url, json=None): return FakeResp()

    with patch("httpx.AsyncClient", new=FakeJsonClient):
        r_ai = client.post(
            "/api/ai/complete",
            headers={"X-User-Code": guest_code, "Accept": "application/json"},
            json={"campaign_id": camp_id, "messages": [{"role": "user", "content": "Открываю ворота"}]},
        )
    assert r_ai.status_code == 200
    assert r_ai.json()["meta"]["location"] == "Крипта"

    r_sync = client.post(
        f"/api/rooms/{room_code}/state",
        headers={"X-User-Code": guest_code},
        json={"hp": 14, "max_hp": 22, "scene_caption": "Крипта", "location_name": "Крипта"},
    )
    assert r_sync.status_code == 200

    r_gchat = client.post(
        f"/api/rooms/{room_code}/chat",
        headers={"X-User-Code": guest_code},
        json={"text": "Прикрываю тыл!", "sender": "Ciaran", "channel": "game"},
    )
    assert r_gchat.status_code == 200

    # Host polls and sees bumped campaign_rev, guest HP, scene_state, and game party chat
    r_host_poll = client.get(f"/api/rooms/{room_code}", headers={"X-User-Code": host_code})
    assert r_host_poll.status_code == 200
    hdata = r_host_poll.json()
    assert hdata["campaign_rev"] >= 1
    assert hdata["scene_state"]["location_name"] == "Крипта"
    assert len(hdata["game_messages"]) == 1
    assert hdata["game_messages"][0]["text"] == "Прикрываю тыл!"
    guest_card = next(p for p in hdata["players_info"] if p["hero_name"] == "Ciaran")
    assert guest_card["hp"] == 14
    assert guest_card["max_hp"] == 22


def test_image_ws_deadline_and_no_socket_monkeypatch(isolated_env, monkeypatch):
    import io
    import socket
    import time
    from server.utils import image as comfy_image

    assert socket.getaddrinfo.__module__ != comfy_image.__name__

    class FakeHTTPResp:
        def __init__(self, body: bytes):
            self._buf = io.BytesIO(body)
        def read(self):
            return self._buf.getvalue()

    class SpamWS:
        def __init__(self, **kwargs):
            self.closed = False
            self.timeouts = []
        def connect(self, url, **kwargs):
            pass
        def settimeout(self, t):
            self.timeouts.append(t)
        def recv(self):
            time.sleep(0.04)
            return json.dumps({"type": "progress", "data": {"value": 1, "max": 8}})
        def close(self):
            self.closed = True

    ws_instances = []
    def fake_ws_ctor(**kwargs):
        inst = SpamWS(**kwargs)
        ws_instances.append(inst)
        return inst

    monkeypatch.setattr(comfy_image.urllib.request, "urlopen", lambda req, **kw: FakeHTTPResp(b'{"prompt_id": "pid-1"}'))
    monkeypatch.setattr(comfy_image.websocket, "WebSocket", fake_ws_ctor)

    started = time.monotonic()
    with pytest.raises(TimeoutError):
        comfy_image.generate_image(
            prompt="Clockwork chapel",
            output_dir=config.IMAGES_DIR,
            timeout=0.15,
            check_cache=False,
        )
    elapsed = time.monotonic() - started
    assert elapsed < 1.0
    assert len(ws_instances) == 1 and ws_instances[0].closed is True


def test_image_generate_saves_only_cache_file_without_prefix_duplicate(isolated_env, monkeypatch):
    import io
    from server.utils import image as comfy_image

    png_bytes = b"\x89PNG\r\n\x1a\n\x00\x00\x00\rIHDRclean_cache_only"

    class FakeHTTPResp:
        def __init__(self, body: bytes):
            self._buf = io.BytesIO(body)
        def read(self):
            return self._buf.getvalue()

    def fake_urlopen(req, **kw):
        url = getattr(req, "full_url", str(req))
        if "/view?" in url:
            return FakeHTTPResp(png_bytes)
        return FakeHTTPResp(b'{"prompt_id": "pid-cache"}')

    class DoneWS:
        def __init__(self, **kwargs): pass
        def connect(self, url, **kwargs): pass
        def settimeout(self, t): pass
        def recv(self):
            return json.dumps({"type": "executing", "data": {"node": None, "prompt_id": "pid-cache"}})
        def close(self): pass

    class FakeHistResp:
        def json(self):
            return {"pid-cache": {"outputs": {"9": {"images": [{"filename": "ComfyUI_00001_.png", "subfolder": "", "type": "output"}]}}}}

    monkeypatch.setattr(comfy_image.urllib.request, "urlopen", fake_urlopen)
    monkeypatch.setattr(comfy_image.websocket, "WebSocket", DoneWS)
    monkeypatch.setattr(comfy_image.requests, "get", lambda *a, **kw: FakeHistResp())

    paths = comfy_image.generate_image(
        prompt="Moonlit bridge",
        output_dir=config.IMAGES_DIR,
        filename_prefix="dm_location",
        seed=42,
        timeout=2.0,
        check_cache=False,
    )
    assert len(paths) == 1
    saved_file = Path(paths[0])
    assert saved_file.exists()
    assert saved_file.read_bytes() == png_bytes
    # No orphaned dm_location_ComfyUI_00001_.png left outside LRU cache
    all_pngs = list(config.IMAGES_DIR.glob("*.png"))
    assert all_pngs == [saved_file]
    assert not any(p.name.startswith("dm_location_") for p in all_pngs)


@pytest.mark.asyncio
async def test_ai_sse_releases_text_slot_before_image_generation(isolated_env, monkeypatch):
    from starlette.requests import Request
    from server.api.ai import get_ai_completion
    from server.core.limiter import InferenceLimiter
    from server.core.models import (
        AICompleteRequest, CampaignDetailsResponse, CampaignJournal, CampaignMeta, Message, UserSettings,
    )

    limiter = InferenceLimiter(max_concurrent_text=1, text_timeout=0.5)
    monkeypatch.setattr("server.api.ai.gpu_limiter", limiter)

    slot_state_during_images = []

    async def fake_enrich(parsed, context=None):
        slot_state_during_images.append(limiter.get_stats()["text"]["active"])
        return parsed

    monkeypatch.setattr("server.api.ai.enrich_meta_with_images", fake_enrich)

    mock_campaign = CampaignDetailsResponse(
        meta=CampaignMeta(name="Slot Release Test", host_user_code="u1"),
        journal=CampaignJournal(entries=[]),
    )
    mock_settings = UserSettings(language="ru")

    class FastStreamResponse:
        status_code = 200
        def raise_for_status(self): pass
        async def aiter_lines(self):
            yield json.dumps({"response": "Мост впереди.\n```json\n{\"location\": \"Мост\"}\n```", "done": True})

    class FastStreamCtx:
        async def __aenter__(self): return FastStreamResponse()
        async def __aexit__(self, *a): return False

    class FastClient:
        def __init__(self, timeout=None): pass
        async def __aenter__(self): return self
        async def __aexit__(self, *a): return False
        def stream(self, method, url, json=None): return FastStreamCtx()

    scope = {"type": "http", "method": "POST", "path": "/api/ai/complete", "headers": [(b"accept", b"text/event-stream")]}
    req = AICompleteRequest(campaign_id="11111111-1111-1111-1111-111111111111", messages=[Message(role="user", content="Look")])

    with patch("server.api.ai.get_campaign_details", new=AsyncMock(return_value=mock_campaign)), \
         patch("server.api.ai.get_user_settings", new=AsyncMock(return_value=mock_settings)), \
         patch("httpx.AsyncClient", new=FastClient):
        resp = await get_ai_completion(req, user_code="u1", http_request=Request(scope))
        chunks = [c async for c in resp.body_iterator]
        if resp.background is not None:
            await resp.background()

    assert slot_state_during_images == [0]
    assert limiter.get_stats()["text"]["active"] == 0
    assert any('"done": true' in c for c in chunks)


def test_ai_sse_hides_fenced_json_without_json_tag(client: TestClient):
    from server.api.ai import _find_stream_meta_split

    # Unit-check _find_stream_meta_split on partial fences so no backtick leaks
    assert _find_stream_meta_split("Привет!\n```json\n") == (None, len("Привет!\n"))
    assert _find_stream_meta_split("Привет!\n``") == (None, len("Привет!\n"))
    assert _find_stream_meta_split("Привет!\n`") == (None, len("Привет!\n"))
    assert _find_stream_meta_split("Привет!\n```")[0:2] == (None, len("Привет!\n"))

    user_code, _ = _register_user(client, "FenceTester", "fence@lordran.org")
    camp = client.post(
        "/api/campaigns",
        headers={"X-User-Code": user_code},
        json={"name": "Fence Keep", "tone": "dark_fantasy", "difficulty": "medium"},
    ).json()

    class FenceStreamResponse:
        status_code = 200
        def raise_for_status(self): pass
        async def aiter_lines(self):
            for chunk in ("Ты стоишь у ворот.\n", "``", "`", "json\n", '{"location": "Ворота"}\n', "```"):
                yield json.dumps({"response": chunk, "done": False})
            yield json.dumps({"response": "", "done": True})

    class FenceStreamCtx:
        async def __aenter__(self): return FenceStreamResponse()
        async def __aexit__(self, *a): return False

    class FenceClient:
        def __init__(self, timeout=None): pass
        async def __aenter__(self): return self
        async def __aexit__(self, *a): return False
        def stream(self, method, url, json=None): return FenceStreamCtx()

    with patch("httpx.AsyncClient", new=FenceClient), \
         patch("server.api.ai.try_generate_scene_asset", new=AsyncMock(return_value=None)):
        resp = client.post(
            "/api/ai/complete",
            headers={"X-User-Code": user_code, "Accept": "text/event-stream"},
            json={
                "campaign_id": camp["id"],
                "messages": [{"role": "user", "content": "Осмотреться"}],
                "context": {"location": "Тракт", "has_scene_image": True},
            },
        )

    assert resp.status_code == 200
    events = [json.loads(line[6:]) for line in resp.text.splitlines() if line.startswith("data: ")]
    streamed_text = "".join(e["token"] for e in events if "token" in e)
    assert "`" not in streamed_text
    assert "```" not in streamed_text
    assert '"location"' not in streamed_text
    done_ev = next(e for e in events if e.get("done") is True)
    assert done_ev["text"] == "Ты стоишь у ворот."
    assert done_ev["meta"] == {"location": "Ворота"}

    # Second pass without "json" tag split across chunks ("``", "`\n")
    class NoTagFenceResponse:
        status_code = 200
        def raise_for_status(self): pass
        async def aiter_lines(self):
            for chunk in ("Пещера пуста.\n", "``", "`\n", '{"location": "Пещера"}\n', "```"):
                yield json.dumps({"response": chunk, "done": False})
            yield json.dumps({"response": "", "done": True})

    class NoTagCtx:
        async def __aenter__(self): return NoTagFenceResponse()
        async def __aexit__(self, *a): return False

    class NoTagClient:
        def __init__(self, timeout=None): pass
        async def __aenter__(self): return self
        async def __aexit__(self, *a): return False
        def stream(self, method, url, json=None): return NoTagCtx()

    with patch("httpx.AsyncClient", new=NoTagClient), \
         patch("server.api.ai.try_generate_scene_asset", new=AsyncMock(return_value=None)):
        resp2 = client.post(
            "/api/ai/complete",
            headers={"X-User-Code": user_code, "Accept": "text/event-stream"},
            json={
                "campaign_id": camp["id"],
                "messages": [{"role": "user", "content": "Осмотреться ещё"}],
                "context": {"location": "Тракт", "has_scene_image": True},
            },
        )
    assert resp2.status_code == 200
    events2 = [json.loads(line[6:]) for line in resp2.text.splitlines() if line.startswith("data: ")]
    streamed2 = "".join(e["token"] for e in events2 if "token" in e)
    assert "`" not in streamed2
    done_ev2 = next(e for e in events2 if e.get("done") is True)
    assert done_ev2["text"] == "Пещера пуста."
    assert done_ev2["meta"] == {"location": "Пещера"}


def test_corrupt_characters_json_backed_up_and_not_overwritten(client: TestClient):
    from server.core import storage

    corrupt_file = config.DATA_DIR / "corrupt_sample.json"
    corrupt_file.parent.mkdir(parents=True, exist_ok=True)
    corrupt_file.write_text("{corrupted_json!!!", encoding="utf-8")

    with pytest.raises(storage.CorruptDataError):
        storage.read_json_strict(corrupt_file)
    with pytest.raises(storage.CorruptDataError):
        storage.update_json(corrupt_file, lambda d: d, default_factory=list, raise_on_corrupt=True)

    assert corrupt_file.read_text(encoding="utf-8") == "{corrupted_json!!!"
    backups = list(corrupt_file.parent.glob("corrupt_sample.json.corrupt.*"))
    assert len(backups) >= 1


def test_checkpoint_files_rotated_at_12_on_disk(client: TestClient):
    from server.db import database

    user_code, _ = _register_user(client, "BonfireKeeper", "bonfire@lordran.org")
    camp = client.post(
        "/api/campaigns",
        headers={"X-User-Code": user_code},
        json={"name": "Ash Lake", "tone": "dark_fantasy", "difficulty": "medium"},
    ).json()
    camp_id = camp["id"]

    for i in range(15):
        r_cp = client.post(
            f"/api/campaigns/{camp_id}/checkpoint",
            headers={"X-User-Code": user_code},
            json={"id": f"cp_slot_{i:02d}", "label": f"Slot {i:02d}", "is_auto": False},
        )
        assert r_cp.status_code == 200

    with database.read_connection() as conn:
        rows = conn.execute(
            "SELECT id FROM checkpoints WHERE campaign_id = ?",
            (camp_id,),
        ).fetchall()
    stored_ids = {str(r["id"]) for r in rows}
    assert len(stored_ids) == 12
    assert "cp_slot_14" in stored_ids
    assert "cp_slot_00" not in stored_ids


@pytest.mark.asyncio
async def test_clean_data_initialization_without_preexisting_index_or_rooms(isolated_env):
    from server.core import storage
    from server.db import init_db_async

    if config.ROOMS_FILE.exists():
        config.ROOMS_FILE.unlink()

    await storage.ensure_data_files_async()
    db_path = await init_db_async()
    assert config.ROOMS_FILE.exists()
    assert db_path.exists()
    assert json.loads(config.ROOMS_FILE.read_text(encoding="utf-8")) == []
    assert not (config.DATA_DIR / "index.json").exists()
    assert not (config.DATA_DIR / "users").exists()


def test_create_room_blocks_idor_campaign_access(client: TestClient):
    import uuid

    victim_code, _ = _register_user(client, "Victim", "victim@lordran.org")
    attacker_code, _ = _register_user(client, "Attacker", "attacker@lordran.org")

    victim_camp = client.post(
        "/api/campaigns",
        headers={"X-User-Code": victim_code},
        json={"name": "Victim Vault", "tone": "dark_fantasy", "difficulty": "hard"},
    ).json()
    victim_camp_id = victim_camp["id"]

    # Non-existent campaign_id -> 404
    missing_id = str(uuid.uuid4())
    r_missing = client.post(
        "/api/rooms",
        headers={"X-User-Code": attacker_code},
        json={"is_public": False, "name": "Missing", "campaign_id": missing_id},
    )
    assert r_missing.status_code == 404

    # Foreign campaign_id -> 403 and attacker must NOT get campaign access
    r_idor = client.post(
        "/api/rooms",
        headers={"X-User-Code": attacker_code},
        json={"is_public": True, "name": "StealLobby", "campaign_id": victim_camp_id},
    )
    assert r_idor.status_code == 403
    assert client.get(f"/api/campaigns/{victim_camp_id}", headers={"X-User-Code": attacker_code}).status_code == 403


def test_checkpoint_restore_and_guest_permissions(client: TestClient):
    host_code, _ = _register_user(client, "RestoreHost", "rhost@lordran.org")
    guest_code, _ = _register_user(client, "RestoreGuest", "rguest@lordran.org")

    camp = client.post(
        "/api/campaigns",
        headers={"X-User-Code": host_code},
        json={"name": "Time Keep", "tone": "dark_fantasy", "difficulty": "medium"},
    ).json()
    camp_id = camp["id"]

    room = client.post(
        "/api/rooms",
        headers={"X-User-Code": host_code},
        json={"is_public": True, "name": "Time Room", "campaign_id": camp_id},
    ).json()
    room_code = room["room_code"]
    assert client.post(
        "/api/rooms/join",
        headers={"X-User-Code": guest_code},
        json={"room_code": room_code},
    ).status_code == 200

    # Turn 1 -> Checkpoint
    client.post(
        f"/api/campaigns/{camp_id}/journal",
        headers={"X-User-Code": host_code},
        json={"message": {"role": "assistant", "content": "Entry 1 at bonfire"}},
    )
    r_cp = client.post(
        f"/api/campaigns/{camp_id}/checkpoint",
        headers={"X-User-Code": host_code},
        json={
            "id": "cp_turn1",
            "label": "Bonfire 1",
            "is_auto": False,
            "snapshot": {
                "currentLocationName": "Bonfire Hall",
                "currentSceneCaption": "Bonfire Hall",
                "visitedLocations": [{"name": "Bonfire Hall", "time": "10:00", "visits": 1}],
            },
        },
    )
    assert r_cp.status_code == 200

    # Future turns 2 & 3
    client.post(
        f"/api/campaigns/{camp_id}/journal",
        headers={"X-User-Code": host_code},
        json={"message": {"role": "user", "content": "Entry 2 before death"}},
    )
    client.post(
        f"/api/campaigns/{camp_id}/journal",
        headers={"X-User-Code": host_code},
        json={"message": {"role": "assistant", "content": "Entry 3 fatal trap"}},
    )

    rev_before = client.get(f"/api/rooms/{room_code}", headers={"X-User-Code": host_code}).json()["campaign_rev"]

    # Guest cannot create, restore or delete host checkpoints -> 403
    assert client.post(
        f"/api/campaigns/{camp_id}/checkpoint",
        headers={"X-User-Code": guest_code},
        json={"id": "cp_guest_try", "label": "Guest Save", "is_auto": False},
    ).status_code == 403
    assert client.post(
        f"/api/campaigns/{camp_id}/checkpoints/cp_turn1/restore",
        headers={"X-User-Code": guest_code},
    ).status_code == 403
    assert client.delete(
        f"/api/campaigns/{camp_id}/checkpoints/cp_turn1",
        headers={"X-User-Code": guest_code},
    ).status_code == 403

    # Owner restores cp_turn1 -> server journal reverts to Entry 1 and room rev bumps
    r_restore = client.post(
        f"/api/campaigns/{camp_id}/checkpoints/cp_turn1/restore",
        headers={"X-User-Code": host_code},
    )
    assert r_restore.status_code == 200, r_restore.text
    restored = r_restore.json()
    assert len(restored["journal"]["entries"]) == 1
    assert restored["journal"]["entries"][0]["content"] == "Entry 1 at bonfire"

    room_after = client.get(f"/api/rooms/{room_code}", headers={"X-User-Code": guest_code}).json()
    assert room_after["campaign_rev"] > rev_before
    assert room_after["scene_state"]["location_name"] == "Bonfire Hall"
    assert room_after["scene_state"]["visited_locations"] == [{"name": "Bonfire Hall", "time": "10:00", "visits": 1}]

    # Subsequent turn appends onto reverted journal (old turns do NOT come back)
    client.post(
        f"/api/campaigns/{camp_id}/journal",
        headers={"X-User-Code": host_code},
        json={"message": {"role": "user", "content": "Entry 4 safe route"}},
    )
    details = client.get(f"/api/campaigns/{camp_id}", headers={"X-User-Code": guest_code}).json()
    contents = [e["content"] for e in details["journal"]["entries"]]
    assert contents == ["Entry 1 at bonfire", "Entry 4 safe route"]


@pytest.mark.asyncio
async def test_leave_room_cleans_player_heroes(isolated_env):
    from server.core import storage

    host_code, _ = _register_user(TestClient(app), "CleanHost", "chost@lordran.org")
    guest_code, _ = _register_user(TestClient(app), "CleanGuest", "cguest@lordran.org")

    client = TestClient(app)
    room_code = client.post(
        "/api/rooms",
        headers={"X-User-Code": host_code},
        json={"is_public": True, "name": "Clean Lobby", "hero_name": "Oscar"},
    ).json()["room_code"]

    client.post(
        "/api/rooms/join",
        headers={"X-User-Code": guest_code},
        json={"room_code": room_code, "hero_name": "Logan", "hp": 16, "max_hp": 16},
    )
    raw_before = await storage.room_store.get_room(room_code)
    assert guest_code in raw_before["player_heroes"]

    r_leave = client.post(f"/api/rooms/{room_code}/leave", headers={"X-User-Code": guest_code})
    assert r_leave.status_code == 200
    assert r_leave.json()["closed"] is False

    raw_after = await storage.room_store.get_room(room_code)
    assert guest_code not in raw_after["players"]
    assert guest_code not in raw_after["player_heroes"]
    assert host_code in raw_after["player_heroes"]


def test_parse_ai_response_with_indented_json_and_sse(client: TestClient):
    from server.api.ai import parse_ai_response

    raw_indented = 'Зал перед вами.\n```json\n   \t{"location": "Тронный зал", "hp_delta": -2}\n  ```'
    parsed = parse_ai_response(raw_indented)
    assert parsed.text == "Зал перед вами."
    assert parsed.meta == {"location": "Тронный зал", "hp_delta": -2}

    user_code, _ = _register_user(client, "IndentTester", "indent@lordran.org")
    camp = client.post(
        "/api/campaigns",
        headers={"X-User-Code": user_code},
        json={"name": "Indent Keep", "tone": "dark_fantasy", "difficulty": "medium"},
    ).json()

    class IndentedStreamResponse:
        status_code = 200
        def raise_for_status(self): pass
        async def aiter_lines(self):
            for chunk in ("Зал перед вами.\n", "```json\n", '   {"location": "Тронный зал"}\n', "```"):
                yield json.dumps({"response": chunk, "done": False})
            yield json.dumps({"response": "", "done": True})

    class StreamCtx:
        async def __aenter__(self): return IndentedStreamResponse()
        async def __aexit__(self, *a): return False

    class FakeClient:
        def __init__(self, timeout=None): pass
        async def __aenter__(self): return self
        async def __aexit__(self, *a): return False
        def stream(self, method, url, json=None): return StreamCtx()

    with patch("httpx.AsyncClient", new=FakeClient), \
         patch("server.api.ai.try_generate_scene_asset", new=AsyncMock(return_value=None)):
        resp = client.post(
            "/api/ai/complete",
            headers={"X-User-Code": user_code, "Accept": "text/event-stream"},
            json={
                "campaign_id": camp["id"],
                "messages": [{"role": "user", "content": "Войти в зал"}],
                "context": {"location": "Порог", "has_scene_image": True},
            },
        )

    assert resp.status_code == 200
    events = [json.loads(line[6:]) for line in resp.text.splitlines() if line.startswith("data: ")]
    streamed = "".join(e["token"] for e in events if "token" in e)
    assert "{" not in streamed
    done_ev = next(e for e in events if e.get("done") is True)
    assert done_ev["text"] == "Зал перед вами."
    assert done_ev["meta"] == {"location": "Тронный зал"}


def test_checkpoint_restore_handles_legacy_invalid_journal_and_clears_cp_auto(client: TestClient):
    from server.db import database

    host_code, _ = _register_user(client, "LegacyKeeper", "legacycp@lordran.org")
    camp = client.post(
        "/api/campaigns",
        headers={"X-User-Code": host_code},
        json={"name": "Legacy Ruins", "tone": "dark_fantasy", "difficulty": "medium"},
    ).json()
    camp_id = camp["id"]

    # Create manual checkpoint + stale auto checkpoint
    r_cp = client.post(
        f"/api/campaigns/{camp_id}/checkpoint",
        headers={"X-User-Code": host_code},
        json={"id": "cp_legacy", "label": "Legacy Point", "is_auto": False},
    )
    assert r_cp.status_code == 200
    r_auto = client.post(
        f"/api/campaigns/{camp_id}/checkpoint",
        headers={"X-User-Code": host_code},
        json={"id": "cp_auto", "label": "Auto Future", "is_auto": True},
    )
    assert r_auto.status_code == 200

    # Inject invalid/legacy entries into cp_legacy row in SQLite
    malformed_journal = json.dumps({
        "entries": [
            {"role": "unknown_role", "content": "Drop me"},
            {"role": "user", "content": "   "},
            {"role": "assistant", "content": "Valid recovered step", "timestamp": "not-a-timestamp"},
        ]
    })
    with database.write_transaction() as conn:
        conn.execute(
            "UPDATE checkpoints SET journal_json = ? WHERE campaign_id = ? AND id = ?",
            (malformed_journal, camp_id, "cp_legacy"),
        )

    # Restore must normalize safely (200 OK instead of 500) AND clean up stale cp_auto
    r_restore = client.post(
        f"/api/campaigns/{camp_id}/checkpoints/cp_legacy/restore",
        headers={"X-User-Code": host_code},
    )
    assert r_restore.status_code == 200, r_restore.text
    entries = r_restore.json()["journal"]["entries"]
    assert len(entries) == 1
    assert entries[0]["role"] == "assistant"
    assert entries[0]["content"] == "Valid recovered step"

    with database.read_connection() as conn:
        auto_row = conn.execute(
            "SELECT 1 FROM checkpoints WHERE campaign_id = ? AND id = 'cp_auto'",
            (camp_id,),
        ).fetchone()
    assert auto_row is None
    cp_ids = [c["id"] for c in client.get(f"/api/campaigns/{camp_id}/checkpoints", headers={"X-User-Code": host_code}).json()]
    assert "cp_auto" not in cp_ids


def test_resolve_comfy_target_ignores_empty_fallback_ip(monkeypatch):
    import socket
    from server.utils import image as comfy_image

    monkeypatch.setenv("COMFYUI_FALLBACK_IP", "")
    monkeypatch.setattr(comfy_image.socket, "getaddrinfo", lambda *a, **kw: (_ for _ in ()).throw(socket.gaierror("DNS fail")))

    http_base, ws_base, headers, is_https = comfy_image._resolve_comfy_target("mrskele.tail5c1221.ts.net")
    assert http_base == "https://mrskele.tail5c1221.ts.net"
    assert ws_base == "wss://mrskele.tail5c1221.ts.net"
    assert headers == {}
    assert is_https is True


def test_ai_complete_defer_images_skips_image_gen_and_preserves_meta(client: TestClient):
    user_code, _ = _register_user(client, "DeferHero", "defer@lordran.org")
    camp = client.post(
        "/api/campaigns",
        headers={"X-User-Code": user_code},
        json={"name": "Split Keep", "tone": "dark_fantasy", "difficulty": "medium"},
    ).json()

    class FakeStreamResponse:
        status_code = 200

        def raise_for_status(self):
            pass

        async def aiter_lines(self):
            yield json.dumps({"message": {"content": "Ты открываешь дверь спальни принцессы.\n"}, "done": False})
            yield json.dumps({
                "message": {
                    "content": '```json\n{"location": "Покои принцессы", "location_image_prompt": "moonlit royal bedroom, canopy bed", "hero_in_scene": true}\n```'
                },
                "done": True,
            })

    class FakeStreamCtx:
        async def __aenter__(self):
            return FakeStreamResponse()

        async def __aexit__(self, exc_type, exc, tb):
            return False

    class FakeClient:
        def __init__(self, timeout=None):
            pass

        async def __aenter__(self):
            return self

        async def __aexit__(self, exc_type, exc, tb):
            return False

        def stream(self, method, url, json=None):
            assert json.get("keep_alive") is not None
            return FakeStreamCtx()

    img_mock = AsyncMock(return_value="/data/images/room.png")
    with patch("httpx.AsyncClient", new=FakeClient), \
         patch("server.api.ai.try_generate_scene_asset", new=img_mock):
        resp = client.post(
            "/api/ai/complete",
            headers={"X-User-Code": user_code, "Accept": "text/event-stream"},
            json={
                "campaign_id": camp["id"],
                "messages": [{"role": "user", "content": "Захожу в комнату принцессы"}],
                "context": {"location": "Замок", "has_scene_image": True},
                "defer_images": True,
            },
        )

    assert resp.status_code == 200
    assert img_mock.await_count == 0
    events = [json.loads(line[6:]) for line in resp.text.splitlines() if line.startswith("data: ")]
    done_ev = [e for e in events if e.get("done") is True][0]
    assert done_ev["meta"]["location"] == "Покои принцессы"
    assert done_ev["meta"]["location_image_prompt"] == "moonlit royal bedroom, canopy bed"
    assert done_ev["meta"]["hero_in_scene"] is True
    assert "location_image" not in done_ev["meta"]


def test_vram_handoff_best_effort_posts_when_flagged(monkeypatch):
    import asyncio
    import server.api.images as images_mod

    posted = []
    monkeypatch.setattr(images_mod, "_comfy_used_recently", True)
    monkeypatch.setattr(images_mod, "_ollama_used_recently", False)
    monkeypatch.setattr(
        images_mod.comfy_image,
        "_resolve_comfy_target",
        lambda *_a, **_kw: ("http://127.0.0.1:8188", "ws://127.0.0.1:8188", {}, False),
    )
    monkeypatch.setattr(
        images_mod,
        "_post_json_best_effort",
        lambda url, body, **kwargs: posted.append((url, body)),
    )

    asyncio.run(images_mod.free_comfy_vram_best_effort())
    assert len(posted) == 1
    assert posted[0][0] == "http://127.0.0.1:8188/free"
    assert posted[0][1] == {"unload_models": True, "free_memory": True}
    assert images_mod._comfy_used_recently is False

    images_mod.mark_ollama_used()
    assert images_mod._ollama_used_recently is True
    asyncio.run(images_mod.unload_ollama_vram_best_effort())
    assert len(posted) == 2
    assert posted[1][0].endswith("/api/generate")
    assert posted[1][1]["keep_alive"] == 0
    assert images_mod._ollama_used_recently is False


def test_default_user_settings_ru_and_extract_prompt_strips_split_headers():
    from server.core.models import UserSettings
    from server.api.ai import extract_scene_visual_prompt

    assert UserSettings().language == "ru"
    raw = (
        "### Часть 1: Сцена\n"
        "Факелы освещают холодный коридор крепости.\n\n"
        "### Часть 2: Действия\n"
        "1. Войти в дверь.\n"
        "2. Осмотреться."
    )
    prompt = extract_scene_visual_prompt(raw, "Коридор")
    assert "Часть 1" not in prompt
    assert "Часть 2" not in prompt
    assert "Войти в дверь" not in prompt
    assert "Коридор" in prompt
    assert "Факелы освещают" in prompt


def test_parse_ai_response_normalizes_garbled_part_headings():
    from server.api.ai import parse_ai_response

    raw = (
        "### Часть xx: Сцена\n"
        "Ты входишь в зал.\n\n"
        "### Часть cq: Действия\n"
        "1. Осмотреться.\n"
        '```json\n{"location": "Зал"}\n```'
    )
    parsed = parse_ai_response(raw)
    assert "### Часть 1: Сцена" in parsed.text
    assert "### Часть 2: Действия" in parsed.text
    assert "Часть cq" not in parsed.text


def test_build_chat_messages_isolates_character_motivation_from_campaign_premise(client: TestClient):
    from types import SimpleNamespace
    from server.api.ai import build_chat_messages
    from server.core.models import AICompleteRequest

    req = AICompleteRequest(
        campaign_id="camp-1",
        messages=[{"role": "user", "content": "Осматриваю межевой камень"}],
        context={
            "plot": "Ветер колышет высокую траву на бескрайнем поле, посреди которого стоит древний межевой камень.",
            "hero": {
                "name": "Тру Адам",
                "race": "Человек",
                "class": "Воин",
                "description": "он хочет заполучить любовь принцессы",
            },
        },
    )
    camp = SimpleNamespace(meta=SimpleNamespace(name="Поле забытых клятв", tone="humorous", difficulty="easy"))
    settings = SimpleNamespace(language="ru")
    msgs = build_chat_messages("SYSTEM", camp, settings, req, "")
    sys_content = msgs[0]["content"]
    assert "Campaign Premise (PRIMARY STORY FOCUS" in sys_content
    assert "Character Motivation Note (personality flavor ONLY" in sys_content
    assert "он хочет заполучить любовь принцессы" in sys_content


def test_ai_complete_sse_recovers_from_http_400_context_overflow(client: TestClient):
    import httpx

    user_code, _ = _register_user(client, "CtxOverflowHero", "ctx@lordran.org")
    camp = client.post(
        "/api/campaigns",
        headers={"X-User-Code": user_code},
        json={"name": "Ctx Keep", "tone": "dark_fantasy", "difficulty": "medium"},
    ).json()

    sent_lengths = []

    class FakeStreamResponse:
        def __init__(self, fail_400: bool):
            self.status_code = 400 if fail_400 else 200
            self._body = (
                b'{"error":"request (4099 tokens) exceeds the available context size (4096 tokens)"}'
                if fail_400
                else b""
            )

        async def aread(self):
            return self._body

        def raise_for_status(self):
            if self.status_code >= 400:
                req = httpx.Request("POST", "http://ollama.test/api/chat")
                resp = httpx.Response(self.status_code, request=req, content=self._body)
                raise httpx.HTTPStatusError("400 context overflow", request=req, response=resp)

        async def aiter_lines(self):
            yield json.dumps({"message": {"content": "### Часть 1: Сцена\nБросок прошёл успешно.\n"}, "done": False})
            yield json.dumps({"message": {"content": '```json\n{"location": "Двор"}\n```'}, "done": True})

    class FakeStreamCtx:
        def __init__(self, fail_400: bool):
            self.fail_400 = fail_400

        async def __aenter__(self):
            return FakeStreamResponse(self.fail_400)

        async def __aexit__(self, exc_type, exc, tb):
            return False

    class FakeClient:
        def __init__(self, timeout=None):
            pass

        async def __aenter__(self):
            return self

        async def __aexit__(self, exc_type, exc, tb):
            return False

        def stream(self, method, url, json=None):
            sent_lengths.append(len(json["messages"]))
            return FakeStreamCtx(fail_400=(len(sent_lengths) == 1))

    with patch("httpx.AsyncClient", new=FakeClient), \
         patch("server.api.ai.try_generate_scene_asset", new=AsyncMock(return_value=None)):
        resp = client.post(
            "/api/ai/complete",
            headers={"X-User-Code": user_code, "Accept": "text/event-stream"},
            json={
                "campaign_id": camp["id"],
                "messages": [
                    {"role": "user", "content": "Ход 1"},
                    {"role": "assistant", "content": "Ответ 1"},
                    {"role": "user", "content": "Ход 2"},
                    {"role": "assistant", "content": "Ответ 2"},
                    {"role": "user", "content": "Результат проверки (d20): выпало 13 против СЛ 13."},
                ],
                "defer_images": True,
            },
        )

    assert resp.status_code == 200
    assert len(sent_lengths) == 2
    assert sent_lengths[1] < sent_lengths[0]
    events = [json.loads(line[6:]) for line in resp.text.splitlines() if line.startswith("data: ")]
    done_ev = [e for e in events if e.get("done") is True][0]
    assert "Бросок прошёл успешно." in done_ev["text"]


def test_build_reference_scene_prompt_prioritizes_action_and_strips_portrait_clutter():
    from server.api.images import _build_reference_scene_prompt, _sanitize_appearance_for_scene

    raw_appearance = (
        "photorealistic portrait, solo, one man, short slicked-back blonde hair, "
        "blue eyes, arrogant smirk, confident stare, navy superhero suit, red cape, "
        "standing in a dark corporate hallway"
    )
    sanitized = _sanitize_appearance_for_scene(raw_appearance)
    assert "solo" not in sanitized.lower()
    assert "portrait" not in sanitized.lower()
    assert "corporate hallway" not in sanitized.lower()
    assert "blonde hair" in sanitized.lower()
    assert "red cape" in sanitized.lower()

    prompt = _build_reference_scene_prompt(
        "tavern interior, hero driving a steel sword into a falling forest troll",
        style_prefix="Dark fantasy RPG environment illustration",
        hero_appearance=raw_appearance,
    )
    assert prompt.index("falling forest troll") < prompt.index("reference image")
    assert "medium-wide action shot" in prompt
    assert "solo" not in prompt.lower()


def test_parse_ai_response_recovers_hp_from_strings_prose_and_harm_events():
    from server.api.ai import normalize_master_meta, parse_ai_response

    assert normalize_master_meta({"hp_delta": "-3"})["hp_delta"] == -3
    assert normalize_master_meta({"hp": "30/32"})["hp"] == 30
    assert normalize_master_meta({"damage": "5"})["hp_delta"] == -5

    # Case 1: Leaked prose **ХП: -2 (теперь у тебя 30/32)** without hp_delta in JSON
    prose_leak = (
        "### Часть 1: Сцена\nТы выпиваешь эликсир.\n\n**ХП: -2 (теперь у тебя 30/32)**\n\n"
        "### Часть 2: Действия\n1. Бежать.\n"
        '```json\n{"location": "Крепость"}\n```'
    )
    p1 = parse_ai_response(prose_leak)
    assert p1.meta["hp_delta"] == -2
    assert "**ХП:" not in p1.text

    # Case 2: Enemy hit described in Part 1 without JSON hp_delta
    hit_text = (
        "### Часть 1: Сцена\nКапитан рыцарей наносит тебе удар и ранит руку.\n\n"
        "### Часть 2: Действия\n1. Отступить.\n"
        '```json\n{"location": "Зал"}\n```'
    )
    p2 = parse_ai_response(hit_text)
    assert p2.meta["hp_delta"] < 0

    # Case 3: Poison drunk by hero without JSON hp_delta
    poison_text = (
        "### Часть 1: Сцена\nТы выпиваешь фиал с зелёным ядом, и отрава обжигает грудь.\n\n"
        "### Часть 2: Действия\n1. Искать противоядие.\n"
        '```json\n{"location": "Склеп"}\n```'
    )
    p3 = parse_ai_response(poison_text)
    assert p3.meta["hp_delta"] <= -6

    # Case 4: Dodged attack must NOT reduce HP
    dodged_text = (
        "### Часть 1: Сцена\nРыцарь бьёт мечом, но ты уклонился без вреда.\n\n"
        "### Часть 2: Действия\n1. Контратаковать.\n"
        '```json\n{"location": "Зал"}\n```'
    )
    p4 = parse_ai_response(dodged_text)
    assert "hp_delta" not in p4.meta

    # Case 5: Dangling ### JSON header and "Теперь у тебя **26/32** хп." are stripped cleanly
    leaked_sentence = (
        "### Часть 1: Сцена\nМеч ранил плечо.\n\n"
        "### Часть 2: Действия\n1. Отступить.\n\n"
        "### JSON\n\nТеперь у тебя **26/32** хп.\n"
        '```json\n{"location": "Зал", "hp_delta": -6}\n```'
    )
    p5 = parse_ai_response(leaked_sentence)
    assert p5.meta["hp_delta"] == -6
    assert "JSON" not in p5.text
    assert "26/32" not in p5.text

    # Case 6: Sentence "Теперь у тебя **26/32** хп." without JSON hp still sets meta["hp"] == 26
    leaked_only = (
        "### Часть 1: Сцена\nТы отступаешь.\n\n"
        "Теперь у тебя **26/32** хп.\n"
        '```json\n{"location": "Зал"}\n```'
    )
    p6 = parse_ai_response(leaked_only)
    assert p6.meta["hp"] == 26
    assert "26/32" not in p6.text

    # Case 7: Leading '+' in JSON number (e.g. "hp_delta": +6) and trailing comma are parsed cleanly
    plus_json = (
        "### Часть 1: Сцена\nТы достаёшь флягу с Эстусом и пьешь её содержимое.\n\n"
        "### Часть 2: Действия\n1. Продолжить бой.\n"
        '```json\n{\n  "location": "Таверна у леса",\n  "hp_delta": +6,\n  "journal": "Выпил Эстус (+6 HP)",\n}\n```'
    )
    p7 = parse_ai_response(plus_json)
    assert p7.meta["hp_delta"] == 6
    assert p7.meta["location"] == "Таверна у леса"
    assert p7.meta["journal"] == "Выпил Эстус (+6 HP)"

    # Case 8: Estus / healing potion in Part 1 without JSON hp_delta recovers positive hp_delta
    estus_no_delta = (
        "### Часть 1: Сцена\nТы достаёшь флягу с Эстусом и пьешь её содержимое, чтобы восстановить свои силы. "
        "Гоблин, получивший ранение от твоей атаки, готовится к следующему раунду.\n\n"
        "### Часть 2: Действия\n1. Продолжить атаку.\n"
        '```json\n{"location": "Таверна у леса"}\n```'
    )
    p8 = parse_ai_response(estus_no_delta)
    assert p8.meta["hp_delta"] > 0

    # Case 9: Empty flask / negated healing must NOT increase HP
    empty_flask = (
        "### Часть 1: Сцена\nТы тянешься к фляге с Эстусом, но фляга пуста.\n\n"
        "### Часть 2: Действия\n1. Отступить.\n"
        '```json\n{"location": "Таверна у леса"}\n```'
    )
    p9 = parse_ai_response(empty_flask)
    assert "hp_delta" not in p9.meta

    # Case 10: Legacy heal key normalizes to positive hp_delta
    assert normalize_master_meta({"heal": "7"})["hp_delta"] == 7

    # Case 11: Real goblin punch scene with bogus hp_delta=0 or omitted hp_delta still deals damage
    goblin_punch = (
        "### Часть 1: Сцена\nГоблин воспользовался моментом, когда ты был занят использованием зелья Эстуса "
        "и в слабой позиции после падения. Он бросает внезапный удар по тебе своим кулачком. "
        "Твое тело ослаблено болью и не успевает должным образом защититься, "
        "что приводит к ещё большему ущербу для твоего здоровья.\n\n"
        "### Часть 2: Действия\n1. Осмотреться.\n"
        '```json\n{"location": "Таверна у леса", "hp_delta": 0}\n```'
    )
    p11 = parse_ai_response(goblin_punch)
    assert p11.meta["hp_delta"] <= -6

    # Case 12: Fall & leg injury without JSON hp_delta deals damage
    fall_injury = (
        "### Часть 1: Сцена\nТы теряешь равновесие и падаешь, сильно ударившись о землю. "
        "Твоя нога получает серьёзную травму, и ты чувствуешь, как боль разливается по телу.\n\n"
        "### Часть 2: Действия\n1. Использовать зелье Эстуса.\n"
        '```json\n{"location": "Таверна у леса"}\n```'
    )
    p12 = parse_ai_response(fall_injury)
    assert p12.meta["hp_delta"] <= -6

    # Case 13: Player burns bandit — bogus LLM hp_delta=-3 for enemy damage must be stripped
    bandit_fireball = (
        "### Часть 1: Сцена\nТы направляешь свою энергию на иллюзию огненного шара и она начинает "
        "медленно сжиматься, становясь всё более плотной. Затем иллюзия внезапно разрывается, "
        "выпуская факельное пламя в сторону бандита. Тот быстро вскакивает и пытается увернуться, "
        "но часть огня всё же задевает его одежду. Он громко кричит от боли и злости.\n\n"
        "### Часть 2: Действия\n1. Связать бандита.\n"
        '```json\n{"location": "Наблюдательная башня", "hp_delta": -3}\n```'
    )
    p13 = parse_ai_response(bandit_fireball)
    assert "hp_delta" not in p13.meta

    # Case 14: Player's own weapon/spell harming enemy without JSON hp_delta must NOT hurt player
    for enemy_hit_only in (
        "### Часть 1: Сцена\nТвоё пламя обжигает бандита и он кричит от боли.\n\n"
        "### Часть 2: Действия\n1. Добить.\n```json\n{\"location\": \"Башня\"}\n```",
        "### Часть 1: Сцена\nТвой меч ранит разбойника в плечо.\n\n"
        "### Часть 2: Действия\n1. Добить.\n```json\n{\"location\": \"Башня\"}\n```",
    ):
        p_enemy = parse_ai_response(enemy_hit_only)
        assert "hp_delta" not in p_enemy.meta

    # Case 15: Bandit hitting player DOES apply damage; mutual hit preserves LLM hp_delta
    bandit_hits_player = (
        "### Часть 1: Сцена\nБандит ударил тебя мечом в плечо.\n\n"
        "### Часть 2: Действия\n1. Отступить.\n"
        '```json\n{"location": "Башня"}\n```'
    )
    p15 = parse_ai_response(bandit_hits_player)
    assert p15.meta["hp_delta"] < 0

    mutual_hit = (
        "### Часть 1: Сцена\nТвой огонь обжигает бандита, но он успевает ударить тебя кинжалом.\n\n"
        "### Часть 2: Действия\n1. Отступить.\n"
        '```json\n{"location": "Башня", "hp_delta": -3}\n```'
    )
    p16 = parse_ai_response(mutual_hit)
    assert p16.meta["hp_delta"] == -3


def test_coop_journal_preserves_sender_for_host_and_guest(client: TestClient):
    host_code, _ = _register_user(client, "TrueAdam", "adam@lordran.org")
    guest_code, _ = _register_user(client, "CompanionB", "comp@lordran.org")

    camp = client.post(
        "/api/campaigns",
        headers={"X-User-Code": host_code},
        json={"name": "Туманная застава", "tone": "humorous", "difficulty": "medium"},
    ).json()
    camp_id = camp["id"]

    room = client.post(
        "/api/rooms",
        headers={"X-User-Code": host_code},
        json={"is_public": True, "name": "Отряд", "campaign_id": camp_id, "hero_name": "Тру Адам"},
    ).json()
    code = room["room_code"]

    r_join = client.post(
        "/api/rooms/join",
        headers={"X-User-Code": guest_code},
        json={"room_code": code, "hero_name": "Спутник Б"},
    )
    assert r_join.status_code == 200

    r_post = client.post(
        f"/api/campaigns/{camp_id}/journal",
        headers={"X-User-Code": guest_code},
        json={"message": {"role": "user", "content": "хочу бамбук", "sender": "  Спутник Б  "}},
    )
    assert r_post.status_code == 200
    assert r_post.json()["entries"][0]["sender"] == "Спутник Б"

    r_host_view = client.get(f"/api/campaigns/{camp_id}", headers={"X-User-Code": host_code})
    assert r_host_view.status_code == 200
    assert r_host_view.json()["journal"]["entries"][0]["sender"] == "Спутник Б"


def test_coop_journal_resolves_sender_from_room_hero_when_omitted(client: TestClient):
    host_code, _ = _register_user(client, "TrueAdam2", "adam2@lordran.org")
    guest_code, _ = _register_user(client, "CompanionB2", "comp2@lordran.org")

    camp = client.post(
        "/api/campaigns",
        headers={"X-User-Code": host_code},
        json={"name": "Туманная застава 2", "tone": "humorous", "difficulty": "medium"},
    ).json()
    camp_id = camp["id"]

    room = client.post(
        "/api/rooms",
        headers={"X-User-Code": host_code},
        json={"is_public": True, "name": "Отряд 2", "campaign_id": camp_id, "hero_name": "Тру Адам"},
    ).json()
    code = room["room_code"]

    r_join = client.post(
        "/api/rooms/join",
        headers={"X-User-Code": guest_code},
        json={"room_code": code, "hero_name": "гандонъ"},
    )
    assert r_join.status_code == 200

    # Even if a cached browser omits "sender", server resolves it from room player_heroes.
    r_post = client.post(
        f"/api/campaigns/{camp_id}/journal",
        headers={"X-User-Code": guest_code},
        json={"message": {"role": "user", "content": "иду вперед"}},
    )
    assert r_post.status_code == 200
    assert r_post.json()["entries"][0]["sender"] == "гандонъ"


def test_ai_role_break_catches_polite_in_game_refusal():
    from server.api.ai import _could_be_refusal_prefix, _is_role_break

    refusal = (
        "Я понимаю ваш запрос, но в рамках этой игры мы не можем исследовать "
        "или предоставлять информацию о наркотиках."
    )
    assert _is_role_break(refusal) is True
    assert _could_be_refusal_prefix("Я понимаю ваш запрос, но") is True

