import asyncio
import json
import sqlite3
import uuid
from datetime import datetime, timezone
from pathlib import Path
from typing import Any, Dict, List, Optional

from server.core.models import (
    CampaignJournal,
    CampaignMeta,
    CheckpointSummary,
    Message,
)
from server.db.database import read_connection, write_transaction


def _utc_now_iso() -> str:
    return datetime.now(timezone.utc).isoformat()


def _format_dt(dt: Any) -> str:
    if isinstance(dt, datetime):
        if dt.tzinfo is None:
            dt = dt.replace(tzinfo=timezone.utc)
        return dt.isoformat()
    if isinstance(dt, str) and dt.strip():
        return dt.strip()
    return _utc_now_iso()


def _row_to_campaign_meta(row: sqlite3.Row) -> CampaignMeta:
    raw_players = row["players_json"]
    try:
        players = json.loads(raw_players) if raw_players else []
        if not isinstance(players, list):
            players = []
    except (json.JSONDecodeError, TypeError):
        players = []

    return CampaignMeta(
        id=uuid.UUID(str(row["id"])),
        name=str(row["name"]),
        tone=str(row["tone"]),
        difficulty=str(row["difficulty"]),
        host_user_code=str(row["host_user_code"]),
        players=[str(p) for p in players],
        status=str(row["status"] or "active"),
        created_at=row["created_at"],
    )


def _row_to_message(row: sqlite3.Row) -> Message:
    return Message(
        role=str(row["role"]),
        content=str(row["content"]),
        sender=row["sender"],
        timestamp=row["timestamp"],
    )


def _row_to_checkpoint_summary(row: sqlite3.Row) -> CheckpointSummary:
    raw_snapshot = row["snapshot_json"]
    snapshot: Optional[Dict[str, Any]] = None
    if raw_snapshot:
        try:
            parsed = json.loads(raw_snapshot)
            if isinstance(parsed, dict):
                snapshot = parsed
        except (json.JSONDecodeError, TypeError):
            snapshot = None

    cp_id = str(row["id"])
    return CheckpointSummary(
        id=cp_id,
        label=str(row["label"] or cp_id),
        is_auto=bool(row["is_auto"]),
        saved_at=row["saved_at"],
        file=f"{cp_id}.json",
        snapshot=snapshot,
    )


# --- Campaigns ---


def create_campaign(meta: CampaignMeta, db_path: Optional[Path] = None) -> CampaignMeta:
    created_iso = _format_dt(meta.created_at)
    now_iso = _utc_now_iso()
    players_json = json.dumps(list(meta.players or []), ensure_ascii=False)

    with write_transaction(db_path) as conn:
        conn.execute(
            """
            INSERT INTO campaigns (
                id, name, tone, difficulty, host_user_code,
                players_json, status, created_at, updated_at
            )
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
            """,
            (
                str(meta.id),
                meta.name,
                meta.tone,
                meta.difficulty,
                meta.host_user_code,
                players_json,
                meta.status,
                created_iso,
                now_iso,
            ),
        )
    return meta


async def create_campaign_async(meta: CampaignMeta, db_path: Optional[Path] = None) -> CampaignMeta:
    return await asyncio.to_thread(create_campaign, meta, db_path)


def get_campaign_by_id(campaign_id: str, db_path: Optional[Path] = None) -> Optional[CampaignMeta]:
    cleaned = (campaign_id or "").strip()
    if not cleaned:
        return None
    with read_connection(db_path) as conn:
        row = conn.execute(
            "SELECT * FROM campaigns WHERE id = ? LIMIT 1",
            (cleaned,),
        ).fetchone()
        return _row_to_campaign_meta(row) if row is not None else None


async def get_campaign_by_id_async(campaign_id: str, db_path: Optional[Path] = None) -> Optional[CampaignMeta]:
    return await asyncio.to_thread(get_campaign_by_id, campaign_id, db_path)


