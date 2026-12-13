import { state, listCampaignCheckpoints } from '../state.js';
import { t } from '../i18n.js';
import {
  renderPlayers,
  renderInitiative,
  renderLocationMapMarkup,
  renderHeroInventoryMarkup,
  renderSceneHistoryMarkup,
  renderChatMessagesMarkup,
  renderDiceResultMarkup,
  renderJournalMarkup,
} from '../game.js';
import { renderSceneImageCard } from '../image_display.js';
import { STAT_META, computeMaxHp, getRaceName, getClassName, getStatShort } from '../characters.js';
import { escapeHtml } from './shared.js';

export function gamePage() {
  const camp = state.currentCampaign;
  const room = state.currentRoom;
  const isRoomHost = !room || room.is_host !== false;
  const activeHero =
    (state.characters || []).find((c) => c.id === state.selectedCharacterId) ||
    (state.characters || [])[0] ||
    null;
  const maxHp = activeHero ? computeMaxHp(activeHero.classId, activeHero.stats) : 20;
  const curHp = state.heroCurrentHp !== null ? Math.max(0, Math.min(maxHp, state.heroCurrentHp)) : maxHp;
  const hpPct = Math.round((curHp / maxHp) * 100);
  const cpCount = camp?.id ? listCampaignCheckpoints(camp.id).length : 0;

  const gameIcon = (name) => {
    const icons = {
      attack: '<path d="M14.5 17.5L3 6V3h3l11.5 11.5"/><path d="M13 19l6-6"/><path d="M16 16l4 4"/><path d="M19 21l2-2"/>',
      explore: '<circle cx="12" cy="12" r="9"/><polygon points="16.24 7.76 14.12 14.12 7.76 16.24 9.88 9.88 16.24 7.76"/>',
      negotiate: '<path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z"/>',
      item: '<path d="M6 2L3 6v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2V6l-3-4z"/><line x1="3" y1="6" x2="21" y2="6"/><path d="M16 10a4 4 0 0 1-8 0"/>',
      soundOn: '<polygon points="11 5 6 9 2 9 2 15 6 15 11 19 11 5"/><path d="M15.54 8.46a5 5 0 0 1 0 7.07"/><path d="M19.07 4.93a10 10 0 0 1 0 14.14"/>',
      soundOff: '<polygon points="11 5 6 9 2 9 2 15 6 15 11 19 11 5"/><line x1="23" y1="9" x2="17" y2="15"/><line x1="17" y1="9" x2="23" y2="15"/>',
      gear: '<circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 1 1-4 0v-.09a1.65 1.65 0 0 0-1-1.51 1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 1 1 0-4h.09a1.65 1.65 0 0 0 1.51-1 1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06a1.65 1.65 0 0 0 1.82.33H9a1.65 1.65 0 0 0 1-1.51V3a2 2 0 1 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82V9c0 .66.39 1.26 1 1.51.31.13.66.16 1 .16H21a2 2 0 1 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1z"/>',
    };
    return `<svg class="w-4 h-4 shrink-0" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round">${icons[name] || ''}</svg>`;
  };

  const heroCard = activeHero
    ? `
      <div id="heroCardPanel" class="grimoire-card p-4 space-y-4 transition-shadow">
        <div class="flex items-center gap-3 min-w-0">
          ${
            activeHero.avatarUrl
              ? `<img src="${escapeHtml(activeHero.avatarUrl)}" alt="" class="w-12 h-12 rounded-full object-cover border border-[#c88b3a]/60 shrink-0" />`
              : `<div class="w-12 h-12 rounded-full border border-[#c88b3a]/60 bg-[#14171d] flex items-center justify-center font-display text-lg text-[#f3ead8] shrink-0">${escapeHtml(activeHero.name.charAt(0).toUpperCase())}</div>`
          }
          <div class="min-w-0 flex-1">
            <div class="font-display text-sm text-[#f3ead8] truncate">${escapeHtml(activeHero.name)}</div>
            <div class="text-[11px] text-[#9cb3a6] truncate">${escapeHtml(getClassName(activeHero.classId))} &bull; ${escapeHtml(getRaceName(activeHero.race))}</div>
          </div>
        </div>

        <div>
          <div class="flex items-center justify-between text-xs mb-1.5">
            <span class="uppercase tracking-widest text-[10px] text-[#b4ab9c]">${t('healthLabel')}</span>
            <span id="heroHpText" class="font-mono text-xs text-[#f3ead8]">${curHp} / ${maxHp} HP</span>
          </div>
          <div class="ds-hp-track">
            <div id="heroHpTrail" class="ds-hp-trail" style="width:${hpPct}%"></div>
            <div id="heroHpBar" data-prev-hp="${curHp}" class="ds-hp-fill" style="width:${hpPct}%"></div>
          </div>
        </div>

        <div class="grid grid-cols-4 gap-1.5 text-center">
          ${STAT_META.map(
            (st) => `
            <div class="py-1.5 px-1 bg-[#0e1014] border border-[#c88b3a]/15 min-w-0">
              <div class="text-[9px] uppercase tracking-wider text-[#8b8579] truncate">${escapeHtml(getStatShort(st))}</div>
              <div class="font-mono text-xs text-[#e2d9c8]">${activeHero.stats?.[st.key] ?? 10}</div>
            </div>`
          ).join('')}
        </div>

        <div>
          <div class="text-[10px] font-display uppercase tracking-[0.18em] text-[#c88b3a] mb-1.5">${t('inventory')}</div>
          <ul id="heroInventoryList" class="space-y-1 text-xs text-[#cfc7b8] max-h-28 overflow-y-auto">
            ${renderHeroInventoryMarkup(activeHero)}
          </ul>
        </div>
      </div>`
    : '';

  return `
    <div class="min-h-screen bg-[#0b0d10] text-[#e2d9c8] relative">
      <!-- Верхняя полоса игры -->
      <header class="ds-navbar sticky top-0 z-30">
        <div class="max-w-[1440px] mx-auto px-3 sm:px-6 h-14 flex items-center justify-between gap-2 sm:gap-4">
          <div class="flex items-center gap-2.5 sm:gap-4 min-w-0">
            <button id="backToLobby" class="ds-nav-link shrink-0">&larr; ${t('lobbyBack')}</button>
            <div class="h-4 w-px bg-[#c88b3a]/25 hidden sm:block"></div>
            <h1 class="font-display text-sm sm:text-lg text-[#f3ead8] tracking-wider truncate">
              ${escapeHtml(room?.name || camp?.name || t('campaignName'))}
            </h1>
          </div>

          <div class="flex items-center gap-1.5 sm:gap-3 shrink-0">
            <button type="button" id="gameBonfireSound" class="btn-iron !py-2 !px-2.5" title="${state.ambienceEnabled ? t('bonfireOn') : t('bonfireOff')}">
              ${gameIcon(state.ambienceEnabled ? 'soundOn' : 'soundOff')}
            </button>
            <button type="button" id="toggleLangBtn" class="btn-iron !py-2 !px-2.5 !text-[11px] font-mono" title="${t('languageSettings')}">
              ${state.language === 'en' ? 'EN' : 'RU'}
            </button>
            <button type="button" id="openSettings" class="btn-iron !py-2 !px-2.5" title="${t('settings')}">
              ${gameIcon('gear')}
            </button>
            <button type="button" id="openCheckpointsBtn" class="btn-iron !py-2 !px-2.5 sm:!px-3 !text-[10px] sm:!text-[11px]" title="${t('checkpointsBtn')}">
              <span class="hidden sm:inline">${t('checkpointsBtn')} </span>(<span id="checkpointsCountBadge">${cpCount}</span>)
            </button>
            ${
              isRoomHost
                ? `<button type="button" id="saveCheckpointBtn" class="btn-ember !py-2 !px-2.5 sm:!px-3.5 !text-[10px] sm:!text-[11px]">
              <span class="sm:hidden">${state.language === 'en' ? '+ CP' : '+ Точка'}</span>
              <span class="hidden sm:inline">${t('saveCheckpoint')}</span>
            </button>`
                : ''
            }
          </div>
        </div>
      </header>

      <!-- Мобильные вкладки игрового экрана (< lg) -->
      <div class="lg:hidden sticky top-14 z-20 bg-[#0d1015]/95 border-b border-[#c88b3a]/25 px-3 py-2">
        <div class="grid grid-cols-3 gap-2 max-w-xl mx-auto">
          <button type="button" data-game-tab="scene" class="btn-ember !py-1.5 !px-2 !text-[11px]">${t('tabScene')}</button>
          <button type="button" data-game-tab="hero" class="btn-iron !py-1.5 !px-2 !text-[11px]">${t('tabHero')}</button>
          <button type="button" data-game-tab="chat" class="btn-iron !py-1.5 !px-2 !text-[11px]">${t('tabChat')}</button>
        </div>
      </div>

      <!-- 3-колоночный игровой экран -->
      <main class="max-w-[1440px] mx-auto px-3 sm:px-6 py-4 sm:py-5 grid lg:grid-cols-12 gap-5 items-start">
        <!-- Левая колонка: Герой, Карта пути, Отряд, Инициатива -->
        <aside data-game-panel="hero" class="hidden lg:block lg:col-span-3 space-y-5 order-2 lg:order-1 min-w-0">
          ${heroCard}
          <div id="locationMapHost">${renderLocationMapMarkup()}</div>
          <div id="playersHost">${renderPlayers()}</div>
          <div id="initiativeHost">${renderInitiative()}</div>
        </aside>

        <!-- Центр: Иллюстрация сцены, Повествование, Действия -->
        <section data-game-panel="scene" class="lg:col-span-6 space-y-5 order-1 lg:order-2 min-w-0">
          <div id="sceneImageHost">${renderSceneImageCard()}</div>

          <div class="grimoire-card overflow-hidden">
            <div class="px-5 py-3 border-b border-[#c88b3a]/20 flex items-center justify-between gap-2">
              <span class="font-display text-xs uppercase tracking-[0.2em] text-[#c88b3a]">${t('sceneChronicle')}</span>
              ${camp?.tone ? `<span class="text-[11px] text-[#8b8579] truncate">${escapeHtml(t(camp.tone))}</span>` : ''}
            </div>
            <div id="sceneBox" class="p-4 sm:p-5 h-[44vh] min-h-[260px] overflow-y-auto">
              ${renderSceneHistoryMarkup()}
            </div>
          </div>

          <!-- Панель действий -->
          <div class="grimoire-card p-3.5 sm:p-4 space-y-3">
            <div class="grid grid-cols-2 sm:grid-cols-4 gap-2">
              ${[
                { label: t('attack'), icon: 'attack' },
                { label: t('explore'), icon: 'explore' },
                { label: t('negotiate'), icon: 'negotiate' },
                { label: t('useItem'), icon: 'item' },
              ]
                .map(
                  (a) =>
                    `<button type="button" data-quick="${escapeHtml(a.label)}" class="btn-iron !py-2.5 !px-3 !text-[11px] !tracking-[0.1em] min-w-0">
                      <span class="text-[#c88b3a]">${gameIcon(a.icon)}</span>
                      <span class="truncate">${escapeHtml(a.label)}</span>
                    </button>`
                )
                .join('')}
            </div>

            <div class="flex gap-2">
              <input id="gameInput" type="text" placeholder="${t('enterAction')}" class="ds-input min-w-0" />
              <button type="button" id="gameSend" class="btn-ember !px-4 sm:!px-6 shrink-0">${t('send')}</button>
            </div>
          </div>
        </section>

        <!-- Правая колонка: Проверки Мастера, Чат отряда, Журнал -->
        <aside data-game-panel="chat" class="hidden lg:block lg:col-span-3 space-y-5 order-3 min-w-0">
          <!-- Блок проверок Мастера (без ручного выбора куба игроком) -->
          <div class="grimoire-card p-4 space-y-3">
            <div class="flex items-center justify-between border-b border-[#c88b3a]/20 pb-2">
              <h3 class="font-display text-xs uppercase tracking-[0.2em] text-[#c88b3a]">${t('fateCheck')}</h3>
              <span class="text-[10px] text-[#8b8579] uppercase tracking-wider">${t('masterLabel')}</span>
            </div>
            <div id="diceResultHost">${renderDiceResultMarkup()}</div>
          </div>

          <!-- Чат отряда -->
          <div class="grimoire-card overflow-hidden">
            <div class="px-4 py-2.5 border-b border-[#c88b3a]/20">
              <h3 class="font-display text-xs uppercase tracking-[0.2em] text-[#9cb3a6]">${t('chat')}</h3>
            </div>
            <div id="chatBox" class="p-4 h-56 overflow-y-auto space-y-2.5 text-xs">
              ${renderChatMessagesMarkup()}
            </div>
            <div class="p-3 border-t border-[#c88b3a]/15 flex gap-2">
              <input id="chatInput" type="text" placeholder="${t('message')}" class="ds-input !py-1.5 !text-xs min-w-0" />
              <button type="button" id="chatSend" class="btn-ember !py-1.5 !px-3 !text-xs shrink-0">&crarr;</button>
            </div>
          </div>

          <!-- Журнал событий -->
          <div class="grimoire-card p-4 space-y-3">
            <h3 class="font-display text-xs uppercase tracking-[0.2em] text-[#9cb3a6] border-b border-[#c88b3a]/20 pb-2">${t('journal')}</h3>
            <div id="journalBox" class="space-y-2 max-h-40 overflow-y-auto">
              ${renderJournalMarkup()}
            </div>
          </div>
        </aside>
      </main>
      <div id="modals"></div>
    </div>`;
}
