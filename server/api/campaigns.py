import asyncio
import re
import uuid
import shutil
from datetime import datetime, timezone
from typing import Any, Optional
from fastapi import APIRouter, Depends, HTTPException, Body
from starlette.responses import Response
from starlette import status

from server.core import storage
from server.core.security import derive_public_player_id
from server.core.models import (
    CreateCampaignRequest, UpdateCampaignRequest, CampaignMeta, CampaignJournal, Message,
    CampaignDetailsResponse, AddJournalEntryRequest,
    SaveCheckpointRequest, CheckpointSummary, RestoreCheckpointResponse,
)
from server.api.auth import get_current_user_code
from server.utils.logger import get_logger

logger = get_logger("api.campaigns")

router = APIRouter(prefix="/campaigns", tags=["Campaigns"])


async def _resolve_campaign_access(
    campaign_id: str,
    user_code: str,
    require_owner: bool = False,
) -> tuple[str, dict]:
    """Resolves campaign owner and verifies read/play or owner access."""
    try:
        uuid.UUID(campaign_id)
    except ValueError:
        raise HTTPException(status_code=400, detail="Invalid campaign ID format.")

    own_meta_path = storage.get_campaign_meta_file(user_code, campaign_id)
    owner_code: Optional[str] = None
    if own_meta_path and await storage.path_exists_async(own_meta_path):
        owner_code = user_code
    else:
        owner_code = await storage.resolve_campaign_owner_async(campaign_id)

    if not owner_code:
        raise HTTPException(status_code=404, detail="Campaign not found.")

    meta_path = storage.get_campaign_meta_file(owner_code, campaign_id)
    meta_data = await storage.read_json_async(meta_path) if meta_path else None
    if not meta_data:
        raise HTTPException(status_code=404, detail="Campaign not found.")

    is_owner = (owner_code == user_code) or (meta_data.get("host_user_code") == user_code)
    if require_owner and not is_owner:
        raise HTTPException(status_code=403, detail="Only the campaign owner can modify this campaign.")

    if not is_owner:
        listed_players = meta_data.get("players") or []
        is_member = user_code in listed_players
        if not is_member:
            active_rooms = await storage.room_store.list_rooms()
            is_member = any(
                str(r.get("campaign_id") or "") == str(campaign_id)
                and user_code in (r.get("players") or [])
                for r in active_rooms
            )
        if not is_member:
            raise HTTPException(status_code=403, detail="Access to this campaign is forbidden.")

    return owner_code, meta_data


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
    user_code: str = Depends(get_current_user_code)
):
    """Creates a new campaign for the logged-in user."""
    campaigns_dir = storage.get_campaigns_dir(user_code)
    if not campaigns_dir:
        raise HTTPException(status_code=400, detail="Invalid user code.")

    await asyncio.to_thread(campaigns_dir.mkdir, parents=True, exist_ok=True)

    new_campaign_meta = CampaignMeta(
        name=request.name,
        tone=request.tone,
        difficulty=request.difficulty,
        host_user_code=user_code,
    )

    meta_path = storage.get_campaign_meta_file(user_code, str(new_campaign_meta.id))
    await storage.write_json_async(meta_path, new_campaign_meta.model_dump())

    journal_path = storage.get_campaign_journal_file(user_code, str(new_campaign_meta.id))
    initial_journal = CampaignJournal()
    await storage.write_json_async(journal_path, initial_journal.model_dump())

    await storage.register_campaign_in_index_async(str(new_campaign_meta.id), user_code)

    return new_campaign_meta


@router.get("", response_model=list[CampaignMeta])
async def list_user_campaigns(user_code: str = Depends(get_current_user_code)):
    """Lists all campaigns belonging to the current user."""
    campaigns_dir = storage.get_campaigns_dir(user_code)
    if not campaigns_dir or not await storage.path_exists_async(campaigns_dir):
        return []

    def _scan_meta_files():
        return [
            camp_dir / "meta.json"
            for camp_dir in campaigns_dir.iterdir()
            if camp_dir.is_dir() and (camp_dir / "meta.json").exists()
        ]

    meta_files = await asyncio.to_thread(_scan_meta_files)
    campaign_metas = []
    for meta_file in meta_files:
        meta_data = await storage.read_json_async(meta_file)
        if meta_data:
            campaign_metas.append(CampaignMeta(**meta_data))

    return campaign_metas


