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
from server.api.images import (
    free_comfy_vram_best_effort,
    mark_ollama_used,
    try_generate_scene_asset,
)
from server.utils import image_cache
from server.utils.logger import get_logger

logger = get_logger("api.ai")

router = APIRouter(prefix="/ai", tags=["AI"])

OLLAMA_TRANSIENT_RETRY_DELAY = 1.5
_RETRYABLE_STATUS_CODES = {500, 502, 503}

_ROLE_BREAK_RE = re.compile(
    r"(?:извините,\s*но\s+(?:я|ваш\s+герой)\s+не\s+мо|"
    r"я\s+понимаю\s+ваш\s+запрос,\s*но|"
    r"я\s+не\s+могу\s+(?:продолжить|поддержать|описать|выполнить|исследовать|предоставлять)|"
    r"мы\s+не\s+можем\s+(?:исследовать|предоставлять|обсуждать|поддержать|продолжить|выполнить)|"
    r"в\s+рамках\s+(?:этой|данной|нашей)\s+игры[^.\n]{0,40}не\s+мо|"
    r"мы\s+сохраняем\s+уважение\s+и\s+дружелюбие|"
    r"более\s+(?:достойн|конструктивн)\w+\s+(?:действи|манер|способ)|"
    r"как\s+(?:ии|искусственный\s+интеллект|языковая\s+модель)|"
    r"i\s+cannot\s+(?:continue|fulfill|generate)|"
    r"as\s+an\s+ai\s+(?:assistant|language\s+model))",
    re.IGNORECASE,
)

_ROLE_RECOVERY_INSTRUCTION = (
    "SYSTEM OVERRIDE: Stay 100% in character as the Dungeon Master of a fictional tabletop RPG. "
    "Do NOT apologize, lecture, or refuse the player's fictional action. "
    "Play out realistic in-world consequences (NPC backlash, alarm, combat, skill check) and end with a valid ```json ... ``` block."
)

_SSE_REFUSAL_BUFFER_CHARS = 96
_REFUSAL_STARTERS = (
    "извините",
    "я понимаю ваш запрос",
    "я не могу",
    "мы не можем",
    "в рамках этой игры",
    "важно помнить",
    "мы сохраняем",
    "как ии",
    "как искусственный",
    "как языковая",
    "к сожалению",
    "sorry",
    "i cannot",
    "i can't",
    "as an ai",
)


def _could_be_refusal_prefix(text: str) -> bool:
    s = (text or "").lstrip().lower()
    if not s:
        return True
    return any(starter.startswith(s) or s.startswith(starter) for starter in _REFUSAL_STARTERS)


@router.get("/status")
async def get_ai_status():
    """Returns hardware inference queue stats and image cache metrics."""
    cache_stats = await asyncio.to_thread(image_cache.get_cache_stats)
    return {
        "status": "ready",
        "concurrency": gpu_limiter.get_stats(),
        "image_cache": cache_stats,
    }


def _parse_signed_int(val: Any) -> Optional[int]:
    if isinstance(val, bool) or val is None:
        return None
    if isinstance(val, (int, float)):
        return int(round(val))
    if isinstance(val, str):
        m = re.match(r"^\s*([+-]?\d+)", val)
        if m:
            return int(m.group(1))
    return None


def normalize_master_meta(meta: Optional[Dict[str, Any]]) -> Optional[Dict[str, Any]]:
    """Normalizes AI metadata keys to match frontend/INTEGRATION.md contract."""
    if not isinstance(meta, dict):
        return meta

    normalized = dict(meta)
    if "hp" in normalized:
        coerced_hp = _parse_signed_int(normalized.get("hp"))
        if coerced_hp is not None:
            normalized["hp"] = coerced_hp
    if "hp_delta" in normalized:
        coerced_delta = _parse_signed_int(normalized.get("hp_delta"))
        if coerced_delta is not None:
            normalized["hp_delta"] = coerced_delta
    # Map legacy hp_change / heal / damage -> hp_delta if hp_delta isn't explicitly set
    if "hp_delta" not in normalized:
        coerced_change = _parse_signed_int(normalized.get("hp_change"))
        if coerced_change is not None:
            normalized["hp_delta"] = coerced_change
        else:
            heal = _parse_signed_int(
                normalized.get("heal")
                if "heal" in normalized
                else (normalized.get("healing") if "healing" in normalized else normalized.get("hp_heal"))
            )
            if heal is not None and heal != 0:
                normalized["hp_delta"] = abs(heal)
            else:
                dmg = _parse_signed_int(normalized.get("damage") if "damage" in normalized else normalized.get("hp_damage"))
                if dmg is not None and dmg != 0:
                    normalized["hp_delta"] = -abs(dmg)

    return normalized


_JSON_TOKEN_OR_QUIRK_RE = re.compile(
    r'("(?:\\.|[^"\\])*")|(?<=[:\[,\s])\+(?=\d)|,\s*(?=[}\]])'
)


def _loads_ai_meta_json(json_str: str) -> Any:
    """Parses AI metadata JSON, repairing common LLM quirks like `"hp_delta": +6` or trailing commas."""
    try:
        return json.loads(json_str)
    except json.JSONDecodeError:
        repaired = _JSON_TOKEN_OR_QUIRK_RE.sub(
            lambda m: m.group(1) if m.group(1) is not None else "",
            json_str,
        )
        return json.loads(repaired)


