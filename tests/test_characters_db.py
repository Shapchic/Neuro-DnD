import asyncio
import os
import sys

import httpx
import pytest
from fastapi.testclient import TestClient

sys.path.insert(0, os.path.abspath(os.path.join(os.path.dirname(__file__), "..")))

from server.core import config, storage
from server.db import database
from server.main import app


@pytest.fixture()
def isolated_chars_db(tmp_path, monkeypatch):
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
    monkeypatch.setattr(config, "DB_FILE", None)

    database.reset_initialized_cache()
    storage.room_store.reset()
    yield data_dir
    database.reset_initialized_cache()
    storage.room_store.reset()


def _register(client: TestClient, username: str, email: str):
    r = client.post(
        "/api/auth/register",
        json={"username": username, "email": email, "password": "Password1!"},
    )
    assert r.status_code == 200, r.text
    body = r.json()
    return body["user_code"], body["session_token"], body["profile"]["id"]


def test_characters_crud_isolation_and_no_json_files_created(isolated_chars_db):
    with TestClient(app) as client:
        code_a, tok_a, _ = _register(client, "HeroOwnerA", "owner_a@lordran.org")
        code_b, tok_b, _ = _register(client, "HeroOwnerB", "owner_b@lordran.org")
        h_a = {"Authorization": f"Bearer {tok_a}"}
        h_b = {"Authorization": f"Bearer {tok_b}"}

        # Create rich character with stats, inventory, traits, abilities
        payload = {
            "id": "char_shared_id",
            "name": "Oscar of Astora",
            "race": "human",
            "classId": "knight",
            "level": 5,
            "avatarUrl": "/data/images/oscar.png",
            "appearance": "fluted steel armor",
            "description": "Noble knight of Astora",
            "stats": {"vitality": 14, "strength": 12},
            "inventory": [{"name": "Astora Straight Sword", "equipped": True, "image": "/assets/sword.webp"}],
            "traits": ["Noble Vow"],
            "abilities": [{"name": "Shield Bash", "image": "/assets/bash.webp"}],
            "customAbilityLabel": "Estus Share",
        }
        r_create = client.post("/api/characters", headers=h_a, json=payload)
        assert r_create.status_code == 201, r_create.text
        created = r_create.json()
        assert created["id"] == "char_shared_id"
        assert created["stats"] == {"vitality": 14, "strength": 12}
        assert created["inventory"][0]["name"] == "Astora Straight Sword"

        # Duplicate ID for same user auto-generates a fresh ID
        r_dup = client.post("/api/characters", headers=h_a, json={**payload, "name": "Oscar Clone"})
        assert r_dup.status_code == 201
        assert r_dup.json()["id"] != "char_shared_id"

        # Another user can use the same ID independently and cannot access user A's characters
        r_b = client.post("/api/characters", headers=h_b, json={**payload, "name": "B Knight"})
        assert r_b.status_code == 201
        assert r_b.json()["id"] == "char_shared_id"

        assert client.get(f"/api/characters/{r_dup.json()['id']}", headers=h_b).status_code == 404
        assert client.delete(f"/api/characters/{r_dup.json()['id']}", headers=h_b).status_code == 404

        # Update preserves created_at and updates fields
        r_upd = client.put(
            "/api/characters/char_shared_id",
            headers=h_a,
            json={**payload, "name": "Oscar Ascended", "level": 9},
        )
        assert r_upd.status_code == 200
        assert r_upd.json()["name"] == "Oscar Ascended"
        assert r_upd.json()["level"] == 9
        assert r_upd.json()["created_at"] == created["created_at"]

        # Newest-first listing order
        listed = client.get("/api/characters", headers=h_a).json()
        assert len(listed) == 2
        assert listed[0]["name"] == "Oscar Clone"

        # Delete
        assert client.delete("/api/characters/char_shared_id", headers=h_a).status_code == 204
        assert len(client.get("/api/characters", headers=h_a).json()) == 1

        # Verify ZERO legacy data/users or index.json files were created
        assert not (isolated_chars_db / "users").exists()
        assert not (isolated_chars_db / "index.json").exists()


def test_user_deletion_cascades_characters_and_room_resolves_primary_hero(isolated_chars_db):
    with TestClient(app) as client:
        _, token, user_id = _register(client, "PartyLead", "partylead@lordran.org")
        headers = {"Authorization": f"Bearer {token}"}

        r_c = client.post(
            "/api/characters",
            headers=headers,
            json={
                "name": "Solaire of Astora",
                "race": "human",
                "classId": "cleric",
                "avatarUrl": "/data/images/solaire.png",
            },
        )
        assert r_c.status_code == 201

        # Creating a room without explicit hero_name resolves primary character from SQLite
        r_room = client.post("/api/rooms", headers=headers, json={"is_public": True, "name": "Sun Lobby"})
        assert r_room.status_code == 200
        room_code = r_room.json()["room_code"]
        room_details = client.get(f"/api/rooms/{room_code}", headers=headers).json()
        assert room_details["players_info"][0]["hero_name"] == "Solaire of Astora"
        assert room_details["players_info"][0]["hero_class"] == "cleric"

    # Deleting user cascades to `characters` table
    with database.write_transaction() as conn:
        assert conn.execute("SELECT COUNT(*) FROM characters").fetchone()[0] == 1
        conn.execute("DELETE FROM users WHERE id = ?", (user_id,))
        assert conn.execute("SELECT COUNT(*) FROM characters").fetchone()[0] == 0


@pytest.mark.asyncio
async def test_concurrent_sqlite_character_creations_preserve_all(isolated_chars_db):
    transport = httpx.ASGITransport(app=app)
    async with httpx.AsyncClient(transport=transport, base_url="http://test") as ac:
        reg = await ac.post(
            "/api/auth/register",
            json={"username": "SquadBuilder", "email": "squad@lordran.org", "password": "Password1!"},
        )
        headers = {"Authorization": f"Bearer {reg.json()['session_token']}"}

        resps = await asyncio.gather(*(
            ac.post(
                "/api/characters",
                headers=headers,
                json={"name": f"Vanguard_{i}", "race": "human", "classId": "warrior"},
            )
            for i in range(20)
        ))
        assert all(r.status_code == 201 for r in resps)

        listed = (await ac.get("/api/characters", headers=headers)).json()
        assert len(listed) == 20
        assert {c["name"] for c in listed} == {f"Vanguard_{i}" for i in range(20)}
