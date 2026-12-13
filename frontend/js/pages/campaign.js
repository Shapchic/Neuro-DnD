import { state, getCampaignCheckpointMeta } from '../state.js';
import { t } from '../i18n.js';
import { computeMaxHp, getRaceName, getClassName } from '../characters.js';
import { escapeHtml, crestIcon } from './shared.js';

export function renderPublicRoomsMarkup(roomsList, status = 'idle') {
  if (status === 'loading') {
    return `<div class="py-6 text-center text-xs font-display uppercase tracking-[0.18em] text-[#c88b3a] animate-pulse">${t('searchingRooms')}</div>`;
  }
  if (status === 'unavailable') {
    return `
      <div class="py-5 px-4 bg-[#0e1014]/85 border border-[#c88b3a]/20 text-center space-y-1.5">
        <div class="font-display text-xs uppercase tracking-[0.16em] text-[#a9a091]">${t('publicRoomsUnavailable')}</div>
        <p class="font-lore italic text-sm text-[#7f786d]">${t('publicRoomsUnavailableDesc')}</p>
      </div>`;
  }
  if (!Array.isArray(roomsList) || roomsList.length === 0) {
    return `<div class="py-6 text-center font-lore italic text-base text-[#8b8579]">${t('noPublicRooms')}</div>`;
  }

  return `
    <div class="space-y-2.5">
      ${roomsList
        .map((r) => {
          const count =
            typeof r.players_count === 'number'
              ? r.players_count
              : Array.isArray(r.players)
              ? r.players.length
              : 1;
          const maxPlayers = typeof r.max_players === 'number' && r.max_players > 0 ? r.max_players : 4;
          const isFull = count >= maxPlayers;
          return `
            <div class="p-3.5 bg-[#0e1014]/90 border border-[#c88b3a]/20 hover:border-[#c88b3a]/55 transition-colors flex items-center justify-between gap-3">
              <div class="min-w-0">
                <div class="font-display text-sm text-[#f3ead8] truncate">${escapeHtml(r.name || `Room ${r.room_code}`)}</div>
                <div class="flex items-center gap-2 text-[11px] text-[#9c9484] mt-0.5">
                  <span class="font-mono text-[#ffcf7a] tracking-widest">${escapeHtml(r.room_code)}</span>
                  <span>&bull;</span>
                  <span>${t('membersCount')}: ${count}/${maxPlayers}</span>
                </div>
              </div>
              <button
                type="button"
                data-join-public-room="${escapeHtml(r.room_code)}"
                class="btn-ember !py-1.5 !px-3.5 !text-[11px] shrink-0 ${isFull ? 'opacity-45 cursor-not-allowed' : ''}"
                ${isFull ? 'disabled' : ''}
              >
                ${isFull ? t('roomFull') : t('join')}
              </button>
            </div>`;
        })
        .join('')}
    </div>`;
}

