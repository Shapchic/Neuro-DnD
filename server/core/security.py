import uuid
import hmac
import hashlib
from server.core import config

def generate_user_code() -> str:
    """Generates a new, unique user code."""
    return str(uuid.uuid4())


def derive_public_player_id(user_code: str) -> str:
    """Derives an irreversible public player identifier from a secret user_code."""
    key = (config.SECRET_KEY or "neuro_dnd_default_key").encode("utf-8")
    digest = hmac.new(key, f"room-player:{user_code}".encode("utf-8"), hashlib.sha256).hexdigest()
    return f"p_{digest[:16]}"

def hash_password(password: str) -> str:
    """
    Hashes a password using SHA256 with a static salt.
    This is a basic implementation for demonstration.
    A real-world application should use a library like passlib with unique salts per user.
    """
    salted_password = password + config.PASSWORD_SALT
    return hashlib.sha256(salted_password.encode('utf-8')).hexdigest()

def verify_password(plain_password: str, hashed_password: str) -> bool:
    """
    Verifies a plain password against a hashed one.
    """
    return hash_password(plain_password) == hashed_password
