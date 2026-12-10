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
    "blurry, low quality, deformed face, extra limbs, watermark, text, logo, modern clothing, anime, "
    "white background, plain white background, isolated on white, sticker, cutout"
)

PORTRAIT_STYLE_HELPER = (
    "dark fantasy RPG character portrait, centered upper body, expressive detailed face, "
    "oil painting and painterly concept art, dramatic chiaroscuro lighting, rich textures, sharp focus"
)


def to_public_image_url(file_path: str | Path) -> str:
    """Converts a local image path inside IMAGES_DIR/IMAGE_CACHE_DIR into a public /data/images/... URL."""
    p = Path(file_path)
    try:
        rel = p.resolve().relative_to(config.IMAGES_DIR.resolve())
        return f"/data/images/{rel.as_posix()}"
    except Exception:
        return f"/data/images/{p.name}"


def resolve_local_image_path(image_url: Optional[str]) -> Optional[Path]:
    """Resolves a /data/images/... URL to an existing local file inside IMAGES_DIR."""
    if not image_url or not isinstance(image_url, str):
        return None
    raw = image_url.strip()
    if not raw.startswith("/data/images/"):
        return None
    rel = raw[len("/data/images/"):].lstrip("/")
    if not rel:
        return None
    base = config.IMAGES_DIR.resolve()
    candidate = (base / rel).resolve()
    try:
        candidate.relative_to(base)
    except ValueError:
        return None
    if candidate.exists() and candidate.is_file():
        return candidate
    return None


async def resolve_local_image_path_async(image_url: Optional[str]) -> Optional[Path]:
    """Non-blocking wrapper around resolve_local_image_path for async endpoints."""
    return await asyncio.to_thread(resolve_local_image_path, image_url)


def _build_reference_scene_prompt(
    scene_desc: str,
    style_prefix: str = "",
    hero_appearance: Optional[str] = None,
) -> str:
    appearance_clean = (hero_appearance or "").strip()
    appearance_hint = f", keeping these details: {appearance_clean[:220]}" if appearance_clean else ""
    parts = [
        f"Place the exact same character from the reference image (preserving their exact face, hair, body, clothing and items{appearance_hint}) in this scene: {scene_desc}",
        "three-quarter or medium shot facing toward camera",
    ]
    if style_prefix:
        parts.append(style_prefix)
    parts.append("rich details, sharp focus")
    return ", ".join(parts)


def build_portrait_prompt(req: GeneratePortraitRequest) -> str:
    """
    Builds the portrait prompt with user-specified appearance taking top priority.
    Built-in style/race/class helpers support the user's request instead of overriding it.
    """
    appearance = (req.appearance or "").strip()
    description = (req.description or "").strip()

    if appearance:
        # User explicitly described how the character looks (e.g., goblin, elf, knight, etc.):
        # keep their prompt first and avoid injecting conflicting default race/armor keywords.
        return f"{appearance[:500]}, {PORTRAIT_STYLE_HELPER}"

    race_desc = RACE_PROMPTS.get(req.race, req.race)
    class_desc = CLASS_PROMPTS.get(req.classId, req.classId)

    if description:
        return f"{description[:300]}, {race_desc}, {class_desc}, {PORTRAIT_STYLE_HELPER}"

    parts = [f"{race_desc}, {class_desc}"]
    if req.name and req.name.strip():
        parts.append(f"named {req.name.strip()}")
    parts.append(PORTRAIT_STYLE_HELPER)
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
    reference_image_path: Optional[Path] = None,
) -> tuple[str, bool]:
    """
    Checks disk cache first; on miss, acquires GPU image slot and calls ComfyUI.
    Returns (public_url, cached_hit).
    """
    neg = negative_prompt if negative_prompt is not None else DEFAULT_NEGATIVE_PROMPT
    effective_seed = seed if seed is not None else 0

    ref_hash: Optional[str] = None
    ref_hash_prefix = ""
    if reference_image_path:
        def _read_ref_hash() -> Optional[str]:
            if reference_image_path.exists() and reference_image_path.is_file():
                return comfy_image._file_sha256(reference_image_path)
            return None

        ref_hash = await asyncio.to_thread(_read_ref_hash)
        if ref_hash:
            ref_hash_prefix = f"[ref:{ref_hash[:16]}] "
    cache_prompt = f"{ref_hash_prefix}{prompt}" if ref_hash_prefix else prompt

    cached = await asyncio.to_thread(
        image_cache.get_cached_image,
        prompt=cache_prompt,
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
            prompt=cache_prompt,
            negative_prompt=neg,
            seed=effective_seed,
            width=width,
            height=height,
            steps=steps,
            cfg=cfg,
        )
        if cached_after_wait:
            return to_public_image_url(cached_after_wait), True

        gen_kwargs = {
            "prompt": prompt,
            "negative_prompt": neg,
            "width": width,
            "height": height,
            "steps": steps,
            "cfg": cfg,
            "seed": effective_seed,
            "output_dir": config.IMAGES_DIR,
            "filename_prefix": filename_prefix,
            "timeout": config.COMFYUI_TIMEOUT,
            "check_cache": False,
        }
        if ref_hash and await asyncio.to_thread(reference_image_path.is_file):
            gen_kwargs["reference_image_path"] = reference_image_path
            gen_kwargs["reference_image_hash"] = ref_hash

        paths = await asyncio.to_thread(comfy_image.generate_image, **gen_kwargs)
        if not paths:
            raise HTTPException(status_code=502, detail="Image generator returned no files.")
        return to_public_image_url(paths[0]), False


