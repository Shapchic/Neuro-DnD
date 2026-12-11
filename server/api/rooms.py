import random
import string
from datetime import datetime, timezone
from typing import List, Optional
from fastapi import APIRouter, Depends, HTTPException, Body

from server.core import storage
from server.core.security import derive_public_player_id
from server.core.models import (
    Room,
    CreateRoomRequest,
    JoinRoomRequest,
    RoomReadyRequest,
    RoomStartRequest,
    RoomStateUpdateRequest,
    RoomChatRequest,
    RoomChatMessage,
    RoomPlayerInfo,
    PublicRoomSummary,
    RoomDetailsResponse,
)
from server.api.auth import get_current_user_code
from server.utils.logger import get_logger

logger = get_logger(__name__)

router = APIRouter(prefix="/rooms", tags=["Rooms & Lobby"])


def generate_room_code(length: int = 4) -> str:
    """Generates a short, user-friendly, base36 room code (uppercase letters + digits)."""
    return ''.join(random.choices(string.ascii_uppercase + string.digits, k=length))


async def _resolve_player_hero(room_dict: dict, user_code: str) -> dict:
    saved_heroes = room_dict.get("player_heroes") or {}
    hero = saved_heroes.get(user_code)
    if isinstance(hero, dict) and (
        hero.get("hero_name")
        or hero.get("hero_class")
        or hero.get("avatar_url")
        or hero.get("hp") is not None
        or hero.get("max_hp") is not None
    ):
        return hero

    chars_file = storage.get_user_characters_file(user_code)
    if chars_file:
        chars = await storage.read_json_async(chars_file)
        if isinstance(chars, list) and len(chars) > 0 and isinstance(chars[0], dict):
            first = chars[0]
            return {
                "hero_name": first.get("name"),
                "hero_class": first.get("classId"),
                "avatar_url": first.get("avatarUrl") or None,
            }
    return {}


def _sanitize_chat_messages(raw_messages: list, viewer_player_id: Optional[str], default_channel: str) -> List[RoomChatMessage]:
    sanitized: List[RoomChatMessage] = []
    for m in raw_messages or []:
        if not isinstance(m, dict):
            continue
        pid = m.get("player_id")
        if not pid and m.get("user_code"):
            pid = derive_public_player_id(str(m["user_code"]))
        sanitized.append(
            RoomChatMessage(
                sender=str(m.get("sender") or "Player"),
                text=str(m.get("text") or ""),
                timestamp=str(m.get("timestamp") or ""),
                player_id=pid,
                is_me=bool(viewer_player_id and pid == viewer_player_id),
                channel=m.get("channel") or default_channel,
            )
        )
    return sanitized


async def _build_room_response(room_dict: dict, viewer_user_code: Optional[str] = None) -> RoomDetailsResponse:
    raw_players = list(room_dict.get("players") or [])
    raw_ready = [p for p in (room_dict.get("ready_players") or []) if p in raw_players]
    ready_set = set(raw_ready)
    host_code = room_dict["host_user_code"]
    host_pid = derive_public_player_id(host_code)
    viewer_pid = derive_public_player_id(viewer_user_code) if viewer_user_code else None

    public_players: List[str] = []
    public_ready: List[str] = []
    players_info: List[RoomPlayerInfo] = []

    for p_code in raw_players:
        pid = derive_public_player_id(p_code)
        public_players.append(pid)
        if p_code in ready_set:
            public_ready.append(pid)

        profile_path = storage.get_user_profile_file(p_code)
        profile_data = await storage.read_json_async(profile_path) if profile_path else None
        username = (profile_data or {}).get("username") or f"Player_{pid[2:6]}"
        user_avatar = (profile_data or {}).get("avatar_url")
        hero_meta = await _resolve_player_hero(room_dict, p_code)

        players_info.append(
            RoomPlayerInfo(
                player_id=pid,
                username=username,
                hero_name=hero_meta.get("hero_name"),
                hero_class=hero_meta.get("hero_class"),
                avatar_url=hero_meta.get("avatar_url") or user_avatar,
                ready=p_code in ready_set,
                is_host=(p_code == host_code),
                is_me=bool(viewer_user_code and p_code == viewer_user_code),
                hp=hero_meta.get("hp"),
                max_hp=hero_meta.get("max_hp"),
            )
        )

    messages = _sanitize_chat_messages(room_dict.get("messages") or [], viewer_pid, "lobby")
    game_messages = _sanitize_chat_messages(room_dict.get("game_messages") or [], viewer_pid, "game")

    return RoomDetailsResponse(
        room_code=room_dict["room_code"],
        host_player_id=host_pid,
        my_player_id=viewer_pid,
        is_host=bool(viewer_user_code and viewer_user_code == host_code),
        started=bool(room_dict.get("started", False)),
        started_at=room_dict.get("started_at"),
        campaign_id=room_dict.get("campaign_id"),
        campaign_rev=int(room_dict.get("campaign_rev") or 0),
        name=room_dict.get("name"),
        is_public=bool(room_dict.get("is_public", False)),
        players=public_players,
        ready_players=public_ready,
        players_info=players_info,
        messages=messages,
        game_messages=game_messages,
        scene_state=dict(room_dict.get("scene_state") or {}),
        created_at=room_dict.get("created_at") or datetime.now(timezone.utc),
    )


