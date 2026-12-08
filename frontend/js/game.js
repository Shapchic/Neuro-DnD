import { state, saveActiveSession, saveCampaignCheckpoint } from './state.js';
import { api } from './api.js';
import { t } from './i18n.js';
import { extractImagesFromMasterResponse, normalizeImageSource } from './image_display.js';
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

export function getActiveHero() {
  const list = state.characters || [];
  return list.find((c) => c.id === state.selectedCharacterId) || list[0] || null;
}

function persistHeroInventory() {
  const code = state.user?.user_code || 'guest';
  saveCharacters(code, state.characters || []);
}

const MAX_API_WINDOW = 8;

function buildStructuredContext(hero) {
  const ctx = {
    location: state.currentSceneCaption || null,
    active_enemy: state.activeEnemyVisual?.name || null,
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
      traits: hero.traits || [],
      abilities: (hero.abilities || []).map((a) => (typeof a === 'string' ? a : a?.name)).filter(Boolean),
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

    if (typeof meta.hp === 'number' && !Number.isNaN(meta.hp)) {
      const nextHp = Math.max(0, Math.min(maxHp, Math.round(meta.hp)));
      state.heroCurrentHp = nextHp;
      if (nextHp !== prevHp) {
        const diff = nextHp - prevHp;
        state.journalEntries.unshift({
          title: diff < 0 ? `Получен урон (${diff} HP)` : `Восстановлено здоровье (+${diff} HP)`,
          time,
        });
      }
    } else if (typeof meta.hp_delta === 'number' && !Number.isNaN(meta.hp_delta)) {
      const delta = Math.round(meta.hp_delta);
      const nextHp = Math.max(0, Math.min(maxHp, prevHp + delta));
      state.heroCurrentHp = nextHp;
      if (delta !== 0) {
        state.journalEntries.unshift({
          title: delta < 0 ? `Получен урон (${delta} HP)` : `Восстановлено здоровье (+${delta} HP)`,
          time,
        });
      }
    }

    if (state.heroCurrentHp === 0 && prevHp > 0) {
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
  if (checkContext) {
    state.pendingCheck = null;
  }
  onUpdate();

  let result;
  try {
    const serverRoll = await api.rollDice(sides);
    result = serverRoll?.result ?? Math.floor(Math.random() * sides) + 1;
  } catch {
    result = Math.floor(Math.random() * sides) + 1;
  }

  const timestamp = nowTime();
  const activeHero = getActiveHero();
  const player = activeHero?.name || state.user?.username || 'Игрок';

  state.diceRoll = {
    sides,
    result,
    isPrivate,
    timestamp,
    player,
    reason: checkContext?.reason || null,
    dc: checkContext?.dc ?? null,
  };
  state.isRolling = false;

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
  saveCampaignCheckpoint();
  onUpdate();

  // Если бросок был по запросу Мастера — сразу отправляем результат обратно, чтобы сюжет продолжился
  if (checkContext && !isPrivate && state.currentCampaign?.id) {
    const dcText = checkContext.dc ? ` против СЛ ${checkContext.dc}` : '';
    const autoAction = `Результат проверки «${checkContext.reason}» (d${sides}): выпало ${result}${dcText}.`;
    await sendAction(autoAction, onUpdate);
  }
}

export function sendChatMessage(text, onUpdate) {
  const message = text.trim();
  if (!message) return;

  const activeHero = getActiveHero();
  state.chatMessages.push({
    id: Date.now(),
    text: message,
    sender: activeHero?.name || state.user?.username || 'Игрок',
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
  state.sceneHistory.push({ role: 'user', content: action, sender: senderName, time });

  state.isRolling = true;
  saveActiveSession();
  onUpdate();

  try {
    if (!state.currentCampaign?.id) {
      throw new Error('Активная кампания не найдена.');
    }

    const campaignId = state.currentCampaign.id;

    // Сохраняем ход игрока в серверный журнал (не ждём блокируя UI)
    api.addJournalEntry(campaignId, 'user', action).catch(() => {});

    // Отправляем в модель только скользящее окно последних реплик + структурированный context
    const historyMessages = state.sceneHistory
      .filter((h) => h.role === 'user' || h.role === 'assistant')
      .slice(-MAX_API_WINDOW)
      .map((h) => ({ role: h.role, content: h.content }));

    const isOpeningTurn = state.sceneHistory.filter((h) => h.role === 'user').length <= 1;
    const introMsg = isOpeningTurn ? buildCompactHeroIntro(activeHero) : null;
    const messagesForApi = introMsg ? [introMsg, ...historyMessages] : historyMessages;
    const structuredContext = buildStructuredContext(activeHero);

    let streamEntry = null;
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
    api.addJournalEntry(campaignId, 'assistant', response.text).catch(() => {});
    state.chatMessages.push({
      id: Date.now(),
      text: response.text,
      sender: 'Мастер',
      timestamp: replyTime,
    });
  } catch (error) {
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
    state.isRolling = false;
    saveActiveSession();
    saveCampaignCheckpoint();
    onUpdate();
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

export function renderSceneHistoryMarkup() {
  const items = state.sceneHistory || [];
  const entriesHtml =
    items.length === 0
      ? `<div class="text-center py-14 font-lore italic text-lg text-[#8b8579]">${t('sceneDescription')} — ${t('scenePromptHint')}</div>`
      : items
          .map((scene) => {
            if (scene.role === 'assistant') {
              const liveAttr = scene.streaming ? 'id="streamingMasterText"' : '';
              return `
                <div class="mb-5 pl-4 border-l-2 border-[#c88b3a]/60">
                  <div class="font-display text-[10px] uppercase tracking-[0.2em] text-[#c88b3a] mb-1">${t('masterLabel')} ${scene.time ? `• ${escapeHtml(scene.time)}` : ''}</div>
                  <p ${liveAttr} class="font-lore text-lg sm:text-xl text-[#efe7d6] leading-relaxed whitespace-pre-line">${escapeHtml(scene.content)}</p>
                  ${scene.image ? `<img src="${escapeHtml(scene.image)}" alt="Сцена" data-scene-inline-img="${escapeHtml(scene.image)}" class="mt-3 w-full max-h-72 object-cover border border-[#c88b3a]/30 cursor-pointer hover:border-[#c88b3a]/70 transition-colors" />` : ''}
                </div>`;
            }
            if (scene.role === 'system') {
              return `
                <div class="mb-4 px-3 py-2 bg-[#7a2828]/20 border border-[#7a2828]/50 text-xs text-[#e09090]">
                  ${escapeHtml(scene.content)}
                </div>`;
            }
            return `
              <div class="mb-5 pl-4 border-l-2 border-[#9cb3a6]/50">
                <div class="font-display text-[10px] uppercase tracking-[0.2em] text-[#9cb3a6] mb-1">${escapeHtml(scene.sender || t('you'))} ${scene.time ? `• ${escapeHtml(scene.time)}` : ''}</div>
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

export function renderDiceResultMarkup() {
  const pending = state.pendingCheck;
  const pendingHtml = pending
    ? `
      <div class="p-3 bg-[#17130f] border border-[#c88b3a]/60 space-y-2.5">
        <div class="text-[11px] font-display uppercase tracking-[0.14em] text-[#ffcf7a]">${escapeHtml(pending.reason)}${pending.dc ? ` (${t('dcShort')} ${pending.dc})` : ''}</div>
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
  return `
    <div class="space-y-2.5">
      ${pendingHtml}
      <div class="text-center p-3 bg-[#0e1014] border ${isCrit ? 'border-[#ffcf7a]' : isFail ? 'border-[#b53838]' : 'border-[#c88b3a]/35'}">
        <div class="text-[10px] uppercase tracking-[0.16em] text-[#8b8579] mb-0.5">${escapeHtml(state.diceRoll.reason || t('lastRoll'))}</div>
        <div class="font-display text-3xl ${isCrit ? 'text-[#ffcf7a]' : isFail ? 'text-[#e07070]' : 'text-[#c88b3a]'}">${state.diceRoll.result}</div>
        <div class="text-[11px] text-[#9c9484] mt-0.5">d${state.diceRoll.sides}${state.diceRoll.dc ? ` / ${t('dcShort')} ${state.diceRoll.dc}` : ''} &bull; ${escapeHtml(state.diceRoll.timestamp)}</div>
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
  const players = state.currentRoom?.players || [];
  if (players.length === 0) return '';

  return `
    <div class="grimoire-card p-4 space-y-3">
      <h3 class="font-display text-xs uppercase tracking-[0.2em] text-[#c88b3a] border-b border-[#c88b3a]/20 pb-2">${t('players')}</h3>
      <div class="space-y-2.5">
        ${players
          .map((raw) => {
            const isObj = typeof raw === 'object' && raw !== null;
            const isMe = isObj ? raw.is_me : raw === state.user?.user_code;
            const name = isMe ? t('you') : isObj ? raw.name : 'Спутник';
            const cls = (isObj && raw.class) || 'Странник';
            const hp = isObj && typeof raw.hp === 'number' ? raw.hp : 20;
            const maxHp = isObj && typeof raw.max_hp === 'number' && raw.max_hp > 0 ? raw.max_hp : 20;
            const pct = Math.max(0, Math.min(100, (hp / maxHp) * 100));

            return `
              <div class="p-2.5 bg-[#0e1014]/90 border border-[#c88b3a]/15">
                <div class="flex justify-between items-center text-xs mb-1.5">
                  <span class="font-display text-[#f3ead8]">${escapeHtml(name)}</span>
                  <span class="text-[10px] text-[#9cb3a6]">${escapeHtml(cls)}</span>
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