export function renderLobbyPlayersMarkup() {
  const room = state.currentRoom;
  const playersInfoList = Array.isArray(room?.players_info) ? room.players_info : [];
  const playersList = playersInfoList.length > 0 ? playersInfoList : (room?.players || []);
  const readySet = new Set(Array.isArray(room?.ready_players) ? room.ready_players : []);
  const activeHero =
    (state.characters || []).find((c) => c.id === state.selectedCharacterId) ||
    (state.characters || [])[0] ||
    null;
  const ready = Boolean(state.isLobbyReady);

  return playersList
    .map((entry, idx) => {
      const info = typeof entry === 'object' && entry !== null ? entry : null;
      const pid = info ? info.player_id : entry;
      const isMe = info
        ? Boolean(info.is_me || (room?.my_player_id && pid === room.my_player_id))
        : Boolean(room?.my_player_id && pid === room.my_player_id);
      const isHost = info
        ? Boolean(info.is_host || (room?.host_player_id && pid === room.host_player_id))
        : Boolean(room?.host_player_id && pid === room.host_player_id);
      const isPlayerReady = isMe ? ready : info ? Boolean(info.ready) : readySet.has(pid);
      const displayName = isMe
        ? activeHero?.name || state.user?.username || t('you')
        : info?.hero_name || info?.username || `${t('companionWord')} #${idx + 1}`;
      const subLabel =
        isMe && activeHero
          ? `${getClassName(activeHero.classId)} • ${getRaceName(activeHero.race)}`
          : info?.hero_class
          ? info.hero_class
          : isMe
          ? state.user?.username || ''
          : t('joinedCampfire');
      const avatarUrl = isMe ? activeHero?.avatarUrl : info?.avatar_url;
      const avatar = avatarUrl
        ? `<img src="${escapeHtml(avatarUrl)}" alt="" class="w-11 h-11 rounded-full object-cover border border-[#c88b3a]/60 shrink-0" />`
        : `<div class="w-11 h-11 rounded-full border border-[#c88b3a]/50 bg-[#151820] flex items-center justify-center font-display text-base text-[#f3ead8] shrink-0">${escapeHtml(displayName.charAt(0).toUpperCase())}</div>`;

      return `
        <div class="p-3.5 bg-[#0e1014]/90 border ${isPlayerReady ? 'border-[#c88b3a]' : 'border-[#c88b3a]/20'} flex items-center justify-between gap-3 transition-colors">
          <div class="flex items-center gap-3 min-w-0">
            ${avatar}
            <div class="min-w-0">
              <div class="font-display text-sm text-[#f3ead8] truncate flex items-center gap-2">
                <span>${escapeHtml(displayName)}</span>
                ${isHost ? `<span class="text-[10px] px-1.5 py-0.5 bg-[#c88b3a]/20 border border-[#c88b3a]/40 text-[#ffcf7a]">${t('host')}</span>` : ''}
              </div>
              <div class="text-xs text-[#9cb3a6] truncate">${escapeHtml(subLabel)}</div>
            </div>
          </div>
          <span class="w-2.5 h-2.5 rounded-full shrink-0 ${isPlayerReady ? 'bg-[#7dd387] shadow-[0_0_8px_#7dd387]' : 'bg-[#6b655c]'}"></span>
        </div>`;
    })
    .join('');
}