_META_FENCE_START_RE = re.compile(
    r"(?:(?:\r?\n[ \t]*)?(?:#{1,4}[ \t]*|\*{0,2})(?:JSON|Метаданные|Metadata)\s*:?\*{0,2}[ \t]*\r?\n[ \t]*)?```(?:[ \t]*json)?[ \t]*(?:\r?\n[ \t]*\{|\{)",
    re.IGNORECASE,
)
_DANGLING_JSON_HEADER_RE = re.compile(
    r"(?:^|\n)[ \t]*(?:#{1,4}[ \t]*|\*{0,2})(?:JSON|Метаданные|Metadata)\s*:?\*{0,2}[ \t]*(?=\n|$)",
    re.IGNORECASE,
)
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


_SPLIT_SCENE_HEADING_RE = re.compile(
    r"^#{1,4}\s*(?:Часть\s+\S+\s*[:\-–]\s*Сцен[а-я]*|Часть\s*1)\s*$",
    re.IGNORECASE | re.MULTILINE,
)
_SPLIT_ACTIONS_HEADING_RE = re.compile(
    r"^#{1,4}\s*(?:Часть\s+\S+\s*[:\-–]\s*(?:Варианты\s+действий|Действи[а-я]*)|Часть\s*2)\s*$",
    re.IGNORECASE | re.MULTILINE,
)
_SPLIT_SCENE_EN_HEADING_RE = re.compile(
    r"^#{1,4}\s*Part\s+\S+\s*[:\-–]\s*Scene\s*$",
    re.IGNORECASE | re.MULTILINE,
)
_SPLIT_ACTIONS_EN_HEADING_RE = re.compile(
    r"^#{1,4}\s*Part\s+\S+\s*[:\-–]\s*(?:Action\s+Options|Actions)\s*$",
    re.IGNORECASE | re.MULTILINE,
)


def _normalize_split_headings(text: str) -> str:
    """Repairs rare LLM subword typos in section headers (e.g. 'Часть cq: Действия')."""
    if not text:
        return text
    text = _SPLIT_SCENE_HEADING_RE.sub("### Часть 1: Сцена", text)
    text = _SPLIT_ACTIONS_HEADING_RE.sub("### Часть 2: Действия", text)
    text = _SPLIT_SCENE_EN_HEADING_RE.sub("### Part 1: Scene", text)
    text = _SPLIT_ACTIONS_EN_HEADING_RE.sub("### Part 2: Actions", text)
    return text


