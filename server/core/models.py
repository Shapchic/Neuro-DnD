import uuid
from datetime import datetime
from typing import List, Optional, Any, Dict
from pydantic import BaseModel, Field

# --- Base Models ---

class UserProfile(BaseModel):
    id: uuid.UUID = Field(default_factory=uuid.uuid4)
    user_code: str = Field(default_factory=lambda: str(uuid.uuid4()))
    username: str
    email: str # In a real app, this would be validated and kept secure
    hashed_password: str
    avatar_url: Optional[str] = None
    created_at: datetime = Field(default_factory=datetime.utcnow)

class UserSettings(BaseModel):
    theme: str = "dark"
    language: str = "en"
    # other settings can be added here

class Message(BaseModel):
    role: str # 'user', 'assistant', or 'system'
    content: str
    timestamp: datetime = Field(default_factory=datetime.utcnow)

class CampaignMeta(BaseModel):
    id: uuid.UUID = Field(default_factory=uuid.uuid4)
    name: str
    tone: str = "epic_fantasy"
    difficulty: str = "medium"
    host_user_code: str
    players: List[str] = []
    status: str = "active" # e.g., 'active', 'archived', 'completed'
    created_at: datetime = Field(default_factory=datetime.utcnow)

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
    user_code: Optional[str] = None

class RoomPlayerInfo(BaseModel):
    user_code: str
    username: str
    hero_name: Optional[str] = None
    hero_class: Optional[str] = None
    avatar_url: Optional[str] = None
    ready: bool = False

class Room(BaseModel):
    room_code: str
    host_user_code: str
    name: Optional[str] = None
    is_public: bool = False
    players: List[str] = [] # List of user_codes
    ready_players: List[str] = []
    messages: List[RoomChatMessage] = []
    player_heroes: Dict[str, Dict[str, Any]] = Field(default_factory=dict)
    created_at: datetime = Field(default_factory=datetime.utcnow)


# --- API Request/Response Models ---

# Auth
class RegisterRequest(BaseModel):
    email: str
    password: str # Note: We are not implementing secure password hashing for this project's scope
    username: str

class LoginRequest(BaseModel):
    email: str
    password: str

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
    profile: UserProfileResponse

# Characters
class CharacterItem(BaseModel):
    name: str
    equipped: bool = False
    image: Optional[str] = None

class CharacterPayload(BaseModel):
    schemaVersion: int = 2
    id: Optional[str] = None
    name: str
    race: str = "human"
    classId: str = "knight"
    level: int = 1
    avatarUrl: Optional[str] = ""
    description: Optional[str] = ""
    stats: Dict[str, int] = Field(default_factory=dict)
    inventory: List[CharacterItem] = []
    traits: List[str] = []
    abilities: List[Any] = []
    customAbilityImage: Optional[str] = None
    customAbilityLabel: Optional[str] = None

class CharacterRecord(CharacterPayload):
    id: str
    created_at: datetime = Field(default_factory=datetime.utcnow)
    updated_at: datetime = Field(default_factory=datetime.utcnow)

# Rooms
class CreateRoomRequest(BaseModel):
    is_public: bool
    name: Optional[str] = None
    hero_name: Optional[str] = None
    hero_class: Optional[str] = None
    avatar_url: Optional[str] = None

class JoinRoomRequest(BaseModel):
    room_code: str
    hero_name: Optional[str] = None
    hero_class: Optional[str] = None
    avatar_url: Optional[str] = None

class RoomReadyRequest(BaseModel):
    ready: Optional[bool] = None
    hero_name: Optional[str] = None
    hero_class: Optional[str] = None
    avatar_url: Optional[str] = None

class RoomChatRequest(BaseModel):
    text: str
    sender: Optional[str] = None

class RoomResponse(BaseModel):
    room_code: str

class RoomDetailsResponse(BaseModel):
    room_code: str
    host_user_code: str
    name: Optional[str] = None
    is_public: bool = False
    players: List[str] = []
    ready_players: List[str] = []
    players_info: List[RoomPlayerInfo] = []
    messages: List[RoomChatMessage] = []
    created_at: datetime

# Campaigns
class CreateCampaignRequest(BaseModel):
    name: str
    tone: str = "epic_fantasy"
    difficulty: str = "medium"

class CampaignDetailsResponse(BaseModel):
    meta: CampaignMeta
    journal: CampaignJournal

class AddJournalEntryRequest(BaseModel):
    message: Message

class SaveCheckpointRequest(BaseModel):
    id: Optional[str] = None
    label: Optional[str] = None
    is_auto: bool = False
    snapshot: Optional[Dict[str, Any]] = None

class CheckpointSummary(BaseModel):
    id: str
    label: str
    is_auto: bool = False
    saved_at: datetime
    file: Optional[str] = None
    snapshot: Optional[Dict[str, Any]] = None

# Dice
class RollRequest(BaseModel):
    sides: int
    private: bool = False
    seed: Optional[int] = None

# AI
class AICompleteRequest(BaseModel):
    campaign_id: str
    messages: List[Message]
    context: Optional[Dict[str, Any]] = None

class AICompleteResponse(BaseModel):
    text: str
    meta: Optional[Dict[str, Any]] = None
    image: Optional[str] = None
    images: Optional[List[Any]] = None

# Images
class GeneratePortraitRequest(BaseModel):
    name: Optional[str] = ""
    race: str = "human"
    classId: str = "knight"
    description: Optional[str] = ""
    seed: Optional[int] = None
    width: int = 512
    height: int = 512

class GenerateSceneImageRequest(BaseModel):
    prompt: str
    kind: str = "location"
    title: Optional[str] = ""
    subtitle: Optional[str] = ""
    negative_prompt: Optional[str] = None
    seed: Optional[int] = None
    width: int = 768
    height: int = 512

class GeneratedImageResponse(BaseModel):
    url: str
    cached: bool = False
    prompt: str
    kind: str = "portrait"
    title: Optional[str] = None
    subtitle: Optional[str] = None