export function newGamePage() {
  const characters = state.characters || [];
  const activeCharId = state.selectedCharacterId || characters[0]?.id || null;

  const plotTemplates = [
    {
      title: 'Туманная застава',
      plot: 'Отряд встречает рассвет у заброшенного тракта. В густом тумане вдалеке слышен звон колокола и видны огни чужого лагеря.',
    },
    {
      title: 'Таверна у леса',
      plot: 'Проливной дождь загнал путников в старую придорожную таверну. Хозяин шепчет о пропавшем караване в соседнем лесу.',
    },
    {
      title: 'Поле забытых клятв',
      plot: 'Ветер колышет высокую траву на бескрайнем поле, посреди которого стоит древний межевой камень с высеченным предупреждением.',
    },
    {
      title: 'Осаждённая крепость',
      plot: 'Ночной костёр догорает у каменного моста. За воротами крепости погасли факелы, и стража больше не отвечает на сигналы.',
    },
  ];

  const tones = [
    { value: 'dark_fantasy', label: t('dark'), desc: t('toneDarkDesc') },
    { value: 'epic_fantasy', label: t('epic'), desc: t('toneEpicDesc') },
    { value: 'humorous', label: t('humorous'), desc: t('toneHumorDesc') },
  ];

  const diffs = [
    { value: 'easy', label: t('easy') },
    { value: 'medium', label: t('medium') },
    { value: 'hard', label: t('hard') },
  ];

  return `
    <div class="min-h-screen relative bg-[#0b0d10] text-[#e2d9c8] py-8 px-4 sm:px-6 overflow-hidden page-enter">
      <img src="/assets/art/menu_adventure.webp" alt="" class="fixed inset-0 w-full h-full object-cover pixel-art opacity-35 vivid-art pointer-events-none" />
      <div class="fixed inset-0 bg-gradient-to-b from-[#0b0d10]/75 via-[#0b0d10]/72 to-[#0b0d10]/95 pointer-events-none"></div>

      <div class="relative z-10 max-w-5xl mx-auto">
        <div class="flex items-center justify-between mb-6">
          <button id="back" class="ds-nav-link inline-flex items-center gap-2">&larr; ${t('back')}</button>
          <div class="font-display text-xs uppercase tracking-[0.24em] text-[#c88b3a]">${t('ch1Tag')}</div>
        </div>

        <div class="text-center mb-8">
          <h2 class="font-display text-3xl sm:text-4xl text-[#f3ead8] uppercase tracking-[0.14em]">${t('newGame')}</h2>
          <div class="ornament-divider mt-4"><span class="ornament-diamond"></span></div>
        </div>

        <form id="newGameForm" class="space-y-6">
          <div class="grid lg:grid-cols-12 gap-6">
            <!-- Левая колонка: Название, завязка и шаблоны -->
            <div class="lg:col-span-7 space-y-6">
              <div class="grimoire-card p-6 space-y-5">
                <h3 class="font-display text-base uppercase tracking-[0.18em] text-[#c88b3a] border-b border-[#c88b3a]/20 pb-2">
                  ${t('setPlot')}
                </h3>

                <div>
                  <label class="block text-xs uppercase tracking-[0.14em] text-[#b4ab9c] mb-1.5">${t('campaignName')}</label>
                  <input id="campaignTitle" name="title" type="text" maxlength="120" placeholder="${t('campaignPlaceholder')}" class="ds-input" required />
                </div>

                <div>
                  <label class="block text-xs uppercase tracking-[0.14em] text-[#b4ab9c] mb-1.5">${t('plotAndSetting')}</label>
                  <textarea id="campaignPlot" name="plot" rows="5" placeholder="${t('plotPlaceholder')}" class="ds-input resize-y"></textarea>
                </div>

                <div>
                  <div class="text-[11px] uppercase tracking-[0.16em] text-[#8b8579] mb-2">${t('quickPlotIdeas')}</div>
                  <div class="flex flex-wrap gap-2">
                    ${plotTemplates
                      .map(
                        (tpl, i) =>
                          `<button type="button" data-plot-tpl="${i}" data-tpl-title="${escapeHtml(tpl.title)}" data-tpl-plot="${escapeHtml(tpl.plot)}" class="rpg-tag cursor-pointer">${escapeHtml(tpl.title)}</button>`
                      )
                      .join('')}
                  </div>
                </div>
              </div>

              <!-- Выбор персонажа из профиля (обязательно) -->
              <div class="grimoire-card p-6 space-y-4">
                <div class="flex items-center justify-between border-b border-[#c88b3a]/20 pb-2">
                  <div class="flex items-center gap-2">
                    <h3 class="font-display text-base uppercase tracking-[0.18em] text-[#9cb3a6]">${t('heroForJourney')}</h3>
                    <span class="text-[10px] font-display uppercase tracking-widest px-2 py-0.5 border border-[#c88b3a]/50 text-[#ffcf7a]">${t('requiredBadge')}</span>
                  </div>
                  <button type="button" id="newGameToProfile" class="text-xs text-[#c88b3a] hover:text-[#ffcf7a] underline underline-offset-4">
                    ${characters.length ? t('manageHeroes') : t('createHero')}
                  </button>
                </div>

                ${
                  characters.length > 0
                    ? `<div class="grid sm:grid-cols-2 gap-3">
                        ${characters
                          .map((c) => {
                            const isSel = c.id === activeCharId;
                            return `
                              <label class="hero-roster-card ${isSel ? 'hero-roster-card--active' : ''} p-3 flex items-center gap-3 cursor-pointer">
                                <input type="radio" name="heroId" value="${escapeHtml(c.id)}" class="accent-[#c88b3a]" ${isSel ? 'checked' : ''} required />
                                <div class="min-w-0">
                                  <div class="font-display text-sm text-[#f3ead8] truncate">${escapeHtml(c.name)}</div>
                                  <div class="text-xs text-[#9cb3a6] truncate">${escapeHtml(getClassName(c.classId))} &bull; ${escapeHtml(getRaceName(c.race))}</div>
                                </div>
                              </label>`;
                          })
                          .join('')}
                      </div>`
                    : `<div class="p-5 bg-[#0e1014]/90 border border-[#7a2828]/60 text-center space-y-3">
                        <p class="text-sm text-[#d9c8b4]">${t('needHeroMsg')}</p>
                        <button type="button" id="newGameCreateHeroBtn" class="btn-ember !py-2 !px-5 !text-xs">+ ${t('createHero')}</button>
                      </div>`
                }
              </div>
            </div>

            <!-- Правая колонка: Тон, сложность, приватность -->
            <div class="lg:col-span-5 space-y-6">
              <div class="grimoire-card p-6 space-y-3">
                <h3 class="font-display text-base uppercase tracking-[0.18em] text-[#c88b3a] border-b border-[#c88b3a]/20 pb-2 mb-3">
                  ${t('tone')}
                </h3>
                ${tones
                  .map(
                    (item, idx) => `
                  <label class="block p-3.5 bg-[#0e1014]/90 border border-[#c88b3a]/20 hover:border-[#c88b3a]/60 cursor-pointer transition-colors">
                    <div class="flex items-center gap-2.5">
                      <input type="radio" name="tone" value="${item.value}" class="accent-[#c88b3a]" ${idx === 0 ? 'checked' : ''} />
                      <span class="font-display text-sm uppercase tracking-wider text-[#f3ead8]">${item.label}</span>
                    </div>
                    <p class="text-xs text-[#9c9484] mt-1 pl-6">${item.desc}</p>
                  </label>`
                  )
                  .join('')}
              </div>

              <div class="grimoire-card p-6 space-y-3">
                <h3 class="font-display text-base uppercase tracking-[0.18em] text-[#c88b3a] border-b border-[#c88b3a]/20 pb-2 mb-3">
                  ${t('difficulty')}
                </h3>
                <div class="grid grid-cols-3 gap-2">
                  ${diffs
                    .map(
                      (d) => `
                    <label class="p-3 bg-[#0e1014]/90 border border-[#c88b3a]/20 hover:border-[#c88b3a]/60 cursor-pointer text-center transition-colors">
                      <input type="radio" name="difficulty" value="${d.value}" class="accent-[#c88b3a] mb-1.5" ${d.value === 'medium' ? 'checked' : ''} />
                      <div class="font-display text-xs uppercase tracking-wider text-[#f3ead8]">${d.label}</div>
                    </label>`
                    )
                    .join('')}
                </div>
              </div>

              <div class="grimoire-card p-6 space-y-3">
                <h3 class="font-display text-base uppercase tracking-[0.18em] text-[#c88b3a] border-b border-[#c88b3a]/20 pb-2 mb-3">
                  ${t('roomAccess')}
                </h3>
                <div class="grid grid-cols-2 gap-3">
                  <label class="p-3 bg-[#0e1014]/90 border border-[#c88b3a]/20 cursor-pointer flex items-center gap-2">
                    <input type="radio" name="roomVisibility" value="public" class="accent-[#c88b3a]" checked />
                    <span class="text-xs uppercase tracking-wider text-[#e2d9c8]">${t('publicRoom')}</span>
                  </label>
                  <label class="p-3 bg-[#0e1014]/90 border border-[#c88b3a]/20 cursor-pointer flex items-center gap-2">
                    <input type="radio" name="roomVisibility" value="private" class="accent-[#c88b3a]" />
                    <span class="text-xs uppercase tracking-wider text-[#e2d9c8]">${t('byCodeRoom')}</span>
                  </label>
                </div>
              </div>
            </div>
          </div>

          <div class="flex justify-center pt-2">
            <button type="submit" class="btn-ember !px-10 !py-3.5 ${characters.length === 0 ? 'opacity-50 cursor-not-allowed' : ''}">${t('createRoom')}</button>
          </div>
        </form>
      </div>
    </div>`;
}