def list_campaigns_by_host(host_user_code: str, db_path: Optional[Path] = None) -> List[CampaignMeta]:
    cleaned = (host_user_code or "").strip()
    if not cleaned:
        return []
    with read_connection(db_path) as conn:
        rows = conn.execute(
            """
            SELECT * FROM campaigns
            WHERE host_user_code = ?
            ORDER BY created_at DESC
            """,
            (cleaned,),
        ).fetchall()
        return [_row_to_campaign_meta(r) for r in rows]


async def list_campaigns_by_host_async(
    host_user_code: str,
    db_path: Optional[Path] = None,
) -> List[CampaignMeta]:
    return await asyncio.to_thread(list_campaigns_by_host, host_user_code, db_path)


def update_campaign_meta(
    campaign_id: str,
    updates: Dict[str, Any],
    db_path: Optional[Path] = None,
) -> Optional[CampaignMeta]:
    cleaned = (campaign_id or "").strip()
    if not cleaned:
        return None

    with write_transaction(db_path) as conn:
        row = conn.execute(
            "SELECT * FROM campaigns WHERE id = ? LIMIT 1",
            (cleaned,),
        ).fetchone()
        if row is None:
            return None

        current = _row_to_campaign_meta(row)
        updated = current.model_copy(update=updates) if updates else current
        conn.execute(
            """
            UPDATE campaigns
            SET name = ?, tone = ?, difficulty = ?, players_json = ?, status = ?, updated_at = ?
            WHERE id = ?
            """,
            (
                updated.name,
                updated.tone,
                updated.difficulty,
                json.dumps(list(updated.players or []), ensure_ascii=False),
                updated.status,
                _utc_now_iso(),
                cleaned,
            ),
        )
        return updated


async def update_campaign_meta_async(
    campaign_id: str,
    updates: Dict[str, Any],
    db_path: Optional[Path] = None,
) -> Optional[CampaignMeta]:
    return await asyncio.to_thread(update_campaign_meta, campaign_id, updates, db_path)


def delete_campaign(campaign_id: str, db_path: Optional[Path] = None) -> bool:
    cleaned = (campaign_id or "").strip()
    if not cleaned:
        return False
    with write_transaction(db_path) as conn:
        cur = conn.execute(
            "DELETE FROM campaigns WHERE id = ?",
            (cleaned,),
        )
        return cur.rowcount > 0


async def delete_campaign_async(campaign_id: str, db_path: Optional[Path] = None) -> bool:
    return await asyncio.to_thread(delete_campaign, campaign_id, db_path)


# --- Journal Entries ---


def get_journal(campaign_id: str, db_path: Optional[Path] = None) -> CampaignJournal:
    cleaned = (campaign_id or "").strip()
    if not cleaned:
        return CampaignJournal(entries=[])
    with read_connection(db_path) as conn:
        rows = conn.execute(
            """
            SELECT role, content, sender, timestamp
            FROM journal_entries
            WHERE campaign_id = ?
            ORDER BY seq ASC
            """,
            (cleaned,),
        ).fetchall()
        return CampaignJournal(entries=[_row_to_message(r) for r in rows])


async def get_journal_async(campaign_id: str, db_path: Optional[Path] = None) -> CampaignJournal:
    return await asyncio.to_thread(get_journal, campaign_id, db_path)


def append_journal_entry(
    campaign_id: str,
    entry: Message,
    db_path: Optional[Path] = None,
) -> CampaignJournal:
    """Atomically inserts a single journal message and returns the full ordered journal."""
    cleaned = (campaign_id or "").strip()
    ts_iso = _format_dt(entry.timestamp)

    with write_transaction(db_path) as conn:
        exists = conn.execute(
            "SELECT 1 FROM campaigns WHERE id = ? LIMIT 1",
            (cleaned,),
        ).fetchone()
        if exists is None:
            raise FileNotFoundError("Campaign not found.")

        conn.execute(
            """
            INSERT INTO journal_entries (campaign_id, role, content, sender, timestamp)
            VALUES (?, ?, ?, ?, ?)
            """,
            (cleaned, entry.role, entry.content, entry.sender, ts_iso),
        )
        conn.execute(
            "UPDATE campaigns SET updated_at = ? WHERE id = ?",
            (_utc_now_iso(), cleaned),
        )
        rows = conn.execute(
            """
            SELECT role, content, sender, timestamp
            FROM journal_entries
            WHERE campaign_id = ?
            ORDER BY seq ASC
            """,
            (cleaned,),
        ).fetchall()
        return CampaignJournal(entries=[_row_to_message(r) for r in rows])