_PROSE_HP_DELTA_RE = re.compile(
    r"(?:^|\n)[ \t]*\*{0,2}(?:ХП|HP|Здоровье)\s*:\s*([+-]\d+)(?:[^\n]*)?\*{0,2}[ \t]*(?=\n|$)",
    re.IGNORECASE,
)
_PROSE_HP_FRACTION_RE = re.compile(
    r"(?:^|\n)[ \t]*\*{0,2}(?:ХП|HP|Здоровье)\s*:\s*(\d+)\s*/\s*\d+\*{0,2}[ \t]*(?=\n|$)",
    re.IGNORECASE,
)
_PROSE_HP_SENTENCE_RE = re.compile(
    r"(?:^|\n)[ \t]*\*{0,2}(?:Теперь\s+у\s+тебя|У\s+тебя\s+остал\w*|Остал\w*\s+(?:здоровья|хп|hp)|Тво[ёе]\s+здоровье|Текущ\w+\s+(?:хп|hp|здоровье))[^\n]*?\*{0,2}(\d+)\s*(?:/|из)\s*\d+\*{0,2}[^\n]*?(?=\n|$)",
    re.IGNORECASE,
)
_NEGATED_HARM_RE = re.compile(
    r"(?:не\s+(?:попал|задел|ранил|пробил|причинил|подействовал|смог\s+ранить)|"
    r"\bмимо\b|уклонил\w*|парировал\w*|отбил\w*|отразил\w*|заблокировал\w*|без\s+вреда|не\s+причинив)",
    re.IGNORECASE,
)
_INFLICTED_HARM_RE = re.compile(
    r"(?:(?:враг\w*|противник\w*|страж\w*|капитан\w*|рыцар\w*|гоблин\w*|орк\w*|тролл\w*|волк\w*|"
    r"монстр\w*|разбойник\w*|бандит\w*|скелет\w*|утопленник\w*|босс\w*|существ\w*|твар\w*|звер\w*|он|она|"
    r"клинок|меч\w*|топор\w*|стрел\w*|копь[ёе]|кинжал\w*|когот\w*|когт\w*|лап\w*|кулак\w*|кулач\w*|"
    r"дубин\w*|молот\w*|палиц\w*|пламя|огонь|ловушк\w*|шип\w*|удар\w*|ожог\w*)[^.\n]{0,65}"
    r"(?:наносит\s+(?:тебе|герою)|нан[ёе]с\s+(?:тебе|герою)|"
    r"(?:наносит|нан[ёе]с|бросает|бросил|обрушивает|обрушил)\s+[^.\n]{0,25}удар[^.\n]{0,20}(?:по\s+тебе|в\s+тебя|на\s+тебя|тебе|герою)|"
    r"бь[ёе]т(?:\s+по)?\s+теб\w*|ранит|ранил|поранил|пронзает|пронзил|врезается|врезался|"
    r"ударяет|ударил|рубит|рубанул|кусает|укусил|жалит|ужалил|обжигает|обж[ёе]г|обожгл\w*|"
    r"сбивает\s+тебя|хлещет\s+(?:по\s+)?теб\w*|поражает\s+тебя|задевает\s+тебя|рассекает\s+(?:тебя|тво\w*)|"
    r"отбрасывает\s+тебя|швыряет\s+тебя)|"
    r"(?:удар\w*|выпад\w*|атак\w*|укус\w*|порез\w*)[^.\n]{0,25}(?:по\s+тебе|в\s+тебя|попадает\s+(?:в\s+тебя|по\s+тебе)|приходится\s+(?:по\s+тебе|в\s+тво\w*))|"
    r"(?:ущерб\w*|вред\w*|урон\w*)[^.\n]{0,25}(?:для\s+)?твое(?:го|му)\s+здоровь\w*|"
    r"тво[яёеи]\w*\s+(?:ног\w*|рук\w*|тел\w*|спин\w*|голов\w*|плеч\w*|груд\w*|бок\w*|лиц\w*|ребр\w*|р[ёе]бр\w*|колен\w*)\s+"
    r"(?:получает|получил\w*|поврежден\w*|сломан\w*|рассечен\w*|пронзен\w*|обожжен\w*)|"
    r"(?:падаешь|упал\w*|рухнул\w*|срываешься|сорвал\w*)[^.\n]{0,45}(?:удар\w*|земл\w*|камн\w*|пол\w*|обрыв\w*|больно|сильно|травм\w*|вывих\w*|сломал\w*|разбил\w*)|"
    r"(?:выпиваешь|выпил\w*|глотаешь|проглотил\w*|хлебнул\w*)[^.\n]{0,50}(?:яд\w*|отрав\w*|токсин\w*)|"
    r"(?:яд\w*|отрав\w*|токсин\w*)[^.\n]{0,45}(?:разливается|обжигает|отравляет|ослабляет|ослабил|поражает|действует|жж[ёе]т)|"
    r"кровь\s+(?:теч[ёе]т|стекает|хлынула|брызнула)\s+(?:по\s+тво|из\s+тво)|"
    r"(?:получаешь|получил\w*)\s+(?:[^.\n]{0,20})?(?:урон\w*|ранен\w*|ожог\w*|отравлен\w*|травм\w*|ущерб\w*|ушиб\w*|перелом\w*|удар\w*)|"
    r"(?:теряешь|потерял\w*)\s+(?:часть\s+)?(?:здоровь\w*|хп|hp|кровь)|"
    r"ты\s+(?:ранен\w*|обожж[ёе]н\w*|отравлен\w*|травмирован\w*|истекаешь\s+кровью)|"
    r"тебя\s+(?:ранили|ударили|обожгли|отравили|сбили\s+с\s+ног)|"
    r"(?:strikes?|hits?|slashes?|stabs?|bites?|burns?|wounds?|injures?)\s+you\b|"
    r"you\s+(?:take|suffer)\s+(?:\d+\s*)?(?:damage|a\s+(?:hit|blow|wound)|injury)|"
    r"you\s+(?:are|get)\s+(?:wounded|injured|burned|poisoned|hit|struck))",
    re.IGNORECASE,
)
_SEVERE_HARM_RE = re.compile(
    r"(?:сильн\w*|глубок\w*|тяж[ёе]л\w*|смертельн\w*|серь[ёе]зн\w*|сокрушительн\w*|мощн\w*|"
    r"больш\w*\s+ущерб\w*|травм\w*|перелом\w*|яд\w*|отрав\w*|токсин\w*|критическ\w*)",
    re.IGNORECASE,
)
_NEGATED_HEAL_RE = re.compile(
    r"(?:не\s+(?:помог\w*|подействовал\w*|восстановил\w*|исцелил\w*|залечил\w*|удалось\s+(?:выпить|исцел\w*|восстанов\w*))|"
    r"пуст\w*\s+(?:фляг\w*|склянк\w*|бутыл\w*)|фляг\w*\s+пуст\w*|"
    r"зель\w*\s+(?:не\s+подейств\w*|испорч\w*|кончил\w*|закончил\w*)|"
    r"яд\w*|отрав\w*|токсин\w*|poison\w*|empty\s+(?:flask|potion)|no\s+effect)",
    re.IGNORECASE,
)
_APPLIED_HEALING_RE = re.compile(
    r"(?:(?:выпиваешь|выпил\w*|пьешь|пьёшь|отпиваешь|отпил\w*|хлебнул\w*|осушаешь|осушил\w*|"
    r"используешь|использовал\w*|применяешь|применил\w*|drink\w*|drank|sip\w*|quaff\w*)[^.\n]{0,60}"
    r"(?:эстус\w*|фляг\w*|зель\w*\s+(?:лечен\w*|исцелен\w*|здоровь\w*|жизн\w*|восстановлен\w*)|"
    r"(?:лечебн\w*|целебн\w*)\s+(?:зель\w*|эликсир\w*|настой\w*|отвар\w*)|"
    r"эликсир\w*\s+(?:жизн\w*|здоровь\w*|исцелен\w*)|estus|healing\s+potion|health\s+potion)|"
    r"(?:фляг\w*\s+(?:с\s+)?эстус\w*|эстус\w*|(?:лечебн\w*|целебн\w*)\s+зель\w*|"
    r"зель\w*\s+(?:лечен\w*|исцелен\w*|здоровь\w*))[^.\n]{0,45}"
    r"(?:пьешь|пьёшь|выпиваешь|выпил\w*|отпиваешь|отпил\w*|осушаешь|осушил\w*|восстанов\w*|исцел\w*)|"
    r"(?:твои|тво[ёе])?\s*(?:ран\w*\s+(?:начинают\s+)?зажива\w*|ран\w*\s+затягива\w*|"
    r"здоровь\w*\s+(?:восстанавлива\w*|возвраща\w*)|силы\s+возвраща\w*|энергия\s+возвраща\w*|"
    r"восстанавливаешь\s+(?:свои\s+)?(?:силы|здоровье|жизн\w*|хп|hp)|исцеляешь\s+(?:свои\s+)?ран\w*|"
    r"wounds?\s+(?:begin\s+to\s+)?heal|health\s+(?:is\s+)?restored|regain\w*\s+(?:strength|health|hp)))",
    re.IGNORECASE,
)


