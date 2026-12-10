import asyncio
import re
import uuid
import shutil
from datetime import datetime, timezone
from typing import Optional
from fastapi import APIRouter, Depends, HTTPException, Body
from starlette.responses import Response
from starlette import status

from server.core import storage
from server.core.models import (
    CreateCampaignRequest, UpdateCampaignRequest, CampaignMeta, CampaignJournal, Message,
    CampaignDetailsResponse, AddJournalEntryRequest,
    SaveCheckpointRequest, CheckpointSummary,
)
from server.api.auth import get_current_user_code
from server.utils.logger import get_logger

logger = get_logger("api.campaigns")

router = APIRouter(prefix="/campaigns", tags=["Campaigns"])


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
    """Retrieves the metadata and journal for a specific campaign."""
    meta_path = storage.get_campaign_meta_file(user_code, campaign_id)
    journal_path = storage.get_campaign_journal_file(user_code, campaign_id)

    if not meta_path or not journal_path:
        raise HTTPException(status_code=400, detail="Invalid campaign ID format.")

    meta_data = await storage.read_json_async(meta_path)
    journal_data = await storage.read_json_async(journal_path)

    if not meta_data or not journal_data:
        raise HTTPException(status_code=404, detail="Campaign not found.")

    return CampaignDetailsResponse(
        meta=CampaignMeta(**meta_data),
        journal=CampaignJournal(**journal_data)
    )


@router.patch("/{campaign_id}", response_model=CampaignMeta)
async def update_campaign(
    campaign_id: str,
    request: UpdateCampaignRequest,
    user_code: str = Depends(get_current_user_code),
):
    """Updates metadata (name, tone, difficulty) of a campaign owned by the current user."""
    meta_path = storage.get_campaign_meta_file(user_code, campaign_id)
    if not meta_path:
        raise HTTPException(status_code=400, detail="Invalid campaign ID format.")

    if not await storage.path_exists_async(meta_path):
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


@router.post("/{campaign_id}/journal", response_model=CampaignJournal)
async def add_journal_entry(
    campaign_id: str,
    request: AddJournalEntryRequest,
    user_code: str = Depends(get_current_user_code)
):
    """Atomically adds a new entry to the campaign's journal without blocking or lost updates."""
    journal_path = storage.get_campaign_journal_file(user_code, campaign_id)
    if not journal_path:
        raise HTTPException(status_code=400, detail="Invalid campaign ID format.")

    if not await storage.path_exists_async(journal_path):
        raise HTTPException(status_code=404, detail="Campaign journal not found.")

    result_holder = {}

    def _updater(journal_data):
        if journal_data is None:
            raise HTTPException(status_code=404, detail="Campaign journal not found.")
        journal = CampaignJournal(**journal_data)
        journal.entries.append(request.message)
        result_holder["journal"] = journal
        return journal.model_dump()

    await storage.update_json_async(journal_path, _updater)
    return result_holder["journal"]


@router.post("/{campaign_id}/checkpoint")
async def save_campaign_checkpoint(
    campaign_id: str,
    request: Optional[SaveCheckpointRequest] = Body(default=None),
    user_code: str = Depends(get_current_user_code)
):
    """Saves a snapshot of the current campaign state (meta, journal, and optional client UI snapshot)."""
    campaign_details = await get_campaign_details(campaign_id, user_code)

    checkpoints_dir = storage.get_campaign_checkpoints_dir(user_code, campaign_id)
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
    await get_campaign_details(campaign_id, user_code)
    checkpoints_dir = storage.get_campaign_checkpoints_dir(user_code, campaign_id)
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
            mtime = await asyncio.to_thread(lambda p=cp_file: p.stat().st_mtime)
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


@router.delete("/{campaign_id}/checkpoints/{checkpoint_id}", status_code=status.HTTP_204_NO_CONTENT)
async def delete_campaign_checkpoint(
    campaign_id: str,
    checkpoint_id: str,
    user_code: str = Depends(get_current_user_code),
):
    """Deletes a specific checkpoint slot."""
    if not re.fullmatch(r"[A-Za-z0-9_-]{1,64}", checkpoint_id):
        raise HTTPException(status_code=400, detail="Invalid checkpoint ID format.")

    checkpoints_dir = storage.get_campaign_checkpoints_dir(user_code, campaign_id)
    if not checkpoints_dir:
        raise HTTPException(status_code=400, detail="Invalid campaign ID format.")

    target_file = checkpoints_dir / f"{checkpoint_id}.json"
    if not await storage.path_exists_async(target_file):
        raise HTTPException(status_code=404, detail="Checkpoint not found.")

    await asyncio.to_thread(target_file.unlink)
    return Response(status_code=status.HTTP_204_NO_CONTENT)


@router.delete("/{campaign_id}", status_code=status.HTTP_204_NO_CONTENT)
async def delete_campaign(
    campaign_id: str,
    user_code: str = Depends(get_current_user_code)
):
    """Deletes a user's campaign, including all its data."""
    campaigns_dir = storage.get_campaigns_dir(user_code)
    if not campaigns_dir:
        raise HTTPException(status_code=400, detail="Invalid user code.")

    try:
        uuid.UUID(campaign_id)
    except ValueError:
        raise HTTPException(status_code=400, detail="Invalid campaign ID format.")

    campaign_path = campaigns_dir / f"camp_{campaign_id}"
    is_dir = await asyncio.to_thread(lambda: campaign_path.exists() and campaign_path.is_dir())
    if not is_dir:
        raise HTTPException(status_code=404, detail="Campaign not found.")

    try:
        await asyncio.to_thread(shutil.rmtree, campaign_path)
        return Response(status_code=status.HTTP_204_NO_CONTENT)
    except Exception as e:
        logger.exception("Failed to delete campaign %s: %s", campaign_id, e)
        raise HTTPException(status_code=500, detail=f"Failed to delete campaign: {e}")
