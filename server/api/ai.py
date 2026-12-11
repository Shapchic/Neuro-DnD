import re
import json
import asyncio
from typing import Optional, Dict, Any, AsyncGenerator
import httpx
from fastapi import APIRouter, Depends, HTTPException, Request
from fastapi.responses import StreamingResponse
from starlette.background import BackgroundTask

from server.core import config
from server.core.limiter import gpu_limiter
from server.core.models import AICompleteRequest, AICompleteResponse
from server.api.auth import get_current_user_code
from server.api.images import try_generate_scene_asset
from server.utils import image_cache
from server.utils.logger import get_logger

logger = get_logger("api.ai")

router = APIRouter(prefix="/ai", tags=["AI"])

OLLAMA_TRANSIENT_RETRY_DELAY = 1.5
_RETRYABLE_STATUS_CODES = {500, 502, 503}


@router.get("/status")
async def get_ai_status():
    """Returns hardware inference queue stats and image cache metrics."""
    cache_stats = await asyncio.to_thread(image_cache.get_cache_stats)
    return {
        "status": "ready",
        "concurrency": gpu_limiter.get_stats(),
        "image_cache": cache_stats,
    }


def normalize_master_meta(meta: Optional[Dict[str, Any]]) -> Optional[Dict[str, Any]]:
    """Normalizes AI metadata keys to match frontend/INTEGRATION.md contract."""
    if not isinstance(meta, dict):
        return meta

    normalized = dict(meta)
    # Map legacy hp_change -> hp_delta if hp_delta isn't explicitly set
    if "hp_delta" not in normalized and isinstance(normalized.get("hp_change"), (int, float)):
        normalized["hp_delta"] = normalized["hp_change"]

    return normalized


_META_FENCE_START_RE = re.compile(r"```(?:[ \t]*json)?[ \t]*(?:\r?\n[ \t]*\{|\{)", re.IGNORECASE)
_TRAILING_PARTIAL_FENCE_RE = re.compile(
    r"`{1,3}(?:[ \t]*(?:j|js|jso|json))?[ \t]*(?:\r?\n[ \t]*)?$",
    re.IGNORECASE,
)


def _find_stream_meta_split(full_raw: str) -> tuple[Optional[int], int]:
    """
    Detects either a confirmed metadata code fence (```json / ```JSON / ``` before `{`)
    or a trailing partial fence prefix that should be held back from SSE streaming.
    Returns (confirmed_fence_index_or_None, safe_end_index).
    """
    match = _META_FENCE_START_RE.search(full_raw)
    if match:
        return match.start(), match.start()

    search_from = max(0, len(full_raw) - 24)
    tail = full_raw[search_from:]
    partial = _TRAILING_PARTIAL_FENCE_RE.search(tail)
    if partial:
        return None, search_from + partial.start()

    return None, len(full_raw)


def parse_ai_response(response_text: str) -> AICompleteResponse:
    """
    Parses raw text from the AI, separating narrative text
    from the structured JSON metadata block.
    """
    json_block_match = re.search(
        r"```(?:[ \t]*json)?[ \t]*\r?\n?[ \t]*({.*?})\r?\n?[ \t]*```",
        response_text,
        re.DOTALL | re.IGNORECASE,
    )

    text_content = response_text
    meta_data = None

    if json_block_match:
        json_str = json_block_match.group(1)
        text_content = response_text.replace(json_block_match.group(0), "").strip()
        try:
            meta_data = normalize_master_meta(json.loads(json_str))
        except json.JSONDecodeError:
            logger.warning("Failed to parse JSON metadata from AI response: %s", json_str)
            meta_data = {"error": "failed_to_parse_json"}

    return AICompleteResponse(text=text_content, meta=meta_data)