async def append_journal_entry_async(
    campaign_id: str,
    entry: Message,
    db_path: Optional[Path] = None,
) -> CampaignJournal:
    return await asyncio.to_thread(append_journal_entry, campaign_id, entry, db_path)


def replace_journal_and_maybe_clear_auto(
    campaign_id: str,
    entries: List[Message],
    clear_auto_checkpoint: bool = False,
    db_path: Optional[Path] = None,
) -> CampaignJournal:
    """
    Atomically replaces all journal entries for a campaign (used during checkpoint restore)
    and optionally deletes stale `cp_auto` in the same SQLite transaction.
    """
    cleaned = (campaign_id or "").strip()
    with write_transaction(db_path) as conn:
        conn.execute(
            "DELETE FROM journal_entries WHERE campaign_id = ?",
            (cleaned,),
        )
        if entries:
            conn.executemany(
                """
                INSERT INTO journal_entries (campaign_id, role, content, sender, timestamp)
                VALUES (?, ?, ?, ?, ?)
                """,
                [
                    (cleaned, e.role, e.content, e.sender, _format_dt(e.timestamp))
                    for e in entries
                ],
            )
        if clear_auto_checkpoint:
            conn.execute(
                "DELETE FROM checkpoints WHERE campaign_id = ? AND id = 'cp_auto'",
                (cleaned,),
            )
        conn.execute(
            "UPDATE campaigns SET updated_at = ? WHERE id = ?",
            (_utc_now_iso(), cleaned),
        )
    return CampaignJournal(entries=list(entries))


async def replace_journal_and_maybe_clear_auto_async(
    campaign_id: str,
    entries: List[Message],
    clear_auto_checkpoint: bool = False,
    db_path: Optional[Path] = None,
) -> CampaignJournal:
    return await asyncio.to_thread(
        replace_journal_and_maybe_clear_auto,
        campaign_id,
        entries,
        clear_auto_checkpoint,
        db_path,
    )


# --- Checkpoints ---


def save_checkpoint(
    campaign_id: str,
    checkpoint_id: str,
    label: str,
    is_auto: bool,
    saved_at: datetime,
    meta: CampaignMeta,
    journal: CampaignJournal,
    snapshot: Optional[Dict[str, Any]] = None,
    max_checkpoints: int = 12,
    db_path: Optional[Path] = None,
) -> Dict[str, Any]:
    cleaned = (campaign_id or "").strip()
    saved_iso = _format_dt(saved_at)
    meta_json = json.dumps(meta.model_dump(), default=str, ensure_ascii=False)
    journal_json = json.dumps(journal.model_dump(), default=str, ensure_ascii=False)
    snapshot_json = json.dumps(snapshot, default=str, ensure_ascii=False) if snapshot is not None else None

    with write_transaction(db_path) as conn:
        conn.execute(
            """
            INSERT INTO checkpoints (
                campaign_id, id, label, is_auto, saved_at,
                meta_json, journal_json, snapshot_json
            )
            VALUES (?, ?, ?, ?, ?, ?, ?, ?)
            ON CONFLICT(campaign_id, id) DO UPDATE SET
                label = excluded.label,
                is_auto = excluded.is_auto,
                saved_at = excluded.saved_at,
                meta_json = excluded.meta_json,
                journal_json = excluded.journal_json,
                snapshot_json = excluded.snapshot_json
            """,
            (
                cleaned,
                checkpoint_id,
                label,
                1 if is_auto else 0,
                saved_iso,
                meta_json,
                journal_json,
                snapshot_json,
            ),
        )
        # Keep only the newest `max_checkpoints` slots for this campaign
        conn.execute(
            """
            DELETE FROM checkpoints
            WHERE campaign_id = ?
              AND id NOT IN (
                  SELECT id FROM checkpoints
                  WHERE campaign_id = ?
                  ORDER BY saved_at DESC, rowid DESC
                  LIMIT ?
              )
            """,
            (cleaned, cleaned, max(1, int(max_checkpoints))),
        )

    return {
        "id": checkpoint_id,
        "label": label,
        "is_auto": is_auto,
        "saved_at": saved_iso,
        "file": f"{checkpoint_id}.json",
    }


