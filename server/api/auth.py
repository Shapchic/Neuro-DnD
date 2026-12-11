from fastapi import APIRouter, Depends, HTTPException, Header
from typing import Optional

from server.core import storage, security
from server.core.models import (
    RegisterRequest, LoginRequest, AuthResponse, UserProfile, UserProfileResponse,
)
from server.utils.logger import get_logger

logger = get_logger("api.auth")

router = APIRouter(prefix="/auth", tags=["Authentication"])

# --- Dependency for protected routes ---


async def get_current_user_code(x_user_code: Optional[str] = Header(None)) -> str:
    """Dependency to get and validate the user_code from the header."""
    if not x_user_code:
        raise HTTPException(status_code=401, detail="X-User-Code header missing")

    profile_path = storage.get_user_profile_file(x_user_code)
    if not profile_path or not await storage.path_exists_async(profile_path):
        raise HTTPException(status_code=401, detail="Invalid user code")

    return x_user_code


async def get_current_user(user_code: str = Depends(get_current_user_code)) -> UserProfile:
    """Dependency to get the full user profile from the validated user_code."""
    profile_path = storage.get_user_profile_file(user_code)
    profile_data = await storage.read_json_async(profile_path)
    if not profile_data:
        raise HTTPException(status_code=404, detail="User profile not found")
    return UserProfile(**profile_data)


# --- Authentication Endpoints ---


@router.post("/register", response_model=AuthResponse)
async def register_user(request: RegisterRequest):
    """
    Creates a new user account.
    Validates that both email and username are not already in use.
    """
    email = request.email.strip()
    username = request.username.strip()

    if not username:
        raise HTTPException(status_code=400, detail="Username cannot be empty")

    hashed_password = security.hash_password(request.password)

    new_user = UserProfile(
        username=username,
        email=email,
        hashed_password=hashed_password,
    )

    try:
        await storage.register_user_atomically_async(new_user)
    except storage.UserConflictError as exc:
        logger.warning("Registration conflict for %s (%s): %s", new_user.username, new_user.email, exc)
        raise HTTPException(status_code=409, detail=str(exc))

    logger.info("Registered new user: %s (%s)", new_user.username, new_user.user_code)

    return AuthResponse(user_code=new_user.user_code, profile=new_user.model_dump())


@router.post("/login", response_model=AuthResponse)
async def login_user(request: LoginRequest):
    """Logs a user in by verifying their credentials."""
    user_profile = await storage.find_user_by_email_async(request.email)
    if not user_profile or not security.verify_password(request.password, user_profile.hashed_password):
        logger.warning("Failed login attempt for email: %s", request.email)
        raise HTTPException(status_code=401, detail="Incorrect email or password")

    return AuthResponse(user_code=user_profile.user_code, profile=user_profile.model_dump())


@router.get("/me", response_model=UserProfileResponse)
async def get_user_me(current_user: UserProfile = Depends(get_current_user)):
    """Returns the profile of the currently authenticated user."""
    return current_user
