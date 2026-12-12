import re
import uuid
from datetime import datetime, timezone
from typing import Any, Optional
from fastapi import APIRouter, Body, Depends, HTTPException
from starlette import status
from starlette.responses import Response

from server.api.auth import get_current_user_code
from server.core import storage
from server.core.models import (
    AddJournalEntryRequest,
    CampaignDetailsResponse,
    CampaignJournal,
    CampaignMeta,
    CheckpointSummary,
    CreateCampaignRequest,
    Message,
    RestoreCheckpointResponse,
    SaveCheckpointRequest,
    UpdateCampaignRequest,
)
from server.core.security import derive_public_player_id
from server.db import campaigns_repo, characters_repo, users_repo
from server.utils.logger import get_logger

logger = get_logger("api.campaigns")

router = APIRouter(prefix="/campaigns", tags=["Campaigns"])


async def _resolve_campaign_access(
    campaign_id: str,
    user_code: str,
    require_owner: bool = False,
) -> tuple[str, CampaignMeta]:
    """Resolves campaign owner from SQLite and verifies read/play or owner access."""
    try:
        uuid.UUID(campaign_id)
    except ValueError:
        raise HTTPException(status_code=400, detail="Invalid campaign ID format.")

    meta = await campaigns_repo.get_campaign_by_id_async(campaign_id)
    if meta is None:
        raise HTTPException(status_code=404, detail="Campaign not found.")

    owner_code = meta.host_user_code
    is_owner = owner_code == user_code
    if require_owner and not is_owner:
        raise HTTPException(status_code=403, detail="Only the campaign owner can modify this campaign.")

    if not is_owner:
        is_member = user_code in (meta.players or [])
        if not is_member:
            active_rooms = await storage.room_store.list_rooms()
            is_member = any(
                str(r.get("campaign_id") or "") == str(campaign_id)
                and user_code in (r.get("players") or [])
                for r in active_rooms
            )
        if not is_member:
            raise HTTPException(status_code=403, detail="Access to this campaign is forbidden.")

    return owner_code, meta


async def _bump_linked_rooms_revision(campaign_id: str) -> None:
    """Increments campaign_rev on active rooms linked to campaign_id so co-op guests sync new turns."""
    target = str(campaign_id)

    def _mutator(all_rooms: list) -> bool:
        changed = False
        for room in all_rooms:
            if str(room.get("campaign_id") or "") == target:
                room["campaign_rev"] = int(room.get("campaign_rev") or 0) + 1
                changed = True
        return changed

    await storage.room_store.mutate(_mutator)


@router.post("", response_model=CampaignMeta)
async def create_campaign(
    request: CreateCampaignRequest,
    user_code: str = Depends(get_current_user_code),
):
    """Creates a new campaign in SQLite for the logged-in user."""
    try:
        uuid.UUID(user_code)
    except ValueError:
        raise HTTPException(status_code=400, detail="Invalid user code.")

    new_campaign_meta = CampaignMeta(
        name=request.name,
        tone=request.tone,
        difficulty=request.difficulty,
        host_user_code=user_code,
    )

    return await campaigns_repo.create_campaign_async(new_campaign_meta)


@router.get("", response_model=list[CampaignMeta])
async def list_user_campaigns(user_code: str = Depends(get_current_user_code)):
    """Lists all campaigns owned by the current user from SQLite."""
    return await campaigns_repo.list_campaigns_by_host_async(user_code)


@router.get("/{campaign_id}", response_model=CampaignDetailsResponse)
async def get_campaign_details(
    campaign_id: str,
    user_code: str = Depends(get_current_user_code),
):
    """Retrieves the metadata and journal for a campaign (owner or co-op party member) from SQLite."""
    owner_code, meta_model = await _resolve_campaign_access(campaign_id, user_code, require_owner=False)
    journal = await campaigns_repo.get_journal_async(campaign_id)

    if user_code != owner_code and meta_model.host_user_code != user_code:
        meta_model = meta_model.model_copy(
            update={
                "host_user_code": derive_public_player_id(meta_model.host_user_code),
                "players": [derive_public_player_id(p) for p in meta_model.players],
            }
        )

    return CampaignDetailsResponse(meta=meta_model, journal=journal)


@router.patch("/{campaign_id}", response_model=CampaignMeta)
async def update_campaign(
    campaign_id: str,
    request: UpdateCampaignRequest,
    user_code: str = Depends(get_current_user_code),
):
    """Updates metadata (name, tone, difficulty) of a campaign owned by the current user."""
    await _resolve_campaign_access(campaign_id, user_code, require_owner=True)
    updates = {k: v for k, v in request.model_dump(exclude_unset=True).items() if v is not None}

    updated = await campaigns_repo.update_campaign_meta_async(campaign_id, updates)
    if updated is None:
        raise HTTPException(status_code=404, detail="Campaign not found.")

    logger.info("Updated campaign %s for user %s (fields=%s)", campaign_id, user_code, list(updates.keys()))
    return updated


