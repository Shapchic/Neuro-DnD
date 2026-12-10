import uuid
from datetime import datetime, timezone
from typing import List
from fastapi import APIRouter, Depends, HTTPException, Response, status

from server.core import storage
from server.core.models import CharacterPayload, CharacterRecord
from server.api.auth import get_current_user_code
from server.utils.logger import get_logger

logger = get_logger(__name__)

router = APIRouter(prefix="/characters", tags=["Characters"])


@router.get("", response_model=List[CharacterRecord])
async def list_characters(user_code: str = Depends(get_current_user_code)):
    """Lists all characters belonging to the current user."""
    chars_file = storage.get_user_characters_file(user_code)
    if not chars_file:
        raise HTTPException(status_code=400, detail="Invalid user code.")
    try:
        raw_list = await storage.read_json_strict_async(chars_file)
    except storage.CorruptDataError as exc:
        raise HTTPException(status_code=500, detail=str(exc))
    if not isinstance(raw_list, list):
        return []
    return [CharacterRecord(**item) for item in raw_list if isinstance(item, dict)]


@router.post("", response_model=CharacterRecord, status_code=status.HTTP_201_CREATED)
async def create_character(
    request: CharacterPayload,
    user_code: str = Depends(get_current_user_code),
):
    """Creates a new hero character for the current user atomically."""
    name = (request.name or "").strip()
    if not name:
        raise HTTPException(status_code=400, detail="Character name cannot be empty.")

    chars_file = storage.get_user_characters_file(user_code)
    if not chars_file:
        raise HTTPException(status_code=400, detail="Invalid user code.")

    created_holder = {}

    def _updater(current: list) -> list:
        characters = list(current) if isinstance(current, list) else []
        now = datetime.now(timezone.utc)
        char_id = (request.id or "").strip() or f"char_{uuid.uuid4().hex[:12]}"
        if any(str(c.get("id")) == char_id for c in characters if isinstance(c, dict)):
            char_id = f"char_{uuid.uuid4().hex[:12]}"

        payload_dict = request.model_dump()
        payload_dict["id"] = char_id
        payload_dict["name"] = name
        payload_dict["description"] = (request.description or "").strip()
        payload_dict["created_at"] = now
        payload_dict["updated_at"] = now

        record = CharacterRecord(**payload_dict)
        created_holder["record"] = record
        characters.insert(0, record.model_dump())
        return characters

    try:
        await storage.update_json_async(chars_file, _updater, default_factory=list, raise_on_corrupt=True)
    except storage.CorruptDataError as exc:
        raise HTTPException(status_code=500, detail=str(exc))
    logger.info("Created character %s for user %s", created_holder["record"].id, user_code)
    return created_holder["record"]


@router.get("/{character_id}", response_model=CharacterRecord)
async def get_character(
    character_id: str,
    user_code: str = Depends(get_current_user_code),
):
    """Retrieves a single character by ID."""
    chars_file = storage.get_user_characters_file(user_code)
    if not chars_file:
        raise HTTPException(status_code=400, detail="Invalid user code.")
    try:
        raw_list = await storage.read_json_strict_async(chars_file)
    except storage.CorruptDataError as exc:
        raise HTTPException(status_code=500, detail=str(exc))
    characters = raw_list if isinstance(raw_list, list) else []
    found = next((c for c in characters if isinstance(c, dict) and str(c.get("id")) == character_id), None)
    if not found:
        raise HTTPException(status_code=404, detail="Character not found.")
    return CharacterRecord(**found)


@router.put("/{character_id}", response_model=CharacterRecord)
async def update_character(
    character_id: str,
    request: CharacterPayload,
    user_code: str = Depends(get_current_user_code),
):
    """Updates an existing character belonging to the current user atomically."""
    name = (request.name or "").strip()
    if not name:
        raise HTTPException(status_code=400, detail="Character name cannot be empty.")

    chars_file = storage.get_user_characters_file(user_code)
    if not chars_file:
        raise HTTPException(status_code=400, detail="Invalid user code.")

    updated_holder = {}

    def _updater(current: list) -> list:
        characters = list(current) if isinstance(current, list) else []
        idx = next(
            (i for i, c in enumerate(characters) if isinstance(c, dict) and str(c.get("id")) == character_id),
            -1,
        )
        if idx < 0:
            logger.warning("Character update failed: %s not found for user %s", character_id, user_code)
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
        updated_holder["record"] = record
        characters[idx] = record.model_dump()
        return characters

    try:
        await storage.update_json_async(chars_file, _updater, default_factory=list, raise_on_corrupt=True)
    except storage.CorruptDataError as exc:
        raise HTTPException(status_code=500, detail=str(exc))
    logger.info("Updated character %s for user %s", character_id, user_code)
    return updated_holder["record"]


@router.delete("/{character_id}", status_code=status.HTTP_204_NO_CONTENT)
async def delete_character(
    character_id: str,
    user_code: str = Depends(get_current_user_code),
):
    """Deletes a character belonging to the current user atomically."""
    chars_file = storage.get_user_characters_file(user_code)
    if not chars_file:
        raise HTTPException(status_code=400, detail="Invalid user code.")

    def _updater(current: list) -> list:
        characters = list(current) if isinstance(current, list) else []
        next_chars = [c for c in characters if not (isinstance(c, dict) and str(c.get("id")) == character_id)]
        if len(next_chars) == len(characters):
            logger.warning("Character delete failed: %s not found for user %s", character_id, user_code)
            raise HTTPException(status_code=404, detail="Character not found.")
        return next_chars

    try:
        await storage.update_json_async(chars_file, _updater, default_factory=list, raise_on_corrupt=True)
    except storage.CorruptDataError as exc:
        raise HTTPException(status_code=500, detail=str(exc))
    logger.info("Deleted character %s for user %s", character_id, user_code)
    return Response(status_code=status.HTTP_204_NO_CONTENT)