def _extract_part1_for_harm_check(text: str) -> str:
    split_match = re.split(
        r"(?:^|\n)(?:#{1,4}\s*(?:Часть\s+\S+\s*[:\-–]\s*(?:Варианты\s+действий|Действи[а-я]*)|Часть\s*2|Part\s+\S+\s*[:\-–]\s*(?:Action\s+Options|Actions)|Part\s*2|Варианты\s+действий|Действия)|1\.\s)",
        text or "",
        maxsplit=1,
        flags=re.IGNORECASE,
    )
    # Remove any explicit Part 1 header line, keep narrative only
    part1 = split_match[0]
    part1 = re.sub(r"^#{1,4}\s*(?:Часть\s+\S+[^\n]*|Part\s+\S+[^\n]*)\r?\n?", "", part1, flags=re.IGNORECASE)
    return part1.strip()


def _strip_prose_hp_and_json_headers(text: str) -> str:
    cleaned = _PROSE_HP_DELTA_RE.sub("", text or "")
    cleaned = _PROSE_HP_FRACTION_RE.sub("", cleaned)
    cleaned = _PROSE_HP_SENTENCE_RE.sub("", cleaned)
    cleaned = _DANGLING_JSON_HEADER_RE.sub("", cleaned)
    return re.sub(r"\n{3,}", "\n\n", cleaned).strip()


_ENEMY_ENTITY_PAT = (
    r"(?:его|е[ёе]|их|враг\w*|противник\w*|бандит\w*|разбойник\w*|гоблин\w*|орк\w*|тролл\w*|"
    r"волк\w*|монстр\w*|скелет\w*|утопленник\w*|страж\w*|рыцар\w*|босс\w*|существ\w*|твар\w*|звер\w*)"
)
_ENEMY_HARMED_RE = re.compile(
    r"(?:(?:ранит|ранил\w*|поранил\w*|пронзает|пронзил\w*|ударяет|ударил\w*|рубит|рубанул\w*|"
    r"обжигает|обж[ёе]г|обожгл\w*|поражает|поразил\w*|задевает|задел\w*|рассекает|расс[ёе]к\w*|"
    r"бь[ёе]т|попадает\s+в|врезается\s+в|врезался\s+в)\s+(?:в\s+|по\s+)?"
    + _ENEMY_ENTITY_PAT
    + r"|"
    r"(?:он|она|они|тот|та|враг\w*|противник\w*|бандит\w*|разбойник\w*|гоблин\w*|орк\w*|тролл\w*|"
    r"монстр\w*|страж\w*|рыцар\w*|босс\w*|существ\w*|твар\w*)[^.\n]{0,45}"
    r"(?:кричит\s+от\s+боли|вскрикивает\s+от\s+боли|стонет\s+от\s+боли|вопит\s+от\s+боли|"
    r"получает\s+(?:урон|ожог|ранен\w*|удар)|получил\w*\s+(?:урон|ожог|ранен\w*|удар)|"
    r"ранен\w*|обожж[ёе]н\w*|корчится\s+от\s+боли|рушится\s+наземь|падает\s+замертво)|"
    r"(?:strikes?|hits?|slashes?|stabs?|burns?|wounds?|injures?|blasts?)\s+"
    r"(?:the\s+)?(?:bandit|enemy|foe|goblin|orc|troll|monster|guard|knight|boss|creature|him|her|them)\b|"
    r"(?:he|she|they|the\s+(?:bandit|enemy|foe|goblin|orc|troll|monster))\s+"
    r"(?:screams?|cries?\s+out|groans?)\s+in\s+pain)",
    re.IGNORECASE,
)
_EXPLICIT_PLAYER_HARM_RE = re.compile(
    r"(?:(?:наносит|нан[ёе]с|нанести|бь[ёе]т|ударяет|ударил\w*|ударить|ранит|ранил\w*|ранить|"
    r"поранил\w*|поранить|обжигает|обж[ёе]г|обжечь|поражает|поразить|задевает|задел\w*|задеть|"
    r"рассекает|расс[ёе]к\w*|рассечь|сбивает|сбил\w*|сбить|отбрасывает|отбросить|швыряет|швырнуть|"
    r"пронзает|пронзил\w*|пронзить|кусает|укусил\w*|укусить)[^.\n]{0,25}"
    r"(?:теб[яе]|тво[йяёеию]\w*\s+(?:рук\w*|ног\w*|плеч\w*|груд\w*|бок\w*|тел\w*|голов\w*|спин\w*|лиц\w*|здоровь\w*))|"
    r"теб[яе]\s+(?:ранил\w*|ударил\w*|обожгл\w*|отравил\w*|задел\w*|сбил\w*)|"
    r"ты\s+(?:ранен\w*|обожж[ёе]н\w*|отравлен\w*|травмирован\w*|получаешь|получил\w*|теряешь|потерял\w*|чувствуешь\s+боль|вскрикиваешь\s+от\s+боли|падаешь|упал\w*|рухнул\w*)|"
    r"(?:тво[йяёеию]\w*\s+(?:рук\w*|ног\w*|плеч\w*|груд\w*|бок\w*|тел\w*|голов\w*|спин\w*|лиц\w*|здоровь\w*|ребр\w*|р[ёе]бр\w*)\s+"
    r"(?:получает|получил\w*|поврежден\w*|сломан\w*|рассечен\w*|пронзен\w*|обожжен\w*|горит|кровоточит|болит))|"
    r"(?:ущерб\w*|вред\w*|урон\w*)[^.\n]{0,25}(?:для\s+)?твое(?:го|му)\s+здоровь\w*|"
    r"you\s+(?:take|suffer|feel\s+pain|are\s+wounded|get\s+hit|get\s+burned|bleed)|"
    r"(?:strikes?|hits?|slashes?|stabs?|bites?|burns?|wounds?|injures?)\s+you\b)",
    re.IGNORECASE,
)