async def save_checkpoint_async(
    campaign_id: str,
    checkpoint_id: str,
    label: str,
    is_auto: bool,
    saved_at: datetime,
    meta: CampaignMeta,
    journal: CampaignJournal,
    snapshot: Optional[Dict[str, Any]] = None,
    max_checkpoints: int = 12,
    db_path: Optional[Path] = None,
) -> Dict[str, Any]:
    return await asyncio.to_thread(
        save_checkpoint,
        campaign_id,
        checkpoint_id,
        label,
        is_auto,
        saved_at,
        meta,
        journal,
        snapshot,
        max_checkpoints,
        db_path,
    )


def list_checkpoints(
    campaign_id: str,
    limit: int = 12,
    db_path: Optional[Path] = None,
) -> List[CheckpointSummary]:
    cleaned = (campaign_id or "").strip()
    if not cleaned:
        return []
    with read_connection(db_path) as conn:
        rows = conn.execute(
            """
            SELECT id, label, is_auto, saved_at, snapshot_json
            FROM checkpoints
            WHERE campaign_id = ?
            ORDER BY saved_at DESC, rowid DESC
            LIMIT ?
            """,
            (cleaned, max(1, int(limit))),
        ).fetchall()
        return [_row_to_checkpoint_summary(r) for r in rows]


async def list_checkpoints_async(
    campaign_id: str,
    limit: int = 12,
    db_path: Optional[Path] = None,
) -> List[CheckpointSummary]:
    return await asyncio.to_thread(list_checkpoints, campaign_id, limit, db_path)


def get_checkpoint_raw(
    campaign_id: str,
    checkpoint_id: str,
    db_path: Optional[Path] = None,
) -> Optional[Dict[str, Any]]:
    cleaned = (campaign_id or "").strip()
    if not cleaned or not checkpoint_id:
        return None
    with read_connection(db_path) as conn:
        row = conn.execute(
            """
            SELECT id, label, is_auto, saved_at, meta_json, journal_json, snapshot_json
            FROM checkpoints
            WHERE campaign_id = ? AND id = ?
            LIMIT 1
            """,
            (cleaned, checkpoint_id),
        ).fetchone()
        if row is None:
            return None

    def _safe_load(raw: Optional[str]) -> Any:
        if not raw:
            return None
        try:
            return json.loads(raw)
        except (json.JSONDecodeError, TypeError):
            return None

    return {
        "id": str(row["id"]),
        "label": str(row["label"]),
        "is_auto": bool(row["is_auto"]),
        "saved_at": str(row["saved_at"]),
        "meta": _safe_load(row["meta_json"]),
        "journal": _safe_load(row["journal_json"]),
        "snapshot": _safe_load(row["snapshot_json"]),
    }


async def get_checkpoint_raw_async(
    campaign_id: str,
    checkpoint_id: str,
    db_path: Optional[Path] = None,
) -> Optional[Dict[str, Any]]:
    return await asyncio.to_thread(get_checkpoint_raw, campaign_id, checkpoint_id, db_path)


def delete_checkpoint(
    campaign_id: str,
    checkpoint_id: str,
    db_path: Optional[Path] = None,
) -> bool:
    cleaned = (campaign_id or "").strip()
    if not cleaned or not checkpoint_id:
        return False
    with write_transaction(db_path) as conn:
        cur = conn.execute(
            "DELETE FROM checkpoints WHERE campaign_id = ? AND id = ?",
            (cleaned, checkpoint_id),
        )
        return cur.rowcount > 0


async def delete_checkpoint_async(
    campaign_id: str,
    checkpoint_id: str,
    db_path: Optional[Path] = None,
) -> bool:
    return await asyncio.to_thread(delete_checkpoint, campaign_id, checkpoint_id, db_path)