def _store_hero_meta(
    room_dict: dict,
    user_code: str,
    hero_name: Optional[str] = None,
    hero_class: Optional[str] = None,
    avatar_url: Optional[str] = None,
    hp: Optional[int] = None,
    max_hp: Optional[int] = None,
):
    if hero_name is None and hero_class is None and avatar_url is None and hp is None and max_hp is None:
        return
    heroes = room_dict.setdefault("player_heroes", {})
    existing = dict(heroes.get(user_code) or {})
    if hero_name is not None:
        existing["hero_name"] = hero_name
    if hero_class is not None:
        existing["hero_class"] = hero_class
    if avatar_url is not None:
        existing["avatar_url"] = avatar_url
    if hp is not None:
        existing["hp"] = hp
    if max_hp is not None:
        existing["max_hp"] = max_hp
    heroes[user_code] = existing


@router.post("", response_model=RoomDetailsResponse)
async def create_room(
    request: CreateRoomRequest,
    user_code: str = Depends(get_current_user_code)
):
    """Creates a new game room in the in-memory room store. The creator becomes the host."""
    clean_campaign_id = (request.campaign_id or "").strip() or None
    if clean_campaign_id:
        from server.api.campaigns import _resolve_campaign_access
        await _resolve_campaign_access(clean_campaign_id, user_code, require_owner=True)

    def _mutator(all_rooms: list) -> dict:
        while True:
            room_code = generate_room_code()
            if not any(r.get('room_code') == room_code for r in all_rooms):
                break

        new_room = Room(
            room_code=room_code,
            host_user_code=user_code,
            campaign_id=clean_campaign_id,
            name=request.name or f"Room {room_code}",
            is_public=request.is_public,
            players=[user_code],
        )
        room_dict = new_room.model_dump()
        _store_hero_meta(
            room_dict,
            user_code,
            request.hero_name,
            request.hero_class,
            request.avatar_url,
            hp=request.hp,
            max_hp=request.max_hp,
        )
        all_rooms.append(room_dict)
        return room_dict

    created_room = await storage.room_store.mutate(_mutator)
    logger.info("Room created: %s by host %s (public=%s)", created_room["room_code"], user_code, request.is_public)
    return await _build_room_response(created_room, viewer_user_code=user_code)


@router.get("/public", response_model=List[PublicRoomSummary])
async def list_public_rooms():
    """Returns a sanitized public summary of open rooms without user_code or chat messages. Must be declared before /{room_code}."""
    all_rooms = await storage.room_store.list_rooms()
    summaries: List[PublicRoomSummary] = []
    for r in all_rooms:
        if not r.get('is_public'):
            continue
        summaries.append(
            PublicRoomSummary(
                room_code=r["room_code"],
                name=r.get("name"),
                is_public=True,
                started=bool(r.get("started", False)),
                players_count=len(r.get("players") or []),
                max_players=4,
                created_at=r.get("created_at") or datetime.now(timezone.utc),
            )
        )
    return summaries


@router.get("/{room_code}", response_model=RoomDetailsResponse)
async def get_room_details(
    room_code: str,
    user_code: str = Depends(get_current_user_code),
):
    """Gets the details of a specific room for a room member without exposing user_codes."""
    room = await storage.room_store.get_room(room_code)
    if not room:
        raise HTTPException(status_code=404, detail="Room not found")
    if user_code not in room.get("players", []):
        raise HTTPException(status_code=403, detail="User is not in this room")
    return await _build_room_response(room, viewer_user_code=user_code)