def build_prompt_text(
    system_prompt: str,
    campaign_details,
    user_settings,
    request: AICompleteRequest,
) -> str:
    """Builds the full prompt including campaign settings, structured hero/scene context, and recent turns."""
    sections = [
        system_prompt,
        f"""
---
## Game Context
- Campaign Name: {campaign_details.meta.name}
- Tone: {campaign_details.meta.tone}
- Difficulty: {campaign_details.meta.difficulty}
- Language: {user_settings.language}""",
    ]

    ctx = request.context or {}
    if isinstance(ctx, dict) and ctx:
        if ctx.get("location"):
            sections.append(f"- Current Location: {ctx['location']}")
        if ctx.get("active_enemy"):
            sections.append(f"- Active Enemy: {ctx['active_enemy']}")
        hero = ctx.get("hero")
        if isinstance(hero, dict):
            equipped = ", ".join(hero.get("equipped") or []) or "none"
            traits = ", ".join(hero.get("traits") or []) or "none"
            abilities = ", ".join(hero.get("abilities") or []) or "none"
            stats_str = ", ".join(f"{k}: {v}" for k, v in (hero.get("stats") or {}).items())
            appearance_str = (hero.get("appearance") or "").strip()
            hero_block = (
                f"- Active Hero: {hero.get('name', 'Hero')} ({hero.get('race', '')} {hero.get('class', '')}, "
                f"Lvl {hero.get('level', 1)}, HP {hero.get('hp', '?')}/{hero.get('max_hp', '?')})\n"
                f"  - Stats: {stats_str}\n"
                f"  - Equipped: {equipped}\n"
                f"  - Fixed Traits (do not alter): {traits}\n"
                f"  - Abilities: {abilities}"
            )
            if appearance_str:
                hero_block += f"\n  - Visual Appearance (keep consistent in scenes): {appearance_str[:300]}"
            sections.append(hero_block)

    sections.append("---\n")
    final_prompt_list = ["\n".join(sections)]
    for msg in request.messages:
        final_prompt_list.append(f"**{msg.role.capitalize()}:** {msg.content}")

    return "\n".join(final_prompt_list)


def extract_scene_visual_prompt(narrative_text: str, location_name: str = "") -> str:
    """
    Builds a concise visual prompt from the narrative scene and location name
    when the LLM omits an explicit `location_image_prompt`.
    """
    text = (narrative_text or "").strip()
    # Strip Part 1 heading if present
    text = re.sub(r"^#{1,4}\s*(?:Часть\s*1|Part\s*1)[^\n]*\r?\n?", "", text, flags=re.IGNORECASE)
    # Strip Part 2 (action choices) so choices don't pollute the image prompt
    text = re.split(r"(?:^|\n)(?:#{1,4}\s*(?:Часть\s*2|Part\s*2)|\*?Подсказки:\*?|\*?Actions:\*?|1\.\s)", text, maxsplit=1)[0]
    snippet = " ".join(text.split())[:260].strip()

    loc = (location_name or "").strip()
    if loc and snippet:
        return f"{loc}. {snippet}"
    return loc or snippet


_HERO_IN_SCENE_HINTS = (
    "ты", "тебя", "тебе", "тобой", "твой", "твоя", "твоё", "твое", "твои",
    "герой", "героя", "герою", "персонаж", "персонажа", "путник", "искатель",
    "you", "your", "yourself", "hero", "character", "adventurer", "protagonist",
)

_HERO_IN_SCENE_PATTERN = re.compile(
    r"(?<![a-zа-яё0-9_])(?:"
    + "|".join(re.escape(tok) for tok in _HERO_IN_SCENE_HINTS)
    + r")(?![a-zа-яё0-9_])",
    re.IGNORECASE,
)


def _detect_hero_in_scene(
    meta: Dict[str, Any],
    scene_prompt: str,
    narrative_text: str,
    hero: Dict[str, Any],
) -> bool:
    if isinstance(meta.get("hero_in_scene"), bool):
        return meta["hero_in_scene"]
    if not hero:
        return False
    combined = f"{scene_prompt} {narrative_text}".lower()
    hero_name = str(hero.get("name") or "").strip().lower()
    if hero_name and len(hero_name) >= 2 and re.search(
        rf"(?<![a-zа-яё0-9_]){re.escape(hero_name)}(?![a-zа-яё0-9_])",
        combined,
    ):
        return True
    return bool(_HERO_IN_SCENE_PATTERN.search(combined))