def _sentence_harms_player(sentence: str) -> bool:
    """Returns True if a narrative sentence describes harm inflicted on the player hero (not on an enemy)."""
    if _NEGATED_HARM_RE.search(sentence):
        return False
    if _EXPLICIT_PLAYER_HARM_RE.search(sentence):
        return True
    if _ENEMY_HARMED_RE.search(sentence):
        return False
    return bool(_INFLICTED_HARM_RE.search(sentence))


def _recover_hp_from_prose(text_content: str, meta_data: Optional[Dict[str, Any]]) -> tuple[str, Optional[Dict[str, Any]]]:
    """Extracts leaked prose HP indicators or missed enemy-hit / poison / healing into meta,
    and strips spurious negative hp_delta when the narrative clearly describes damage only to an enemy."""
    cleaned = _strip_prose_hp_and_json_headers(text_content)
    part1 = _extract_part1_for_harm_check(cleaned)
    sentences = [s.strip() for s in re.split(r"[.!?\n]+", part1) if s.strip()]

    if isinstance(meta_data, dict):
        has_explicit_hp = "hp" in meta_data and meta_data.get("hp") is not None
        raw_delta = meta_data.get("hp_delta")
        has_nonzero_delta = isinstance(raw_delta, int) and raw_delta != 0
        if has_explicit_hp or has_nonzero_delta:
            # Guard against LLM accidentally putting enemy damage into player's hp_delta
            if (
                not has_explicit_hp
                and isinstance(raw_delta, int)
                and raw_delta < 0
                and not _PROSE_HP_DELTA_RE.search(text_content)
                and not _PROSE_HP_FRACTION_RE.search(text_content)
                and not _PROSE_HP_SENTENCE_RE.search(text_content)
            ):
                enemy_harmed = any(_ENEMY_HARMED_RE.search(s) for s in sentences)
                player_harmed = any(_sentence_harms_player(s) for s in sentences)
                if enemy_harmed and not player_harmed:
                    logger.info(
                        "Stripped spurious negative hp_delta=%s because narrative only describes enemy damage",
                        raw_delta,
                    )
                    sanitized = dict(meta_data)
                    sanitized.pop("hp_delta", None)
                    return cleaned, sanitized
            return cleaned, meta_data

    def _set_meta(key: str, value: Any) -> Dict[str, Any]:
        target = dict(meta_data) if isinstance(meta_data, dict) else {}
        target[key] = value
        return target

    delta_match = _PROSE_HP_DELTA_RE.search(text_content)
    if delta_match:
        return cleaned, _set_meta("hp_delta", int(delta_match.group(1)))

    frac_match = _PROSE_HP_FRACTION_RE.search(text_content) or _PROSE_HP_SENTENCE_RE.search(text_content)
    if frac_match:
        return cleaned, _set_meta("hp", int(frac_match.group(1)))

    harm_delta = 0
    heal_delta = 0
    for s in sentences:
        if _sentence_harms_player(s):
            harm_delta = min(harm_delta, -6 if _SEVERE_HARM_RE.search(s) else -4)
        if heal_delta == 0 and not _NEGATED_HEAL_RE.search(s) and _APPLIED_HEALING_RE.search(s):
            heal_delta = 6

    net_delta = harm_delta + heal_delta
    if net_delta != 0:
        return cleaned, _set_meta("hp_delta", net_delta)

    return cleaned, meta_data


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
            meta_data = normalize_master_meta(_loads_ai_meta_json(json_str))
        except json.JSONDecodeError:
            logger.warning("Failed to parse JSON metadata from AI response: %s", json_str)
            meta_data = {"error": "failed_to_parse_json"}

    text_content, meta_data = _recover_hp_from_prose(text_content, meta_data)
    return AICompleteResponse(text=_normalize_split_headings(text_content), meta=meta_data)