async def _resolve_journal_sender_name(campaign_id: str, user_code: str) -> Optional[str]:
    """Resolves hero/character name (or username fallback) when journal client omits sender."""
    target = str(campaign_id)
    active_rooms = await storage.room_store.list_rooms()
    for room in active_rooms:
        if str(room.get("campaign_id") or "") == target:
            hero = (room.get("player_heroes") or {}).get(user_code)
            if isinstance(hero, dict) and str(hero.get("hero_name") or "").strip():
                return str(hero["hero_name"]).strip()[:120]

    primary = await characters_repo.get_primary_character_async(user_code)
    if primary is not None and primary.name.strip():
        return primary.name.strip()[:120]

    user_profile = await users_repo.get_user_by_code_async(user_code)
    if user_profile and user_profile.username.strip():
        return user_profile.username.strip()[:120]
    return None


@router.post("/{campaign_id}/journal", response_model=CampaignJournal)
async def add_journal_entry(
    campaign_id: str,
    request: AddJournalEntryRequest,
    user_code: str = Depends(get_current_user_code),
):
    """Atomically appends a new entry to the campaign's SQLite journal without lost updates."""
    await _resolve_campaign_access(campaign_id, user_code, require_owner=False)

    entry = request.message
    if entry.role == "user" and not entry.sender:
        resolved_sender = await _resolve_journal_sender_name(campaign_id, user_code)
        if resolved_sender:
            entry = entry.model_copy(update={"sender": resolved_sender})

    try:
        journal = await campaigns_repo.append_journal_entry_async(campaign_id, entry)
    except FileNotFoundError:
        raise HTTPException(status_code=404, detail="Campaign not found.")

    await _bump_linked_rooms_revision(campaign_id)
    return journal


@router.post("/{campaign_id}/checkpoint")
async def save_campaign_checkpoint(
    campaign_id: str,
    request: Optional[SaveCheckpointRequest] = Body(default=None),
    user_code: str = Depends(get_current_user_code),
):
    """Saves a snapshot of the current campaign state (meta, journal, and optional client UI snapshot) in SQLite. Owner only."""
    _, meta = await _resolve_campaign_access(campaign_id, user_code, require_owner=True)
    journal = await campaigns_repo.get_journal_async(campaign_id)

    now = datetime.now(timezone.utc)
    is_auto = bool(request.is_auto) if request else False
    raw_id = (request.id or "").strip() if request else ""
    if raw_id and re.fullmatch(r"[A-Za-z0-9_-]{1,64}", raw_id):
        cp_id = raw_id
    elif is_auto:
        cp_id = "cp_auto"
    else:
        cp_id = f"cp_{int(now.timestamp() * 1000)}"

    label = (request.label or "").strip() if request else ""
    if not label:
        label = (
            f"Автосохранение • {meta.name}"
            if is_auto
            else f"Костёр • {meta.name}"
        )

    saved = await campaigns_repo.save_checkpoint_async(
        campaign_id=campaign_id,
        checkpoint_id=cp_id,
        label=label,
        is_auto=is_auto,
        saved_at=now,
        meta=meta,
        journal=journal,
        snapshot=request.snapshot if request else None,
        max_checkpoints=12,
    )

    return {
        "message": "Checkpoint saved successfully",
        **saved,
    }


@router.get("/{campaign_id}/checkpoints", response_model=list[CheckpointSummary])
async def list_campaign_checkpoints(
    campaign_id: str,
    user_code: str = Depends(get_current_user_code),
):
    """Lists all saved checkpoints for a campaign from SQLite, newest first."""
    await _resolve_campaign_access(campaign_id, user_code, require_owner=False)
    return await campaigns_repo.list_checkpoints_async(campaign_id, limit=12)


def _coerce_restored_journal_entries(raw_items: list) -> list[Message]:
    entries: list[Message] = []
    for item in raw_items:
        if not isinstance(item, dict):
            continue
        role = str(item.get("role") or "").strip().lower()
        content = str(item.get("content") or "").strip()
        if role not in ("user", "assistant", "system") or not content:
            continue
        ts = item.get("timestamp")
        sender = item.get("sender")
        if ts is not None:
            try:
                entries.append(Message(role=role, content=content, sender=sender, timestamp=ts))
                continue
            except (ValueError, TypeError):
                pass
        entries.append(Message(role=role, content=content, sender=sender))
    return entries