@router.post("/join")
async def join_room(
    request: JoinRoomRequest,
    user_code: str = Depends(get_current_user_code)
):
    """Allows a user to join an existing room atomically."""
    target_code = request.room_code.strip().upper()

    def _mutator(all_rooms: list) -> dict:
        room_to_join = next((r for r in all_rooms if r.get('room_code') == target_code), None)
        if not room_to_join:
            logger.warning("Join failed: room %s not found (user=%s)", target_code, user_code)
            raise HTTPException(status_code=404, detail="Room not found")

        if user_code not in room_to_join['players'] and len(room_to_join['players']) >= 4:
            logger.warning("Join rejected: room %s is full (user=%s)", target_code, user_code)
            raise HTTPException(status_code=409, detail="Room is full")

        if user_code not in room_to_join['players']:
            room_to_join['players'].append(user_code)

        _store_hero_meta(
            room_to_join,
            user_code,
            request.hero_name,
            request.hero_class,
            request.avatar_url,
            hp=request.hp,
            max_hp=request.max_hp,
        )
        return room_to_join

    updated_room = await storage.room_store.mutate(_mutator)
    logger.info("User %s joined room %s", user_code, target_code)
    room_resp = await _build_room_response(updated_room, viewer_user_code=user_code)
    return {
        "message": "Successfully joined room",
        "room_code": target_code,
        "room": room_resp.model_dump(),
    }


@router.post("/{room_code}/ready", response_model=RoomDetailsResponse)
async def toggle_room_ready(
    room_code: str,
    request: Optional[RoomReadyRequest] = Body(default=None),
    user_code: str = Depends(get_current_user_code),
):
    """Toggles or sets the current player's ready state in a room lobby atomically."""
    target_code = room_code.strip().upper()

    def _mutator(all_rooms: list) -> dict:
        room = next((r for r in all_rooms if r.get('room_code') == target_code), None)
        if not room:
            raise HTTPException(status_code=404, detail="Room not found")

        if user_code not in room.get("players", []):
            raise HTTPException(status_code=403, detail="User is not in this room")

        ready_list = list(room.get("ready_players") or [])
        if request and request.ready is not None:
            desired = bool(request.ready)
        else:
            desired = user_code not in ready_list

        if desired and user_code not in ready_list:
            ready_list.append(user_code)
        elif not desired and user_code in ready_list:
            ready_list.remove(user_code)

        room["ready_players"] = ready_list
        if request:
            _store_hero_meta(
                room,
                user_code,
                request.hero_name,
                request.hero_class,
                request.avatar_url,
                hp=request.hp,
                max_hp=request.max_hp,
            )
        return room

    updated_room = await storage.room_store.mutate(_mutator)
    return await _build_room_response(updated_room, viewer_user_code=user_code)


@router.post("/{room_code}/start", response_model=RoomDetailsResponse)
async def start_room_game(
    room_code: str,
    request: Optional[RoomStartRequest] = Body(default=None),
    user_code: str = Depends(get_current_user_code),
):
    """Marks the room game as started (host only) so party members can enter together."""
    target_code = room_code.strip().upper()

    def _mutator(all_rooms: list) -> dict:
        room = next((r for r in all_rooms if r.get('room_code') == target_code), None)
        if not room:
            raise HTTPException(status_code=404, detail="Room not found")
        if room.get("host_user_code") != user_code:
            raise HTTPException(status_code=403, detail="Only the room host can start the game")

        room["started"] = True
        if not room.get("started_at"):
            room["started_at"] = datetime.now(timezone.utc)
        if request:
            _store_hero_meta(
                room,
                user_code,
                request.hero_name,
                request.hero_class,
                request.avatar_url,
                hp=request.hp,
                max_hp=request.max_hp,
            )
        return room

    updated_room = await storage.room_store.mutate(_mutator)
    logger.info("Room %s started by host %s", target_code, user_code)
    return await _build_room_response(updated_room, viewer_user_code=user_code)


