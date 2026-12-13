import { state, getActiveHero, saveActiveSession, saveCampaignCheckpoint, buildCheckpointPayload } from './state.js';
import { api } from './api.js';
import { t } from './i18n.js';
import { sound } from './audio.js';
import { extractImagesFromMasterResponse, normalizeImageSource } from './image_display.js';
import {
  computeMaxHp,
  getRaceName,
  getClassName,
  getClassObj,
  normalizeAbility,
  saveCharacters,
} from './characters.js';
import {
  generateCurrentSceneIllustration,
  shouldAutoGenerateSceneLocation,
  triggerTurnSceneVisuals,
} from './scene_visuals.js';
import { showLocationBanner, enqueueLootPopup } from './components/souls_fx.js';

export { getActiveHero } from './state.js';
export { generateCurrentSceneIllustration, shouldAutoGenerateSceneLocation } from './scene_visuals.js';
export {
  renderHeroInventoryMarkup,
  formatMasterSceneMarkup,
  renderSceneHistoryMarkup,
  renderChatMessagesMarkup,
  renderDiceResultMarkup,
  renderLocationMapMarkup,
  renderJournalMarkup,
  renderPlayers,
  renderInitiative,
} from './game_renderers.js';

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

function persistHeroInventory() {
  const code = state.user?.user_code || 'guest';
  saveCharacters(code, state.characters || []);
  const activeHero = getActiveHero();
  if (state.user && activeHero?.id) {
    api.updateCharacter(activeHero.id, activeHero).catch(() => {});
  }
}

const MAX_API_WINDOW = 8;

function truncateContextText(value, maxLen) {
  const s = String(value || '').trim();
  if (!s || s.length <= maxLen) return s;
  return `${s.slice(0, Math.max(0, maxLen - 1)).trimEnd()}…`;
}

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
    plot: truncateContextText(state.currentCampaign?.plot || firstScene || '', 600) || null,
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
      description: truncateContextText(hero.description || '', 600),
      appearance: truncateContextText(hero.appearance || hero.description || '', 400),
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
      enqueueLootPopup({ name, kind: 'item', iconSrc: itemImg });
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
      enqueueLootPopup({ name: normAb.name, kind: 'ability', iconSrc: normAb.image });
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
    const nextLoc = meta.location.trim();
    const prevLoc = String(state.currentLocationName || state.currentSceneCaption || '').trim();
    state.currentSceneCaption = nextLoc;
    recordVisitedLocation(nextLoc, time);
    if (nextLoc.toLowerCase() !== prevLoc.toLowerCase()) {
      showLocationBanner(nextLoc);
    }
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
    deferredVisualTask = { response, prevLocation, hadSceneImage, activeHero, campaignId };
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
