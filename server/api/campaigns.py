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
    CreateCampaignRequest, CampaignMeta, CampaignJournal, Message,
    CampaignDetailsResponse, AddJournalEntryRequest,
    SaveCheckpointRequest, CheckpointSummary,
)
from server.api.auth import get_current_user_code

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

    campaigns_dir.mkdir(exist_ok=True)

    new_campaign_meta = CampaignMeta(
        name=request.name,
        tone=request.tone,
        difficulty=request.difficulty,
        host_user_code=user_code,
    )

    # Save meta file
    meta_path = storage.get_campaign_meta_file(user_code, str(new_campaign_meta.id))
    storage.write_json(meta_path, new_campaign_meta.dict())

    # Save initial empty journal
    journal_path = storage.get_campaign_journal_file(user_code, str(new_campaign_meta.id))
    initial_journal = CampaignJournal()
    storage.write_json(journal_path, initial_journal.dict())

    return new_campaign_meta


@router.get("", response_model=list[CampaignMeta])
async def list_user_campaigns(user_code: str = Depends(get_current_user_code)):
    """Lists all campaigns belonging to the current user."""
    campaigns_dir = storage.get_campaigns_dir(user_code)
    if not campaigns_dir or not campaigns_dir.exists():
        return []

    campaign_metas = []
    for camp_dir in campaigns_dir.iterdir():
        if camp_dir.is_dir() and (camp_dir / "meta.json").exists():
            meta_data = storage.read_json(camp_dir / "meta.json")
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

    meta_data = storage.read_json(meta_path)
    journal_data = storage.read_json(journal_path)

    if not meta_data or not journal_data:
        raise HTTPException(status_code=404, detail="Campaign not found.")

    return CampaignDetailsResponse(
        meta=CampaignMeta(**meta_data),
        journal=CampaignJournal(**journal_data)
    )

@router.post("/{campaign_id}/journal", response_model=CampaignJournal)
async def add_journal_entry(
    campaign_id: str,
    request: AddJournalEntryRequest,
    user_code: str = Depends(get_current_user_code)
):
    """Adds a new entry to the campaign's journal."""
    journal_path = storage.get_campaign_journal_file(user_code, campaign_id)
    if not journal_path:
        raise HTTPException(status_code=400, detail="Invalid campaign ID format.")

    journal_data = storage.read_json(journal_path)
    if journal_data is None:
        raise HTTPException(status_code=404, detail="Campaign journal not found.")

    journal = CampaignJournal(**journal_data)
    journal.entries.append(request.message)

    storage.write_json(journal_path, journal.dict())

    return journal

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
    checkpoints_dir.mkdir(parents=True, exist_ok=True)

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

    storage.write_json(checkpoint_file, payload)

    return {
        "message": "Checkpoint saved successfully",
        "id": cp_id,
        "label": label,
        "is_auto": is_auto,
        "saved_at": now.isoformat(),
        "file": str(checkpoint_file),
    }


@router.get("/{campaign_id}/checkpoints", response_model=list[CheckpointSummary])
async def list_campaign_checkpoints(
    campaign_id: str,
    user_code: str = Depends(get_current_user_code),
):
    """Lists all saved checkpoints for a campaign, newest first."""
    await get_campaign_details(campaign_id, user_code)
    checkpoints_dir = storage.get_campaign_checkpoints_dir(user_code, campaign_id)
    if not checkpoints_dir or not checkpoints_dir.exists():
        return []

    items = []
    for cp_file in checkpoints_dir.glob("*.json"):
        data = storage.read_json(cp_file)
        if not isinstance(data, dict):
            continue
        cp_id = data.get("id") or cp_file.stem
        saved_at_raw = data.get("saved_at")
        if not saved_at_raw:
            saved_at_raw = datetime.fromtimestamp(cp_file.stat().st_mtime, tz=timezone.utc).isoformat()
        items.append(
            CheckpointSummary(
                id=cp_id,
                label=data.get("label") or cp_id,
                is_auto=bool(data.get("is_auto", cp_id == "cp_auto")),
                saved_at=saved_at_raw,
                file=str(cp_file),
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
    if not target_file.exists():
        raise HTTPException(status_code=404, detail="Checkpoint not found.")

    target_file.unlink()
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
        # Validate campaign_id format
        uuid.UUID(campaign_id)
        campaign_path = campaigns_dir / f"camp_{campaign_id}"

        if not campaign_path.exists() or not campaign_path.is_dir():
            raise HTTPException(status_code=404, detail="Campaign not found.")

        shutil.rmtree(campaign_path)

        return Response(status_code=status.HTTP_204_NO_CONTENT)

    except ValueError:
        raise HTTPException(status_code=400, detail="Invalid campaign ID format.")
    except Exception as e:
        raise HTTPException(status_code=500, detail=f"Failed to delete campaign: {e}")