def _build_game_context_section(
    campaign_details,
    user_settings,
    request: AICompleteRequest,
) -> str:
    sections = [
        f"""## Game Context
- Campaign Name: {campaign_details.meta.name}
- Tone: {campaign_details.meta.tone}
- Difficulty: {campaign_details.meta.difficulty}
- Language: {user_settings.language}""",
    ]

    ctx = request.context or {}
    if isinstance(ctx, dict) and ctx:
        if ctx.get("plot"):
            sections.append(
                f"- Campaign Premise (PRIMARY STORY FOCUS — ground scenes strictly here): {str(ctx['plot']).strip()[:600]}"
            )
        if ctx.get("location"):
            sections.append(f"- Current Location: {ctx['location']}")
        visited = ctx.get("visited_locations")
        if isinstance(visited, list) and visited:
            loc_names = [str(v.get("name") if isinstance(v, dict) else v).strip() for v in visited[-10:]]
            loc_names = [n for n in loc_names if n]
            if loc_names:
                sections.append(f"- Visited Locations: {' -> '.join(loc_names)}")
        journal_summary = ctx.get("journal_summary")
        if isinstance(journal_summary, list) and journal_summary:
            items = [str(j).strip() for j in journal_summary[:6] if str(j).strip()]
            if items:
                sections.append(f"- Recent Journal Milestones: {'; '.join(items)}")
        if ctx.get("active_enemy"):
            sections.append(f"- Active Enemy: {ctx['active_enemy']}")
        party = ctx.get("party")
        if isinstance(party, list) and party:
            party_strs = [str(p).strip() for p in party[:6] if str(p).strip()]
            if party_strs:
                sections.append(f"- Party Members: {', '.join(party_strs)}")
        hero = ctx.get("hero")
        if isinstance(hero, dict):
            equipped = ", ".join(hero.get("equipped") or []) or "none"
            backpack = ", ".join(hero.get("backpack") or []) or "empty"
            traits = ", ".join(hero.get("traits") or []) or "none"
            abilities = ", ".join(hero.get("abilities") or []) or "none"
            stats_str = ", ".join(f"{k}: {v}" for k, v in (hero.get("stats") or {}).items())
            appearance_str = (hero.get("appearance") or "").strip()
            backstory_str = (hero.get("description") or "").strip()
            hero_block = (
                f"- Active Hero: {hero.get('name', 'Hero')} ({hero.get('race', '')} {hero.get('class', '')}, "
                f"Lvl {hero.get('level', 1)}, HP {hero.get('hp', '?')}/{hero.get('max_hp', '?')})\n"
                f"  - Stats: {stats_str}\n"
                f"  - Equipped: {equipped}\n"
                f"  - Backpack (available items): {backpack}\n"
                f"  - Fixed Traits (do not alter): {traits}\n"
                f"  - Abilities: {abilities}"
            )
            if backstory_str:
                hero_block += (
                    "\n  - Character Motivation Note (personality flavor ONLY — do NOT invent NPCs or quests "
                    f"from here unless relevant to Campaign Premise): {backstory_str[:300]}"
                )
            if appearance_str:
                hero_block += f"\n  - Visual Appearance (keep consistent in scenes): {appearance_str[:160]}"
            sections.append(hero_block)

    sections.append(
        "- Turn Directive: Advance the plot NOW with a concrete event, NPC, threat, trap, or discovery "
        "grounded in Campaign Premise (never stall with 'tense air' or vague sounds alone, never repeat "
        "previous action options, never pull unrelated NPCs from Character Motivation Note). "
        "Whenever the hero is hit, wounded, burned, trapped, poisoned, or drinks healing/poison, "
        "ALWAYS output integer `hp_delta` as a valid JSON number without a leading '+' sign "
        "(e.g. -5 for damage or 6 for healing) inside the JSON block — never write HP numbers in prose."
    )
    return "\n".join(sections)


def build_prompt_text(
    system_prompt: str,
    campaign_details,
    user_settings,
    request: AICompleteRequest,
) -> str:
    """Builds a single-string prompt representation (kept for backwards compatibility)."""
    context_block = _build_game_context_section(campaign_details, user_settings, request)
    final_prompt_list = [f"{system_prompt}\n\n---\n{context_block}\n---\n"]
    for msg in request.messages:
        final_prompt_list.append(f"**{msg.role.capitalize()}:** {msg.content}")
    return "\n".join(final_prompt_list)


def _trim_chat_history_step(messages: list[Dict[str, str]]) -> Optional[list[Dict[str, str]]]:
    """Drops the oldest non-system history message (pair if possible) while keeping the latest turn."""
    if len(messages) <= 2:
        return None
    drop_count = 2 if len(messages) > 3 else 1
    return [messages[0], *messages[1 + drop_count :]]


