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


@router.get("/status")
async def get_ai_status():
    """Returns hardware inference queue stats and image cache metrics."""
    return {
        "status": "ready",
        "concurrency": gpu_limiter.get_stats(),
        "image_cache": image_cache.get_cache_stats(),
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


def parse_ai_response(response_text: str) -> AICompleteResponse:
    """
    Parses raw text from the AI, separating narrative text
    from the structured JSON metadata block.
    """
    json_block_match = re.search(r"```json\r?\n({.*?})\r?\n```", response_text, re.DOTALL)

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
            sections.append(
                f"- Active Hero: {hero.get('name', 'Hero')} ({hero.get('race', '')} {hero.get('class', '')}, "
                f"Lvl {hero.get('level', 1)}, HP {hero.get('hp', '?')}/{hero.get('max_hp', '?')})\n"
                f"  - Stats: {stats_str}\n"
                f"  - Equipped: {equipped}\n"
                f"  - Fixed Traits (do not alter): {traits}\n"
                f"  - Abilities: {abilities}"
            )

    sections.append("---\n")
    final_prompt_list = ["\n".join(sections)]
    for msg in request.messages:
        final_prompt_list.append(f"**{msg.role.capitalize()}:** {msg.content}")

    return "\n".join(final_prompt_list)


async def enrich_meta_with_images(parsed: AICompleteResponse) -> AICompleteResponse:
    """
    If DM metadata includes visual generation prompts (location_image_prompt, enemy_image_prompt,
    prop_image_prompt, item_image_prompt, ability_image_prompt) and explicit URLs aren't already set,
    generates or fetches cached visuals best-effort without failing the turn.
    """
    meta = parsed.meta
    if not isinstance(meta, dict):
        return parsed

    images_list = []

    if meta.get("location_image_prompt") and not meta.get("location_image"):
        url = await try_generate_scene_asset(str(meta["location_image_prompt"]), kind="location")
        if url:
            meta["location_image"] = url
            images_list.append({"src": url, "type": "location", "title": meta.get("location") or "Локация"})

    if meta.get("enemy_image_prompt") and not meta.get("enemy_image"):
        url = await try_generate_scene_asset(str(meta["enemy_image_prompt"]), kind="enemy")
        if url:
            meta["enemy_image"] = url
            images_list.append({"src": url, "type": "enemy", "title": meta.get("enemy_name") or "Противник"})

    if meta.get("prop_image_prompt") and not meta.get("prop_image"):
        url = await try_generate_scene_asset(str(meta["prop_image_prompt"]), kind="prop")
        if url:
            meta["prop_image"] = url
            images_list.append({"src": url, "type": "prop", "title": meta.get("prop_name") or "Деталь сцены"})

    if meta.get("item_image_prompt") and not meta.get("item_image"):
        url = await try_generate_scene_asset(str(meta["item_image_prompt"]), kind="item")
        if url:
            meta["item_image"] = url

    if meta.get("ability_image_prompt") and not meta.get("ability_image"):
        url = await try_generate_scene_asset(str(meta["ability_image_prompt"]), kind="ability")
        if url:
            meta["ability_image"] = url

    primary_image = meta.get("location_image") or meta.get("enemy_image") or meta.get("prop_image")
    if primary_image and not parsed.image:
        parsed.image = primary_image
    if images_list:
        parsed.images = images_list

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

        async def sse_generator() -> AsyncGenerator[str, None]:
            full_raw = ""
            sent_clean_len = 0
            meta_started = False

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
                                    fence_idx = full_raw.find("```json")
                                    if fence_idx >= 0:
                                        meta_started = True
                                        visible = full_raw[:fence_idx].rstrip()
                                        if len(visible) > sent_clean_len:
                                            delta = visible[sent_clean_len:]
                                            sent_clean_len = len(visible)
                                            yield _sse_event({"token": delta})
                                    else:
                                        # Keep a 7-char lookbehind so partial "```json" fences are never leaked
                                        safe_end = max(sent_clean_len, len(full_raw) - 7)
                                        if safe_end > sent_clean_len:
                                            delta = full_raw[sent_clean_len:safe_end]
                                            sent_clean_len = safe_end
                                            yield _sse_event({"token": delta})

                            if chunk_obj.get("done"):
                                break
            except httpx.TimeoutException as exc:
                logger.warning("SSE AI inference timeout: %s", exc)
                yield _sse_event({"error": f"Timeout waiting for AI inference service ({config.QWEN_TIMEOUT}s): {exc}"})
                return
            except httpx.HTTPStatusError as exc:
                logger.warning("SSE AI service HTTP error %s", exc.response.status_code)
                yield _sse_event({"error": f"AI service returned HTTP error {exc.response.status_code}"})
                return
            except httpx.RequestError as exc:
                logger.warning("SSE AI service connection error: %s", exc)
                yield _sse_event({"error": f"Failed to connect to AI service: {exc}"})
                return
            except Exception as exc:
                logger.exception("Unexpected error during SSE AI inference: %s", exc)
                yield _sse_event({"error": f"Unexpected error calling AI service: {exc}"})
                return

            parsed = parse_ai_response(full_raw)
            parsed = await enrich_meta_with_images(parsed)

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

        guarded_stream = _SlotGuardedStream(sse_generator(), slot_cm)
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
        try:
            async with httpx.AsyncClient(timeout=config.QWEN_TIMEOUT) as client:
                response = await client.post(config.QWEN_API_URL, json=payload)
                response.raise_for_status()
                data = response.json()
                response_text = data.get("response", "")
        except httpx.TimeoutException as exc:
            raise HTTPException(
                status_code=504,
                detail=f"Timeout waiting for AI inference service ({config.QWEN_TIMEOUT}s): {str(exc)}"
            )
        except httpx.HTTPStatusError as exc:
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
    parsed = await enrich_meta_with_images(parsed)
    return parsed


# Need to import these from the other routers to avoid circular dependencies
from server.api.campaigns import get_campaign_details
from server.api.users import get_user_settings
