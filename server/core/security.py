import uuid
import hmac
import hashlib
import bcrypt
from server.core import config

_BCRYPT_PREFIXES = ("$2a$", "$2b$", "$2y$")


def generate_user_code() -> str:
    """Generates a new, unique user code."""
    return str(uuid.uuid4())


def derive_public_player_id(user_code: str) -> str:
    """Derives an irreversible public player identifier from a secret user_code."""
    key = (config.SECRET_KEY or "neuro_dnd_default_key").encode("utf-8")
    digest = hmac.new(key, f"room-player:{user_code}".encode("utf-8"), hashlib.sha256).hexdigest()
    return f"p_{digest[:16]}"


def _to_bcrypt_bytes(password: str) -> bytes:
    """Encodes password to UTF-8 bytes within bcrypt's 72-byte limit."""
    raw = password.encode("utf-8")
    if len(raw) <= 72:
        return raw
    return hashlib.sha256(raw).hexdigest().encode("ascii")


def hash_password(password: str) -> str:
    """Hashes a password using bcrypt with a unique per-password random salt."""
    return bcrypt.hashpw(_to_bcrypt_bytes(password), bcrypt.gensalt()).decode("utf-8")


def verify_password(plain_password: str, hashed_password: str) -> bool:
    """Verifies a plain password against a stored bcrypt hash."""
    if not hashed_password or not hashed_password.startswith(_BCRYPT_PREFIXES):
        return False
    try:
        return bcrypt.checkpw(_to_bcrypt_bytes(plain_password), hashed_password.encode("utf-8"))
    except ValueError:
        return False