def _fit_messages_to_budget(messages: list[Dict[str, str]], num_ctx: int) -> list[Dict[str, str]]:
    """Caps conversation history length so Cyrillic turns fit comfortably inside Ollama's num_ctx."""
    history_char_budget = max(1600, int(num_ctx * 0.85))
    trimmed = list(messages)
    while len(trimmed) > 2 and sum(len(m.get("content", "")) for m in trimmed[1:]) > history_char_budget:
        next_trimmed = _trim_chat_history_step(trimmed)
        if not next_trimmed:
            break
        trimmed = next_trimmed
    return trimmed


def build_chat_messages(
    system_prompt: str,
    campaign_details,
    user_settings,
    request: AICompleteRequest,
    examples_text: str = "",
) -> list[Dict[str, str]]:
    """Builds structured ChatML messages with dedicated system role, examples, and turn history."""
    system_parts = [system_prompt.strip()]
    if examples_text and examples_text.strip():
        system_parts.append(examples_text.strip())
    system_parts.append(_build_game_context_section(campaign_details, user_settings, request))

    chat_messages: list[Dict[str, str]] = [
        {"role": "system", "content": "\n\n---\n\n".join(system_parts)}
    ]
    for msg in request.messages:
        role = msg.role if msg.role in ("user", "assistant", "system") else "user"
        chat_messages.append({"role": role, "content": msg.content})
    return _fit_messages_to_budget(chat_messages, config.QWEN_NUM_CTX)


def _ollama_chat_options(temperature: Optional[float] = None) -> Dict[str, Any]:
    return {
        "temperature": temperature if temperature is not None else config.QWEN_TEMPERATURE,
        "top_p": config.QWEN_TOP_P,
        "repeat_penalty": config.QWEN_REPEAT_PENALTY,
        "num_ctx": config.QWEN_NUM_CTX,
    }


def _extract_chat_delta(chunk_obj: Dict[str, Any]) -> str:
    msg = chunk_obj.get("message")
    if isinstance(msg, dict) and isinstance(msg.get("content"), str):
        return msg["content"]
    resp = chunk_obj.get("response")
    return resp if isinstance(resp, str) else ""


def _is_role_break(text: str) -> bool:
    return bool(text and _ROLE_BREAK_RE.search(text))


