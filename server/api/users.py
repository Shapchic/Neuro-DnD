from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel, Field, field_validator
from typing import Optional

from server.core import storage
from server.core.models import UserSettings, UserProfile, UserProfileResponse
from server.api.auth import get_current_user_code, get_current_user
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
    """Updates the current user's profile (e.g., username or avatar_url)."""
    profile_path = storage.get_user_profile_file(current_user.user_code)
    if not profile_path:
        raise HTTPException(status_code=404, detail="User profile file not found.")

    update_data = request.model_dump(exclude_unset=True)
    if update_data.get("username") is None:
        update_data.pop("username", None)
    else:
        new_username = update_data["username"].strip()
        if not new_username:
            raise HTTPException(status_code=400, detail="Username cannot be empty")
        update_data["username"] = new_username

    try:
        updated_user = await storage.update_user_profile_atomically_async(
            current_user.user_code,
            update_data,
        )
    except FileNotFoundError:
        raise HTTPException(status_code=404, detail="User profile file not found.")
    except storage.UserConflictError as exc:
        logger.warning("Profile rename conflict for user %s -> %s", current_user.user_code, update_data.get("username"))
        raise HTTPException(status_code=409, detail=str(exc))

    logger.info("Updated profile for user %s (username=%s)", updated_user.user_code, updated_user.username)

    return updated_user


@router.get("/settings", response_model=UserSettings)
async def get_user_settings(user_code: str = Depends(get_current_user_code)):
    """
    Retrieves the current user's settings.
    If no settings file exists, returns default settings.
    """
    settings_path = storage.get_user_settings_file(user_code)
    if not settings_path:
        raise HTTPException(status_code=400, detail="Invalid user code format.")

    settings_data = await storage.read_json_async(settings_path)
    if settings_data is None:
        return UserSettings()

    return UserSettings(**settings_data)


@router.put("/settings", response_model=UserSettings)
async def update_user_settings(
    settings: UserSettings,
    user_code: str = Depends(get_current_user_code)
):
    """Updates the current user's settings."""
    settings_path = storage.get_user_settings_file(user_code)
    if not settings_path:
        raise HTTPException(status_code=400, detail="Invalid user code format.")

    await storage.write_json_async(settings_path, settings.model_dump())
    logger.info("Updated settings for user %s", user_code)
    return settings
