import os
import sys
from datetime import datetime, timedelta, timezone

import pytest
from fastapi.testclient import TestClient

sys.path.insert(0, os.path.abspath(os.path.join(os.path.dirname(__file__), "..")))

from server.core import config, security, storage
from server.db import database, sessions_repo, users_repo
from server.main import app


@pytest.fixture()
def isolated_db_env(tmp_path, monkeypatch):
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


def test_sqlite_schema_only_two_tables_and_wal_mode(isolated_db_env):
    db_path = database.init_db()
    assert db_path == (isolated_db_env / config.DATABASE_NAME).resolve()
    assert db_path.exists()

    with database.read_connection(db_path) as conn:
        journal_mode = conn.execute("PRAGMA journal_mode;").fetchone()[0]
        foreign_keys = conn.execute("PRAGMA foreign_keys;").fetchone()[0]
        tables = {
            row[0]
            for row in conn.execute(
                "SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%'"
            ).fetchall()
        }

    assert str(journal_mode).lower() == "wal"
    assert int(foreign_keys) == 1
    assert tables == {"users", "user_sessions", "campaigns", "journal_entries", "checkpoints", "characters"}


def test_custom_database_name_creates_and_reuses_existing_db(isolated_db_env, monkeypatch):
    monkeypatch.setattr(config, "DATABASE_NAME", "custom_players")
    database.reset_initialized_cache()

    first_path = database.init_db()
    assert first_path == (isolated_db_env / "custom_players.db").resolve()
    assert first_path.exists()

    with TestClient(app) as client:
        r_reg = client.post(
            "/api/auth/register",
            json={"username": "EnvHero", "email": "envhero@lordran.org", "password": "Password1!"},
        )
        assert r_reg.status_code == 200

    # Re-initializing an existing DB keeps existing data intact
    database.reset_initialized_cache()
    second_path = database.init_db()
    assert second_path == first_path
    loaded = users_repo.get_user_by_email("envhero@lordran.org")
    assert loaded is not None
    assert loaded.username == "EnvHero"


def test_bearer_sessions_lifecycle_and_bcrypt_password_hash(isolated_db_env):
    with TestClient(app) as client:
        # 1. Register issues both user_code and Bearer session_token
        r_reg = client.post(
            "/api/auth/register",
            json={
                "username": "Artorias",
                "email": "artorias@oolacile.org",
                "password": "AbyssPassword1!",
            },
        )
        assert r_reg.status_code == 200, r_reg.text
        reg_data = r_reg.json()
        token1 = reg_data["session_token"]
        user_code = reg_data["user_code"]
        assert token1 and len(token1) >= 32
        assert reg_data["expires_at"] is not None

        # Password must be hashed with bcrypt (unique random per-password salt)
        stored_user = users_repo.get_user_by_code(user_code)
        assert stored_user is not None
        assert stored_user.hashed_password.startswith(("$2a$", "$2b$", "$2y$"))
        assert stored_user.hashed_password != "AbyssPassword1!"
        assert security.verify_password("AbyssPassword1!", stored_user.hashed_password) is True
        assert security.verify_password("WrongPassword1!", stored_user.hashed_password) is False
        assert security.hash_password("AbyssPassword1!") != stored_user.hashed_password
        assert security.verify_password("AbyssPassword1!", "not-a-bcrypt-hash") is False

        # Passwords longer than bcrypt's 72-byte raw limit still hash and verify cleanly
        long_pw = "A" * 100 + "!9"
        long_hash = security.hash_password(long_pw)
        assert long_hash.startswith(("$2a$", "$2b$", "$2y$"))
        assert security.verify_password(long_pw, long_hash) is True
        assert security.verify_password(long_pw + "x", long_hash) is False

        # Raw token must NEVER be stored in plaintext in user_sessions
        with database.read_connection() as conn:
            row = conn.execute("SELECT token_hash FROM user_sessions LIMIT 1").fetchone()
            assert row is not None
            assert row["token_hash"] != token1
            assert row["token_hash"] == sessions_repo.hash_session_token(token1)

        # 2. Authenticate with Bearer token across /auth/me, settings, profile, characters
        r_me = client.get("/api/auth/me", headers={"Authorization": f"Bearer {token1}"})
        assert r_me.status_code == 200
        assert r_me.json()["username"] == "Artorias"

        r_set_put = client.put(
            "/api/users/settings",
            headers={"Authorization": f"Bearer {token1}"},
            json={"theme": "light", "language": "en"},
        )
        assert r_set_put.status_code == 200
        r_set_get = client.get("/api/users/settings", headers={"Authorization": f"Bearer {token1}"})
        assert r_set_get.status_code == 200
        assert r_set_get.json() == {"theme": "light", "language": "en"}

        # Legacy X-User-Code still works when Authorization header is absent
        r_legacy = client.get("/api/auth/me", headers={"X-User-Code": user_code})
        assert r_legacy.status_code == 200
        assert r_legacy.json()["user_code"] == user_code

        # 3. Logout revokes token1; revoked Bearer must return 401 and NOT fall back to X-User-Code
        r_out = client.post("/api/auth/logout", headers={"Authorization": f"Bearer {token1}"})
        assert r_out.status_code == 200
        assert r_out.json() == {"revoked": True, "revoked_count": 1}

        r_revoked = client.get(
            "/api/auth/me",
            headers={"Authorization": f"Bearer {token1}", "X-User-Code": user_code},
        )
        assert r_revoked.status_code == 401

        # 4. Login creates new sessions and logout-all revokes all of them
        r_login1 = client.post(
            "/api/auth/login",
            json={"email": "ARTORIAS@oolacile.org", "password": "AbyssPassword1!"},
        )
        r_login2 = client.post(
            "/api/auth/login",
            json={"email": "artorias@oolacile.org", "password": "AbyssPassword1!"},
        )
        assert r_login1.status_code == 200 and r_login2.status_code == 200
        tok_a = r_login1.json()["session_token"]
        tok_b = r_login2.json()["session_token"]
        assert tok_a != tok_b

        r_out_all = client.post("/api/auth/logout-all", headers={"Authorization": f"Bearer {tok_a}"})
        assert r_out_all.status_code == 200
        assert r_out_all.json()["revoked_count"] == 2

        assert client.get("/api/auth/me", headers={"Authorization": f"Bearer {tok_a}"}).status_code == 401
        assert client.get("/api/auth/me", headers={"Authorization": f"Bearer {tok_b}"}).status_code == 401


