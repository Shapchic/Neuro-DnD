import asyncio
import urllib.error
from pathlib import Path
from typing import Optional
from fastapi import APIRouter, Depends, HTTPException

import image as comfy_image
from server.core import config
from server.core.limiter import gpu_limiter
from server.core.models import (
    GeneratePortraitRequest,
    GenerateSceneImageRequest,
    GeneratedImageResponse,
)
from server.api.auth import get_current_user_code
from server.utils import image_cache
from server.utils.logger import get_logger

logger = get_logger("api.images")

router = APIRouter(prefix="/images", tags=["Images"])

RACE_PROMPTS = {
    "human": "human adventurer from Astora, weathered medieval noble",
    "elf": "high fantasy elf from Carim, sharp features, ancient elegance",
    "dwarf": "sturdy dwarf warrior of Catarina, thick beard, heavy iron armor",
    "hollow": "undead hollow wanderer, gaunt pale skin, cursed dark fantasy",
    "tiefling": "tiefling of Izalith, subtle horns, ember-lit eyes, arcane aura",
    "halforc": "half-orc vanguard of Berenike, battle-scarred, towering strength",
}

CLASS_PROMPTS = {
    "warrior": "steel longsword and heater shield, battle-worn brigandine",
    "knight": "fluted plate armor, heraldic tabard, solemn knight",
    "wanderer": "hooded cloak, curved scimitar, agile traveler",
    "thief": "dark leather hood, dagger, shadow cloak",
    "bandit": "heavy battleaxe, iron pauldrons, fierce raider",
    "hunter": "composite bow, leather jerkin, wilderness tracker",
    "sorcerer": "arcane scholar robes, glowing soul catalyst staff",
    "pyromancer": "tattered swamp robes, flickering fire flame in palm",
    "cleric": "white-gold priestly vestments, mace and sacred chime",
    "deprived": "ragged tunic, wooden club, grim survivor",
}

DEFAULT_NEGATIVE_PROMPT = (
    "blurry, low quality, deformed face, extra limbs, watermark, text, logo, modern clothing, anime"
)


def to_public_image_url(file_path: str | Path) -> str:
    """Converts a local image path inside IMAGES_DIR/IMAGE_CACHE_DIR into a public /data/images/... URL."""
    p = Path(file_path)
    try:
        rel = p.resolve().relative_to(config.IMAGES_DIR.resolve())
        return f"/data/images/{rel.as_posix()}"
    except Exception:
        return f"/data/images/{p.name}"


def build_portrait_prompt(req: GeneratePortraitRequest) -> str:
    race_desc = RACE_PROMPTS.get(req.race, req.race)
    class_desc = CLASS_PROMPTS.get(req.classId, req.classId)
    parts = [
        "Dark fantasy RPG character portrait, oil painting and painterly concept art, dramatic chiaroscuro lighting",
        f"{race_desc}, {class_desc}",
    ]
    if req.name and req.name.strip():
        parts.append(f"named {req.name.strip()}")
    if req.description and req.description.strip():
        parts.append(req.description.strip()[:220])
    return ", ".join(parts)


async def generate_cached_image_asset(
    prompt: str,
    negative_prompt: Optional[str] = None,
    width: int = 512,
    height: int = 512,
    steps: int = 8,
    cfg: float = 1.0,
    seed: Optional[int] = None,
    filename_prefix: str = "scene",
    queue_timeout: Optional[float] = None,
) -> tuple[str, bool]:
    """
    Checks disk cache first; on miss, acquires GPU image slot and calls ComfyUI.
    Returns (public_url, cached_hit).
    """
    neg = negative_prompt if negative_prompt is not None else DEFAULT_NEGATIVE_PROMPT
    effective_seed = seed if seed is not None else 0

    cached = await asyncio.to_thread(
        image_cache.get_cached_image,
        prompt=prompt,
        negative_prompt=neg,
        seed=effective_seed,
        width=width,
        height=height,
        steps=steps,
        cfg=cfg,
    )
    if cached:
        return to_public_image_url(cached), True

    async with gpu_limiter.acquire_image_slot(timeout=queue_timeout):
        # Re-check cache after waiting in queue in case identical prompt finished first
        cached_after_wait = await asyncio.to_thread(
            image_cache.get_cached_image,
            prompt=prompt,
            negative_prompt=neg,
            seed=effective_seed,
            width=width,
            height=height,
            steps=steps,
            cfg=cfg,
        )
        if cached_after_wait:
            return to_public_image_url(cached_after_wait), True

        paths = await asyncio.to_thread(
            comfy_image.generate_image,
            prompt=prompt,
            negative_prompt=neg,
            width=width,
            height=height,
            steps=steps,
            cfg=cfg,
            seed=effective_seed,
            output_dir=config.IMAGES_DIR,
            filename_prefix=filename_prefix,
        )
        if not paths:
            raise HTTPException(status_code=502, detail="Image generator returned no files.")
        return to_public_image_url(paths[0]), False


