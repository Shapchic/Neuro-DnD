import asyncio
import json
import sqlite3
import uuid
from datetime import datetime, timezone
from pathlib import Path
from typing import Any, Dict, List, Optional

from server.core.models import CharacterPayload, CharacterRecord
from server.db.database import read_connection, write_transaction


def _utc_now() -> datetime:
    return datetime.now(timezone.utc)


def _format_dt(dt: Any) -> str:
    if isinstance(dt, datetime):
        if dt.tzinfo is None:
            dt = dt.replace(tzinfo=timezone.utc)
        return dt.isoformat()
    if isinstance(dt, str) and dt.strip():
        return dt.strip()
    return _utc_now().isoformat()


def _serialize_details(record: CharacterRecord) -> str:
    details = {
        "stats": record.stats,
        "inventory": [item.model_dump() for item in record.inventory],
        "traits": list(record.traits or []),
        "abilities": list(record.abilities or []),
        "customAbilityImage": record.customAbilityImage,
        "customAbilityLabel": record.customAbilityLabel,
    }
    return json.dumps(details, default=str, ensure_ascii=False)


def _row_to_character(row: sqlite3.Row) -> CharacterRecord:
    raw_details = row["details_json"]
    details: Dict[str, Any] = {}
    if raw_details:
        try:
            parsed = json.loads(raw_details)
            if isinstance(parsed, dict):
                details = parsed
        except (json.JSONDecodeError, TypeError):
            details = {}

    return CharacterRecord(
        schemaVersion=int(row["schema_version"] or 2),
        id=str(row["id"]),
        name=str(row["name"]),
        race=str(row["race"] or "human"),
        classId=str(row["class_id"] or "knight"),
        level=int(row["level"] or 1),
        avatarUrl=row["avatar_url"] if row["avatar_url"] is not None else "",
        appearance=row["appearance"] if row["appearance"] is not None else "",
        description=row["description"] if row["description"] is not None else "",
        stats=details.get("stats") if isinstance(details.get("stats"), dict) else {},
        inventory=details.get("inventory") if isinstance(details.get("inventory"), list) else [],
        traits=details.get("traits") if isinstance(details.get("traits"), list) else [],
        abilities=details.get("abilities") if isinstance(details.get("abilities"), list) else [],
        customAbilityImage=details.get("customAbilityImage"),
        customAbilityLabel=details.get("customAbilityLabel"),
        created_at=row["created_at"],
        updated_at=row["updated_at"],
    )


def list_characters(user_code: str, db_path: Optional[Path] = None) -> List[CharacterRecord]:
    cleaned = (user_code or "").strip()
    if not cleaned:
        return []
    with read_connection(db_path) as conn:
        rows = conn.execute(
            """
            SELECT * FROM characters
            WHERE user_code = ?
            ORDER BY created_at DESC, rowid DESC
            """,
            (cleaned,),
        ).fetchall()
        return [_row_to_character(r) for r in rows]


async def list_characters_async(user_code: str, db_path: Optional[Path] = None) -> List[CharacterRecord]:
    return await asyncio.to_thread(list_characters, user_code, db_path)


def get_character(
    user_code: str,
    character_id: str,
    db_path: Optional[Path] = None,
) -> Optional[CharacterRecord]:
    cleaned_user = (user_code or "").strip()
    cleaned_id = (character_id or "").strip()
    if not cleaned_user or not cleaned_id:
        return None
    with read_connection(db_path) as conn:
        row = conn.execute(
            """
            SELECT * FROM characters
            WHERE user_code = ? AND id = ?
            LIMIT 1
            """,
            (cleaned_user, cleaned_id),
        ).fetchone()
        return _row_to_character(row) if row is not None else None


async def get_character_async(
    user_code: str,
    character_id: str,
    db_path: Optional[Path] = None,
) -> Optional[CharacterRecord]:
    return await asyncio.to_thread(get_character, user_code, character_id, db_path)


def get_primary_character(user_code: str, db_path: Optional[Path] = None) -> Optional[CharacterRecord]:
    """Returns the user's most recently created character, or None."""
    cleaned = (user_code or "").strip()
    if not cleaned:
        return None
    with read_connection(db_path) as conn:
        row = conn.execute(
            """
            SELECT * FROM characters
            WHERE user_code = ?
            ORDER BY created_at DESC, rowid DESC
            LIMIT 1
            """,
            (cleaned,),
        ).fetchone()
        return _row_to_character(row) if row is not None else None