async def enrich_meta_with_images(
    parsed: AICompleteResponse,
    context: Optional[Dict[str, Any]] = None,
) -> AICompleteResponse:
    """
    Generates or fetches cached visuals best-effort without failing the turn.
    Uses explicit `*_image_prompt` fields when provided, and automatically falls back
    to `meta.location` + scene narrative when `context` is supplied and the location
    changed or no scene illustration exists yet.
    """
    has_context = isinstance(context, dict)
    ctx = context if has_context else {}
    prev_location = str(ctx.get("location") or "").strip()
    has_scene_image = bool(ctx.get("has_scene_image", False))
    hero = ctx.get("hero") if isinstance(ctx.get("hero"), dict) else {}

    meta = parsed.meta if isinstance(parsed.meta, dict) else None
    created_meta = False
    if meta is None:
        if has_context and not has_scene_image and len((parsed.text or "").strip()) > 20:
            meta = {}
            created_meta = True
        else:
            return parsed

    images_list = []

    explicit_loc_prompt = str(meta.get("location_image_prompt") or "").strip()
    new_location = str(meta.get("location") or "").strip()
    location_changed = bool(new_location and new_location.lower() != prev_location.lower())

    loc_prompt_to_use = ""
    if not meta.get("location_image"):
        if explicit_loc_prompt:
            loc_prompt_to_use = explicit_loc_prompt
        elif has_context and (location_changed or (not has_scene_image and (new_location or len((parsed.text or "").strip()) > 20))):
            loc_prompt_to_use = extract_scene_visual_prompt(parsed.text, new_location)

    if loc_prompt_to_use:
        hero_in_scene = _detect_hero_in_scene(meta, loc_prompt_to_use, parsed.text, hero)
        scene_kwargs: Dict[str, Any] = {"kind": "location"}
        if hero_in_scene and (hero.get("avatar_url") or hero.get("appearance")):
            scene_kwargs["hero_in_scene"] = True
            if hero.get("avatar_url"):
                scene_kwargs["hero_avatar_url"] = str(hero["avatar_url"])
            if hero.get("appearance"):
                scene_kwargs["hero_appearance"] = str(hero["appearance"])
        url = await try_generate_scene_asset(loc_prompt_to_use, **scene_kwargs)
        if url:
            meta["location_image"] = url
            images_list.append({"src": url, "type": "location", "title": new_location or "Локация"})

    if meta.get("enemy_image_prompt") and not meta.get("enemy_image"):
        url = await try_generate_scene_asset(str(meta["enemy_image_prompt"]), kind="enemy")
        if url:
            meta["enemy_image"] = url
            images_list.append({"src": url, "type": "enemy", "title": meta.get("enemy_name") or "Противник"})
    elif meta.get("prop_image_prompt") and not meta.get("prop_image"):
        url = await try_generate_scene_asset(str(meta["prop_image_prompt"]), kind="prop")
        if url:
            meta["prop_image"] = url
            images_list.append({"src": url, "type": "prop", "title": meta.get("prop_name") or "Деталь сцены"})
    elif meta.get("item_image_prompt") and not meta.get("item_image"):
        url = await try_generate_scene_asset(str(meta["item_image_prompt"]), kind="item")
        if url:
            meta["item_image"] = url
    elif meta.get("ability_image_prompt") and not meta.get("ability_image"):
        url = await try_generate_scene_asset(str(meta["ability_image_prompt"]), kind="ability")
        if url:
            meta["ability_image"] = url

    primary_image = meta.get("location_image") or meta.get("enemy_image") or meta.get("prop_image")
    if primary_image and not parsed.image:
        parsed.image = primary_image
    if images_list:
        parsed.images = images_list
    if created_meta and (meta or images_list):
        parsed.meta = meta

    return parsed


def _sse_event(payload: dict) -> str:
    return f"data: {json.dumps(payload, ensure_ascii=False)}\n\n"