def test_expired_session_rejected_and_cleaned_up(isolated_db_env):
    with TestClient(app) as client:
        r_reg = client.post(
            "/api/auth/register",
            json={"username": "Gwyn", "email": "gwyn@anorlondo.org", "password": "Sunlight1!"},
        )
        token = r_reg.json()["session_token"]

        # Force-expire the session in SQLite
        expired_iso = (datetime.now(timezone.utc) - timedelta(minutes=5)).isoformat()
        with database.write_transaction() as conn:
            conn.execute(
                "UPDATE user_sessions SET expires_at = ? WHERE token_hash = ?",
                (expired_iso, sessions_repo.hash_session_token(token)),
            )

        assert client.get("/api/auth/me", headers={"Authorization": f"Bearer {token}"}).status_code == 401
        deleted = sessions_repo.cleanup_expired_sessions()
        assert deleted == 1


def test_user_and_settings_never_create_legacy_json_files(isolated_db_env):
    with TestClient(app) as client:
        r_reg = client.post(
            "/api/auth/register",
            json={
                "username": "PureSqlHero",
                "email": "puresql@lordran.org",
                "password": "SqlPassword1!",
            },
        )
        assert r_reg.status_code == 200, r_reg.text
        data = r_reg.json()
        user_code = data["user_code"]
        token = data["session_token"]

        r_set = client.put(
            "/api/users/settings",
            headers={"Authorization": f"Bearer {token}"},
            json={"theme": "light", "language": "en"},
        )
        assert r_set.status_code == 200

        r_prof = client.put(
            "/api/users/profile",
            headers={"Authorization": f"Bearer {token}"},
            json={"username": "PureSqlKnight", "avatar_url": "/data/images/knight.png"},
        )
        assert r_prof.status_code == 200

        assert not (isolated_db_env / "users").exists()
        assert not (isolated_db_env / "index.json").exists()


def test_user_deletion_cascades_sessions(isolated_db_env):
    database.init_db()
    with TestClient(app) as client:
        r_reg = client.post(
            "/api/auth/register",
            json={"username": "CascadeHero", "email": "cascade@lordran.org", "password": "Password1!"},
        )
        user_id = r_reg.json()["profile"]["id"]

    with database.write_transaction() as conn:
        assert conn.execute("SELECT COUNT(*) FROM user_sessions WHERE user_id = ?", (user_id,)).fetchone()[0] == 1
        conn.execute("DELETE FROM users WHERE id = ?", (user_id,))
        assert conn.execute("SELECT COUNT(*) FROM user_sessions WHERE user_id = ?", (user_id,)).fetchone()[0] == 0