async def try_generate_scene_asset(
    prompt: str,
    kind: str = "location",
) -> Optional[str]:
    """
    Best-effort helper for AI Master turns: returns a public image URL on success/cache hit,
    or None if ComfyUI is offline/timed out so the narrative turn still succeeds.
    """
    clean = (prompt or "").strip()
    if not clean:
        return None

    style_prefix = {
        "location": "Dark fantasy RPG environment illustration, atmospheric moody lighting",
        "enemy": "Dark fantasy RPG monster or NPC character portrait, dramatic lighting",
        "prop": "Dark fantasy RPG artifact or dungeon object illustration, detailed painterly art",
        "item": "Dark fantasy RPG weapon or relic icon illustration, dark background",
        "ability": "Dark fantasy RPG magic spell or combat skill illustration, glowing embers",
    }.get(kind, "Dark fantasy RPG scene illustration")

    full_prompt = f"{style_prefix}, {clean}"
    width, height = (768, 432) if kind == "location" else (512, 512)
    try:
        url, _ = await generate_cached_image_asset(
            prompt=full_prompt,
            width=width,
            height=height,
            steps=8,
            seed=0,
            filename_prefix=f"dm_{kind}",
            queue_timeout=15.0,
        )
        return url
    except Exception as exc:
        logger.warning("Best-effort scene image generation skipped (%s): %s", kind, exc)
        return None


@router.post("/generate-portrait", response_model=GeneratedImageResponse)
async def generate_hero_portrait(
    request: GeneratePortraitRequest,
    user_code: str = Depends(get_current_user_code),
):
    """Generates (or serves from cache) a dark-fantasy hero portrait via ComfyUI."""
    prompt = build_portrait_prompt(request)
    try:
        url, is_cached = await generate_cached_image_asset(
            prompt=prompt,
            width=request.width,
            height=request.height,
            steps=8,
            seed=request.seed if request.seed is not None else 0,
            filename_prefix="portrait",
        )
        return GeneratedImageResponse(
            url=url,
            cached=is_cached,
            prompt=prompt,
            kind="portrait",
            title=request.name or "Hero Portrait",
        )
    except HTTPException:
        raise
    except (TimeoutError, asyncio.TimeoutError) as exc:
        logger.warning("Portrait generation timed out: %s", exc)
        raise HTTPException(status_code=504, detail=f"Image generation timed out: {exc}")
    except (urllib.error.URLError, urllib.error.HTTPError, ConnectionError, OSError) as exc:
        logger.warning("Portrait generation service unavailable: %s", exc)
        raise HTTPException(status_code=503, detail=f"Image generation service is unavailable: {exc}")
    except Exception as exc:
        logger.exception("Failed to generate portrait: %s", exc)
        raise HTTPException(status_code=503, detail=f"Failed to generate portrait: {exc}")


@router.post("/generate-scene", response_model=GeneratedImageResponse)
async def generate_scene_image(
    request: GenerateSceneImageRequest,
    user_code: str = Depends(get_current_user_code),
):
    """Generates (or serves from cache) a location, enemy, prop, or item illustration."""
    clean_prompt = (request.prompt or "").strip()
    if not clean_prompt:
        raise HTTPException(status_code=400, detail="Prompt cannot be empty.")

    try:
        url, is_cached = await generate_cached_image_asset(
            prompt=clean_prompt,
            negative_prompt=request.negative_prompt,
            width=request.width,
            height=request.height,
            steps=8,
            seed=request.seed if request.seed is not None else 0,
            filename_prefix=f"scene_{request.kind}",
        )
        return GeneratedImageResponse(
            url=url,
            cached=is_cached,
            prompt=clean_prompt,
            kind=request.kind,
            title=request.title or None,
            subtitle=request.subtitle or None,
        )
    except HTTPException:
        raise
    except (TimeoutError, asyncio.TimeoutError) as exc:
        logger.warning("Scene image generation timed out: %s", exc)
        raise HTTPException(status_code=504, detail=f"Image generation timed out: {exc}")
    except (urllib.error.URLError, urllib.error.HTTPError, ConnectionError, OSError) as exc:
        logger.warning("Scene image generation service unavailable: %s", exc)
        raise HTTPException(status_code=503, detail=f"Image generation service is unavailable: {exc}")
    except Exception as exc:
        logger.exception("Failed to generate scene image: %s", exc)
        raise HTTPException(status_code=503, detail=f"Failed to generate scene image: {exc}")