class _SlotGuardedStream:
    """
    Wraps an async generator so that the acquired gpu_limiter slot is guaranteed
    to be released even if the stream is closed or cancelled before its first __anext__().
    """

    def __init__(self, inner_gen: AsyncGenerator[str, None], slot_cm):
        self._inner = inner_gen
        self._slot_cm = slot_cm
        self._released = False

    def __aiter__(self):
        return self

    async def __anext__(self) -> str:
        try:
            return await self._inner.__anext__()
        except StopAsyncIteration:
            await self.release()
            raise
        except BaseException:
            await self.release()
            raise

    async def aclose(self) -> None:
        try:
            await self._inner.aclose()
        finally:
            await self.release()

    async def release(self) -> None:
        if not self._released:
            self._released = True
            await self._slot_cm.__aexit__(None, None, None)


@router.post("/complete", response_model=AICompleteResponse)
async def get_ai_completion(
    request: AICompleteRequest,
    user_code: str = Depends(get_current_user_code),
    http_request: Request = None,
):
    """
    Generates a response from the AI Dungeon Master using local Qwen inference.
    Supports SSE streaming (`text/event-stream`) when requested in the `Accept` header,
    and standard JSON (`AICompleteResponse`) otherwise.
    """
    # 1. Gather context
    campaign_details = await get_campaign_details(request.campaign_id, user_code)
    user_settings = await get_user_settings(user_code)

    def _read_prompt() -> str:
        with open(config.SYSTEM_PROMPT_FILE, 'r', encoding='utf-8') as f:
            return f.read()

    try:
        system_prompt = await asyncio.to_thread(_read_prompt)
    except FileNotFoundError:
        raise HTTPException(status_code=500, detail="System prompt file not found.")

    prompt_text = build_prompt_text(system_prompt, campaign_details, user_settings, request)

    accept_header = (http_request.headers.get("accept", "") if http_request else "").lower()
    wants_sse = "text/event-stream" in accept_header

    # 2. Streaming SSE branch
    if wants_sse:
        payload = {
            "model": config.QWEN_TEXT_MODEL,
            "prompt": prompt_text,
            "stream": True,
        }

        # Acquire GPU slot BEFORE returning StreamingResponse so queue timeout raises genuine HTTP 503
        slot_cm = gpu_limiter.acquire_text_slot()
        await slot_cm.__aenter__()
        slot_released = False

        async def _release_slot_once() -> None:
            nonlocal slot_released
            if not slot_released:
                slot_released = True
                await slot_cm.__aexit__(None, None, None)

        async def sse_generator() -> AsyncGenerator[str, None]:
            full_raw = ""
            sent_clean_len = 0
            meta_started = False

            for attempt in range(2):
                try:
                    async with httpx.AsyncClient(timeout=config.QWEN_TIMEOUT) as client:
                        async with client.stream("POST", config.QWEN_API_URL, json=payload) as response:
                            response.raise_for_status()
                            async for line in response.aiter_lines():
                                line = line.strip()
                                if not line:
                                    continue
                                try:
                                    chunk_obj = json.loads(line)
                                except json.JSONDecodeError:
                                    continue

                                token = chunk_obj.get("response", "")
                                if token:
                                    full_raw += token
                                    if not meta_started:
                                        fence_idx, safe_end = _find_stream_meta_split(full_raw)
                                        if fence_idx is not None:
                                            meta_started = True
                                            visible = full_raw[:fence_idx].rstrip()
                                            if len(visible) > sent_clean_len:
                                                delta = visible[sent_clean_len:]
                                                sent_clean_len = len(visible)
                                                yield _sse_event({"token": delta})
                                        elif safe_end > sent_clean_len:
                                            delta = full_raw[sent_clean_len:safe_end]
                                            sent_clean_len = safe_end
                                            yield _sse_event({"token": delta})

                                if chunk_obj.get("done"):
                                    break
                    break
                except httpx.TimeoutException as exc:
                    logger.warning("SSE AI inference timeout: %s", exc)
                    yield _sse_event({"error": f"Timeout waiting for AI inference service ({config.QWEN_TIMEOUT}s): {exc}"})
                    return
                except httpx.HTTPStatusError as exc:
                    status_code = exc.response.status_code
                    if attempt == 0 and status_code in _RETRYABLE_STATUS_CODES and not full_raw:
                        logger.warning("SSE AI service transient HTTP %s; retrying after %.1fs", status_code, OLLAMA_TRANSIENT_RETRY_DELAY)
                        await asyncio.sleep(OLLAMA_TRANSIENT_RETRY_DELAY)
                        continue
                    logger.warning("SSE AI service HTTP error %s", status_code)
                    yield _sse_event({"error": f"AI service returned HTTP error {status_code}"})
                    return
                except httpx.RequestError as exc:
                    logger.warning("SSE AI service connection error: %s", exc)
                    yield _sse_event({"error": f"Failed to connect to AI service: {exc}"})
                    return
                except Exception as exc:
                    logger.exception("Unexpected error during SSE AI inference: %s", exc)
                    yield _sse_event({"error": f"Unexpected error calling AI service: {exc}"})
                    return

            # Release the text LLM slot BEFORE image generation so ComfyUI never holds text GPU slots
            await _release_slot_once()

            parsed = parse_ai_response(full_raw)
            parsed = await enrich_meta_with_images(parsed, context=request.context)

            if not meta_started and len(parsed.text) > sent_clean_len:
                yield _sse_event({"token": parsed.text[sent_clean_len:]})

            done_payload: Dict[str, Any] = {
                "done": True,
                "text": parsed.text,
                "meta": parsed.meta,
            }
            if parsed.image:
                done_payload["image"] = parsed.image
            if parsed.images:
                done_payload["images"] = parsed.images
            yield _sse_event(done_payload)

        class _CallbackSlotCM:
            async def __aexit__(self, exc_type, exc, tb):
                await _release_slot_once()

        guarded_stream = _SlotGuardedStream(sse_generator(), _CallbackSlotCM())
        try:
            return StreamingResponse(
                guarded_stream,
                media_type="text/event-stream",
                headers={"Cache-Control": "no-cache", "X-Accel-Buffering": "no"},
                background=BackgroundTask(guarded_stream.release),
            )
        except Exception:
            await guarded_stream.release()
            raise

    # 3. Standard non-streaming JSON branch
    payload = {
        "model": config.QWEN_TEXT_MODEL,
        "prompt": prompt_text,
        "stream": False,
    }

    async with gpu_limiter.acquire_text_slot():
        for attempt in range(2):
            try:
                async with httpx.AsyncClient(timeout=config.QWEN_TIMEOUT) as client:
                    response = await client.post(config.QWEN_API_URL, json=payload)
                    response.raise_for_status()
                    data = response.json()
                    response_text = data.get("response", "")
                break
            except httpx.TimeoutException as exc:
                raise HTTPException(
                    status_code=504,
                    detail=f"Timeout waiting for AI inference service ({config.QWEN_TIMEOUT}s): {str(exc)}"
                )
            except httpx.HTTPStatusError as exc:
                if attempt == 0 and exc.response.status_code in _RETRYABLE_STATUS_CODES:
                    logger.warning("AI service transient HTTP %s; retrying after %.1fs", exc.response.status_code, OLLAMA_TRANSIENT_RETRY_DELAY)
                    await asyncio.sleep(OLLAMA_TRANSIENT_RETRY_DELAY)
                    continue
                raise HTTPException(
                    status_code=503,
                    detail=f"AI service returned HTTP error {exc.response.status_code}: {exc.response.text}"
                )
            except httpx.RequestError as exc:
                raise HTTPException(
                    status_code=503,
                    detail=f"Failed to connect to AI service: {str(exc)}"
                )
            except Exception as exc:
                raise HTTPException(
                    status_code=500,
                    detail=f"Unexpected error calling AI service: {str(exc)}"
                )

    parsed = parse_ai_response(response_text)
    parsed = await enrich_meta_with_images(parsed, context=request.context)
    return parsed


# Need to import these from the other routers to avoid circular dependencies
from server.api.campaigns import get_campaign_details
from server.api.users import get_user_settings
