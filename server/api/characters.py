import uuid
from datetime import datetime, timezone
from typing import List
from fastapi import APIRouter, Depends, HTTPException, Response, status

from server.core import storage
from server.core.models import CharacterPayload, CharacterRecord
from server.api.auth import get_current_user_code

router = APIRouter(prefix="/characters", tags=["Characters"])


def _read_user_characters(user_code: str) -> List[dict]:
    chars_file = storage.get_user_characters_file(user_code)
    if not chars_file:
        raise HTTPException(status_code=400, detail="Invalid user code.")
    data = storage.read_json(chars_file)
    if not isinstance(data, list):
        return []
    return data


def _write_user_characters(user_code: str, characters: List[dict]) -> None:
    chars_file = storage.get_user_characters_file(user_code)
    if not chars_file:
        raise HTTPException(status_code=400, detail="Invalid user code.")
    storage.write_json(chars_file, characters)


@router.get("", response_model=List[CharacterRecord])
async def list_characters(user_code: str = Depends(get_current_user_code)):
    """Lists all characters belonging to the current user."""
    raw_list = await storage.read_json_async(storage.get_user_characters_file(user_code))
    if not isinstance(raw_list, list):
        return []
    return [CharacterRecord(**item) for item in raw_list if isinstance(item, dict)]


@router.post("", response_model=CharacterRecord, status_code=status.HTTP_201_CREATED)
async def create_character(
    request: CharacterPayload,
    user_code: str = Depends(get_current_user_code),
):
    """Creates a new hero character for the current user."""
    name = (request.name or "").strip()
    if not name:
        raise HTTPException(status_code=400, detail="Character name cannot be empty.")

    now = datetime.now(timezone.utc)
    char_id = (request.id or "").strip() or f"char_{uuid.uuid4().hex[:12]}"

    characters = _read_user_characters(user_code)
    if any(str(c.get("id")) == char_id for c in characters):
        char_id = f"char_{uuid.uuid4().hex[:12]}"

    payload_dict = request.model_dump()
    payload_dict["id"] = char_id
    payload_dict["name"] = name
    payload_dict["description"] = (request.description or "").strip()
    payload_dict["created_at"] = now
    payload_dict["updated_at"] = now

    record = CharacterRecord(**payload_dict)
    characters.insert(0, record.model_dump())
    _write_user_characters(user_code, characters)
    return record


@router.get("/{character_id}", response_model=CharacterRecord)
async def get_character(
    character_id: str,
    user_code: str = Depends(get_current_user_code),
):
    """Retrieves a single character by ID."""
    characters = _read_user_characters(user_code)
    found = next((c for c in characters if str(c.get("id")) == character_id), None)
    if not found:
        raise HTTPException(status_code=404, detail="Character not found.")
    return CharacterRecord(**found)


@router.put("/{character_id}", response_model=CharacterRecord)
async def update_character(
    character_id: str,
    request: CharacterPayload,
    user_code: str = Depends(get_current_user_code),
):
    """Updates an existing character belonging to the current user."""
    name = (request.name or "").strip()
    if not name:
        raise HTTPException(status_code=400, detail="Character name cannot be empty.")

    characters = _read_user_characters(user_code)
    idx = next((i for i, c in enumerate(characters) if str(c.get("id")) == character_id), -1)
    if idx < 0:
        raise HTTPException(status_code=404, detail="Character not found.")

    existing = characters[idx]
    now = datetime.now(timezone.utc)
    payload_dict = request.model_dump()
    payload_dict["id"] = character_id
    payload_dict["name"] = name
    payload_dict["description"] = (request.description or "").strip()
    payload_dict["created_at"] = existing.get("created_at") or now
    payload_dict["updated_at"] = now

    record = CharacterRecord(**payload_dict)
    characters[idx] = record.model_dump()
    _write_user_characters(user_code, characters)
    return record


@router.delete("/{character_id}", status_code=status.HTTP_204_NO_CONTENT)
async def delete_character(
    character_id: str,
    user_code: str = Depends(get_current_user_code),
):
    """Deletes a character belonging to the current user."""
    characters = _read_user_characters(user_code)
    next_chars = [c for c in characters if str(c.get("id")) != character_id]
    if len(next_chars) == len(characters):
        raise HTTPException(status_code=404, detail="Character not found.")

    _write_user_characters(user_code, next_chars)
    return Response(status_code=status.HTTP_204_NO_CONTENT)