@router.get("/{campaign_id}", response_model=CampaignDetailsResponse)
async def get_campaign_details(
    campaign_id: str,
    user_code: str = Depends(get_current_user_code)
):
    """Retrieves the metadata and journal for a campaign (owner or co-op party member)."""
    owner_code, meta_data = await _resolve_campaign_access(campaign_id, user_code, require_owner=False)
    journal_path = storage.get_campaign_journal_file(owner_code, campaign_id)
    journal_data = await storage.read_json_async(journal_path) if journal_path else None

    if not journal_data:
        raise HTTPException(status_code=404, detail="Campaign not found.")

    meta_model = CampaignMeta(**meta_data)
    if user_code != owner_code and meta_model.host_user_code != user_code:
        meta_model = meta_model.model_copy(
            update={
                "host_user_code": derive_public_player_id(meta_model.host_user_code),
                "players": [derive_public_player_id(p) for p in meta_model.players],
            }
        )

    return CampaignDetailsResponse(
        meta=meta_model,
        journal=CampaignJournal(**journal_data)
    )


@router.patch("/{campaign_id}", response_model=CampaignMeta)
async def update_campaign(
    campaign_id: str,
    request: UpdateCampaignRequest,
    user_code: str = Depends(get_current_user_code),
):
    """Updates metadata (name, tone, difficulty) of a campaign owned by the current user."""
    owner_code, _ = await _resolve_campaign_access(campaign_id, user_code, require_owner=True)
    meta_path = storage.get_campaign_meta_file(owner_code, campaign_id)
    if not meta_path or not await storage.path_exists_async(meta_path):
        raise HTTPException(status_code=404, detail="Campaign not found.")

    updates = {k: v for k, v in request.model_dump(exclude_unset=True).items() if v is not None}
    result_holder: dict[str, CampaignMeta] = {}

    def _updater(meta_data):
        if not meta_data:
            raise HTTPException(status_code=404, detail="Campaign not found.")
        current = CampaignMeta(**meta_data)
        if current.host_user_code != user_code:
            raise HTTPException(status_code=403, detail="Only the campaign owner can update this campaign.")
        updated = current.model_copy(update=updates) if updates else current
        result_holder["meta"] = updated
        return updated.model_dump()

    await storage.update_json_async(meta_path, _updater)
    logger.info("Updated campaign %s for user %s (fields=%s)", campaign_id, user_code, list(updates.keys()))
    return result_holder["meta"]


async def _resolve_journal_sender_name(campaign_id: str, user_code: str) -> Optional[str]:
    """Resolves hero/character name (or username fallback) when journal client omits sender."""
    target = str(campaign_id)
    active_rooms = await storage.room_store.list_rooms()
    for room in active_rooms:
        if str(room.get("campaign_id") or "") == target:
            hero = (room.get("player_heroes") or {}).get(user_code)
            if isinstance(hero, dict) and str(hero.get("hero_name") or "").strip():
                return str(hero["hero_name"]).strip()[:120]

    chars_file = storage.get_user_characters_file(user_code)
    if chars_file:
        chars = await storage.read_json_async(chars_file)
        if isinstance(chars, list) and chars and isinstance(chars[0], dict):
            name = str(chars[0].get("name") or "").strip()
            if name:
                return name[:120]

    profile_file = storage.get_user_profile_file(user_code)
    if profile_file:
        profile = await storage.read_json_async(profile_file)
        if isinstance(profile, dict):
            username = str(profile.get("username") or "").strip()
            if username:
                return username[:120]
    return None


@router.post("/{campaign_id}/journal", response_model=CampaignJournal)
async def add_journal_entry(
    campaign_id: str,
    request: AddJournalEntryRequest,
    user_code: str = Depends(get_current_user_code)
):
    """Atomically adds a new entry to the campaign's journal without blocking or lost updates."""
    owner_code, _ = await _resolve_campaign_access(campaign_id, user_code, require_owner=False)
    journal_path = storage.get_campaign_journal_file(owner_code, campaign_id)
    if not journal_path:
        raise HTTPException(status_code=400, detail="Invalid campaign ID format.")

    if not await storage.path_exists_async(journal_path):
        raise HTTPException(status_code=404, detail="Campaign journal not found.")

    entry = request.message
    if entry.role == "user" and not entry.sender:
        resolved_sender = await _resolve_journal_sender_name(campaign_id, user_code)
        if resolved_sender:
            entry = entry.model_copy(update={"sender": resolved_sender})

    result_holder = {}

    def _updater(journal_data):
        if journal_data is None:
            raise HTTPException(status_code=404, detail="Campaign journal not found.")
        journal = CampaignJournal(**journal_data)
        journal.entries.append(entry)
        result_holder["journal"] = journal
        return journal.model_dump()

    await storage.update_json_async(journal_path, _updater)
    await _bump_linked_rooms_revision(campaign_id)
    return result_holder["journal"]


