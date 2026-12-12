import asyncio
import os
import sys

import httpx
import pytest
from fastapi.testclient import TestClient

sys.path.insert(0, os.path.abspath(os.path.join(os.path.dirname(__file__), "..")))

from server.core import config, storage
from server.db import campaigns_repo, database
from server.main import app


@pytest.fixture()
def isolated_campaigns_db(tmp_path, monkeypatch):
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


def test_campaigns_journal_checkpoints_stored_purely_in_sqlite(isolated_campaigns_db):
    with TestClient(app) as client:
        user_code, token, _ = _register(client, "DbChronicler", "chronicler@lordran.org")
        headers = {"Authorization": f"Bearer {token}"}

        # Create campaign
        r_create = client.post(
            "/api/campaigns",
            headers=headers,
            json={"name": "Anor Londo", "tone": "dark_fantasy", "difficulty": "hard"},
        )
        assert r_create.status_code == 200, r_create.text
        camp_id = r_create.json()["id"]

        # Update campaign metadata
        r_patch = client.patch(
            f"/api/campaigns/{camp_id}",
            headers=headers,
            json={"name": "Anor Londo Redux", "difficulty": "nightmare"},
        )
        assert r_patch.status_code == 200
        assert r_patch.json()["name"] == "Anor Londo Redux"
        assert r_patch.json()["difficulty"] == "nightmare"

        # Append journal entries
        r_j1 = client.post(
            f"/api/campaigns/{camp_id}/journal",
            headers=headers,
            json={"message": {"role": "assistant", "content": "The sun sets over the golden spires."}},
        )
        r_j2 = client.post(
            f"/api/campaigns/{camp_id}/journal",
            headers=headers,
            json={"message": {"role": "user", "content": "I raise my shield.", "sender": "Solaire"}},
        )
        assert r_j1.status_code == 200 and r_j2.status_code == 200
        assert len(r_j2.json()["entries"]) == 2
        assert r_j2.json()["entries"][1]["sender"] == "Solaire"

        # Save manual checkpoint + auto checkpoint (and verify cp_auto upsert updates same row)
        r_cp1 = client.post(
            f"/api/campaigns/{camp_id}/checkpoint",
            headers=headers,
            json={
                "id": "cp_bonfire",
                "label": "Bonfire Before Boss",
                "is_auto": False,
                "snapshot": {"heroCurrentHp": 28, "currentLocationName": "Cathedral Steps"},
            },
        )
        assert r_cp1.status_code == 200

        r_auto1 = client.post(
            f"/api/campaigns/{camp_id}/checkpoint",
            headers=headers,
            json={"is_auto": True, "label": "Auto 1", "snapshot": {"heroCurrentHp": 20}},
        )
        r_auto2 = client.post(
            f"/api/campaigns/{camp_id}/checkpoint",
            headers=headers,
            json={"is_auto": True, "label": "Auto 2", "snapshot": {"heroCurrentHp": 12}},
        )
        assert r_auto1.status_code == 200 and r_auto2.status_code == 200

        cps = client.get(f"/api/campaigns/{camp_id}/checkpoints", headers=headers).json()
        assert len(cps) == 2
        auto_cp = next(c for c in cps if c["id"] == "cp_auto")
        assert auto_cp["label"] == "Auto 2"
        assert auto_cp["snapshot"]["heroCurrentHp"] == 12

        # Add a third turn, then restore back to cp_bonfire -> journal reverts to 2 entries & cp_auto is cleared
        client.post(
            f"/api/campaigns/{camp_id}/journal",
            headers=headers,
            json={"message": {"role": "user", "content": "Fatal mistake!"}},
        )
        assert len(client.get(f"/api/campaigns/{camp_id}", headers=headers).json()["journal"]["entries"]) == 3

        r_rest = client.post(f"/api/campaigns/{camp_id}/checkpoints/cp_bonfire/restore", headers=headers)
        assert r_rest.status_code == 200
        assert len(r_rest.json()["journal"]["entries"]) == 2
        assert r_rest.json()["snapshot"]["heroCurrentHp"] == 28

        after_rest = client.get(f"/api/campaigns/{camp_id}", headers=headers).json()
        assert len(after_rest["journal"]["entries"]) == 2
        cps_after = client.get(f"/api/campaigns/{camp_id}/checkpoints", headers=headers).json()
        assert [c["id"] for c in cps_after] == ["cp_bonfire"]

        # Verify ZERO legacy user/campaign JSON files were created on disk
        assert not (isolated_campaigns_db / "users").exists()
        assert not (isolated_campaigns_db / "index.json").exists()


