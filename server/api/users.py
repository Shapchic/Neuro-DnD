from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel, Field, field_validator
from typing import Optional

from server.core.models import UserSettings, UserProfile, UserProfileResponse
from server.api.auth import get_current_user_code, get_current_user
from server.db import users_repo
from server.utils.logger import get_logger

logger = get_logger(__name__)

router = APIRouter(prefix="/users", tags=["Users"])


class UpdateProfileRequest(BaseModel):
    username: Optional[str] = Field(default=None, min_length=1, max_length=64)
    avatar_url: Optional[str] = Field(default=None, max_length=2000000)

    @field_validator("username")
    @classmethod
    def validate_username(cls, v: Optional[str]) -> Optional[str]:
        if v is not None:
            cleaned = v.strip()
            if not cleaned:
                raise ValueError("Username cannot be empty or whitespace")
            return cleaned
        return v


@router.put("/profile", response_model=UserProfileResponse)
async def update_user_profile(
    request: UpdateProfileRequest,
    current_user: UserProfile = Depends(get_current_user)
):
    """Updates the current user's profile (e.g., username or avatar_url) in SQLite."""
    update_data = request.model_dump(exclude_unset=True)
    if update_data.get("username") is None:
        update_data.pop("username", None)
    else:
        new_username = update_data["username"].strip()
        if not new_username:
            raise HTTPException(status_code=400, detail="Username cannot be empty")
        update_data["username"] = new_username

    try:
        updated_user = await users_repo.update_user_profile_async(
            current_user.user_code,
            update_data,
        )
    except FileNotFoundError:
        raise HTTPException(status_code=404, detail="User profile not found.")
    except users_repo.UserConflictError as exc:
        logger.warning("Profile rename conflict for user %s -> %s", current_user.user_code, update_data.get("username"))
        raise HTTPException(status_code=409, detail=str(exc))

    logger.info("Updated profile for user %s (username=%s)", updated_user.user_code, updated_user.username)

    return updated_user


@router.get("/settings", response_model=UserSettings)
async def get_user_settings(user_code: str = Depends(get_current_user_code)):
    """
    Retrieves the current user's settings from SQLite.
    Returns default settings if not explicitly configured.
    """
    settings = await users_repo.get_user_settings_async(user_code)
    if settings is None:
        return UserSettings()

    return settings


@router.put("/settings", response_model=UserSettings)
async def update_user_settings(
    settings: UserSettings,
    user_code: str = Depends(get_current_user_code)
):
    """Updates the current user's settings in SQLite."""
    try:
        updated = await users_repo.update_user_settings_async(user_code, settings)
    except FileNotFoundError:
        raise HTTPException(status_code=404, detail="User profile not found.")
    logger.info("Updated settings for user %s", user_code)
    return updated