export function joinRoomPage() {
  const characters = state.characters || [];
  const activeCharId = state.selectedCharacterId || characters[0]?.id || null;

  return `
    <div class="min-h-screen relative bg-[#0b0d10] text-[#e2d9c8] py-8 px-4 sm:px-6 overflow-hidden page-enter">
      <img src="/assets/art/menu_campfire.webp" alt="" class="fixed inset-0 w-full h-full object-cover pixel-art opacity-40 vivid-art pointer-events-none" />
      <div class="fixed inset-0 bg-gradient-to-b from-[#0b0d10]/70 via-[#0b0d10]/65 to-[#0b0d10]/95 pointer-events-none"></div>

      <div class="relative z-10 max-w-xl mx-auto">
        <div class="flex items-center justify-between mb-6">
          <button id="back" class="ds-nav-link inline-flex items-center gap-2">&larr; ${t('back')}</button>
          <span class="font-display text-xs uppercase tracking-[0.24em] text-[#c88b3a]">${t('ch2Tag')}</span>
        </div>

        <div class="grimoire-card p-8 sm:p-10 space-y-6">
          <div class="text-center">
            <div class="w-12 h-12 mx-auto mb-4 flex items-center justify-center border border-[#c88b3a]/50 bg-[#0b0d10]/80 text-[#c88b3a]">
              ${crestIcon('w-6 h-6')}
            </div>
            <h2 class="font-display text-2xl sm:text-3xl text-[#f3ead8] uppercase tracking-widest">${t('joinRoom')}</h2>
            <p class="font-lore italic text-lg text-[#a9a091] mt-1">${t('enterRoomCode')}</p>
            <div class="ornament-divider mt-4"><span class="ornament-diamond"></span></div>
          </div>

          <div class="space-y-4">
            <input
              id="roomCode"
              type="text"
              placeholder="ABCD"
              maxlength="4"
              class="ds-input !py-4 text-3xl font-mono text-center tracking-[0.42em] uppercase"
            />

            ${
              characters.length > 0
                ? `<div>
                    <label class="block text-[11px] uppercase tracking-[0.14em] text-[#9c9484] mb-1.5">${t('heroForJoin')}</label>
                    <select id="joinHeroSelect" class="ds-select !py-2.5 !text-sm">
                      ${characters
                        .map(
                          (c) =>
                            `<option value="${escapeHtml(c.id)}" ${c.id === activeCharId ? 'selected' : ''}>${escapeHtml(c.name)} (${escapeHtml(getClassName(c.classId))})</option>`
                        )
                        .join('')}
                    </select>
                  </div>`
                : ''
            }

            <button type="button" id="joinByCode" class="btn-ember w-full !py-3.5">${t('join')}</button>
          </div>
        </div>

        <!-- Публичные комнаты -->
        <div class="grimoire-card p-6 sm:p-7 mt-6 space-y-4">
          <div class="flex items-center justify-between border-b border-[#c88b3a]/20 pb-2.5">
            <div>
              <h3 class="font-display text-sm uppercase tracking-[0.2em] text-[#c88b3a]">${t('publicRooms')}</h3>
              <p class="text-[11px] text-[#8b8579] mt-0.5">${t('publicRoomsSub')}</p>
            </div>
            <button type="button" id="refreshPublicRoomsBtn" class="btn-iron !py-1.5 !px-3 !text-[11px] shrink-0">${t('refreshBtn')}</button>
          </div>
          <div id="publicRoomsHost">
            ${renderPublicRoomsMarkup(state.rooms, 'loading')}
          </div>
        </div>
      </div>
    </div>`;
}