def test_campaign_delete_and_user_delete_cascade_all_rows(isolated_campaigns_db):
    with TestClient(app) as client:
        user_code, token, user_id = _register(client, "CascadeLord", "cascadelord@lordran.org")
        headers = {"Authorization": f"Bearer {token}"}

        camp1 = client.post(
            "/api/campaigns",
            headers=headers,
            json={"name": "Keep 1", "tone": "dark_fantasy", "difficulty": "medium"},
        ).json()["id"]
        camp2 = client.post(
            "/api/campaigns",
            headers=headers,
            json={"name": "Keep 2", "tone": "dark_fantasy", "difficulty": "medium"},
        ).json()["id"]

        for cid in (camp1, camp2):
            client.post(
                f"/api/campaigns/{cid}/journal",
                headers=headers,
                json={"message": {"role": "assistant", "content": f"Intro {cid}"}},
            )
            client.post(
                f"/api/campaigns/{cid}/checkpoint",
                headers=headers,
                json={"id": "cp_1", "label": "Slot 1", "is_auto": False},
            )

        # 1. Deleting camp1 via API cascades to its journal_entries and checkpoints
        r_del = client.delete(f"/api/campaigns/{camp1}", headers=headers)
        assert r_del.status_code == 204

        with database.read_connection() as conn:
            assert conn.execute("SELECT COUNT(*) FROM campaigns WHERE id = ?", (camp1,)).fetchone()[0] == 0
            assert conn.execute("SELECT COUNT(*) FROM journal_entries WHERE campaign_id = ?", (camp1,)).fetchone()[0] == 0
            assert conn.execute("SELECT COUNT(*) FROM checkpoints WHERE campaign_id = ?", (camp1,)).fetchone()[0] == 0
            # camp2 untouched
            assert conn.execute("SELECT COUNT(*) FROM campaigns WHERE id = ?", (camp2,)).fetchone()[0] == 1
            assert conn.execute("SELECT COUNT(*) FROM journal_entries WHERE campaign_id = ?", (camp2,)).fetchone()[0] == 1
            assert conn.execute("SELECT COUNT(*) FROM checkpoints WHERE campaign_id = ?", (camp2,)).fetchone()[0] == 1

    # 2. Deleting user cascades to remaining campaign, journal_entries, and checkpoints
    with database.write_transaction() as conn:
        conn.execute("DELETE FROM users WHERE id = ?", (user_id,))
        assert conn.execute("SELECT COUNT(*) FROM campaigns").fetchone()[0] == 0
        assert conn.execute("SELECT COUNT(*) FROM journal_entries").fetchone()[0] == 0
        assert conn.execute("SELECT COUNT(*) FROM checkpoints").fetchone()[0] == 0


@pytest.mark.asyncio
async def test_concurrent_sqlite_journal_appends_preserve_all_entries(isolated_campaigns_db):
    transport = httpx.ASGITransport(app=app)
    async with httpx.AsyncClient(transport=transport, base_url="http://test") as ac:
        reg = await ac.post(
            "/api/auth/register",
            json={"username": "BurstPlayer", "email": "burst@lordran.org", "password": "Password1!"},
        )
        token = reg.json()["session_token"]
        headers = {"Authorization": f"Bearer {token}"}

        camp = await ac.post(
            "/api/campaigns",
            headers=headers,
            json={"name": "Burst Dungeon", "tone": "dark_fantasy", "difficulty": "medium"},
        )
        camp_id = camp.json()["id"]

        resps = await asyncio.gather(*(
            ac.post(
                f"/api/campaigns/{camp_id}/journal",
                headers=headers,
                json={"message": {"role": "user", "content": f"Action #{i}", "sender": "BurstPlayer"}},
            )
            for i in range(25)
        ))
        assert all(r.status_code == 200 for r in resps)

        details = await ac.get(f"/api/campaigns/{camp_id}", headers=headers)
        assert details.status_code == 200
        entries = details.json()["journal"]["entries"]
        assert len(entries) == 25
        assert {e["content"] for e in entries} == {f"Action #{i}" for i in range(25)}


def test_sqlite_checkpoint_rotation_keeps_newest_12_and_forbids_outsiders(isolated_campaigns_db):
    with TestClient(app) as client:
        _, host_token, _ = _register(client, "HostOne", "host1@lordran.org")
        _, other_token, _ = _register(client, "Outsider", "out@lordran.org")
        host_h = {"Authorization": f"Bearer {host_token}"}
        other_h = {"Authorization": f"Bearer {other_token}"}

        camp_id = client.post(
            "/api/campaigns",
            headers=host_h,
            json={"name": "Private Tower", "tone": "dark_fantasy", "difficulty": "medium"},
        ).json()["id"]

        for i in range(16):
            r = client.post(
                f"/api/campaigns/{camp_id}/checkpoint",
                headers=host_h,
                json={"id": f"cp_{i:02d}", "label": f"Step {i:02d}", "is_auto": False},
            )
            assert r.status_code == 200

        cps = campaigns_repo.list_checkpoints(camp_id, limit=50)
        assert len(cps) == 12
        ids = [c.id for c in cps]
        assert "cp_15" in ids
        assert "cp_04" in ids
        assert "cp_00" not in ids
        assert "cp_03" not in ids

        # Outsider is blocked from reading, appending, checkpointing, restoring, deleting
        assert client.get(f"/api/campaigns/{camp_id}", headers=other_h).status_code == 403
        assert client.post(
            f"/api/campaigns/{camp_id}/journal",
            headers=other_h,
            json={"message": {"role": "user", "content": "Intruder"}},
        ).status_code == 403
        assert client.post(f"/api/campaigns/{camp_id}/checkpoint", headers=other_h, json={}).status_code == 403
        assert client.delete(f"/api/campaigns/{camp_id}", headers=other_h).status_code == 403
