import uuid
from typing import List
from fastapi import APIRouter, Depends, HTTPException, Response, status

from server.api.auth import get_current_user_code
from server.core.models import CharacterPayload, CharacterRecord
from server.db import characters_repo
from server.utils.logger import get_logger

logger = get_logger(__name__)

router = APIRouter(prefix="/characters", tags=["Characters"])


def _validate_user_code(user_code: str) -> None:
    try:
        uuid.UUID(user_code)
    except ValueError:
        raise HTTPException(status_code=400, detail="Invalid user code.")


@router.get("", response_model=List[CharacterRecord])
async def list_characters(user_code: str = Depends(get_current_user_code)):
    """Lists all characters belonging to the current user from SQLite."""
    _validate_user_code(user_code)
    return await characters_repo.list_characters_async(user_code)


@router.post("", response_model=CharacterRecord, status_code=status.HTTP_201_CREATED)
async def create_character(
    request: CharacterPayload,
    user_code: str = Depends(get_current_user_code),
):
    """Creates a new hero character for the current user atomically in SQLite."""
    name = (request.name or "").strip()
    if not name:
        raise HTTPException(status_code=400, detail="Character name cannot be empty.")

    _validate_user_code(user_code)
    record = await characters_repo.create_character_async(user_code, request)
    logger.info("Created character %s for user %s", record.id, user_code)
    return record


@router.get("/{character_id}", response_model=CharacterRecord)
async def get_character(
    character_id: str,
    user_code: str = Depends(get_current_user_code),
):
    """Retrieves a single character by ID from SQLite."""
    _validate_user_code(user_code)
    found = await characters_repo.get_character_async(user_code, character_id)
    if not found:
        raise HTTPException(status_code=404, detail="Character not found.")
    return found


@router.put("/{character_id}", response_model=CharacterRecord)
async def update_character(
    character_id: str,
    request: CharacterPayload,
    user_code: str = Depends(get_current_user_code),
):
    """Updates an existing character belonging to the current user atomically in SQLite."""
    name = (request.name or "").strip()
    if not name:
        raise HTTPException(status_code=400, detail="Character name cannot be empty.")

    _validate_user_code(user_code)
    updated = await characters_repo.update_character_async(user_code, character_id, request)
    if updated is None:
        logger.warning("Character update failed: %s not found for user %s", character_id, user_code)
        raise HTTPException(status_code=404, detail="Character not found.")

    logger.info("Updated character %s for user %s", character_id, user_code)
    return updated


@router.delete("/{character_id}", status_code=status.HTTP_204_NO_CONTENT)
async def delete_character(
    character_id: str,
    user_code: str = Depends(get_current_user_code),
):
    """Deletes a character belonging to the current user atomically in SQLite."""
    _validate_user_code(user_code)
    deleted = await characters_repo.delete_character_async(user_code, character_id)
    if not deleted:
        logger.warning("Character delete failed: %s not found for user %s", character_id, user_code)
        raise HTTPException(status_code=404, detail="Character not found.")

    logger.info("Deleted character %s for user %s", character_id, user_code)
    return Response(status_code=status.HTTP_204_NO_CONTENT)