def _coerce_restored_journal(raw_journal: Any, snapshot: Optional[dict]) -> CampaignJournal:
    if isinstance(raw_journal, dict) and isinstance(raw_journal.get("entries"), list):
        try:
            return CampaignJournal(**raw_journal)
        except (ValueError, TypeError) as exc:
            logger.warning("Normalizing legacy/invalid journal entries during restore: %s", exc)
            return CampaignJournal(entries=_coerce_restored_journal_entries(raw_journal["entries"]))
    if snapshot and isinstance(snapshot.get("sceneHistory"), list):
        return CampaignJournal(entries=_coerce_restored_journal_entries(snapshot["sceneHistory"]))
    return CampaignJournal(entries=[])


@router.post("/{campaign_id}/checkpoints/{checkpoint_id}/restore", response_model=RestoreCheckpointResponse)
async def restore_campaign_checkpoint(
    campaign_id: str,
    checkpoint_id: str,
    user_code: str = Depends(get_current_user_code),
):
    """Restores server-side campaign journal (and room revision/scene_state) from a saved SQLite checkpoint slot. Owner only."""
    if not re.fullmatch(r"[A-Za-z0-9_-]{1,64}", checkpoint_id):
        raise HTTPException(status_code=400, detail="Invalid checkpoint ID format.")

    _, meta = await _resolve_campaign_access(campaign_id, user_code, require_owner=True)

    cp_data = await campaigns_repo.get_checkpoint_raw_async(campaign_id, checkpoint_id)
    if cp_data is None:
        raise HTTPException(status_code=404, detail="Checkpoint not found.")

    snapshot = cp_data.get("snapshot") if isinstance(cp_data.get("snapshot"), dict) else None
    raw_journal = cp_data.get("journal")
    restored_journal = _coerce_restored_journal(raw_journal, snapshot)

    await campaigns_repo.replace_journal_and_maybe_clear_auto_async(
        campaign_id=campaign_id,
        entries=restored_journal.entries,
        clear_auto_checkpoint=(checkpoint_id != "cp_auto"),
    )

    # Synchronize active rooms linked to this campaign so party members receive the rollback cleanly
    target_camp = str(campaign_id)

    def _sync_rooms_after_restore(all_rooms: list) -> bool:
        changed = False
        for room in all_rooms:
            if str(room.get("campaign_id") or "") == target_camp:
                room["campaign_rev"] = int(room.get("campaign_rev") or 0) + 1
                if snapshot is not None:
                    scene_state = dict(room.get("scene_state") or {})
                    scene_state["scene_image"] = snapshot.get("currentSceneImage")
                    scene_state["scene_caption"] = snapshot.get("currentSceneCaption") or ""
                    scene_state["location_name"] = snapshot.get("currentLocationName") or ""
                    visited = snapshot.get("visitedLocations")
                    scene_state["visited_locations"] = visited if isinstance(visited, list) else []
                    scene_state["active_enemy"] = snapshot.get("activeEnemyVisual")
                    scene_state["initiative"] = (
                        snapshot.get("initiativeOrder")
                        if isinstance(snapshot.get("initiativeOrder"), list)
                        else []
                    )
                    scene_state["pending_check"] = snapshot.get("pendingCheck")
                    room["scene_state"] = scene_state
                changed = True
        return changed

    await storage.room_store.mutate(_sync_rooms_after_restore)
    logger.info("Restored checkpoint %s for campaign %s by owner %s", checkpoint_id, campaign_id, user_code)

    return RestoreCheckpointResponse(
        checkpoint_id=checkpoint_id,
        meta=meta,
        journal=restored_journal,
        snapshot=snapshot,
    )


@router.delete("/{campaign_id}/checkpoints/{checkpoint_id}", status_code=status.HTTP_204_NO_CONTENT)
async def delete_campaign_checkpoint(
    campaign_id: str,
    checkpoint_id: str,
    user_code: str = Depends(get_current_user_code),
):
    """Deletes a specific checkpoint slot from SQLite. Owner only."""
    if not re.fullmatch(r"[A-Za-z0-9_-]{1,64}", checkpoint_id):
        raise HTTPException(status_code=400, detail="Invalid checkpoint ID format.")

    await _resolve_campaign_access(campaign_id, user_code, require_owner=True)

    deleted = await campaigns_repo.delete_checkpoint_async(campaign_id, checkpoint_id)
    if not deleted:
        raise HTTPException(status_code=404, detail="Checkpoint not found.")

    return Response(status_code=status.HTTP_204_NO_CONTENT)


@router.delete("/{campaign_id}", status_code=status.HTTP_204_NO_CONTENT)
async def delete_campaign(
    campaign_id: str,
    user_code: str = Depends(get_current_user_code),
):
    """Deletes a user's campaign from SQLite, cascading to its journal entries and checkpoints."""
    await _resolve_campaign_access(campaign_id, user_code, require_owner=True)

    deleted = await campaigns_repo.delete_campaign_async(campaign_id)
    if not deleted:
        raise HTTPException(status_code=404, detail="Campaign not found.")

    return Response(status_code=status.HTTP_204_NO_CONTENT)
