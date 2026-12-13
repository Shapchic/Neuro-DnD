import { state, getActiveHero } from './state.js';
import { t } from './i18n.js';
import { computeMaxHp, getClassName } from './characters.js';

function escapeHtml(str) {
  return String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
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
  const isEn = state.language === 'en';
  if (/^(?:Часть\s+\S+\s*[:\-–]\s*Сцен[а-я]*|Часть\s*1|Part\s+\S+\s*[:\-–]\s*Scene|Part\s*1)$/i.test(cleaned)) {
    return isEn ? 'Part 1: Scene' : 'Часть 1: Сцена';
  }
  if (
    /^(?:Часть\s+\S+\s*[:\-–]\s*(?:Варианты\s+действий|Действи[а-я]*)|Часть\s*2|Part\s+\S+\s*[:\-–]\s*(?:Action\s+Options|Actions)|Part\s*2)$/i.test(
      cleaned
    )
  ) {
    return isEn ? 'Part 2: Actions' : 'Часть 2: Действия';
  }
  return cleaned;
}

export function formatMasterSceneMarkup(text) {
  const cleaned = String(text || '')
    .replace(/(?:^|\n)[ \t]*(?:#{1,4}[ \t]*|\*{0,2})(?:JSON|Метаданные|Metadata)\s*:?\*{0,2}[ \t]*(?=\n|$)/gi, '')
    .replace(/(?:^|\n)[ \t]*\*{0,2}(?:ХП|HP|Здоровье)\s*:\s*(?:[+-]\d+|\d+\s*\/\s*\d+)[^\n]*\*{0,2}[ \t]*(?=\n|$)/gi, '')
    .replace(/(?:^|\n)[ \t]*\*{0,2}(?:Теперь\s+у\s+тебя|У\s+тебя\s+остал[^\n]*|Остал[^\n]*(?:здоровья|хп|hp)|Тво[ёе]\s+здоровье|Текущ[^\n]*(?:хп|hp|здоровье))[^\n]*?\*{0,2}\d+\s*(?:\/|из)\s*\d+\*{0,2}[^\n]*?(?=\n|$)/gi, '')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
  return escapeHtml(cleaned)
    .replace(/(^|\n)[ \t]*[-*•][ \t]+/g, '$1<span class="text-[#c88b3a] mr-1.5">◆</span>')
    .replace(/(^|\n)[ \t]*(?:\*\*)?(\d+\.)(?:\*\*)?[ \t]+/g, '$1<span class="font-mono text-[#c88b3a] mr-1">$2</span>')
    .replace(
      /(?:^|\n)#{1,4}\s+([^\n]+)\n*/g,
      (_, heading) =>
        `\n<span class="block font-display text-[11px] uppercase tracking-[0.18em] text-[#c88b3a] mt-3 mb-1.5">${normalizeMasterHeadingLabel(heading)}</span>`
    )
    .replace(/\*\*([^*\n]+?)\*\*/g, '<strong class="text-[#f7f0e2] font-semibold">$1</strong>')
    .replace(/(^|[^*\w])\*([^*\n]+?)\*(?!\*)/g, '$1<em class="text-[#dfd6c3] italic">$2</em>')
    .replace(
      /`([^`\n]+?)`/g,
      '<code class="px-1 py-0.5 bg-[#0e1014] border border-[#c88b3a]/25 text-[#ffcf7a] text-[0.9em] font-mono">$1</code>'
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
        <polygon points="50,5 89,27 89,73 50,95 11,73 11,27" fill="${fillBg}" stroke="${strokeColor}" stroke-width="2.4" stroke-linejoin="round" />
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

// Карта локаций в стиле бумажной карты-раскладушки (пунктиры + таблички-указатели)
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
    <div class="grimoire-card ds-map-card p-4 space-y-3">
      <div class="flex items-center justify-between border-b border-[#c88b3a]/25 pb-2">
        <div class="flex items-center gap-2">
          <svg class="w-3.5 h-3.5 text-[#c88b3a]" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8"><polygon points="1 6 1 22 8 18 16 22 23 18 23 2 16 6 8 2 1 6"/><line x1="8" y1="2" x2="8" y2="18"/><line x1="16" y1="6" x2="16" y2="22"/></svg>
          <h3 class="font-display text-xs uppercase tracking-[0.2em] text-[#c88b3a]">${t('journeyMapTitle')}</h3>
        </div>
        <span class="text-[10px] font-mono text-[#9c9484]">${list.length}</span>
      </div>
      <div class="relative pl-6 space-y-2.5 max-h-56 overflow-y-auto pr-1">
        <div class="ds-map-trail" aria-hidden="true"></div>
        ${list
          .map((loc, idx) => {
            const isCurrent = activeName
              ? loc.name.toLowerCase() === activeName.toLowerCase()
              : idx === list.length - 1;
            return `
              <div class="relative">
                <span class="absolute -left-[20px] top-1/2 -translate-y-1/2 w-3 h-3 rotate-45 border ${
                  isCurrent
                    ? 'bg-[#c88b3a] border-[#ffcf7a] shadow-[0_0_12px_rgba(255,207,122,0.9)] animate-pulse'
                    : 'bg-[#12151a] border-[#d6ccb8]/55'
                }"></span>
                <div class="ds-map-signpost ${isCurrent ? 'ds-map-signpost--current' : ''} flex items-center justify-between gap-2">
                  <div class="min-w-0">
                    <div class="text-xs ${isCurrent ? 'font-display text-[#f6eedc]' : 'font-lore text-sm text-[#cfc6b4]'} truncate">${escapeHtml(loc.name)}</div>
                    <div class="text-[10px] text-[#7f776c]">${escapeHtml(loc.time || '')}${loc.visits > 1 ? ` &bull; &times;${loc.visits}` : ''}</div>
                  </div>
                  ${
                    isCurrent
                      ? `<span class="text-[9px] font-display uppercase tracking-widest px-1.5 py-0.5 border border-[#c88b3a]/65 bg-[#c88b3a]/15 text-[#ffcf7a] shrink-0">${t('hereBadge')}</span>`
                      : ''
                  }
                </div>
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