async def get_primary_character_async(
    user_code: str,
    db_path: Optional[Path] = None,
) -> Optional[CharacterRecord]:
    return await asyncio.to_thread(get_primary_character, user_code, db_path)


def create_character(
    user_code: str,
    payload: CharacterPayload,
    db_path: Optional[Path] = None,
) -> CharacterRecord:
    cleaned_user = (user_code or "").strip()
    now = _utc_now()
    name = (payload.name or "").strip()

    with write_transaction(db_path) as conn:
        char_id = (payload.id or "").strip() or f"char_{uuid.uuid4().hex[:12]}"
        exists = conn.execute(
            "SELECT 1 FROM characters WHERE user_code = ? AND id = ? LIMIT 1",
            (cleaned_user, char_id),
        ).fetchone()
        if exists is not None:
            char_id = f"char_{uuid.uuid4().hex[:12]}"

        payload_dict = payload.model_dump()
        payload_dict["id"] = char_id
        payload_dict["name"] = name
        payload_dict["description"] = (payload.description or "").strip()
        payload_dict["created_at"] = now
        payload_dict["updated_at"] = now
        record = CharacterRecord(**payload_dict)

        conn.execute(
            """
            INSERT INTO characters (
                user_code, id, schema_version, name, race, class_id, level,
                avatar_url, appearance, description, details_json,
                created_at, updated_at
            )
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
            """,
            (
                cleaned_user,
                record.id,
                record.schemaVersion,
                record.name,
                record.race,
                record.classId,
                record.level,
                record.avatarUrl,
                record.appearance,
                record.description,
                _serialize_details(record),
                _format_dt(record.created_at),
                _format_dt(record.updated_at),
            ),
        )
        return record


async def create_character_async(
    user_code: str,
    payload: CharacterPayload,
    db_path: Optional[Path] = None,
) -> CharacterRecord:
    return await asyncio.to_thread(create_character, user_code, payload, db_path)


def update_character(
    user_code: str,
    character_id: str,
    payload: CharacterPayload,
    db_path: Optional[Path] = None,
) -> Optional[CharacterRecord]:
    cleaned_user = (user_code or "").strip()
    cleaned_id = (character_id or "").strip()
    now = _utc_now()
    name = (payload.name or "").strip()

    with write_transaction(db_path) as conn:
        existing = conn.execute(
            """
            SELECT created_at FROM characters
            WHERE user_code = ? AND id = ?
            LIMIT 1
            """,
            (cleaned_user, cleaned_id),
        ).fetchone()
        if existing is None:
            return None

        payload_dict = payload.model_dump()
        payload_dict["id"] = cleaned_id
        payload_dict["name"] = name
        payload_dict["description"] = (payload.description or "").strip()
        payload_dict["created_at"] = existing["created_at"] or now
        payload_dict["updated_at"] = now
        record = CharacterRecord(**payload_dict)

        conn.execute(
            """
            UPDATE characters
            SET schema_version = ?, name = ?, race = ?, class_id = ?, level = ?,
                avatar_url = ?, appearance = ?, description = ?, details_json = ?,
                updated_at = ?
            WHERE user_code = ? AND id = ?
            """,
            (
                record.schemaVersion,
                record.name,
                record.race,
                record.classId,
                record.level,
                record.avatarUrl,
                record.appearance,
                record.description,
                _serialize_details(record),
                _format_dt(record.updated_at),
                cleaned_user,
                cleaned_id,
            ),
        )
        return record


async def update_character_async(
    user_code: str,
    character_id: str,
    payload: CharacterPayload,
    db_path: Optional[Path] = None,
) -> Optional[CharacterRecord]:
    return await asyncio.to_thread(update_character, user_code, character_id, payload, db_path)


def delete_character(
    user_code: str,
    character_id: str,
    db_path: Optional[Path] = None,
) -> bool:
    cleaned_user = (user_code or "").strip()
    cleaned_id = (character_id or "").strip()
    if not cleaned_user or not cleaned_id:
        return False
    with write_transaction(db_path) as conn:
        cur = conn.execute(
            "DELETE FROM characters WHERE user_code = ? AND id = ?",
            (cleaned_user, cleaned_id),
        )
        return cur.rowcount > 0


async def delete_character_async(
    user_code: str,
    character_id: str,
    db_path: Optional[Path] = None,
) -> bool:
    return await asyncio.to_thread(delete_character, user_code, character_id, db_path)
