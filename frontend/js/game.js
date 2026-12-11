import { state, saveActiveSession, saveCampaignCheckpoint, buildCheckpointPayload } from './state.js';
import { api } from './api.js';
import { t } from './i18n.js';
import { sound } from './audio.js';
import {
  extractImagesFromMasterResponse,
  normalizeImageSource,
  pushSceneImage,
  setImageLoading,
  updateSceneImageHost,
} from './image_display.js';
import {
  computeMaxHp,
  getRaceName,
  getClassName,
  getClassObj,
  normalizeAbility,
  saveCharacters,
} from './characters.js';

function escapeHtml(str) {
  return String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function nowTime() {
  return new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
}

export function recordVisitedLocation(rawName, time = nowTime()) {
  const name = String(rawName || '').trim();
  if (!name) return;
  if (!Array.isArray(state.visitedLocations)) state.visitedLocations = [];

  const prevActive = state.currentLocationName;
  state.currentLocationName = name;

  const existing = state.visitedLocations.find((loc) => loc.name.toLowerCase() === name.toLowerCase());
  if (existing) {
    if (prevActive && prevActive.toLowerCase() !== name.toLowerCase()) {
      existing.visits = (existing.visits || 1) + 1;
      existing.time = time;
    }
    return;
  }

  state.visitedLocations.push({ name, time, visits: 1 });
  if (state.visitedLocations.length > 20) {
    state.visitedLocations = state.visitedLocations.slice(-20);
  }
}
export function getActiveHero() {
  const list = state.characters || [];
  return list.find((c) => c.id === state.selectedCharacterId) || list[0] || null;
}

function persistHeroInventory() {
  const code = state.user?.user_code || 'guest';
  saveCharacters(code, state.characters || []);
  const activeHero = getActiveHero();
  if (state.user && activeHero?.id) {
    api.updateCharacter(activeHero.id, activeHero).catch(() => {});
  }
}

const MAX_API_WINDOW = 8;

function buildStructuredContext(hero) {
  const firstScene = state.sceneHistory?.[0]?.role === 'assistant' ? state.sceneHistory[0].content : '';
  const partyList = (Array.isArray(state.currentRoom?.players_info) ? state.currentRoom.players_info : [])
    .map((p) => {
      if (!p) return '';
      if (p.hero_name) return `${p.hero_name} (${p.hero_class || p.username || 'Спутник'})`;
      return p.username || '';
    })
    .filter(Boolean);

  const ctx = {
    location: state.currentSceneCaption || null,
    active_enemy: state.activeEnemyVisual?.name || null,
    has_scene_image: Boolean(state.currentSceneImage || (state.sceneImages && state.sceneImages.length > 0)),
    plot: String(state.currentCampaign?.plot || firstScene || '').trim() || null,
    visited_locations: (state.visitedLocations || []).slice(-10).map((v) => v?.name).filter(Boolean),
    journal_summary: (state.journalEntries || []).slice(0, 10).map((j) => j?.title).filter(Boolean),
    party: partyList,
  };
  if (hero) {
    const maxHp = computeMaxHp(hero.classId, hero.stats);
    const curHp = state.heroCurrentHp !== null ? Math.max(0, Math.min(maxHp, state.heroCurrentHp)) : maxHp;
    ctx.hero = {
      name: hero.name,
      race: getRaceName(hero.race),
      class: getClassName(hero.classId),
      level: hero.level || 1,
      hp: curHp,
      max_hp: maxHp,
      stats: hero.stats || {},
      equipped: (hero.inventory || []).filter((i) => i.equipped).map((i) => i.name),
      backpack: (hero.inventory || []).filter((i) => !i.equipped).map((i) => i.name),
      traits: hero.traits || [],
      abilities: (hero.abilities || []).map((a) => (typeof a === 'string' ? a : a?.name)).filter(Boolean),
      description: String(hero.description || '').trim(),
      appearance: String(hero.appearance || hero.description || '').trim(),
      avatar_url:
        hero.avatarUrl && !String(hero.avatarUrl).startsWith('data:')
          ? String(hero.avatarUrl).trim()
          : null,
    };
  }
  return ctx;
}

function buildCompactHeroIntro(hero) {
  if (!hero) return null;
  const maxHp = computeMaxHp(hero.classId, hero.stats);
  const curHp = state.heroCurrentHp !== null ? Math.max(0, Math.min(maxHp, state.heroCurrentHp)) : maxHp;
  const equipped = (hero.inventory || [])
    .filter((i) => i.equipped)
    .map((i) => i.name)
    .slice(0, 4)
    .join(', ');
  return {
    role: 'user',
    content: `[Герой: ${hero.name}, ${getRaceName(hero.race)}, ${getClassName(hero.classId)}, HP ${curHp}/${maxHp}${equipped ? `, снаряжение: ${equipped}` : ''}]`,
  };
}

let sceneIllustrationInFlight = false;

function extractCleanSceneNarrative(text) {
  return String(text || '')
    .replace(/^#{1,4}\s*(?:Часть\s+\S+(?:\s*[:\-–]\s*Сцен[а-я]*)?|Part\s+\S+(?:\s*[:\-–]\s*Scene)?|Сцена|Scene)[^\n]*\r?\n?/i, '')
    .split(/(?:^|\n)(?:#{1,4}\s*(?:Часть\s+\S+|Part\s+\S+|Варианты\s+действий|Действия|Action\s+Options|Actions)|\*?Подсказки:\*?|\*?Actions:\*?|1\.\s)/i)[0]
    .replace(/«[^»]{8,}»|"[^"]{8,}"/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 220);
}

function buildHeroSceneVisualPayload(rawText, activeHero, explicitHeroInScene = null) {
  if (!activeHero) return {};
  const heroAppearance = String(activeHero.appearance || activeHero.description || '').trim();
  const heroAvatarUrl =
    activeHero.avatarUrl && String(activeHero.avatarUrl).startsWith('/data/images/')
      ? String(activeHero.avatarUrl).trim()
      : null;
  if (!heroAvatarUrl && !heroAppearance) return {};

  let heroInScene;
  if (typeof explicitHeroInScene === 'boolean') {
    heroInScene = explicitHeroInScene;
  } else {
    const heroNameLower = String(activeHero.name || '').trim().toLowerCase();
    const lowerScene = String(rawText || '').toLowerCase();
    const escapedHeroName = heroNameLower.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const heroNameRe =
      heroNameLower.length >= 2
        ? new RegExp(`(?:^|[^a-zа-яё0-9_])${escapedHeroName}(?:$|[^a-zа-яё0-9_])`, 'i')
        : null;
    const HERO_IN_SCENE_RE =
      /(?:^|[\s,.!?;:«"'(])(ты|тебя|тебе|тобой|твой|твоя|твоё|твое|твои|герой|героя|герою|персонаж|персонажа|путник|искатель|you|your|yourself|hero|character|adventurer|protagonist)(?:$|[\s,.!?;:»"')])/i;
    heroInScene = Boolean((heroNameRe && heroNameRe.test(lowerScene)) || HERO_IN_SCENE_RE.test(lowerScene));
  }

  if (!heroInScene) return {};
  const out = { hero_in_scene: true };
  if (heroAvatarUrl) out.hero_avatar_url = heroAvatarUrl;
  if (heroAppearance) out.hero_appearance = heroAppearance;
  return out;
}

function persistVisualCheckpointAndRoom(url, title) {
  saveActiveSession();
  const isRoomOwner = !state.currentRoom || state.currentRoom.is_host !== false;
  const cp = saveCampaignCheckpoint();
  if (cp && state.user && state.currentCampaign?.id && isRoomOwner) {
    api.saveServerCheckpoint(state.currentCampaign.id, buildCheckpointPayload(cp)).catch(() => {});
  }
  if (state.user && state.currentRoom?.room_code) {
    api
      .syncRoomState(state.currentRoom.room_code, {
        scene_image: url,
        scene_caption: state.currentSceneCaption || title,
        location_name: state.currentLocationName || title,
        visited_locations: Array.isArray(state.visitedLocations) ? state.visitedLocations.slice(-20) : [],
      })
      .catch(() => {});
  }
}

export async function generateCurrentSceneIllustration({ randomize = false, onDone = null } = {}) {
  if (sceneIllustrationInFlight || state.isRolling || !state.user) return null;
  const lastAssistant = [...(state.sceneHistory || [])].reverse().find((h) => h.role === 'assistant' && h.content);
  const rawScene = extractCleanSceneNarrative(lastAssistant?.content);
  const title = (state.currentSceneCaption || state.currentLocationName || state.currentCampaign?.name || 'Локация').trim();
  const bodyPrompt = [title, rawScene].filter(Boolean).join('. ');
  if (!bodyPrompt) return null;

  const activeHero = getActiveHero();
  const heroVisual = buildHeroSceneVisualPayload(rawScene, activeHero);

  sceneIllustrationInFlight = true;
  setImageLoading(true, 'Рисую локацию...');
  updateSceneImageHost();
  try {
    const promptText = heroVisual.hero_in_scene
      ? bodyPrompt
      : `${bodyPrompt}, dark fantasy RPG environment illustration, atmospheric moody lighting, rich details`;
    const payload = {
      prompt: promptText,
      kind: 'location',
      title,
      width: 768,
      height: 432,
      ...heroVisual,
    };
    if (randomize) {
      payload.seed = Math.floor(Math.random() * 1_000_000_000) + 1;
    }
    const res = await api.generateSceneImage(payload);
    if (res?.url) {
      pushSceneImage({ src: res.url, type: 'location', title: res.title || title });
      state.currentSceneImage = res.url;
      persistVisualCheckpointAndRoom(res.url, title);
      if (typeof onDone === 'function') onDone(res);
      return res;
    }
    return null;
  } catch (err) {
    if (typeof onDone === 'function') onDone(null, err);
    return null;
  } finally {
    sceneIllustrationInFlight = false;
    setImageLoading(false);
    updateSceneImageHost();
  }
}

async function triggerTurnSceneVisuals({ response, prevLocation, hadSceneImage, activeHero }) {
  if (sceneIllustrationInFlight || !state.user || !response) return;
  const meta = response.meta && typeof response.meta === 'object' ? response.meta : {};
  if (meta.location_image) return;

  const explicitLocPrompt = String(meta.location_image_prompt || '').trim();
  const newLocation = String(meta.location || '').trim();
  const prevNorm = String(prevLocation || '').trim().toLowerCase();
  const locationChanged = Boolean(newLocation && newLocation.toLowerCase() !== prevNorm);
  const narrativeSnippet = extractCleanSceneNarrative(response.text);

  let locPromptToUse = '';
  if (explicitLocPrompt) {
    locPromptToUse = explicitLocPrompt;
  } else if (locationChanged || narrativeSnippet.length > 20 || !hadSceneImage || newLocation) {
    locPromptToUse = [newLocation || state.currentSceneCaption || state.currentCampaign?.name || '', narrativeSnippet]
      .filter(Boolean)
      .join('. ');
  }

  const enemyPrompt = String(meta.enemy_image_prompt || '').trim();
  if (!locPromptToUse && !(enemyPrompt && !meta.enemy_image)) return;

  const title = (newLocation || state.currentSceneCaption || state.currentLocationName || 'Локация').trim();
  const heroVisual = buildHeroSceneVisualPayload(
    `${locPromptToUse} ${narrativeSnippet}`,
    activeHero,
    typeof meta.hero_in_scene === 'boolean' ? meta.hero_in_scene : null
  );

  sceneIllustrationInFlight = true;
  setImageLoading(true, locPromptToUse ? 'Рисую локацию...' : 'Рисую сцену...');
  updateSceneImageHost();
  try {
    if (locPromptToUse) {
      const scenePrompt = heroVisual.hero_in_scene
        ? locPromptToUse
        : `${locPromptToUse}, dark fantasy RPG environment illustration, atmospheric moody lighting, rich details`;
      const res = await api.generateSceneImage({
        prompt: scenePrompt,
        kind: 'location',
        title,
        width: 768,
        height: 432,
        seed: 0,
        ...heroVisual,
      });
      if (res?.url) {
        pushSceneImage({ src: res.url, type: 'location', title: res.title || title });
        state.currentSceneImage = res.url;
        persistVisualCheckpointAndRoom(res.url, title);
      }
    }
    if (enemyPrompt && !meta.enemy_image) {
      const enemyTitle = String(meta.enemy_name || 'Противник').trim();
      const enemyRes = await api.generateSceneImage({
        prompt: `${enemyPrompt}, dark fantasy character illustration, dramatic lighting, rich details`,
        kind: 'enemy',
        title: enemyTitle,
        width: 512,
        height: 512,
        seed: 0,
      });
      if (enemyRes?.url) {
        pushSceneImage({ src: enemyRes.url, type: 'enemy', title: enemyRes.title || enemyTitle });
      }
    }
  } catch {
    // Иллюстрация выполняется в фоне best-effort и не должна ломать ход
  } finally {
    sceneIllustrationInFlight = false;
    setImageLoading(false);
    updateSceneImageHost();
  }
}

function applyMasterMeta(meta, activeHero, time) {
  if (!meta || typeof meta !== 'object') return;

  // 1. Здоровье героя (только от Мастера)
  if (activeHero) {
    const maxHp = computeMaxHp(activeHero.classId, activeHero.stats);
    const prevHp = state.heroCurrentHp !== null ? state.heroCurrentHp : maxHp;
    const parseIntLike = (val) => {
      if (typeof val === 'number' && !Number.isNaN(val)) return Math.round(val);
      if (typeof val === 'string') {
        const m = val.match(/^\s*([+-]?\d+)/);
        if (m) return Number(m[1]);
      }
      return NaN;
    };
    const parsedHp = parseIntLike(meta.hp);
    const parsedDelta = parseIntLike(meta.hp_delta);

    if (!Number.isNaN(parsedHp)) {
      const nextHp = Math.max(0, Math.min(maxHp, parsedHp));
      state.heroCurrentHp = nextHp;
      if (nextHp !== prevHp) {
        const diff = nextHp - prevHp;
        state.journalEntries.unshift({
          title: diff < 0 ? `Получен урон (${diff} HP)` : `Восстановлено здоровье (+${diff} HP)`,
          time,
        });
      }
    } else if (!Number.isNaN(parsedDelta)) {
      const nextHp = Math.max(0, Math.min(maxHp, prevHp + parsedDelta));
      state.heroCurrentHp = nextHp;
      if (parsedDelta !== 0) {
        state.journalEntries.unshift({
          title: parsedDelta < 0 ? `Получен урон (${parsedDelta} HP)` : `Восстановлено здоровье (+${parsedDelta} HP)`,
          time,
        });
      }
    }

    if (state.heroCurrentHp === 0 && prevHp > 0) {
      state.justDied = true;
      state.journalEntries.unshift({ title: `${activeHero.name} пал без сознания`, time });
    }
  }

  // 2. Проверка кубом, назначенная Мастером
  if (meta.roll_sides) {
    const sides = Number(meta.roll_sides);
    if (sides >= 2 && sides <= 100) {
      state.pendingCheck = {
        sides,
        reason: meta.roll_reason || 'Проверка Мастера',
        dc: typeof meta.roll_dc === 'number' ? meta.roll_dc : null,
      };
    }
  }

  // 3. Изменение инвентаря и способностей от Мастера (черты всегда фиксированы!)
  if (activeHero) {
    let heroChanged = false;
    const clsObj = getClassObj(activeHero.classId);
    if (!Array.isArray(activeHero.inventory)) activeHero.inventory = [];
    if (!Array.isArray(activeHero.abilities)) activeHero.abilities = [];

    const toAdd = Array.isArray(meta.inventory_add)
      ? meta.inventory_add
      : typeof meta.inventory_add === 'string' && meta.inventory_add.trim()
      ? [meta.inventory_add]
      : meta.inventory_add && typeof meta.inventory_add === 'object'
      ? [meta.inventory_add]
      : [];

    toAdd.forEach((rawItem) => {
      const name = typeof rawItem === 'string' ? rawItem.trim() : rawItem?.name?.trim();
      if (!name) return;
      const itemImg = typeof rawItem === 'object' ? rawItem?.image || meta.item_image || null : meta.item_image || null;
      activeHero.inventory.push({ name, equipped: Boolean(rawItem?.equipped), image: itemImg });
      if (itemImg) {
        activeHero.customAbilityImage = itemImg;
        activeHero.customAbilityLabel = name;
      }
      state.journalEntries.unshift({ title: `Получен предмет: ${name}`, time });
      heroChanged = true;
    });

    const toRemove = Array.isArray(meta.inventory_remove)
      ? meta.inventory_remove
      : typeof meta.inventory_remove === 'string' && meta.inventory_remove.trim()
      ? [meta.inventory_remove]
      : [];

    toRemove.forEach((rawName) => {
      const needle = String(rawName).trim().toLowerCase();
      if (!needle) return;
      const idx = activeHero.inventory.findIndex((i) => String(i.name).trim().toLowerCase() === needle);
      if (idx >= 0) {
        const [removed] = activeHero.inventory.splice(idx, 1);
        state.journalEntries.unshift({ title: `Использован предмет: ${removed.name}`, time });
        heroChanged = true;
      }
    });

    const abToAdd = Array.isArray(meta.abilities_add)
      ? meta.abilities_add
      : typeof meta.abilities_add === 'string' && meta.abilities_add.trim()
      ? [meta.abilities_add]
      : meta.abilities_add && typeof meta.abilities_add === 'object'
      ? [meta.abilities_add]
      : [];

    abToAdd.forEach((rawAb) => {
      const normAb = normalizeAbility(rawAb, meta.ability_image || clsObj.abilityImage);
      if (!normAb) return;
      activeHero.abilities.unshift(normAb);
      if (normAb.image) {
        activeHero.customAbilityImage = normAb.image;
        activeHero.customAbilityLabel = normAb.name;
      }
      state.journalEntries.unshift({ title: `Получена способность: ${normAb.name}`, time });
      heroChanged = true;
    });

    const abToRemove = Array.isArray(meta.abilities_remove)
      ? meta.abilities_remove
      : typeof meta.abilities_remove === 'string' && meta.abilities_remove.trim()
      ? [meta.abilities_remove]
      : [];

    abToRemove.forEach((rawName) => {
      const needle = String(rawName).trim().toLowerCase();
      if (!needle) return;
      const idx = activeHero.abilities.findIndex((a) => String(a?.name || a).trim().toLowerCase() === needle);
      if (idx >= 0) {
        const [removed] = activeHero.abilities.splice(idx, 1);
        state.journalEntries.unshift({ title: `Утрачена способность: ${removed?.name || removed}`, time });
        heroChanged = true;
      }
    });

    if (typeof meta.ability_image === 'string' && meta.ability_image.trim() && abToAdd.length === 0) {
      activeHero.customAbilityImage = meta.ability_image.trim();
      heroChanged = true;
    }

    if (heroChanged) {
      persistHeroInventory();
    }
  }

  // 4. Инициатива (боевой порядок)
  if (Array.isArray(meta.initiative)) {
    state.initiativeOrder = meta.initiative
      .filter((entry) => entry && entry.name)
      .map((entry) => ({
        name: String(entry.name),
        roll: Number(entry.roll ?? 0),
        is_current: Boolean(entry.is_current),
      }));
  } else if (meta.initiative === null) {
    state.initiativeOrder = [];
  }

  // 5. Записи в журнал
  const journalItems = Array.isArray(meta.journal)
    ? meta.journal
    : typeof meta.journal === 'string' && meta.journal.trim()
    ? [meta.journal]
    : [];
  journalItems.forEach((entry) => {
    const title = String(entry).trim();
    if (title) state.journalEntries.unshift({ title, time });
  });

  // 6. Локация и иллюстрация сцены
  if (typeof meta.location === 'string' && meta.location.trim()) {
    state.currentSceneCaption = meta.location.trim();
    recordVisitedLocation(meta.location.trim(), time);
  }
  const nextImg = meta.location_image || meta.enemy_image || meta.image;
  if (typeof nextImg === 'string' && nextImg.trim()) {
    state.currentSceneImage = nextImg.trim();
  }
}

function formatServerError(error) {
  const msg = String(error?.message || 'Неизвестная ошибка');
  if (/timeout|504/i.test(msg)) {
    return 'Мастер слишком долго отвечает (таймаут). Попробуй повторить ход чуть позже.';
  }
  if (/503|failed to connect|fetch/i.test(msg)) {
    return 'Сервер Мастера сейчас недоступен. Проверь подключение к сервису и попробуй снова.';
  }
  return `Ошибка связи с сервером: ${msg}`;
}

export async function rollDice(sides, onUpdate, isPrivate = false, checkContext = null) {
  if (state.isRolling) return;
  state.isRolling = true;
  state.diceAnimState = {
    rolling: true,
    sides,
    displayValue: Math.floor(Math.random() * sides) + 1,
    reason: checkContext?.reason || null,
    dc: checkContext?.dc ?? null,
  };
  if (checkContext) {
    state.pendingCheck = null;
  }
  onUpdate();

  // Параллельно запрашиваем результат у сервера и крутим 2D/SVG куб ~700мс
  const rollRequest = api
    .rollDice(sides)
    .then((r) => r?.result ?? Math.floor(Math.random() * sides) + 1)
    .catch(() => Math.floor(Math.random() * sides) + 1);

  const animDone = new Promise((resolve) => {
    const start = performance.now();
    const duration = 700;
    const tick = setInterval(() => {
      const faceVal = Math.floor(Math.random() * sides) + 1;
      if (state.diceAnimState) state.diceAnimState.displayValue = faceVal;
      const faceEl = document.getElementById('diceFaceValue');
      if (faceEl) faceEl.textContent = String(faceVal);
      if (performance.now() - start >= duration) {
        clearInterval(tick);
        resolve();
      }
    }, 55);
  });

  const [result] = await Promise.all([rollRequest, animDone]);

  const timestamp = nowTime();
  const activeHero = getActiveHero();
  const player = activeHero?.name || state.user?.username || 'Игрок';

  state.diceAnimState = null;
  state.diceRoll = {
    sides,
    result,
    isPrivate,
    timestamp,
    player,
    reason: checkContext?.reason || null,
    dc: checkContext?.dc ?? null,
    justLanded: true,
  };
  state.isRolling = false;

  if (sides === 20 && result === 20) {
    sound.playConfirm();
  } else if (sides === 20 && result === 1) {
    sound.playError();
  }

  if (!isPrivate) {
    const critTag = sides === 20 && result === 20 ? ' (КРИТ!)' : sides === 20 && result === 1 ? ' (ПРОВАЛ!)' : '';
    const reasonPart = checkContext?.reason ? ` (${checkContext.reason})` : '';
    state.chatMessages.push({
      id: Date.now(),
      text: `${player} ${t('rolled')} d${sides}${reasonPart}: ${result}${critTag}`,
      sender: 'system',
      timestamp,
    });
    if (sides === 20 && (result === 20 || result === 1)) {
      state.journalEntries.unshift({
        title: result === 20 ? `Критический успех (d20: 20)` : `Критический провал (d20: 1)`,
        time: timestamp,
      });
    }
  }

  saveActiveSession();
  const isRoomOwner = !state.currentRoom || state.currentRoom.is_host !== false;
  const cp = saveCampaignCheckpoint();
  if (cp && state.user && state.currentCampaign?.id && isRoomOwner) {
    api.saveServerCheckpoint(state.currentCampaign.id, buildCheckpointPayload(cp)).catch(() => {});
  }
  onUpdate();

  // Даём игроку полсекунды увидеть выпавшую грань перед отправкой Мастеру
  if (state.diceRoll) state.diceRoll.justLanded = false;
  if (checkContext && !isPrivate && state.currentCampaign?.id) {
    await new Promise((r) => setTimeout(r, 550));
    const dcText = checkContext.dc ? ` против СЛ ${checkContext.dc}` : '';
    const autoAction = `Результат проверки «${checkContext.reason}» (d${sides}): выпало ${result}${dcText}.`;
    await sendAction(autoAction, onUpdate);
  }
}

export function syncGameMessagesFromRoom(room) {
  const serverList = Array.isArray(room?.game_messages) ? room.game_messages : [];
  if (serverList.length === 0) return false;
  if (!Array.isArray(state.chatMessages)) state.chatMessages = [];
  const seenKeys = new Set(state.chatMessages.map((m) => m._gmKey).filter((k) => k !== undefined));
  let added = false;
  serverList.forEach((m, idx) => {
    const key = `gm_${idx}`;
    if (seenKeys.has(key)) return;
    seenKeys.add(key);
    state.chatMessages.push({
      id: `gm_${idx}_${m.timestamp || ''}`,
      _gmKey: key,
      text: m.text || '',
      sender: m.sender || 'Игрок',
      timestamp: m.timestamp || '',
    });
    added = true;
  });
  return added;
}

export async function sendChatMessage(text, onUpdate) {
  const message = text.trim();
  if (!message) return;

  const activeHero = getActiveHero();
  const senderName = activeHero?.name || state.user?.username || 'Игрок';

  if (state.user && state.currentRoom?.room_code) {
    try {
      const res = await api.sendRoomChat(state.currentRoom.room_code, message, senderName, 'game');
      if (res?.room) {
        state.currentRoom = res.room;
        syncGameMessagesFromRoom(res.room);
      } else if (res?.message) {
        state.chatMessages.push({
          id: Date.now(),
          text: res.message.text,
          sender: res.message.sender || senderName,
          timestamp: res.message.timestamp || nowTime(),
        });
      }
      saveActiveSession();
      onUpdate();
      return;
    } catch {
      // Fall through to local message if room request fails
    }
  }

  state.chatMessages.push({
    id: Date.now(),
    text: message,
    sender: senderName,
    timestamp: nowTime(),
  });
  saveActiveSession();
  onUpdate();
}

export async function sendAction(text, onUpdate) {
  const action = text.trim();
  if (!action || state.isRolling) return;

  const activeHero = getActiveHero();
  const senderName = activeHero?.name || state.user?.username || 'Игрок';
  const time = nowTime();

  state.chatMessages.push({ id: Date.now(), text: action, sender: senderName, timestamp: time });
  (state.sceneHistory || []).forEach((entry) => {
    if (entry && entry.streaming) delete entry.streaming;
  });
  state.sceneHistory.push({ role: 'user', content: action, sender: senderName, time });

  const prevLocation = state.currentSceneCaption || state.currentLocationName || '';
  const hadSceneImage = Boolean(
    state.currentSceneImage || (state.sceneImages && state.sceneImages.length > 0)
  );

  state.isRolling = true;
  saveActiveSession();
  onUpdate();

  const journalSaves = [];
  let streamEntry = null;
  let deferredVisualTask = null;
  try {
    if (!state.currentCampaign?.id) {
      throw new Error('Активная кампания не найдена.');
    }

    const campaignId = state.currentCampaign.id;

    // Сохраняем ход игрока в серверный журнал (дождёмся перед сохранением чекпоинта)
    journalSaves.push(api.addJournalEntry(campaignId, 'user', action, senderName).catch(() => {}));

    // Отправляем в модель только скользящее окно последних реплик + структурированный context
    const historyMessages = state.sceneHistory
      .filter((h) => h.role === 'user' || h.role === 'assistant')
      .slice(-MAX_API_WINDOW)
      .map((h) => ({ role: h.role, content: h.content }));

    const isOpeningTurn = state.sceneHistory.filter((h) => h.role === 'user').length <= 1;
    const introMsg = isOpeningTurn ? buildCompactHeroIntro(activeHero) : null;
    const messagesForApi = introMsg ? [introMsg, ...historyMessages] : historyMessages;
    const structuredContext = buildStructuredContext(activeHero);

    const onStreamToken = (partialText) => {
      if (!streamEntry) {
        streamEntry = { role: 'assistant', content: partialText, streaming: true, time: nowTime() };
        state.sceneHistory.push(streamEntry);
        onUpdate();
        return;
      }
      streamEntry.content = partialText;
      const liveEl = document.getElementById('streamingMasterText');
      if (liveEl) {
        liveEl.textContent = partialText;
        const sb = document.getElementById('sceneBox');
        if (sb) sb.scrollTop = sb.scrollHeight;
      } else {
        onUpdate();
      }
    };

    const response = await api.getAiCompletion(campaignId, messagesForApi, structuredContext, onStreamToken);
    const replyTime = nowTime();
    const normalizedImg = normalizeImageSource(
      response.image || response.meta?.location_image || response.meta?.enemy_image || response.meta?.image
    );
    const assistantMessage = {
      role: 'assistant',
      content: response.text,
      image: normalizedImg || null,
      time: replyTime,
    };

    applyMasterMeta(response.meta, activeHero, replyTime);
    extractImagesFromMasterResponse(response);

    if (streamEntry) {
      streamEntry.content = assistantMessage.content;
      streamEntry.image = assistantMessage.image;
      streamEntry.time = replyTime;
      delete streamEntry.streaming;
    } else {
      state.sceneHistory.push(assistantMessage);
    }
    journalSaves.push(api.addJournalEntry(campaignId, 'assistant', response.text).catch(() => {}));
    state.chatMessages.push({
      id: Date.now(),
      text: response.text,
      sender: 'Мастер',
      timestamp: replyTime,
    });
    deferredVisualTask = { response, prevLocation, hadSceneImage, activeHero };
  } catch (error) {
    if (streamEntry) {
      delete streamEntry.streaming;
      if (!String(streamEntry.content || '').trim()) {
        const idx = state.sceneHistory.indexOf(streamEntry);
        if (idx >= 0) state.sceneHistory.splice(idx, 1);
      }
    }
    const errTime = nowTime();
    const readable = formatServerError(error);
    state.sceneHistory.push({ role: 'system', content: readable, time: errTime });
    state.chatMessages.push({
      id: Date.now(),
      text: readable,
      sender: 'system',
      timestamp: errTime,
    });
  } finally {
    if (journalSaves.length > 0) {
      await Promise.all(journalSaves);
    }
    state.isRolling = false;
    saveActiveSession();
    const isRoomOwner = !state.currentRoom || state.currentRoom.is_host !== false;
    const cp = saveCampaignCheckpoint();
    if (cp && state.user && state.currentCampaign?.id && isRoomOwner) {
      api.saveServerCheckpoint(state.currentCampaign.id, buildCheckpointPayload(cp)).catch(() => {});
    }
    if (state.user && state.currentRoom?.room_code) {
      const maxHp = activeHero ? computeMaxHp(activeHero.classId, activeHero.stats) : 20;
      const curHp = state.heroCurrentHp !== null ? Math.max(0, Math.min(maxHp, state.heroCurrentHp)) : maxHp;
      api
        .syncRoomState(state.currentRoom.room_code, {
          hero_name: activeHero?.name || null,
          hero_class: activeHero ? getClassName(activeHero.classId) : null,
          avatar_url: activeHero?.avatarUrl || null,
          hp: curHp,
          max_hp: maxHp,
          scene_image: state.currentSceneImage || null,
          scene_caption: state.currentSceneCaption || null,
          location_name: state.currentLocationName || null,
          visited_locations: Array.isArray(state.visitedLocations) ? state.visitedLocations.slice(-20) : [],
          active_enemy: state.activeEnemyVisual || null,
          initiative: Array.isArray(state.initiativeOrder) ? state.initiativeOrder : [],
          pending_check: state.pendingCheck || null,
        })
        .then((fresh) => {
          if (fresh) {
            state.currentRoom = fresh;
            saveActiveSession();
          }
        })
        .catch(() => {});
    }
    onUpdate();
    if (deferredVisualTask) {
      triggerTurnSceneVisuals(deferredVisualTask);
    }
  }
}

export function renderHeroInventoryMarkup(activeHero = getActiveHero()) {
  if (!activeHero || !Array.isArray(activeHero.inventory) || activeHero.inventory.length === 0) {
    return `<li class="italic text-[#7f786d]">${t('emptyWord')}</li>`;
  }
  return activeHero.inventory
    .map(
      (item) =>
        `<li class="truncate"><span class="${item.equipped ? 'text-[#c88b3a]' : 'text-[#7c8c84]'} mr-1.5">${item.equipped ? '◆' : '◇'}</span>${escapeHtml(item.name)}</li>`
    )
    .join('');
}

function normalizeMasterHeadingLabel(rawHeading) {
  const cleaned = String(rawHeading || '').trim();
  if (/^(?:Часть\s+\S+\s*[:\-–]\s*Сцен[а-я]*|Часть\s*1)$/i.test(cleaned)) return 'Часть 1: Сцена';
  if (/^(?:Часть\s+\S+\s*[:\-–]\s*(?:Варианты\s+действий|Действи[а-я]*)|Часть\s*2)$/i.test(cleaned)) {
    return 'Часть 2: Действия';
  }
  if (/^Part\s+\S+\s*[:\-–]\s*Scene$/i.test(cleaned)) return 'Part 1: Scene';
  if (/^Part\s+\S+\s*[:\-–]\s*(?:Action\s+Options|Actions)$/i.test(cleaned)) return 'Part 2: Actions';
  return cleaned;
}

function formatMasterSceneMarkup(text) {
  const cleaned = String(text || '')
    .replace(/(?:^|\n)[ \t]*(?:#{1,4}[ \t]*|\*{0,2})(?:JSON|Метаданные|Metadata)\s*:?\*{0,2}[ \t]*(?=\n|$)/gi, '')
    .replace(/(?:^|\n)[ \t]*\*{0,2}(?:ХП|HP|Здоровье)\s*:\s*(?:[+-]\d+|\d+\s*\/\s*\d+)[^\n]*\*{0,2}[ \t]*(?=\n|$)/gi, '')
    .replace(/(?:^|\n)[ \t]*\*{0,2}(?:Теперь\s+у\s+тебя|У\s+тебя\s+остал[^\n]*|Остал[^\n]*(?:здоровья|хп|hp)|Тво[ёе]\s+здоровье|Текущ[^\n]*(?:хп|hp|здоровье))[^\n]*?\*{0,2}\d+\s*(?:\/|из)\s*\d+\*{0,2}[^\n]*?(?=\n|$)/gi, '')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
  return escapeHtml(cleaned)
    .replace(
      /(?:^|\n)#{1,4}\s+([^\n]+)/g,
      (_, heading) =>
        `\n<span class="block font-display text-[11px] uppercase tracking-[0.18em] text-[#c88b3a] mt-3 mb-1">${normalizeMasterHeadingLabel(heading)}</span>`
    )
    .replace(/^\n/, '');
}

export function renderSceneHistoryMarkup() {
  const items = state.sceneHistory || [];
  let lastStreamingIdx = -1;
  for (let i = items.length - 1; i >= 0; i -= 1) {
    if (items[i]?.role === 'assistant' && items[i]?.streaming) {
      lastStreamingIdx = i;
      break;
    }
  }
  const entriesHtml =
    items.length === 0
      ? `<div class="text-center py-14 font-lore italic text-lg text-[#8b8579]">${t('sceneDescription')} — ${t('scenePromptHint')}</div>`
      : items
          .map((scene, idx) => {
            if (scene.role === 'assistant') {
              const liveAttr = scene.streaming && idx === lastStreamingIdx ? 'id="streamingMasterText"' : '';
              const bodyMarkup = scene.streaming ? escapeHtml(scene.content) : formatMasterSceneMarkup(scene.content);
              return `
                <div class="mb-5 pl-4 border-l-2 border-[#c88b3a]/60">
                  <div class="font-display text-[10px] uppercase tracking-[0.2em] text-[#c88b3a] mb-1">${t('masterLabel')} ${scene.time ? `• ${escapeHtml(scene.time)}` : ''}</div>
                  <p ${liveAttr} class="font-lore text-lg sm:text-xl text-[#efe7d6] leading-relaxed whitespace-pre-line">${bodyMarkup}</p>
                  ${scene.image ? `<img src="${escapeHtml(scene.image)}" alt="Сцена" data-scene-inline-img="${escapeHtml(scene.image)}" class="mt-3 w-full max-h-72 object-cover border border-[#c88b3a]/30 cursor-pointer hover:border-[#c88b3a]/70 transition-colors" />` : ''}
                </div>`;
            }
            if (scene.role === 'system') {
              return `
                <div class="mb-4 px-3 py-2 bg-[#7a2828]/20 border border-[#7a2828]/50 text-xs text-[#e09090]">
                  ${escapeHtml(scene.content)}
                </div>`;
            }
            const fallbackSender = (state.currentRoom?.players?.length || 0) > 1 ? t('companionWord') : t('you');
            return `
              <div class="mb-5 pl-4 border-l-2 border-[#9cb3a6]/50">
                <div class="font-display text-[10px] uppercase tracking-[0.2em] text-[#9cb3a6] mb-1">${escapeHtml(scene.sender || fallbackSender)} ${scene.time ? `• ${escapeHtml(scene.time)}` : ''}</div>
                <p class="text-sm sm:text-base text-[#dcd4c3] leading-relaxed">${escapeHtml(scene.content)}</p>
              </div>`;
          })
          .join('');

  const loaderHtml = state.isRolling
    ? `<div class="flex items-center gap-2 text-[#c88b3a] text-xs font-display uppercase tracking-widest py-2">
         <span class="w-2 h-2 rounded-full bg-[#c88b3a] animate-ping"></span>
         <span>${t('aiGenerating')}</span>
       </div>`
    : '';

  return entriesHtml + loaderHtml;
}

export function renderChatMessagesMarkup() {
  const msgs = state.chatMessages || [];
  if (msgs.length === 0) {
    return `<div class="text-xs italic text-[#7f786d]">${t('noMessagesYet')}</div>`;
  }
  return msgs
    .map(
      (msg) => `
      <div class="${msg.sender === 'system' ? 'text-[#c88b3a] italic' : ''}">
        ${msg.sender !== 'system' ? `<span class="font-display text-[11px] text-[#9cb3a6]">${escapeHtml(msg.sender)}:</span>` : ''}
        <span class="text-[#dcd4c3] ${msg.sender !== 'system' ? 'ml-1' : ''}">${escapeHtml(msg.text)}</span>
        <span class="text-[10px] text-[#6d675e] ml-1.5">${escapeHtml(msg.timestamp)}</span>
      </div>`
    )
    .join('');
}

function renderDiceSvg({ value = '20', sides = 20, mode = 'idle' }) {
  const strokeColor =
    mode === 'crit'
      ? '#ffcf7a'
      : mode === 'fumble'
      ? '#d9534f'
      : mode === 'rolling'
      ? '#ffcf7a'
      : 'var(--primary, #c88b3a)';
  const fillBg =
    mode === 'crit'
      ? 'rgba(200, 139, 58, 0.22)'
      : mode === 'fumble'
      ? 'rgba(138, 34, 34, 0.28)'
      : 'rgba(14, 16, 20, 0.92)';
  const textColor =
    mode === 'crit' ? '#ffdf9a' : mode === 'fumble' ? '#f28b82' : '#f3ead8';
  const animClass =
    mode === 'rolling'
      ? 'dice-svg--rolling'
      : mode === 'crit'
      ? 'dice-svg--crit'
      : mode === 'fumble'
      ? 'dice-svg--fumble'
      : mode === 'landed'
      ? 'dice-svg--landed'
      : '';

  return `
    <div class="dice-stage">
      <svg class="dice-svg ${animClass}" viewBox="0 0 100 100" fill="none" aria-hidden="true">
        <!-- Внешний десятигранник икосаэдра d20 -->
        <polygon points="50,5 89,27 89,73 50,95 11,73 11,27" fill="${fillBg}" stroke="${strokeColor}" stroke-width="2.4" stroke-linejoin="round" />
        <!-- Внутренние грани куба -->
        <polygon points="50,21 76,65 24,65" fill="rgba(255,255,255,0.03)" stroke="${strokeColor}" stroke-width="1.3" stroke-opacity="0.7" />
        <line x1="50" y1="5" x2="50" y2="21" stroke="${strokeColor}" stroke-width="1.2" stroke-opacity="0.6" />
        <line x1="89" y1="27" x2="50" y2="21" stroke="${strokeColor}" stroke-width="1.2" stroke-opacity="0.55" />
        <line x1="11" y1="27" x2="50" y2="21" stroke="${strokeColor}" stroke-width="1.2" stroke-opacity="0.55" />
        <line x1="89" y1="27" x2="76" y2="65" stroke="${strokeColor}" stroke-width="1.2" stroke-opacity="0.55" />
        <line x1="11" y1="27" x2="24" y2="65" stroke="${strokeColor}" stroke-width="1.2" stroke-opacity="0.55" />
        <line x1="89" y1="73" x2="76" y2="65" stroke="${strokeColor}" stroke-width="1.2" stroke-opacity="0.55" />
        <line x1="11" y1="73" x2="24" y2="65" stroke="${strokeColor}" stroke-width="1.2" stroke-opacity="0.55" />
        <line x1="50" y1="95" x2="76" y2="65" stroke="${strokeColor}" stroke-width="1.2" stroke-opacity="0.55" />
        <line x1="50" y1="95" x2="24" y2="65" stroke="${strokeColor}" stroke-width="1.2" stroke-opacity="0.55" />
        <text id="diceFaceValue" x="50" y="55" text-anchor="middle" dominant-baseline="central" fill="${textColor}" font-family="Cinzel, Georgia, serif" font-weight="700" font-size="${String(value).length > 2 ? '18' : '24'}">${escapeHtml(value)}</text>
      </svg>
      <div class="text-[10px] font-mono uppercase tracking-[0.2em] text-[#8b8579] mt-1">d${sides}</div>
    </div>`;
}

export function renderDiceResultMarkup() {
  const anim = state.diceAnimState;
  if (anim && anim.rolling) {
    return `
      <div class="p-3 bg-[#15110d] border border-[#c88b3a]/60 text-center space-y-1">
        <div class="text-[10px] font-display uppercase tracking-[0.18em] text-[#ffcf7a] animate-pulse">${t('rollingDice')}</div>
        ${renderDiceSvg({ value: anim.displayValue, sides: anim.sides, mode: 'rolling' })}
        ${anim.reason ? `<div class="text-[11px] text-[#cfc7b8]">${escapeHtml(anim.reason)}</div>` : ''}
      </div>`;
  }

  const pending = state.pendingCheck;
  const pendingHtml = pending
    ? `
      <div class="p-3 bg-[#17130f] border border-[#c88b3a]/60 space-y-2.5 text-center">
        <div class="text-[11px] font-display uppercase tracking-[0.14em] text-[#ffcf7a]">${escapeHtml(pending.reason)}${pending.dc ? ` (${t('dcShort')} ${pending.dc})` : ''}</div>
        ${renderDiceSvg({ value: `d${pending.sides}`, sides: pending.sides, mode: 'idle' })}
        <button type="button" id="rollPendingCheckBtn" data-pending-sides="${pending.sides}" class="btn-ember w-full !py-2 !text-xs" ${state.isRolling ? 'disabled' : ''}>
          ${t('rollWord')} d${pending.sides}
        </button>
      </div>`
    : `
      <div class="p-3 bg-[#0e1014]/90 border border-[#c88b3a]/15 text-center space-y-1">
        <div class="text-[11px] font-display uppercase tracking-[0.16em] text-[#8b8579]">${t('awaitingMaster')}</div>
        <p class="font-lore italic text-sm text-[#756f66]">${t('awaitingMasterDesc')}</p>
      </div>`;

  if (!state.diceRoll) {
    return pendingHtml;
  }

  const isCrit = state.diceRoll.sides === 20 && state.diceRoll.result === 20;
  const isFail = state.diceRoll.sides === 20 && state.diceRoll.result === 1;
  const svgMode = isCrit ? 'crit' : isFail ? 'fumble' : state.diceRoll.justLanded ? 'landed' : 'idle';
  return `
    <div class="space-y-2.5">
      ${pendingHtml}
      <div class="text-center p-3 bg-[#0e1014] border ${isCrit ? 'border-[#ffcf7a]' : isFail ? 'border-[#b53838]' : 'border-[#c88b3a]/35'}">
        <div class="text-[10px] uppercase tracking-[0.16em] text-[#8b8579] mb-0.5">${escapeHtml(state.diceRoll.reason || t('lastRoll'))}</div>
        ${renderDiceSvg({ value: state.diceRoll.result, sides: state.diceRoll.sides, mode: svgMode })}
        ${isCrit ? `<div class="text-[11px] font-display uppercase tracking-[0.16em] text-[#ffcf7a] mt-1">${t('critSuccess')}</div>` : ''}
        ${isFail ? `<div class="text-[11px] font-display uppercase tracking-[0.16em] text-[#e07070] mt-1">${t('critFail')}</div>` : ''}
        <div class="text-[11px] text-[#9c9484] mt-1">d${state.diceRoll.sides}${state.diceRoll.dc ? ` / ${t('dcShort')} ${state.diceRoll.dc}` : ''} &bull; ${escapeHtml(state.diceRoll.timestamp)}</div>
      </div>
    </div>`;
}

// Карта локаций / граф пройденного пути
export function renderLocationMapMarkup() {
  const nodes = Array.isArray(state.visitedLocations) ? state.visitedLocations : [];
  const activeName = state.currentLocationName || state.currentSceneCaption || state.currentCampaign?.name || '';
  const list =
    nodes.length > 0
      ? nodes
      : activeName
      ? [{ name: activeName, time: t('justNow'), visits: 1 }]
      : [];

  if (list.length === 0) return '';

  return `
    <div class="grimoire-card p-4 space-y-3">
      <div class="flex items-center justify-between border-b border-[#c88b3a]/20 pb-2">
        <h3 class="font-display text-xs uppercase tracking-[0.2em] text-[#c88b3a]">${t('journeyMapTitle')}</h3>
        <span class="text-[10px] font-mono text-[#8b8579]">${list.length}</span>
      </div>
      <div class="relative pl-5 space-y-3 max-h-48 overflow-y-auto pr-1">
        <div class="absolute left-[7px] top-2 bottom-2 w-px border-l border-dashed border-[#c88b3a]/40 pointer-events-none"></div>
        ${list
          .map((loc, idx) => {
            const isCurrent = activeName
              ? loc.name.toLowerCase() === activeName.toLowerCase()
              : idx === list.length - 1;
            return `
              <div class="relative flex items-start justify-between gap-2">
                <span class="absolute -left-[18px] top-1.5 w-2.5 h-2.5 rotate-45 border ${
                  isCurrent
                    ? 'bg-[#c88b3a] border-[#ffcf7a] shadow-[0_0_10px_rgba(255,207,122,0.85)] animate-pulse'
                    : 'bg-[#12151a] border-[#c88b3a]/50'
                }"></span>
                <div class="min-w-0">
                  <div class="text-xs ${isCurrent ? 'font-display text-[#f3ead8]' : 'text-[#a9a091]'} truncate">${escapeHtml(loc.name)}</div>
                  <div class="text-[10px] text-[#756f66]">${escapeHtml(loc.time || '')}${loc.visits > 1 ? ` &bull; &times;${loc.visits}` : ''}</div>
                </div>
                ${
                  isCurrent
                    ? `<span class="text-[9px] font-display uppercase tracking-widest px-1.5 py-0.5 border border-[#c88b3a]/60 text-[#ffcf7a] shrink-0">${t('hereBadge')}</span>`
                    : ''
                }
              </div>`;
          })
          .join('')}
      </div>
    </div>`;
}

export function renderJournalMarkup() {
  const entries = state.journalEntries || [];
  if (entries.length === 0) {
    return `
      <div class="p-2.5 bg-[#0e1014] border border-[#c88b3a]/15">
        <div class="font-display text-xs text-[#c88b3a]">${t('campaignStart')}</div>
        <div class="text-[10px] text-[#7f786d]">${t('justNow')}</div>
      </div>`;
  }
  return entries
    .slice(0, 10)
    .map(
      (e) => `
      <div class="p-2.5 bg-[#0e1014] border border-[#c88b3a]/15">
        <div class="font-display text-xs text-[#e2d9c8]">${escapeHtml(e.title)}</div>
        <div class="text-[10px] text-[#7f786d]">${escapeHtml(e.time)}</div>
      </div>`
    )
    .join('');
}

export function renderPlayers() {
  const room = state.currentRoom;
  const infoList = Array.isArray(room?.players_info) ? room.players_info : [];
  const players = infoList.length > 0 ? infoList : (room?.players || []);
  if (players.length === 0) return '';

  const infoMap = new Map(
    infoList
      .filter((p) => p && p.player_id)
      .map((p) => [p.player_id, p])
  );
  const activeHero = getActiveHero();

  return `
    <div class="grimoire-card p-4 space-y-3">
      <h3 class="font-display text-xs uppercase tracking-[0.2em] text-[#c88b3a] border-b border-[#c88b3a]/20 pb-2">${t('players')}</h3>
      <div class="space-y-2.5">
        ${players
          .map((raw) => {
            const isObj = typeof raw === 'object' && raw !== null;
            const playerId = isObj ? raw.player_id : raw;
            const info = (isObj ? raw : null) || (playerId ? infoMap.get(playerId) : null);
            const isMe = Boolean(
              info?.is_me ||
                (isObj && raw.is_me) ||
                (room?.my_player_id && playerId && playerId === room.my_player_id)
            );

            let name = isMe ? t('you') : info?.hero_name || info?.username || (isObj ? raw.name : null) || 'Спутник';
            let cls = info?.hero_class || (isObj && raw.class) || 'Странник';
            let maxHp = typeof info?.max_hp === 'number' && info.max_hp > 0 ? info.max_hp : 20;
            let hp = typeof info?.hp === 'number' ? Math.max(0, Math.min(maxHp, info.hp)) : maxHp;

            if (isMe && activeHero) {
              name = `${activeHero.name} (${t('you')})`;
              cls = getClassName(activeHero.classId);
              maxHp = computeMaxHp(activeHero.classId, activeHero.stats);
              hp = state.heroCurrentHp !== null ? Math.max(0, Math.min(maxHp, state.heroCurrentHp)) : maxHp;
            } else if (info?.hero_name) {
              name = info.hero_name;
            }

            const pct = Math.max(0, Math.min(100, (hp / maxHp) * 100));

            return `
              <div class="p-2.5 bg-[#0e1014]/90 border border-[#c88b3a]/15">
                <div class="flex justify-between items-center gap-2 text-xs mb-1.5">
                  <span class="font-display text-[#f3ead8] truncate">${escapeHtml(name)}</span>
                  <span class="text-[10px] text-[#9cb3a6] shrink-0">${escapeHtml(cls)}</span>
                </div>
                <div class="h-1.5 bg-white/10 overflow-hidden">
                  <div class="h-full bg-gradient-to-r from-[#7a2828] to-[#c88b3a]" style="width:${pct}%"></div>
                </div>
                <div class="text-[10px] text-[#8b8579] mt-1">${hp} / ${maxHp} HP</div>
              </div>`;
          })
          .join('')}
      </div>
    </div>`;
}

export function renderInitiative() {
  if (!state.initiativeOrder || state.initiativeOrder.length === 0) return '';
  return `
    <div class="grimoire-card p-4 space-y-2.5">
      <h3 class="font-display text-xs uppercase tracking-[0.2em] text-[#c88b3a] border-b border-[#c88b3a]/20 pb-2">${t('initiative')}</h3>
      <div class="space-y-1.5">
        ${state.initiativeOrder
          .map(
            (c) => `
          <div class="px-2.5 py-1.5 text-xs ${c.is_current ? 'bg-[#7a2828]/35 border border-[#c88b3a]/60 text-[#f3ead8]' : 'bg-[#0e1014] border border-[#c88b3a]/10 text-[#a9a091]'}">
            ${escapeHtml(c.name)} <span class="text-[#8b8579]">(${c.roll})</span>
          </div>`
          )
          .join('')}
      </div>
    </div>`;
}
