import random
import string
from datetime import datetime, timezone
from typing import List, Optional
from fastapi import APIRouter, Depends, HTTPException, Body

from server.core import storage
from server.core.models import (
    Room,
    CreateRoomRequest,
    JoinRoomRequest,
    RoomReadyRequest,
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
    if isinstance(hero, dict) and (hero.get("hero_name") or hero.get("hero_class") or hero.get("avatar_url")):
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


async def _build_room_response(room_dict: dict) -> RoomDetailsResponse:
    players = list(room_dict.get("players") or [])
    ready_players = [p for p in (room_dict.get("ready_players") or []) if p in players]
    ready_set = set(ready_players)

    players_info: List[RoomPlayerInfo] = []
    for p_code in players:
        profile_path = storage.get_user_profile_file(p_code)
        profile_data = await storage.read_json_async(profile_path) if profile_path else None
        username = (profile_data or {}).get("username") or f"Player_{p_code[:4]}"
        user_avatar = (profile_data or {}).get("avatar_url")
        hero_meta = await _resolve_player_hero(room_dict, p_code)

        players_info.append(
            RoomPlayerInfo(
                user_code=p_code,
                username=username,
                hero_name=hero_meta.get("hero_name"),
                hero_class=hero_meta.get("hero_class"),
                avatar_url=hero_meta.get("avatar_url") or user_avatar,
                ready=p_code in ready_set,
            )
        )

    raw_messages = room_dict.get("messages") or []
    messages = [
        RoomChatMessage(**m) if isinstance(m, dict) else m
        for m in raw_messages
    ]

    return RoomDetailsResponse(
        room_code=room_dict["room_code"],
        host_user_code=room_dict["host_user_code"],
        campaign_id=room_dict.get("campaign_id"),
        name=room_dict.get("name"),
        is_public=bool(room_dict.get("is_public", False)),
        players=players,
        ready_players=ready_players,
        players_info=players_info,
        messages=messages,
        created_at=room_dict.get("created_at") or datetime.now(timezone.utc),
    )


def _store_hero_meta(
    room_dict: dict,
    user_code: str,
    hero_name: Optional[str],
    hero_class: Optional[str],
    avatar_url: Optional[str],
):
    if not any([hero_name, hero_class, avatar_url]):
        return
    heroes = room_dict.setdefault("player_heroes", {})
    existing = heroes.get(user_code, {})
    if hero_name is not None:
        existing["hero_name"] = hero_name
    if hero_class is not None:
        existing["hero_class"] = hero_class
    if avatar_url is not None:
        existing["avatar_url"] = avatar_url
    heroes[user_code] = existing


@router.post("", response_model=RoomDetailsResponse)
async def create_room(
    request: CreateRoomRequest,
    user_code: str = Depends(get_current_user_code)
):
    """Creates a new game room in the in-memory room store. The creator becomes the host."""
    def _mutator(all_rooms: list) -> dict:
        while True:
            room_code = generate_room_code()
            if not any(r.get('room_code') == room_code for r in all_rooms):
                break

        clean_campaign_id = (request.campaign_id or "").strip() or None
        new_room = Room(
            room_code=room_code,
            host_user_code=user_code,
            campaign_id=clean_campaign_id,
            name=request.name or f"Room {room_code}",
            is_public=request.is_public,
            players=[user_code],
        )
        room_dict = new_room.model_dump()
        _store_hero_meta(room_dict, user_code, request.hero_name, request.hero_class, request.avatar_url)
        all_rooms.append(room_dict)
        return room_dict

    created_room = await storage.room_store.mutate(_mutator)
    logger.info("Room created: %s by host %s (public=%s)", created_room["room_code"], user_code, request.is_public)
    return await _build_room_response(created_room)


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
    """Gets the details of a specific room for a room member, including players_info, ready_players, and chat messages."""
    room = await storage.room_store.get_room(room_code)
    if not room:
        raise HTTPException(status_code=404, detail="Room not found")
    if user_code not in room.get("players", []):
        raise HTTPException(status_code=403, detail="User is not in this room")
    return await _build_room_response(room)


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

        if any([request.hero_name, request.hero_class, request.avatar_url]):
            _store_hero_meta(
                room_to_join,
                user_code,
                request.hero_name,
                request.hero_class,
                request.avatar_url,
            )
        return room_to_join

    updated_room = await storage.room_store.mutate(_mutator)
    logger.info("User %s joined room %s", user_code, target_code)
    room_resp = await _build_room_response(updated_room)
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
            _store_hero_meta(room, user_code, request.hero_name, request.hero_class, request.avatar_url)
        return room

    updated_room = await storage.room_store.mutate(_mutator)
    return await _build_room_response(updated_room)


@router.post("/{room_code}/chat")
async def post_room_chat(
    room_code: str,
    request: RoomChatRequest,
    user_code: str = Depends(get_current_user_code),
):
    """Posts a chat message to the room lobby atomically."""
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

    def _mutator(all_rooms: list) -> tuple:
        room = next((r for r in all_rooms if r.get('room_code') == target_code), None)
        if not room:
            raise HTTPException(status_code=404, detail="Room not found")

        if user_code not in room.get("players", []):
            raise HTTPException(status_code=403, detail="User is not in this room")

        msg = RoomChatMessage(
            sender=explicit_sender or fallback_sender,
            text=text,
            timestamp=datetime.now().strftime("%H:%M"),
            user_code=user_code,
        ).model_dump()

        messages = list(room.get("messages") or [])
        messages.append(msg)
        room["messages"] = messages[-100:]
        return msg, room

    msg, updated_room = await storage.room_store.mutate(_mutator)
    room_resp = await _build_room_response(updated_room)
    return {
        "message": msg,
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