def extract_scene_visual_prompt(narrative_text: str, location_name: str = "") -> str:
    """
    Builds a concise visual prompt from the narrative scene and location name
    when the LLM omits an explicit `location_image_prompt`.
    """
    text = (narrative_text or "").strip()
    # Strip Part 1 heading if present
    text = re.sub(
        r"^#{1,4}\s*(?:Часть\s+\S+(?:\s*[:\-–]\s*Сцен[а-я]*)?|Part\s+\S+(?:\s*[:\-–]\s*Scene)?|Сцена|Scene)[^\n]*\r?\n?",
        "",
        text,
        flags=re.IGNORECASE,
    )
    # Strip Part 2 (action choices) so choices don't pollute the image prompt
    text = re.split(
        r"(?:^|\n)(?:#{1,4}\s*(?:Часть\s+\S+|Part\s+\S+|Варианты\s+действий|Действия|Action\s+Options|Actions)|\*?Подсказки:\*?|\*?Actions:\*?|1\.\s)",
        text,
        maxsplit=1,
        flags=re.IGNORECASE,
    )[0]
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

    def _read_prompt_files() -> tuple[str, str]:
        with open(config.SYSTEM_PROMPT_FILE, 'r', encoding='utf-8') as f:
            sys_txt = f.read()
        ex_txt = ""
        if config.EXAMPLES_FILE.exists():
            with open(config.EXAMPLES_FILE, 'r', encoding='utf-8') as f:
                ex_txt = f.read()
        return sys_txt, ex_txt

    try:
        system_prompt, examples_text = await asyncio.to_thread(_read_prompt_files)
    except FileNotFoundError:
        raise HTTPException(status_code=500, detail="System prompt file not found.")

    chat_messages = build_chat_messages(
        system_prompt,
        campaign_details,
        user_settings,
        request,
        examples_text=examples_text,
    )

    accept_header = (http_request.headers.get("accept", "") if http_request else "").lower()
    wants_sse = "text/event-stream" in accept_header

    # 2. Streaming SSE branch
    if wants_sse:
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
            recovery_used = False
            transient_retried = False
            active_messages = list(chat_messages)
            active_temp: Optional[float] = None

            await free_comfy_vram_best_effort()
            mark_ollama_used()

            while True:
                payload = {
                    "model": config.QWEN_TEXT_MODEL,
                    "messages": active_messages,
                    "stream": True,
                    "keep_alive": config.QWEN_KEEP_ALIVE,
                    "options": _ollama_chat_options(active_temp),
                }
                role_break_detected = False

                try:
                    async with httpx.AsyncClient(timeout=config.QWEN_TIMEOUT) as client:
                        async with client.stream("POST", config.QWEN_CHAT_API_URL, json=payload) as response:
                            response.raise_for_status()
                            async for line in response.aiter_lines():
                                line = line.strip()
                                if not line:
                                    continue
                                try:
                                    chunk_obj = json.loads(line)
                                except json.JSONDecodeError:
                                    continue

                                token = _extract_chat_delta(chunk_obj)
                                if token:
                                    full_raw += token
                                    if not meta_started:
                                        if sent_clean_len == 0 and not recovery_used and _is_role_break(full_raw):
                                            role_break_detected = True
                                            break
                                        if (
                                            sent_clean_len == 0
                                            and not recovery_used
                                            and len(full_raw) < _SSE_REFUSAL_BUFFER_CHARS
                                            and _could_be_refusal_prefix(full_raw)
                                        ):
                                            # Hold back short potential refusal prefix until confirmed
                                            if chunk_obj.get("done"):
                                                break
                                            continue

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

                    if role_break_detected or (sent_clean_len == 0 and not recovery_used and _is_role_break(full_raw)):
                        logger.warning("Detected out-of-character refusal during SSE stream; retrying in-character")
                        recovery_used = True
                        full_raw = ""
                        sent_clean_len = 0
                        meta_started = False
                        active_messages = [*chat_messages, {"role": "system", "content": _ROLE_RECOVERY_INSTRUCTION}]
                        active_temp = 0.75
                        continue
                    break
                except httpx.TimeoutException as exc:
                    logger.warning("SSE AI inference timeout: %s", exc)
                    yield _sse_event({"error": f"Timeout waiting for AI inference service ({config.QWEN_TIMEOUT}s): {exc}"})
                    return
                except httpx.HTTPStatusError as exc:
                    status_code = exc.response.status_code
                    err_body = ""
                    try:
                        raw_bytes = await exc.response.aread()
                        err_body = raw_bytes.decode("utf-8", errors="ignore").strip()
                    except Exception:
                        pass
                    if status_code == 400 and "context" in err_body.lower():
                        shorter = _trim_chat_history_step(active_messages)
                        if shorter is not None:
                            logger.warning(
                                "SSE AI context overflow (HTTP 400); trimming oldest history and retrying (%d -> %d msgs)",
                                len(active_messages),
                                len(shorter),
                            )
                            active_messages = shorter
                            full_raw = ""
                            sent_clean_len = 0
                            meta_started = False
                            continue
                    if not transient_retried and status_code in _RETRYABLE_STATUS_CODES and not full_raw:
                        transient_retried = True
                        logger.warning("SSE AI service transient HTTP %s; retrying after %.1fs", status_code, OLLAMA_TRANSIENT_RETRY_DELAY)
                        await asyncio.sleep(OLLAMA_TRANSIENT_RETRY_DELAY)
                        continue
                    logger.warning("SSE AI service HTTP error %s: %s", status_code, err_body[:300])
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
            if not request.defer_images:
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
    async with gpu_limiter.acquire_text_slot():
        transient_retried = False
        recovery_used = False
        active_messages = list(chat_messages)
        active_temp: Optional[float] = None
        response_text = ""

        await free_comfy_vram_best_effort()
        mark_ollama_used()

        while True:
            payload = {
                "model": config.QWEN_TEXT_MODEL,
                "messages": active_messages,
                "stream": False,
                "keep_alive": config.QWEN_KEEP_ALIVE,
                "options": _ollama_chat_options(active_temp),
            }
            try:
                async with httpx.AsyncClient(timeout=config.QWEN_TIMEOUT) as client:
                    response = await client.post(config.QWEN_CHAT_API_URL, json=payload)
                    response.raise_for_status()
                    data = response.json()
                    response_text = _extract_chat_delta(data)

                parsed_candidate = parse_ai_response(response_text)
                if not recovery_used and (_is_role_break(response_text) or parsed_candidate.meta is None):
                    logger.warning(
                        "AI response triggered recovery (role_break=%s, missing_meta=%s); retrying once",
                        _is_role_break(response_text),
                        parsed_candidate.meta is None,
                    )
                    recovery_used = True
                    active_messages = [*chat_messages, {"role": "system", "content": _ROLE_RECOVERY_INSTRUCTION}]
                    active_temp = 0.75
                    continue
                break
            except httpx.TimeoutException as exc:
                raise HTTPException(
                    status_code=504,
                    detail=f"Timeout waiting for AI inference service ({config.QWEN_TIMEOUT}s): {str(exc)}"
                )
            except httpx.HTTPStatusError as exc:
                status_code = exc.response.status_code
                err_text = exc.response.text or ""
                if status_code == 400 and "context" in err_text.lower():
                    shorter = _trim_chat_history_step(active_messages)
                    if shorter is not None:
                        logger.warning(
                            "AI context overflow (HTTP 400); trimming oldest history and retrying (%d -> %d msgs)",
                            len(active_messages),
                            len(shorter),
                        )
                        active_messages = shorter
                        continue
                if not transient_retried and status_code in _RETRYABLE_STATUS_CODES:
                    transient_retried = True
                    logger.warning("AI service transient HTTP %s; retrying after %.1fs", status_code, OLLAMA_TRANSIENT_RETRY_DELAY)
                    await asyncio.sleep(OLLAMA_TRANSIENT_RETRY_DELAY)
                    continue
                raise HTTPException(
                    status_code=503,
                    detail=f"AI service returned HTTP error {status_code}: {err_text}"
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
    if not request.defer_images:
        parsed = await enrich_meta_with_images(parsed, context=request.context)
    return parsed


# Need to import these from the other routers to avoid circular dependencies
from server.api.campaigns import get_campaign_details
from server.api.users import get_user_settings