async def _remove_checkpoint_file_with_lock(file_path) -> None:
    """Deletes a checkpoint JSON file and any stale companion .lock file safely."""
    try:
        await asyncio.to_thread(file_path.unlink, missing_ok=True)
    except OSError as exc:
        logger.warning("Failed to remove checkpoint file %s: %s", file_path, exc)
    lock_file = file_path.with_suffix(".lock")
    try:
        await asyncio.to_thread(lock_file.unlink, missing_ok=True)
    except OSError:
        pass


async def _rotate_checkpoint_files(checkpoints_dir, max_files: int = 12) -> None:
    """Deletes oldest checkpoint JSON files (and their .lock files) on disk if count exceeds max_files."""
    cp_files = await asyncio.to_thread(lambda: list(checkpoints_dir.glob("*.json")))
    if len(cp_files) <= max_files:
        return

    scored = []
    for cp_file in cp_files:
        data = await storage.read_json_async(cp_file)
        saved_at = data.get("saved_at") if isinstance(data, dict) else None
        if not saved_at:
            try:
                mtime = await asyncio.to_thread(lambda p=cp_file: p.stat().st_mtime)
            except FileNotFoundError:
                continue
            saved_at = datetime.fromtimestamp(mtime, tz=timezone.utc).isoformat()
        scored.append((str(saved_at), cp_file))

    scored.sort(key=lambda item: item[0], reverse=True)
    for _, stale_file in scored[max_files:]:
        await _remove_checkpoint_file_with_lock(stale_file)


@router.post("/{campaign_id}/checkpoint")
async def save_campaign_checkpoint(
    campaign_id: str,
    request: Optional[SaveCheckpointRequest] = Body(default=None),
    user_code: str = Depends(get_current_user_code)
):
    """Saves a snapshot of the current campaign state (meta, journal, and optional client UI snapshot). Owner only."""
    owner_code, _ = await _resolve_campaign_access(campaign_id, user_code, require_owner=True)
    campaign_details = await get_campaign_details(campaign_id, user_code)

    checkpoints_dir = storage.get_campaign_checkpoints_dir(owner_code, campaign_id)
    if not checkpoints_dir:
        raise HTTPException(status_code=400, detail="Invalid campaign ID format.")
    await asyncio.to_thread(checkpoints_dir.mkdir, parents=True, exist_ok=True)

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
            f"Автосохранение • {campaign_details.meta.name}"
            if is_auto
            else f"Костёр • {campaign_details.meta.name}"
        )

    checkpoint_file = checkpoints_dir / f"{cp_id}.json"
    payload = campaign_details.model_dump()
    payload.update({
        "id": cp_id,
        "label": label,
        "is_auto": is_auto,
        "saved_at": now.isoformat(),
        "snapshot": request.snapshot if request else None,
    })

    await storage.write_json_async(checkpoint_file, payload)
    await _rotate_checkpoint_files(checkpoints_dir, max_files=12)

    return {
        "message": "Checkpoint saved successfully",
        "id": cp_id,
        "label": label,
        "is_auto": is_auto,
        "saved_at": now.isoformat(),
        "file": checkpoint_file.name,
    }


