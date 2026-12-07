import { state } from './state.js';
import { api } from './api.js';
import { t } from './i18n.js';

function escapeHtml(str) {
  return String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

export async function rollDice(sides, onUpdate, isPrivate = false) {
  state.isRolling = true;
  onUpdate();

  let result;
  try {
    const serverRoll = await api.rollDice(sides);
    result = serverRoll?.result ?? Math.floor(Math.random() * sides) + 1;
  } catch {
    result = Math.floor(Math.random() * sides) + 1;
  }

  const timestamp = new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
  const activeHero = (state.characters || []).find((c) => c.id === state.selectedCharacterId);
  const player = activeHero?.name || state.user?.username || 'Игрок';

  state.diceRoll = { sides, result, isPrivate, timestamp, player };
  state.isRolling = false;

  if (!isPrivate) {
    const critTag = sides === 20 && result === 20 ? ' (КРИТ!)' : sides === 20 && result === 1 ? ' (ПРОВАЛ!)' : '';
    state.chatMessages.push({
      id: Date.now(),
      text: `${player} ${t('rolled')} d${sides}: ${result}${critTag}`,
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
  onUpdate();
}

export function sendChatMessage(text, onUpdate) {
  const message = text.trim();
  if (!message) return;

  const activeHero = (state.characters || []).find((c) => c.id === state.selectedCharacterId);
  state.chatMessages.push({
    id: Date.now(),
    text: message,
    sender: activeHero?.name || state.user?.username || 'Игрок',
    timestamp: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
  });
  onUpdate();
}

export async function sendAction(text, onUpdate) {
  const action = text.trim();
  if (!action) return;

  const activeHero = (state.characters || []).find((c) => c.id === state.selectedCharacterId);
  const senderName = activeHero?.name || state.user?.username || 'Игрок';
  const time = new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });

  state.chatMessages.push({ id: Date.now(), text: action, sender: senderName, timestamp: time });
  state.sceneHistory.push({ role: 'user', content: action, sender: senderName, time });

  state.isRolling = true;
  onUpdate();

  try {
    if (!state.currentCampaign?.id) {
      throw new Error('Активная кампания не найдена.');
    }

    const campaignId = state.currentCampaign.id;
    const messagesForApi = state.sceneHistory
      .filter((h) => h.role === 'user' || h.role === 'assistant')
      .map((h) => ({ role: h.role, content: h.content }));

    const response = await api.getAiCompletion(campaignId, messagesForApi);
    const assistantMessage = {
      role: 'assistant',
      content: response.text,
      image: response.image || null,
      time: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
    };

    if (response.image) {
      state.currentSceneImage = response.image;
      state.currentSceneCaption = 'Сцена кампании';
    }

    // Обработка метаданных от сервера (HP, требуемая проверка)
    if (response.meta) {
      if (typeof response.meta.hp === 'number') {
        state.heroCurrentHp = Math.max(0, response.meta.hp);
      } else if (typeof response.meta.hp_delta === 'number' && state.heroCurrentHp !== null) {
        state.heroCurrentHp = Math.max(0, state.heroCurrentHp + response.meta.hp_delta);
      }
      if (response.meta.roll_sides) {
        state.pendingCheck = {
          sides: Number(response.meta.roll_sides),
          reason: response.meta.roll_reason || 'Проверка Мастера',
        };
      }
    }

    state.sceneHistory.push(assistantMessage);
    state.chatMessages.push({
      id: Date.now(),
      text: response.text,
      sender: 'Мастер',
      timestamp: assistantMessage.time,
    });
  } catch (error) {
    const errTime = new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
    state.sceneHistory.push({ role: 'system', content: `Ошибка связи с сервером: ${error.message}`, time: errTime });
    state.chatMessages.push({
      id: Date.now(),
      text: `Ошибка: ${error.message}`,
      sender: 'system',
      timestamp: errTime,
    });
  } finally {
    state.isRolling = false;
    onUpdate();
  }
}

export function renderSceneHistoryMarkup() {
  const items = state.sceneHistory || [];
  const entriesHtml =
    items.length === 0
      ? `<div class="text-center py-14 font-lore italic text-lg text-[#8b8579]">${t('sceneDescription')} — напиши первое действие ниже...</div>`
      : items
          .map((scene) => {
            if (scene.role === 'assistant') {
              return `
                <div class="mb-5 pl-4 border-l-2 border-[#c88b3a]/60">
                  <div class="font-display text-[10px] uppercase tracking-[0.2em] text-[#c88b3a] mb-1">Мастер ${scene.time ? `• ${escapeHtml(scene.time)}` : ''}</div>
                  <p class="font-lore text-lg sm:text-xl text-[#efe7d6] leading-relaxed whitespace-pre-line">${escapeHtml(scene.content)}</p>
                  ${scene.image ? `<img src="${escapeHtml(scene.image)}" alt="Сцена" class="mt-3 w-full max-h-72 object-cover border border-[#c88b3a]/30">` : ''}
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
    return `<div class="text-xs italic text-[#7f786d]">Сообщений пока нет</div>`;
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
        <div class="text-[11px] font-display uppercase tracking-[0.14em] text-[#ffcf7a]">${escapeHtml(pending.reason)}</div>
        <button type="button" id="rollPendingCheckBtn" data-pending-sides="${pending.sides}" class="btn-ember w-full !py-2 !text-xs">
          Бросить d${pending.sides}
        </button>
      </div>`
    : `
      <div class="p-3 bg-[#0e1014]/90 border border-[#c88b3a]/15 text-center space-y-1">
        <div class="text-[11px] font-display uppercase tracking-[0.16em] text-[#8b8579]">Ожидание Мастера</div>
        <p class="font-lore italic text-sm text-[#756f66]">Бросок куба откроется, когда Мастер назначит проверку</p>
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
        <div class="text-[10px] uppercase tracking-[0.16em] text-[#8b8579] mb-0.5">Последний бросок</div>
        <div class="font-display text-3xl ${isCrit ? 'text-[#ffcf7a]' : isFail ? 'text-[#e07070]' : 'text-[#c88b3a]'}">${state.diceRoll.result}</div>
        <div class="text-[11px] text-[#9c9484] mt-0.5">d${state.diceRoll.sides} &bull; ${escapeHtml(state.diceRoll.timestamp)}</div>
      </div>
    </div>`;
}

export function renderJournalMarkup() {
  const entries = state.journalEntries || [];
  if (entries.length === 0) {
    return `
      <div class="p-2.5 bg-[#0e1014] border border-[#c88b3a]/15">
        <div class="font-display text-xs text-[#c88b3a]">${t('campaignStart')}</div>
        <div class="text-[10px] text-[#7f786d]">Только что</div>
      </div>`;
  }
  return entries
    .slice(0, 8)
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
