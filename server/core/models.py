import json
import uuid
from datetime import datetime, timezone
from typing import List, Optional, Any, Dict, Literal
from pydantic import BaseModel, Field, field_validator

# --- Validation & Time Helpers ---


def _require_non_empty(value: str, label: str = "Field") -> str:
    cleaned = value.strip()
    if not cleaned:
        raise ValueError(f"{label} cannot be empty or whitespace")
    return cleaned


def _utc_now() -> datetime:
    return datetime.now(timezone.utc)

# --- Base Models ---

class UserProfile(BaseModel):
    id: uuid.UUID = Field(default_factory=uuid.uuid4)
    user_code: str = Field(default_factory=lambda: str(uuid.uuid4()))
    username: str
    email: str # In a real app, this would be validated and kept secure
    hashed_password: str
    avatar_url: Optional[str] = None
    created_at: datetime = Field(default_factory=_utc_now)

class UserSettings(BaseModel):
    theme: str = "dark"
    language: str = "ru"
    # other settings can be added here

class Message(BaseModel):
    role: Literal["user", "assistant", "system"] # 'user', 'assistant', or 'system'
    content: str = Field(..., min_length=1, max_length=32000)
    sender: Optional[str] = Field(default=None, max_length=120)
    timestamp: datetime = Field(default_factory=_utc_now)

    @field_validator("sender", mode="before")
    @classmethod
    def normalize_sender(cls, v: Any) -> Optional[str]:
        if isinstance(v, str):
            cleaned = v.strip()
            return cleaned[:120] if cleaned else None
        return None

    @field_validator("role", mode="before")
    @classmethod
    def normalize_role(cls, v: Any) -> Any:
        if isinstance(v, str):
            return v.strip().lower()
        return v

    @field_validator("content")
    @classmethod
    def validate_non_empty_content(cls, v: str) -> str:
        return _require_non_empty(v, "Message content")

class CampaignMeta(BaseModel):
    id: uuid.UUID = Field(default_factory=uuid.uuid4)
    name: str
    tone: str = "epic_fantasy"
    difficulty: str = "medium"
    host_user_code: str
    players: List[str] = []
    status: str = "active" # e.g., 'active', 'archived', 'completed'
    created_at: datetime = Field(default_factory=_utc_now)

class CampaignJournal(BaseModel):
    entries: List[Message] = []

class CampaignCheckpoint(BaseModel):
    timestamp: datetime
    journal_state: CampaignJournal
    meta_state: CampaignMeta

class DiceRoll(BaseModel):
    sides: int
    result: int
    parts: Optional[Dict[str, int]] = None # For D100, e.g., {"tens": 80, "ones": 5}

class RoomChatMessage(BaseModel):
    sender: str
    text: str
    timestamp: str
    player_id: Optional[str] = None
    is_me: Optional[bool] = None
    channel: Literal["lobby", "game"] = "lobby"

class RoomPlayerInfo(BaseModel):
    player_id: str
    username: str
    hero_name: Optional[str] = None
    hero_class: Optional[str] = None
    avatar_url: Optional[str] = None
    ready: bool = False
    is_host: bool = False
    is_me: bool = False
    hp: Optional[int] = None
    max_hp: Optional[int] = None

class Room(BaseModel):
    room_code: str
    host_user_code: str
    campaign_id: Optional[str] = None
    name: Optional[str] = None
    is_public: bool = False
    started: bool = False
    started_at: Optional[datetime] = None
    campaign_rev: int = 0
    players: List[str] = [] # Internal list of user_codes
    ready_players: List[str] = []
    messages: List[Dict[str, Any]] = []
    game_messages: List[Dict[str, Any]] = []
    scene_state: Dict[str, Any] = Field(default_factory=dict)
    player_heroes: Dict[str, Dict[str, Any]] = Field(default_factory=dict)
    created_at: datetime = Field(default_factory=_utc_now)


# --- API Request/Response Models ---

# Auth
class RegisterRequest(BaseModel):
    email: str = Field(..., min_length=3, max_length=254, pattern=r"^[^@\s]+@[^@\s]+\.[^@\s]+$")
    password: str = Field(..., min_length=6, max_length=256)
    username: str = Field(..., min_length=1, max_length=64)

    @field_validator("username")
    @classmethod
    def validate_username(cls, v: str) -> str:
        return _require_non_empty(v, "Username")

class LoginRequest(BaseModel):
    email: str = Field(..., min_length=3, max_length=254)
    password: str = Field(..., min_length=1, max_length=256)

class UserProfileResponse(BaseModel):
    """User profile data returned to the client, without sensitive info."""
    id: uuid.UUID
    user_code: str
    username: str
    email: str
    avatar_url: Optional[str] = None
    created_at: datetime

class AuthResponse(BaseModel):
    user_code: str
    session_token: Optional[str] = None
    expires_at: Optional[datetime] = None
    profile: UserProfileResponse


class LogoutResponse(BaseModel):
    revoked: bool = True
    revoked_count: int = 1