@router.get("/{campaign_id}/checkpoints", response_model=list[CheckpointSummary])
async def list_campaign_checkpoints(
    campaign_id: str,
    user_code: str = Depends(get_current_user_code),
):
    """Lists all saved checkpoints for a campaign, newest first."""
    owner_code, _ = await _resolve_campaign_access(campaign_id, user_code, require_owner=False)
    checkpoints_dir = storage.get_campaign_checkpoints_dir(owner_code, campaign_id)
    if not checkpoints_dir or not await storage.path_exists_async(checkpoints_dir):
        return []

    cp_files = await asyncio.to_thread(lambda: list(checkpoints_dir.glob("*.json")))
    items = []
    for cp_file in cp_files:
        data = await storage.read_json_async(cp_file)
        if not isinstance(data, dict):
            continue
        cp_id = data.get("id") or cp_file.stem
        saved_at_raw = data.get("saved_at")
        if not saved_at_raw:
            try:
                mtime = await asyncio.to_thread(lambda p=cp_file: p.stat().st_mtime)
            except FileNotFoundError:
                continue
            saved_at_raw = datetime.fromtimestamp(mtime, tz=timezone.utc).isoformat()
        items.append(
            CheckpointSummary(
                id=cp_id,
                label=data.get("label") or cp_id,
                is_auto=bool(data.get("is_auto", cp_id == "cp_auto")),
                saved_at=saved_at_raw,
                file=cp_file.name,
                snapshot=data.get("snapshot"),
            )
        )

    items.sort(key=lambda x: x.saved_at, reverse=True)
    return items[:12]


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
    """Restores server-side campaign journal (and room revision/scene_state) from a saved checkpoint slot. Owner only."""
    if not re.fullmatch(r"[A-Za-z0-9_-]{1,64}", checkpoint_id):
        raise HTTPException(status_code=400, detail="Invalid checkpoint ID format.")

    owner_code, meta_data = await _resolve_campaign_access(campaign_id, user_code, require_owner=True)
    checkpoints_dir = storage.get_campaign_checkpoints_dir(owner_code, campaign_id)
    journal_path = storage.get_campaign_journal_file(owner_code, campaign_id)
    if not checkpoints_dir or not journal_path:
        raise HTTPException(status_code=400, detail="Invalid campaign ID format.")

    target_file = checkpoints_dir / f"{checkpoint_id}.json"
    if not await storage.path_exists_async(target_file):
        raise HTTPException(status_code=404, detail="Checkpoint not found.")

    cp_data = await storage.read_json_async(target_file)
    if not isinstance(cp_data, dict):
        raise HTTPException(status_code=500, detail="Checkpoint file is corrupted.")

    snapshot = cp_data.get("snapshot") if isinstance(cp_data.get("snapshot"), dict) else None
    raw_journal = cp_data.get("journal")
    restored_journal = _coerce_restored_journal(raw_journal, snapshot)

    await storage.update_json_async(journal_path, lambda _: restored_journal.model_dump())

    # Remove stale auto-checkpoint on restore to a specific slot so future Continue won't load reverted turns
    if checkpoint_id != "cp_auto":
        await _remove_checkpoint_file_with_lock(checkpoints_dir / "cp_auto.json")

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
                    scene_state["initiative"] = snapshot.get("initiativeOrder") if isinstance(snapshot.get("initiativeOrder"), list) else []
                    scene_state["pending_check"] = snapshot.get("pendingCheck")
                    room["scene_state"] = scene_state
                changed = True
        return changed

    await storage.room_store.mutate(_sync_rooms_after_restore)
    logger.info("Restored checkpoint %s for campaign %s by owner %s", checkpoint_id, campaign_id, user_code)

    return RestoreCheckpointResponse(
        checkpoint_id=checkpoint_id,
        meta=CampaignMeta(**meta_data),
        journal=restored_journal,
        snapshot=snapshot,
    )


@router.delete("/{campaign_id}/checkpoints/{checkpoint_id}", status_code=status.HTTP_204_NO_CONTENT)
async def delete_campaign_checkpoint(
    campaign_id: str,
    checkpoint_id: str,
    user_code: str = Depends(get_current_user_code),
):
    """Deletes a specific checkpoint slot. Owner only."""
    if not re.fullmatch(r"[A-Za-z0-9_-]{1,64}", checkpoint_id):
        raise HTTPException(status_code=400, detail="Invalid checkpoint ID format.")

    owner_code, _ = await _resolve_campaign_access(campaign_id, user_code, require_owner=True)
    checkpoints_dir = storage.get_campaign_checkpoints_dir(owner_code, campaign_id)
    if not checkpoints_dir:
        raise HTTPException(status_code=400, detail="Invalid campaign ID format.")

    target_file = checkpoints_dir / f"{checkpoint_id}.json"
    if not await storage.path_exists_async(target_file):
        raise HTTPException(status_code=404, detail="Checkpoint not found.")

    await _remove_checkpoint_file_with_lock(target_file)
    return Response(status_code=status.HTTP_204_NO_CONTENT)


@router.delete("/{campaign_id}", status_code=status.HTTP_204_NO_CONTENT)
async def delete_campaign(
    campaign_id: str,
    user_code: str = Depends(get_current_user_code)
):
    """Deletes a user's campaign, including all its data."""
    owner_code, _ = await _resolve_campaign_access(campaign_id, user_code, require_owner=True)
    campaigns_dir = storage.get_campaigns_dir(owner_code)
    if not campaigns_dir:
        raise HTTPException(status_code=400, detail="Invalid user code.")

    campaign_path = campaigns_dir / f"camp_{campaign_id}"
    is_dir = await asyncio.to_thread(lambda: campaign_path.exists() and campaign_path.is_dir())
    if not is_dir:
        raise HTTPException(status_code=404, detail="Campaign not found.")

    try:
        await asyncio.to_thread(shutil.rmtree, campaign_path)
        await storage.remove_campaign_from_index_async(campaign_id)
        return Response(status_code=status.HTTP_204_NO_CONTENT)
    except Exception as e:
        logger.exception("Failed to delete campaign %s: %s", campaign_id, e)
        raise HTTPException(status_code=500, detail=f"Failed to delete campaign: {e}")
