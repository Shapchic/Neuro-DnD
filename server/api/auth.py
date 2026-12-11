from typing import Optional
from fastapi import APIRouter, Depends, Header, HTTPException, Request

from server.core import security
from server.core.models import (
    AuthResponse,
    LoginRequest,
    LogoutResponse,
    RegisterRequest,
    UserProfile,
    UserProfileResponse,
)
from server.db import sessions_repo, users_repo
from server.utils.logger import get_logger

logger = get_logger("api.auth")

router = APIRouter(prefix="/auth", tags=["Authentication"])


def _extract_bearer_token(authorization: Optional[str]) -> Optional[str]:
    """Extracts the raw token from an `Authorization: Bearer <token>` header."""
    if authorization is None:
        return None
    raw = authorization.strip()
    if not raw:
        return None
    scheme, _, token = raw.partition(" ")
    if scheme.lower() != "bearer" or not token.strip():
        raise HTTPException(status_code=401, detail="Invalid Authorization header")
    return token.strip()


def _extract_client_meta(http_request: Optional[Request]) -> tuple[Optional[str], Optional[str]]:
    if http_request is None:
        return None, None
    user_agent = http_request.headers.get("user-agent")
    ip_address = http_request.client.host if http_request.client else None
    return user_agent, ip_address


# --- Dependencies for protected routes ---


async def get_current_user(
    authorization: Optional[str] = Header(None),
    x_user_code: Optional[str] = Header(None),
) -> UserProfile:
    """
    Authenticates the current user via:
    1) `Authorization: Bearer <session_token>` backed by SQLite `user_sessions`, or
    2) Legacy `X-User-Code` header backed by SQLite `users` (for backward compatibility).

    If an `Authorization` header is explicitly provided and invalid/expired/revoked,
    it is rejected with HTTP 401 without falling back to `X-User-Code`.
    """
    bearer_token = _extract_bearer_token(authorization)
    if bearer_token is not None:
        user = await sessions_repo.get_user_by_session_token_async(bearer_token)
        if not user:
            raise HTTPException(status_code=401, detail="Invalid or expired session token")
        return user

    if not x_user_code:
        raise HTTPException(status_code=401, detail="Authentication credentials missing")

    user = await users_repo.get_user_by_code_async(x_user_code)
    if not user:
        raise HTTPException(status_code=401, detail="Invalid user code")

    return user


async def get_current_user_code(current_user: UserProfile = Depends(get_current_user)) -> str:
    """Dependency returning the authenticated user's `user_code`."""
    return current_user.user_code


# --- Authentication Endpoints ---


@router.post("/register", response_model=AuthResponse)
async def register_user(request: RegisterRequest, http_request: Request = None):
    """
    Creates a new user account in SQLite (`users`) and opens a session in `user_sessions`.
    Validates that both email and username are unique (case-insensitive).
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
        created_user = await users_repo.create_user_async(new_user)
    except users_repo.UserConflictError as exc:
        logger.warning("Registration conflict for %s (%s): %s", new_user.username, new_user.email, exc)
        raise HTTPException(status_code=409, detail=str(exc))

    user_agent, ip_address = _extract_client_meta(http_request)
    session = await sessions_repo.create_session_async(
        user_id=str(created_user.id),
        user_agent=user_agent,
        ip_address=ip_address,
    )

    logger.info("Registered new user: %s (%s)", created_user.username, created_user.user_code)

    return AuthResponse(
        user_code=created_user.user_code,
        session_token=session.raw_token,
        expires_at=session.expires_at,
        profile=created_user.model_dump(),
    )


@router.post("/login", response_model=AuthResponse)
async def login_user(request: LoginRequest, http_request: Request = None):
    """Logs a user in by verifying credentials against SQLite `users` and issuing a session token."""
    user_profile = await users_repo.get_user_by_email_async(request.email)
    if not user_profile or not security.verify_password(request.password, user_profile.hashed_password):
        logger.warning("Failed login attempt for email: %s", request.email)
        raise HTTPException(status_code=401, detail="Incorrect email or password")

    user_agent, ip_address = _extract_client_meta(http_request)
    session = await sessions_repo.create_session_async(
        user_id=str(user_profile.id),
        user_agent=user_agent,
        ip_address=ip_address,
    )

    return AuthResponse(
        user_code=user_profile.user_code,
        session_token=session.raw_token,
        expires_at=session.expires_at,
        profile=user_profile.model_dump(),
    )


@router.post("/logout", response_model=LogoutResponse)
async def logout_user(authorization: Optional[str] = Header(None)):
    """Revokes the current Bearer session token in `user_sessions`."""
    bearer_token = _extract_bearer_token(authorization)
    if not bearer_token:
        return LogoutResponse(revoked=False, revoked_count=0)

    revoked = await sessions_repo.revoke_session_token_async(bearer_token)
    return LogoutResponse(revoked=revoked, revoked_count=1 if revoked else 0)


@router.post("/logout-all", response_model=LogoutResponse)
async def logout_all_sessions(current_user: UserProfile = Depends(get_current_user)):
    """Revokes all active sessions for the currently authenticated user."""
    count = await sessions_repo.revoke_all_user_sessions_async(str(current_user.id))
    return LogoutResponse(revoked=count > 0, revoked_count=count)


@router.get("/me", response_model=UserProfileResponse)
async def get_user_me(current_user: UserProfile = Depends(get_current_user)):
    """Returns the profile of the currently authenticated user."""
    return current_user