export function savedCampaignsPage() {
  const hasCampaigns = state.campaigns && state.campaigns.length > 0;
  return `
    <div class="min-h-screen relative bg-[#0b0d10] text-[#e2d9c8] py-8 px-4 sm:px-6 overflow-hidden page-enter">
      <img src="/assets/art/menu_chronicles.webp" alt="" class="fixed inset-0 w-full h-full object-cover pixel-art opacity-35 vivid-art pointer-events-none" />
      <div class="fixed inset-0 bg-gradient-to-b from-[#0b0d10]/75 via-[#0b0d10]/72 to-[#0b0d10]/95 pointer-events-none"></div>

      <div class="relative z-10 max-w-6xl mx-auto">
        <div class="flex items-center justify-between mb-6">
          <button id="back" class="ds-nav-link inline-flex items-center gap-2">&larr; ${t('back')}</button>
          <button id="toNewGameTop" class="btn-ember !py-2 !px-4 !text-xs">+ ${t('newGame')}</button>
        </div>

        <div class="text-center mb-10">
          <p class="font-display text-xs uppercase tracking-[0.28em] text-[#c88b3a] mb-2">${t('ch3Tag')}</p>
          <h2 class="font-display text-3xl sm:text-4xl text-[#f3ead8] uppercase tracking-[0.14em]">${t('continue')}</h2>
          <div class="ornament-divider mt-4"><span class="ornament-diamond"></span></div>
        </div>

        ${
          hasCampaigns
            ? `
          <div class="grid md:grid-cols-2 lg:grid-cols-3 gap-6">
            ${state.campaigns
              .map((c) => {
                const cp = getCampaignCheckpointMeta(c.id);
                const cpTime = cp?.savedAt
                  ? new Date(cp.savedAt).toLocaleString([], { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' })
                  : null;
                const turns = cp?.sceneHistory?.length || 0;
                return `
              <div class="grimoire-card grimoire-book-card p-6 flex flex-col justify-between gap-5">
                <div>
                  <div class="flex items-center justify-between gap-2 mb-1.5">
                    <span class="font-display text-[10px] uppercase tracking-[0.2em] text-[#c88b3a]">${t('chronicleWord')}</span>
                    ${cpTime ? `<span class="text-[10px] text-[#9cb3a6]">${t('checkpointWord')} • ${escapeHtml(cpTime)}</span>` : ''}
                  </div>
                  <h3 class="font-display text-xl text-[#f3ead8] tracking-wider truncate">${escapeHtml(c.name)}</h3>
                  <div class="flex flex-wrap gap-2 mt-3">
                    <span class="rpg-tag">${escapeHtml(t(c.tone))}</span>
                    <span class="rpg-tag">${escapeHtml(t(c.difficulty))}</span>
                    ${turns > 0 ? `<span class="rpg-tag">${t('entriesWord')}: ${turns}</span>` : ''}
                  </div>
                </div>
                <div class="flex items-center gap-2 pt-3 border-t border-[#c88b3a]/15">
                  <button type="button" data-action="select-campaign" data-id="${escapeHtml(c.id)}" class="btn-ember flex-1 !py-2 !text-xs">${t('continue')}</button>
                  <button type="button" data-action="open-checkpoints" data-id="${escapeHtml(c.id)}" data-name="${escapeHtml(c.name)}" class="btn-iron !py-2 !px-2.5 !text-[11px]" title="${t('checkpointsBtn')}">${t('pointsBtn')}${cp?.count ? ` (${cp.count})` : ''}</button>
                  <button type="button" data-action="delete-campaign" data-id="${escapeHtml(c.id)}" class="btn-iron !py-2 !px-3 !text-xs hover:!border-[#b53838] hover:!text-[#e07070]" title="Удалить">
                    <svg class="w-4 h-4" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><polyline points="3 6 5 6 21 6"/><path d="M19 6l-1 14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2L5 6"/><path d="M10 11v6"/><path d="M14 11v6"/><path d="M9 6V4a1 1 0 0 1 1-1h4a1 1 0 0 1 1 1v2"/></svg>
                  </button>
                </div>
              </div>`;
              })
              .join('')}
          </div>`
            : `
          <div class="grimoire-card max-w-xl mx-auto p-12 text-center space-y-4">
            <div class="w-12 h-12 mx-auto flex items-center justify-center border border-[#c88b3a]/40 text-[#c88b3a]">
              ${crestIcon('w-6 h-6')}
            </div>
            <h3 class="font-display text-2xl text-[#f3ead8] uppercase tracking-wider">${t('noSavedCampaigns')}</h3>
            <p class="font-lore text-lg text-[#a9a091]">${t('startNewGame')}</p>
            <div class="pt-2">
              <button id="toNewGame" class="btn-ember">${t('newGame')}</button>
            </div>
          </div>`
        }
      </div>
    </div>`;
}

export function lobbyPage() {
  const room = state.currentRoom;
  const camp = state.currentCampaign;
  const activeHero =
    (state.characters || []).find((c) => c.id === state.selectedCharacterId) ||
    (state.characters || [])[0] ||
    null;
  const playersList = (room?.players_info?.length ? room.players_info : room?.players) || [];
  const lobbyMsgs = state.lobbyMessages || [];
  const ready = Boolean(state.isLobbyReady);
  const isRoomHost = !room || Boolean(room.is_host) || Boolean(room.host_player_id && room.host_player_id === room.my_player_id);
  const canStart = isRoomHost ? ready : Boolean(room?.started);
  const startLabel = isRoomHost ? t('startGame') : room?.started ? t('startGame') : 'Ожидание хоста...';

  return `
    <div class="min-h-screen relative bg-[#0b0d10] text-[#e2d9c8] py-8 px-4 sm:px-6 overflow-hidden page-enter">
      <img src="/assets/art/menu_campfire.webp" alt="" class="fixed inset-0 w-full h-full object-cover pixel-art opacity-35 vivid-art pointer-events-none" />
      <div class="fixed inset-0 bg-gradient-to-b from-[#0b0d10]/75 via-[#0b0d10]/72 to-[#0b0d10]/95 pointer-events-none"></div>

      <div class="relative z-10 max-w-6xl mx-auto space-y-6">
        <div class="flex items-center justify-between">
          <button id="back" class="ds-nav-link inline-flex items-center gap-2">&larr; ${t('back')}</button>
          <span class="font-display text-xs uppercase tracking-[0.24em] text-[#c88b3a]">${t('ch2Tag')}</span>
        </div>

        <!-- Шапка комнаты с кодом -->
        <div class="grimoire-card p-6 sm:p-7 flex flex-col md:flex-row md:items-center justify-between gap-5">
          <div>
            <div class="font-display text-[11px] uppercase tracking-[0.22em] text-[#9cb3a6] mb-1">${t('campBeforeJourney')}</div>
            <h2 class="font-display text-2xl sm:text-3xl text-[#f3ead8] tracking-wider">
              ${escapeHtml(room?.name || camp?.name || t('campaignName'))}
            </h2>
            <div class="flex flex-wrap items-center gap-3 mt-2 text-xs text-[#a9a091]">
              ${camp?.tone ? `<span id="lobbyToneTag" class="rpg-tag">${escapeHtml(t(camp.tone))}</span>` : ''}
              ${camp?.difficulty ? `<span id="lobbyDiffTag" class="rpg-tag">${escapeHtml(t(camp.difficulty))}</span>` : ''}
            </div>
          </div>

          <div class="flex items-center gap-3 bg-[#0d1015]/90 border border-[#c88b3a]/40 px-4 py-3">
            <div>
              <div class="text-[10px] font-display uppercase tracking-[0.2em] text-[#9c9484]">${t('roomCodeLabel')}</div>
              <div id="lobbyRoomCode" class="font-mono text-2xl tracking-[0.28em] text-[#ffcf7a] font-bold">
                ${escapeHtml(room?.room_code || '____')}
              </div>
            </div>
            <button type="button" id="copyRoomCodeBtn" class="btn-iron !py-2 !px-3 !text-xs">${t('copyBtn')}</button>
          </div>
        </div>

        <div class="grid lg:grid-cols-12 gap-6">
          <!-- Левая колонка: Отряд у костра -->
          <div class="lg:col-span-4 space-y-6">
            <div class="grimoire-card p-6 space-y-5">
              <div class="flex items-center justify-between border-b border-[#c88b3a]/20 pb-2 gap-2">
                <h3 class="font-display text-base uppercase tracking-[0.18em] text-[#c88b3a]">
                  ${t('players')} (<span id="lobbyPlayersCount">${playersList.length}</span>/4)
                </h3>
                <div class="flex items-center gap-2">
                  <span class="inline-flex items-center gap-1.5 text-[10px] uppercase tracking-wider text-[#9cb3a6]">
                    <span class="w-1.5 h-1.5 rounded-full bg-[#7dd387] animate-pulse"></span>
                    ${state.language === 'en' ? 'Live' : 'В сети'}
                  </span>
                  <button type="button" id="refreshLobbyBtn" class="text-[11px] text-[#9c9484] hover:text-[#ffcf7a] px-1" title="Обновить состав отряда">&#x21bb;</button>
                </div>
              </div>

              <div id="lobbyPlayersHost" class="space-y-3">
                ${renderLobbyPlayersMarkup()}
              </div>

              <button type="button" id="toggleReady" class="${ready ? 'btn-ember' : 'btn-iron'} w-full">
                ${ready ? `${t('ready')} ✓` : t('notReady')}
              </button>
            </div>
          </div>

          <!-- Правая колонка: Настройки похода + Чат лобби -->
          <div class="lg:col-span-8 space-y-6">
            <div class="grimoire-card p-6 space-y-5">
              <div class="grid md:grid-cols-2 gap-6">
                <!-- Сводка кампании и героя -->
                <div class="space-y-4">
                  <h3 class="font-display text-base uppercase tracking-[0.18em] text-[#9cb3a6] border-b border-[#c88b3a]/20 pb-2">
                    ${t('campaignSettings')}
                  </h3>

                  <div>
                    <label class="block text-xs uppercase tracking-[0.12em] text-[#9c9484] mb-1.5">${t('tone')}</label>
                    <select id="lobbyTone" class="ds-select !py-2 !text-sm ${isRoomHost ? '' : 'opacity-65 cursor-not-allowed'}" ${isRoomHost ? '' : 'disabled'}>
                      <option value="dark_fantasy" ${camp?.tone === 'dark_fantasy' ? 'selected' : ''}>${t('dark')}</option>
                      <option value="epic_fantasy" ${camp?.tone === 'epic_fantasy' ? 'selected' : ''}>${t('epic')}</option>
                      <option value="humorous" ${camp?.tone === 'humorous' ? 'selected' : ''}>${t('humorous')}</option>
                    </select>
                  </div>

                  <div>
                    <label class="block text-xs uppercase tracking-[0.12em] text-[#9c9484] mb-1.5">${t('difficulty')}</label>
                    <select id="lobbyDifficulty" class="ds-select !py-2 !text-sm ${isRoomHost ? '' : 'opacity-65 cursor-not-allowed'}" ${isRoomHost ? '' : 'disabled'}>
                      <option value="easy" ${camp?.difficulty === 'easy' ? 'selected' : ''}>${t('easy')}</option>
                      <option value="medium" ${!camp?.difficulty || camp?.difficulty === 'medium' ? 'selected' : ''}>${t('medium')}</option>
                      <option value="hard" ${camp?.difficulty === 'hard' ? 'selected' : ''}>${t('hard')}</option>
                    </select>
                  </div>

                  ${
                    activeHero
                      ? `<div class="p-3.5 bg-[#0e1014]/90 border border-[#c88b3a]/20">
                          <div class="text-[10px] font-display uppercase tracking-[0.18em] text-[#c88b3a] mb-1">${t('yourHeroLabel')}</div>
                          <div class="font-display text-sm text-[#f3ead8]">${escapeHtml(activeHero.name)}</div>
                          <div class="text-xs text-[#9cb3a6]">${escapeHtml(getClassName(activeHero.classId))} &bull; HP ${computeMaxHp(activeHero.classId, activeHero.stats)}</div>
                        </div>`
                      : ''
                  }
                </div>

                <!-- Чат у костра -->
                <div class="flex flex-col">
                  <h3 class="font-display text-base uppercase tracking-[0.18em] text-[#9cb3a6] border-b border-[#c88b3a]/20 pb-2 mb-4">
                    ${t('chat')}
                  </h3>
                  <div id="lobbyChatBox" class="bg-[#0b0d10]/90 border border-[#c88b3a]/15 h-52 p-3.5 mb-3 overflow-y-auto space-y-2.5 text-sm">
                    <div class="text-[#c88b3a] italic text-xs">${t('system')}: ${t('youJoined')}</div>
                    ${lobbyMsgs
                      .map(
                        (m) => `
                      <div>
                        <span class="font-display text-xs text-[#9cb3a6]">${escapeHtml(m.sender)}:</span>
                        <span class="text-[#e2d9c8] ml-1">${escapeHtml(m.text)}</span>
                        <span class="text-[10px] text-[#6d675e] ml-1.5">${escapeHtml(m.timestamp)}</span>
                      </div>`
                      )
                      .join('')}
                  </div>
                  <form id="lobbyChatForm" class="flex gap-2">
                    <input id="lobbyMsg" type="text" maxlength="1000" class="ds-input !py-2 !text-sm" placeholder="${t('message')}" />
                    <button type="submit" id="lobbySend" class="btn-ember !py-2 !px-4 !text-xs">&crarr;</button>
                  </form>
                </div>
              </div>
            </div>

            <div class="flex flex-wrap items-center justify-end gap-4">
              <button type="button" id="leave" class="btn-iron">${t('leaveRoom')}</button>
              <button type="button" id="startGame" class="btn-ember ${canStart ? '' : 'opacity-45 cursor-not-allowed'}" ${canStart ? '' : 'disabled'}>
                ${startLabel}
              </button>
            </div>
          </div>
        </div>
      </div>
    </div>`;
}