# Characters
class CharacterItem(BaseModel):
    name: str = Field(..., min_length=1, max_length=120)
    equipped: bool = False
    image: Optional[str] = Field(default=None, max_length=500000)

    @field_validator("name")
    @classmethod
    def validate_name(cls, v: str) -> str:
        return _require_non_empty(v, "Item name")

class CharacterPayload(BaseModel):
    schemaVersion: int = 2
    id: Optional[str] = Field(default=None, max_length=64)
    name: str = Field(..., min_length=1, max_length=100)
    race: str = Field(default="human", max_length=40)
    classId: str = Field(default="knight", max_length=40)
    level: int = Field(default=1, ge=1, le=999)
    avatarUrl: Optional[str] = Field(default="", max_length=2000000)
    appearance: Optional[str] = Field(default="", max_length=1000)
    description: Optional[str] = Field(default="", max_length=4000)
    stats: Dict[str, int] = Field(default_factory=dict)
    inventory: List[CharacterItem] = []
    traits: List[str] = []
    abilities: List[Any] = []
    customAbilityImage: Optional[str] = Field(default=None, max_length=500000)
    customAbilityLabel: Optional[str] = Field(default=None, max_length=120)

    @field_validator("name")
    @classmethod
    def validate_name(cls, v: str) -> str:
        return _require_non_empty(v, "Character name")

class CharacterRecord(CharacterPayload):
    id: str
    created_at: datetime = Field(default_factory=_utc_now)
    updated_at: datetime = Field(default_factory=_utc_now)

# Rooms
class CreateRoomRequest(BaseModel):
    is_public: bool
    name: Optional[str] = Field(default=None, max_length=120)
    campaign_id: Optional[str] = Field(default=None, max_length=64)
    hero_name: Optional[str] = Field(default=None, max_length=100)
    hero_class: Optional[str] = Field(default=None, max_length=64)
    avatar_url: Optional[str] = Field(default=None, max_length=2000000)
    hp: Optional[int] = Field(default=None, ge=0, le=10000)
    max_hp: Optional[int] = Field(default=None, ge=1, le=10000)

    @field_validator("name")
    @classmethod
    def validate_optional_room_name(cls, v: Optional[str]) -> Optional[str]:
        if v is not None:
            return _require_non_empty(v, "Room name")
        return v

class JoinRoomRequest(BaseModel):
    room_code: str = Field(..., min_length=1, max_length=16)
    hero_name: Optional[str] = Field(default=None, max_length=100)
    hero_class: Optional[str] = Field(default=None, max_length=64)
    avatar_url: Optional[str] = Field(default=None, max_length=2000000)
    hp: Optional[int] = Field(default=None, ge=0, le=10000)
    max_hp: Optional[int] = Field(default=None, ge=1, le=10000)

    @field_validator("room_code")
    @classmethod
    def validate_room_code(cls, v: str) -> str:
        cleaned = v.strip()
        if len(cleaned) < 4:
            raise ValueError("Room code must be at least 4 characters")
        return cleaned

class RoomReadyRequest(BaseModel):
    ready: Optional[bool] = None
    hero_name: Optional[str] = Field(default=None, max_length=100)
    hero_class: Optional[str] = Field(default=None, max_length=64)
    avatar_url: Optional[str] = Field(default=None, max_length=2000000)
    hp: Optional[int] = Field(default=None, ge=0, le=10000)
    max_hp: Optional[int] = Field(default=None, ge=1, le=10000)

class RoomStartRequest(BaseModel):
    hero_name: Optional[str] = Field(default=None, max_length=100)
    hero_class: Optional[str] = Field(default=None, max_length=64)
    avatar_url: Optional[str] = Field(default=None, max_length=2000000)
    hp: Optional[int] = Field(default=None, ge=0, le=10000)
    max_hp: Optional[int] = Field(default=None, ge=1, le=10000)

class RoomStateUpdateRequest(BaseModel):
    hero_name: Optional[str] = Field(default=None, max_length=100)
    hero_class: Optional[str] = Field(default=None, max_length=64)
    avatar_url: Optional[str] = Field(default=None, max_length=2000000)
    hp: Optional[int] = Field(default=None, ge=0, le=10000)
    max_hp: Optional[int] = Field(default=None, ge=1, le=10000)
    scene_image: Optional[str] = Field(default=None, max_length=500)
    scene_caption: Optional[str] = Field(default=None, max_length=200)
    location_name: Optional[str] = Field(default=None, max_length=200)
    visited_locations: Optional[List[Dict[str, Any]]] = None
    active_enemy: Optional[Dict[str, Any]] = None
    initiative: Optional[List[Dict[str, Any]]] = None
    pending_check: Optional[Dict[str, Any]] = None
    bump_revision: bool = False

class RoomChatRequest(BaseModel):
    text: str = Field(..., min_length=1, max_length=1000)
    sender: Optional[str] = Field(default=None, max_length=80)
    channel: Literal["lobby", "game"] = "lobby"

    @field_validator("text")
    @classmethod
    def validate_text(cls, v: str) -> str:
        return _require_non_empty(v, "Message text")

class RoomResponse(BaseModel):
    room_code: str