async def try_generate_scene_asset(
    prompt: str,
    kind: str = "location",
    hero_avatar_url: Optional[str] = None,
    hero_appearance: Optional[str] = None,
    hero_in_scene: bool = False,
) -> Optional[str]:
    """
    Best-effort helper for AI Master turns: returns a public image URL on success/cache hit,
    or None if ComfyUI is offline/timed out so the narrative turn still succeeds.
    When `hero_in_scene` is True and `hero_avatar_url` resolves to a local portrait,
    uses Qwen 2.1 reference conditioning so the player's hero keeps their exact appearance.
    """
    clean = (prompt or "").strip()
    if not clean:
        return None

    style_prefix = {
        "location": "Dark fantasy RPG environment illustration, atmospheric moody lighting",
        "enemy": "Dark fantasy RPG monster or NPC character portrait, dramatic lighting",
        "prop": "Dark fantasy RPG artifact or dungeon object illustration, dark moody dungeon background, dramatic candlelight, detailed painterly art",
        "item": "Dark fantasy RPG weapon or relic icon illustration, dark background",
        "ability": "Dark fantasy RPG magic spell or combat skill illustration, glowing embers",
    }.get(kind, "Dark fantasy RPG scene illustration")

    ref_path = await resolve_local_image_path_async(hero_avatar_url) if (hero_in_scene and kind == "location") else None
    neg_prompt: Optional[str] = None

    if ref_path:
        full_prompt = _build_reference_scene_prompt(clean, style_prefix=style_prefix, hero_appearance=hero_appearance)
        neg_prompt = f"{DEFAULT_NEGATIVE_PROMPT}, different person, wrong face, different character, turning away"
        width, height = 512, 512
    elif hero_in_scene and kind == "location" and hero_appearance and hero_appearance.strip():
        full_prompt = f"Featuring the hero ({hero_appearance.strip()[:220]}) in this scene: {clean}, {style_prefix}, rich details, sharp focus"
        width, height = 768, 432
    else:
        full_prompt = f"{clean}, {style_prefix}, rich details, sharp focus"
        width, height = (768, 432) if kind == "location" else (512, 512)

    try:
        url, _ = await generate_cached_image_asset(
            prompt=full_prompt,
            negative_prompt=neg_prompt,
            width=width,
            height=height,
            steps=8,
            seed=0,
            filename_prefix=f"dm_{kind}",
            queue_timeout=15.0,
            reference_image_path=ref_path,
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

    ref_path = (
        await resolve_local_image_path_async(request.hero_avatar_url)
        if (request.kind == "location" and request.hero_in_scene is not False)
        else None
    )
    final_prompt = clean_prompt
    final_neg = request.negative_prompt
    width, height = request.width, request.height

    if ref_path and request.hero_in_scene:
        final_prompt = _build_reference_scene_prompt(
            clean_prompt,
            style_prefix="Dark fantasy RPG environment illustration, atmospheric moody lighting",
            hero_appearance=request.hero_appearance,
        )
        base_neg = request.negative_prompt if request.negative_prompt is not None else DEFAULT_NEGATIVE_PROMPT
        final_neg = f"{base_neg}, different person, wrong face, different character, turning away"
        width, height = max(width, 512), max(height, 512)
    elif request.hero_in_scene and request.hero_appearance and request.hero_appearance.strip():
        final_prompt = f"Featuring the hero ({request.hero_appearance.strip()[:220]}) in this scene: {clean_prompt}"

    try:
        url, is_cached = await generate_cached_image_asset(
            prompt=final_prompt,
            negative_prompt=final_neg,
            width=width,
            height=height,
            steps=8,
            seed=request.seed if request.seed is not None else 0,
            filename_prefix=f"scene_{request.kind}",
            reference_image_path=ref_path if request.hero_in_scene else None,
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