@router.post("/{room_code}/state", response_model=RoomDetailsResponse)
async def sync_room_state(
    room_code: str,
    request: RoomStateUpdateRequest,
    user_code: str = Depends(get_current_user_code),
):
    """Synchronizes player HP/hero card metadata and shared scene state inside a running room."""
    target_code = room_code.strip().upper()
    raw_fields = request.model_dump(exclude_unset=True)

    def _mutator(all_rooms: list) -> dict:
        room = next((r for r in all_rooms if r.get('room_code') == target_code), None)
        if not room:
            raise HTTPException(status_code=404, detail="Room not found")
        if user_code not in room.get("players", []):
            raise HTTPException(status_code=403, detail="User is not in this room")

        _store_hero_meta(
            room,
            user_code,
            request.hero_name,
            request.hero_class,
            request.avatar_url,
            hp=request.hp,
            max_hp=request.max_hp,
        )

        scene_state = dict(room.get("scene_state") or {})
        for key in (
            "scene_image",
            "scene_caption",
            "location_name",
            "visited_locations",
            "active_enemy",
            "initiative",
            "pending_check",
        ):
            if key in raw_fields:
                scene_state[key] = raw_fields[key]
        room["scene_state"] = scene_state

        if request.bump_revision:
            room["campaign_rev"] = int(room.get("campaign_rev") or 0) + 1
        return room

    updated_room = await storage.room_store.mutate(_mutator)
    return await _build_room_response(updated_room, viewer_user_code=user_code)


@router.post("/{room_code}/chat")
async def post_room_chat(
    room_code: str,
    request: RoomChatRequest,
    user_code: str = Depends(get_current_user_code),
):
    """Posts a chat message to the room lobby or in-game party chat atomically."""
    text = (request.text or "").strip()
    if not text:
        raise HTTPException(status_code=400, detail="Message text cannot be empty")

    target_code = room_code.strip().upper()
    explicit_sender = (request.sender or "").strip()
    fallback_sender = explicit_sender
    if not fallback_sender:
        existing_room = await storage.room_store.get_room(target_code)
        if existing_room:
            hero_meta = await _resolve_player_hero(existing_room, user_code)
            fallback_sender = hero_meta.get("hero_name") or ""
        if not fallback_sender:
            profile_path = storage.get_user_profile_file(user_code)
            profile_data = await storage.read_json_async(profile_path) if profile_path else None
            fallback_sender = (profile_data or {}).get("username") or "Player"

    sender_pid = derive_public_player_id(user_code)
    channel = request.channel or "lobby"

    def _mutator(all_rooms: list) -> tuple:
        room = next((r for r in all_rooms if r.get('room_code') == target_code), None)
        if not room:
            raise HTTPException(status_code=404, detail="Room not found")

        if user_code not in room.get("players", []):
            raise HTTPException(status_code=403, detail="User is not in this room")

        msg = {
            "sender": explicit_sender or fallback_sender,
            "text": text,
            "timestamp": datetime.now().strftime("%H:%M"),
            "player_id": sender_pid,
            "channel": channel,
        }

        bucket_key = "game_messages" if channel == "game" else "messages"
        messages = list(room.get(bucket_key) or [])
        messages.append(msg)
        room[bucket_key] = messages[-100:]
        return msg, room

    msg, updated_room = await storage.room_store.mutate(_mutator)
    room_resp = await _build_room_response(updated_room, viewer_user_code=user_code)
    public_msg = RoomChatMessage(**msg, is_me=True).model_dump()
    return {
        "message": public_msg,
        "room": room_resp.model_dump(),
    }


@router.post("/{room_code}/leave")
async def leave_room(
    room_code: str,
    user_code: str = Depends(get_current_user_code),
):
    """Removes the player from the room, or deletes the room when the host leaves or it becomes empty."""
    target_code = room_code.strip().upper()

    def _mutator(all_rooms: list) -> dict:
        idx = next((i for i, r in enumerate(all_rooms) if r.get('room_code') == target_code), -1)
        if idx < 0:
            return {"existed": False, "closed": False}

        room = all_rooms[idx]
        ready_list = list(room.get("ready_players") or [])
        if user_code in ready_list:
            ready_list.remove(user_code)
            room["ready_players"] = ready_list

        players = list(room.get("players") or [])
        if user_code in players:
            players.remove(user_code)
        room["players"] = players

        player_heroes = room.get("player_heroes")
        if isinstance(player_heroes, dict):
            player_heroes.pop(user_code, None)

        # Close and remove room if the host leaves or no participants remain
        if user_code == room.get("host_user_code") or len(players) == 0:
            all_rooms.pop(idx)
            return {"existed": True, "closed": True}

        return {"existed": True, "closed": False}

    outcome = await storage.room_store.mutate(_mutator)
    if not outcome["existed"]:
        return {"message": "Room already removed"}
    if outcome["closed"]:
        logger.info("Room %s closed and removed (triggered by user %s)", target_code, user_code)
    else:
        logger.info("User %s left room %s", user_code, target_code)
    return {"message": "Left room", "room_code": target_code, "closed": outcome["closed"]}