class PublicRoomSummary(BaseModel):
    room_code: str
    name: Optional[str] = None
    is_public: bool = True
    started: bool = False
    players_count: int
    max_players: int = 4
    created_at: datetime

class RoomDetailsResponse(BaseModel):
    room_code: str
    host_player_id: str
    my_player_id: Optional[str] = None
    is_host: bool = False
    started: bool = False
    started_at: Optional[datetime] = None
    campaign_id: Optional[str] = None
    campaign_rev: int = 0
    name: Optional[str] = None
    is_public: bool = False
    players: List[str] = []
    ready_players: List[str] = []
    players_info: List[RoomPlayerInfo] = []
    messages: List[RoomChatMessage] = []
    game_messages: List[RoomChatMessage] = []
    scene_state: Dict[str, Any] = Field(default_factory=dict)
    created_at: datetime

# Campaigns
class CreateCampaignRequest(BaseModel):
    name: str = Field(..., min_length=1, max_length=120)
    tone: str = Field(default="epic_fantasy", min_length=1, max_length=50)
    difficulty: str = Field(default="medium", min_length=1, max_length=32)

    @field_validator("name", "tone", "difficulty")
    @classmethod
    def validate_non_empty_fields(cls, v: str) -> str:
        return _require_non_empty(v, "Field")

class UpdateCampaignRequest(BaseModel):
    name: Optional[str] = Field(default=None, min_length=1, max_length=120)
    tone: Optional[str] = Field(default=None, min_length=1, max_length=50)
    difficulty: Optional[str] = Field(default=None, min_length=1, max_length=32)

    @field_validator("name", "tone", "difficulty")
    @classmethod
    def validate_optional_non_empty_fields(cls, v: Optional[str]) -> Optional[str]:
        if v is not None:
            return _require_non_empty(v, "Field")
        return v

class CampaignDetailsResponse(BaseModel):
    meta: CampaignMeta
    journal: CampaignJournal

class AddJournalEntryRequest(BaseModel):
    message: Message

class SaveCheckpointRequest(BaseModel):
    id: Optional[str] = Field(default=None, max_length=64)
    label: Optional[str] = Field(default=None, max_length=160)
    is_auto: bool = False
    snapshot: Optional[Dict[str, Any]] = None

    @field_validator("snapshot")
    @classmethod
    def validate_snapshot_size(cls, v: Optional[Dict[str, Any]]) -> Optional[Dict[str, Any]]:
        if v is not None and len(json.dumps(v, default=str)) > 1_000_000:
            raise ValueError("Checkpoint snapshot exceeds maximum allowed size (1 MB)")
        return v

class CheckpointSummary(BaseModel):
    id: str
    label: str
    is_auto: bool = False
    saved_at: datetime
    file: Optional[str] = None
    snapshot: Optional[Dict[str, Any]] = None

class RestoreCheckpointResponse(BaseModel):
    checkpoint_id: str
    meta: CampaignMeta
    journal: CampaignJournal
    snapshot: Optional[Dict[str, Any]] = None

# Dice
class RollRequest(BaseModel):
    sides: int
    private: bool = False
    seed: Optional[int] = None

# AI
class AICompleteRequest(BaseModel):
    campaign_id: str = Field(..., min_length=1, max_length=64)
    messages: List[Message] = Field(..., min_length=1, max_length=50)
    context: Optional[Dict[str, Any]] = None
    defer_images: bool = False

class AICompleteResponse(BaseModel):
    text: str
    meta: Optional[Dict[str, Any]] = None
    image: Optional[str] = None
    images: Optional[List[Any]] = None

# Images
class GeneratePortraitRequest(BaseModel):
    name: Optional[str] = Field(default="", max_length=100)
    race: str = Field(default="human", max_length=40)
    classId: str = Field(default="knight", max_length=40)
    appearance: Optional[str] = Field(default="", max_length=1000)
    description: Optional[str] = Field(default="", max_length=1000)
    seed: Optional[int] = None
    width: int = Field(default=512, ge=256, le=1024)
    height: int = Field(default=512, ge=256, le=1024)

class GenerateSceneImageRequest(BaseModel):
    prompt: str = Field(..., min_length=1, max_length=1000)
    kind: str = Field(default="location", max_length=32)
    title: Optional[str] = Field(default="", max_length=120)
    subtitle: Optional[str] = Field(default="", max_length=200)
    negative_prompt: Optional[str] = Field(default=None, max_length=1000)
    hero_avatar_url: Optional[str] = Field(default=None, max_length=500)
    hero_appearance: Optional[str] = Field(default=None, max_length=1000)
    hero_in_scene: Optional[bool] = None
    seed: Optional[int] = None
    width: int = Field(default=768, ge=256, le=1024)
    height: int = Field(default=512, ge=256, le=1024)

    @field_validator("prompt")
    @classmethod
    def validate_prompt(cls, v: str) -> str:
        return _require_non_empty(v, "Prompt")

class GeneratedImageResponse(BaseModel):
    url: str
    cached: bool = False
    prompt: str
    kind: str = "portrait"
    title: Optional[str] = None
    subtitle: Optional[str] = None
