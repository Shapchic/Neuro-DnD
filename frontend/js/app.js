import {
  state,
  storage,
  applyTheme,
  loadSavedPreferences,
  saveScenePreference,
  saveAudioPreferences,
  saveLanguagePreference,
  saveActiveSession,
  loadActiveSession,
  saveCampaignCheckpoint,
  restoreCampaignCheckpoint,
  deleteCampaignCheckpoint,
  deleteCampaignCheckpointSlot,
  listCampaignCheckpoints,
  buildCheckpointPayload,
  mergeServerCheckpoints,
} from './state.js';
import { api } from './api.js';
import { t, HERO_SCENES } from './i18n.js';
import {
  pages,
  TUTORIAL_NOTES,
  renderTutorialNotesMarkup,
  renderProfileSheetMarkup,
  renderCharacterSlotsMarkup,
  renderDraftAvatarMarkup,
  renderDraftTagsMarkup,
  renderDraftStatsMarkup,
  renderDraftListsMarkup,
  renderPublicRoomsMarkup,
  renderLobbyPlayersMarkup,
} from './pages.js';
import {
  rollDice,
  generateCurrentSceneIllustration,
  sendAction,
  sendChatMessage,
  syncGameMessagesFromRoom,
  getActiveHero,
  recordVisitedLocation,
  renderHeroInventoryMarkup,
  renderPlayers,
  renderInitiative,
  renderLocationMapMarkup,
  renderSceneHistoryMarkup,
  renderChatMessagesMarkup,
  renderDiceResultMarkup,
  renderJournalMarkup,
} from './game.js';
import {
  openImageLightbox,
  bindSceneImageEvents,
  pushSceneImage,
  updateSceneImageHost,
} from './image_display.js';
import {
  openSettingsModal,
  openCheckpointsModal,
  openConfirmModal,
  openPromptModal,
  openDeathOverlay,
} from './components/modals.js';
import { showToast } from './components/toast.js';
import { sound } from './audio.js';
import { setupGlobalUiSounds } from './sound_bindings.js';
import {
  rememberUsername,
  validateUsernameValue,
  validateEmailValue,
  getPasswordStrength,
  setFieldFeedback,
} from './validation.js';
import {
  computeMaxHp,
  loadCharacters,
  saveCharacters,
  fetchAndSyncCharacters,
  createEmptyDraft,
  getRaceName,
  getClassName,
  getBaseStatsForClass,
  getRemainingBonusPoints,
  autoAllocateStats,
  applyClassAndRaceToDraft,
  normalizeCharacter,
  getFixedTraits,
} from './characters.js';

function qs(sel, root = document) {
  return root.querySelector(sel);
}

function on(id, evt, handler) {
  const el = document.getElementById(id);
  if (el) el.addEventListener(evt, handler);
}

const RESTORABLE_PAGES = new Set([
  'landing',
  'login',
  'register',
  'new-game',
  'join-room',
  'saved-campaigns',
  'profile',
  'create-character',
  'lobby',
  'game',
  'settings',
  'tutorial',
]);

function getPageFromHash() {
  const raw = window.location.hash.replace(/^#\/?/, '').trim();
  if (!raw || !RESTORABLE_PAGES.has(raw)) return null;
  if (!state.user && ['new-game', 'saved-campaigns', 'profile', 'create-character', 'lobby', 'game'].includes(raw)) {
    return 'login';
  }
  if (raw === 'create-character' && !state.characterDraft) {
    state.characterDraft = createEmptyDraft('knight');
  }
  if ((raw === 'lobby' || raw === 'game') && !state.currentRoom && !state.currentCampaign) {
    return 'landing';
  }
  return raw;
}

let lobbyPollTimer = null;
let activeUpdateGamePanels = null;

function stopLobbyPolling() {
  if (lobbyPollTimer) {
    clearInterval(lobbyPollTimer);
    lobbyPollTimer = null;
  }
}

function resetCampaignSessionState() {
  state.chatMessages = [];
  state.journalEntries = [];
  state.pendingCheck = null;
  state.initiativeOrder = [];
  state.diceRoll = null;
  state.heroCurrentHp = null;
  state.currentSceneImage = null;
  state.currentSceneCaption = '';
  state.visitedLocations = [];
  state.currentLocationName = '';
  state.justDied = false;
  state.sceneImages = [];
  state.activeSceneImageId = null;
  state.activeEnemyVisual = null;
  state.sceneHistory = [];
}

function isPlayerReadyInRoom(room) {
  if (!room) return false;
  if (Array.isArray(room.players_info)) {
    const me = room.players_info.find((p) => p && p.is_me);
    if (me) return Boolean(me.ready);
  }
  if (room.my_player_id && Array.isArray(room.ready_players)) {
    return room.ready_players.includes(room.my_player_id);
  }
  return false;
}

function getActiveHeroRoomMeta() {
  const hero = getActiveHero();
  if (!hero) return null;
  const maxHp = computeMaxHp(hero.classId, hero.stats);
  const curHp = state.heroCurrentHp !== null ? Math.max(0, Math.min(maxHp, state.heroCurrentHp)) : maxHp;
  return {
    hero_name: hero.name || null,
    hero_class: getClassName(hero.classId),
    avatar_url: hero.avatarUrl || null,
    hp: curHp,
    max_hp: maxHp,
  };
}

function applySharedRoomSceneState(room, isRollback = false) {
  const ss = room?.scene_state;
  if (!ss || typeof ss !== 'object') return false;
  let changed = false;

  if (Object.prototype.hasOwnProperty.call(ss, 'scene_caption')) {
    const nextCaption = ss.scene_caption || '';
    if (nextCaption !== state.currentSceneCaption) {
      state.currentSceneCaption = nextCaption;
      changed = true;
    }
  }
  const hasVisitedList = Array.isArray(ss.visited_locations);
  if (hasVisitedList) {
    const cleanedVisited = ss.visited_locations
      .filter((loc) => loc && typeof loc === 'object' && String(loc.name || '').trim())
      .slice(-20)
      .map((loc) => ({
        name: String(loc.name).trim(),
        time: loc.time || '',
        visits: Number(loc.visits) || 1,
      }));
    if (JSON.stringify(cleanedVisited) !== JSON.stringify(state.visitedLocations || [])) {
      state.visitedLocations = cleanedVisited;
      changed = true;
    }
  }
  if (Object.prototype.hasOwnProperty.call(ss, 'location_name')) {
    const nextLoc = ss.location_name || '';
    if (nextLoc) {
      if (hasVisitedList) {
        if (nextLoc !== state.currentLocationName) {
          state.currentLocationName = nextLoc;
          changed = true;
        }
      } else if (isRollback) {
        const list = Array.isArray(state.visitedLocations) ? state.visitedLocations : [];
        const matchIdx = list.findIndex((loc) => String(loc?.name || '').toLowerCase() === nextLoc.toLowerCase());
        const trimmed = matchIdx >= 0
          ? list.slice(0, matchIdx + 1)
          : [{ name: nextLoc, time: '', visits: 1 }];
        if (nextLoc !== state.currentLocationName || JSON.stringify(trimmed) !== JSON.stringify(list)) {
          state.visitedLocations = trimmed;
          state.currentLocationName = nextLoc;
          changed = true;
        }
      } else if (nextLoc !== state.currentLocationName) {
        recordVisitedLocation(nextLoc);
        changed = true;
      }
    } else if (state.currentLocationName || (state.visitedLocations && state.visitedLocations.length > 0)) {
      state.currentLocationName = '';
      state.visitedLocations = [];
      changed = true;
    }
  }
  if (Object.prototype.hasOwnProperty.call(ss, 'scene_image')) {
    const nextImg = ss.scene_image || null;
    if (nextImg) {
      if (nextImg !== state.currentSceneImage) {
        pushSceneImage({
          src: nextImg,
          type: 'location',
          title: ss.location_name || ss.scene_caption || 'Сцена',
        });
        state.currentSceneImage = nextImg;
        changed = true;
      }
    } else if (state.currentSceneImage || (state.sceneImages && state.sceneImages.length > 0) || state.activeSceneImageId) {
      state.currentSceneImage = null;
      state.activeSceneImageId = null;
      state.sceneImages = [];
      changed = true;
    }
  }
  if (Object.prototype.hasOwnProperty.call(ss, 'active_enemy')) {
    const nextEnemy = ss.active_enemy || null;
    if (JSON.stringify(nextEnemy) !== JSON.stringify(state.activeEnemyVisual || null)) {
      state.activeEnemyVisual = nextEnemy;
      changed = true;
    }
  }
  if (Array.isArray(ss.initiative) && JSON.stringify(ss.initiative) !== JSON.stringify(state.initiativeOrder || [])) {
    state.initiativeOrder = ss.initiative;
    changed = true;
  }
  if (Object.prototype.hasOwnProperty.call(ss, 'pending_check')) {
    const nextCheck = ss.pending_check || null;
    if (JSON.stringify(nextCheck) !== JSON.stringify(state.pendingCheck || null)) {
      state.pendingCheck = nextCheck;
      changed = true;
    }
  }
  return changed;
}

async function hydrateCampaignFromServer(campaignId, replaceHistory = false) {
  if (!campaignId) return null;
  const details = await api.getCampaignDetails(campaignId);
  if (details?.meta) {
    state.currentCampaign = details.meta;
  }
  const entries = Array.isArray(details?.journal?.entries) ? details.journal.entries : [];
  const mapped = entries.map((m) => ({
    role: m.role,
    content: m.content,
    sender: m.sender || null,
    time: m.timestamp
      ? new Date(m.timestamp).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })
      : '',
  }));

  const prevNonSystem = (state.sceneHistory || []).filter((h) => h.role !== 'system');
  const mergeWithPrev = () =>
    mapped.map((item, idx) => {
      const prev = prevNonSystem[idx];
      const sameEntry = prev && prev.role === item.role && prev.content === item.content;
      return {
        ...item,
        sender: item.sender || (sameEntry ? prev.sender || null : null),
        image: sameEntry ? prev.image || null : null,
      };
    });

  if (replaceHistory) {
    state.sceneHistory = mergeWithPrev();
    return details;
  }

  if (mapped.length > prevNonSystem.length) {
    state.sceneHistory = mergeWithPrev();
  }
  return details;
}

function renderLobbyChatRows(chatBox, messages) {
  if (!chatBox) return;
  const sysRow = document.createElement('div');
  sysRow.className = 'text-[#c88b3a] italic text-xs';
  sysRow.textContent = `${t('system')}: ${t('youJoined')}`;

  const rows = [sysRow];
  (messages || []).forEach((msg) => {
    const row = document.createElement('div');
    const senderSpan = document.createElement('span');
    senderSpan.className = 'font-display text-xs text-[#9cb3a6]';
    senderSpan.textContent = `${msg.sender}:`;

    const textSpan = document.createElement('span');
    textSpan.className = 'text-[#e2d9c8] ml-1';
    textSpan.textContent = msg.text;

    const timeSpan = document.createElement('span');
    timeSpan.className = 'text-[10px] text-[#6d675e] ml-1.5';
    timeSpan.textContent = msg.timestamp || '';

    row.append(senderSpan, textSpan, timeSpan);
    rows.push(row);
  });

  chatBox.replaceChildren(...rows);
  chatBox.scrollTop = chatBox.scrollHeight;
}

function applyLobbyReadyUi() {
  const btn = qs('#toggleReady');
  if (btn) {
    btn.textContent = state.isLobbyReady ? `${t('ready')} ✓` : t('notReady');
    btn.className = `${state.isLobbyReady ? 'btn-ember' : 'btn-iron'} w-full`;
  }
  const host = qs('#lobbyPlayersHost');
  if (host) host.innerHTML = renderLobbyPlayersMarkup();

  const startBtn = qs('#startGame');
  if (startBtn) {
    const room = state.currentRoom;
    const isRoomHost =
      !room ||
      Boolean(room.is_host) ||
      Boolean(room.host_player_id && room.host_player_id === room.my_player_id);
    const canStart = isRoomHost ? Boolean(state.isLobbyReady) : Boolean(room?.started);
    startBtn.disabled = !canStart;
    startBtn.textContent = isRoomHost
      ? t('startGame')
      : room?.started
      ? t('startGame')
      : 'Ожидание хоста...';
    startBtn.classList.toggle('opacity-45', !canStart);
    startBtn.classList.toggle('cursor-not-allowed', !canStart);
  }
}

async function pollLobbyRoom(notifyManual = false) {
  const activePage = state.currentPage;
  if ((activePage !== 'lobby' && activePage !== 'game') || !state.currentRoom?.room_code) {
    stopLobbyPolling();
    return;
  }
  if (!notifyManual && document.hidden) return;

  try {
    const prevRoom = state.currentRoom;
    const prevSig = JSON.stringify({
      players: prevRoom.players || [],
      ready: prevRoom.ready_players || [],
      info: prevRoom.players_info || [],
      msgs: prevRoom.messages || [],
      started: Boolean(prevRoom.started),
      rev: Number(prevRoom.campaign_rev || 0),
    });
    const prevCount = (prevRoom.players || []).length;
    const prevRev = Number(prevRoom.campaign_rev || 0);
    const prevSceneSig = JSON.stringify(prevRoom.scene_state || {});
    const prevPlayersInfoSig = JSON.stringify(prevRoom.players_info || []);

    const fresh = await api.getRoomDetails(prevRoom.room_code);
    if (!fresh) return;

    state.currentRoom = fresh;
    state.isLobbyReady = isPlayerReadyInRoom(fresh);

    if (activePage === 'lobby') {
      if (!fresh.is_host && fresh.started) {
        const activeHero = getActiveHero();
        if (state.heroCurrentHp === null) {
          state.heroCurrentHp = activeHero ? computeMaxHp(activeHero.classId, activeHero.stats) : 20;
        }
        if (fresh.campaign_id) {
          await hydrateCampaignFromServer(fresh.campaign_id, state.sceneHistory.length === 0).catch(() => {});
        }
        applySharedRoomSceneState(fresh);
        syncGameMessagesFromRoom(fresh);
        if (state.user) {
          api.syncRoomState(fresh.room_code, getActiveHeroRoomMeta() || {}).catch(() => {});
        }
        sound.playChime();
        showToast('Хост начал поход!', 'success', 2600);
        go('game');
        return;
      }

      if (!fresh.is_host && fresh.campaign_id && state.currentCampaign?.id === fresh.campaign_id) {
        const details = await api.getCampaignDetails(fresh.campaign_id).catch(() => null);
        if (details?.meta) {
          state.currentCampaign = details.meta;
          const toneTag = qs('#lobbyToneTag');
          const diffTag = qs('#lobbyDiffTag');
          const toneSel = qs('#lobbyTone');
          const diffSel = qs('#lobbyDifficulty');
          if (toneTag && details.meta.tone) toneTag.textContent = t(details.meta.tone);
          if (diffTag && details.meta.difficulty) diffTag.textContent = t(details.meta.difficulty);
          if (toneSel && details.meta.tone) toneSel.value = details.meta.tone;
          if (diffSel && details.meta.difficulty) diffSel.value = details.meta.difficulty;
        }
      }

      const nextSig = JSON.stringify({
        players: fresh.players || [],
        ready: fresh.ready_players || [],
        info: fresh.players_info || [],
        msgs: fresh.messages || [],
        started: Boolean(fresh.started),
        rev: Number(fresh.campaign_rev || 0),
      });
      const nextCount = (fresh.players || []).length;

      if (nextSig !== prevSig || notifyManual) {
        applyLobbyReadyUi();
        const cnt = qs('#lobbyPlayersCount');
        if (cnt) cnt.textContent = String(nextCount);

        if (Array.isArray(fresh.messages)) {
          state.lobbyMessages = fresh.messages.map((m) => ({
            sender: m.sender || m.username || t('companionWord'),
            text: m.text || m.content || '',
            timestamp: m.timestamp || '',
          }));
          renderLobbyChatRows(qs('#lobbyChatBox'), state.lobbyMessages);
        }

        saveActiveSession();

        if (nextCount > prevCount) {
          sound.playSelect();
          showToast('К костру присоединился новый путник!', 'success', 2600);
        } else if (notifyManual) {
          showToast('Состав отряда обновлён.', 'info', 1800);
        }
      }
      return;
    }

    // Синхронизация игрового экрана (чат отряда, HP игроков, ходы и сцена)
    let needsGamePanelRefresh = syncGameMessagesFromRoom(fresh);
    if (JSON.stringify(fresh.players_info || []) !== prevPlayersInfoSig) {
      needsGamePanelRefresh = true;
    }
    if (!state.isRolling && JSON.stringify(fresh.scene_state || {}) !== prevSceneSig) {
      if (applySharedRoomSceneState(fresh)) {
        needsGamePanelRefresh = true;
      }
    }
    if (!state.isRolling && Number(fresh.campaign_rev || 0) !== prevRev && state.currentCampaign?.id) {
      const prevNonSys = (state.sceneHistory || []).filter((h) => h.role !== 'system');
      const prevHistSig = JSON.stringify(prevNonSys.map((h) => [h.role, h.content]));
      await hydrateCampaignFromServer(state.currentCampaign.id, true).catch(() => {});
      const nextNonSys = (state.sceneHistory || []).filter((h) => h.role !== 'system');
      const nextHistSig = JSON.stringify(nextNonSys.map((h) => [h.role, h.content]));
      const rolledBack = nextNonSys.length < prevNonSys.length;
      if (applySharedRoomSceneState(fresh, rolledBack) || nextHistSig !== prevHistSig) {
        needsGamePanelRefresh = true;
        saveCampaignCheckpoint(state.currentCampaign.id, { isAuto: true });
      }
    }

    if (needsGamePanelRefresh) {
      saveActiveSession();
      if (typeof activeUpdateGamePanels === 'function') {
        activeUpdateGamePanels();
      }
    }
  } catch (err) {
    if (err && (err.status === 404 || err.status === 403)) {
      stopLobbyPolling();
      const wasGame = activePage === 'game';
      state.currentRoom = null;
      state.isLobbyReady = false;
      state.lobbyMessages = [];
      if (wasGame) {
        state.currentCampaign = null;
        resetCampaignSessionState();
      }
      saveActiveSession();
      showToast(
        err.status === 404
          ? 'Комната была закрыта хостом.'
          : 'Вы больше не являетесь участником этой комнаты.',
        'info',
        3500
      );
      go('landing');
      return;
    }
    if (notifyManual && activePage === 'lobby') {
      showToast('Не удалось обновить комнату.', 'error');
    }
  }
}

function startLobbyPolling() {
  stopLobbyPolling();
  if ((state.currentPage !== 'lobby' && state.currentPage !== 'game') || !state.currentRoom?.room_code) return;
  lobbyPollTimer = setInterval(() => pollLobbyRoom(false), 3500);
}

async function loadPublicRooms(showFeedback = false) {
  const host = qs('#publicRoomsHost');
  if (!host) return;
  host.innerHTML = renderPublicRoomsMarkup([], 'loading');

  try {
    const list = await api.getPublicRooms();
    state.rooms = Array.isArray(list) ? list : [];
    host.innerHTML = renderPublicRoomsMarkup(state.rooms, 'ready');
    host.querySelectorAll('[data-join-public-room]').forEach((btn) => {
      btn.addEventListener('click', () => handleJoinRoom(btn.dataset.joinPublicRoom));
    });
    if (showFeedback) {
      showToast(`Найдено открытых комнат: ${state.rooms.length}`, 'info', 2000);
    }
  } catch {
    // Если на бэкенде роут /rooms/public перекрыт /{room_code}, мягко показываем подсказку без ошибки
    state.rooms = [];
    host.innerHTML = renderPublicRoomsMarkup([], 'unavailable');
  }
}

function go(page, updateHash = true) {
  if (page !== 'lobby' && page !== 'game') {
    stopLobbyPolling();
  }
  activeUpdateGamePanels = null;
  state.currentPage = page;
  saveActiveSession();
  if (updateHash && window.location.hash !== `#${page}`) {
    window.location.hash = `#${page}`;
  }
  window.scrollTo(0, 0);
  render(true);
}

async function handleStartCampaign(form) {
  const titleInput = form.querySelector('#campaignTitle');
  const plotInput = form.querySelector('#campaignPlot');
  const title = titleInput ? titleInput.value.trim() : '';
  const plot = plotInput ? plotInput.value.trim() : '';
  const tone = form.querySelector('input[name="tone"]:checked')?.value || 'dark_fantasy';
  const difficulty = form.querySelector('input[name="difficulty"]:checked')?.value || 'medium';
  const isPublic = (form.querySelector('input[name="roomVisibility"]:checked')?.value || 'public') === 'public';
  const chosenHeroId = form.querySelector('input[name="heroId"]:checked')?.value || null;

  if (!state.characters || state.characters.length === 0 || !chosenHeroId) {
    showToast('Сначала создай и выбери персонажа для похода.', 'error');
    return;
  }

  if (!title) {
    showToast('Введите название кампании.', 'error');
    return;
  }

  state.selectedCharacterId = chosenHeroId;

  try {
    const newCampaign = await api.createCampaign(title, tone, difficulty);
    state.currentCampaign = { ...newCampaign, plot };
    state.campaigns = await api.getCampaigns().catch(() => state.campaigns);

    const newRoom = await api.createRoom(isPublic, newCampaign.name, getActiveHeroRoomMeta(), newCampaign.id);
    state.currentRoom = newRoom;
    state.isLobbyReady = false;
    state.lobbyMessages = Array.isArray(newRoom?.messages) ? newRoom.messages : [];
    state.chatMessages = [];
    state.journalEntries = [];
    state.pendingCheck = null;
    state.initiativeOrder = [];
    state.diceRoll = null;
    state.heroCurrentHp = null;
    state.currentSceneImage = null;
    state.currentSceneCaption = newCampaign.name;
    state.visitedLocations = [];
    state.currentLocationName = '';
    recordVisitedLocation(newCampaign.name);
    state.justDied = false;
    state.sceneImages = [];
    state.activeSceneImageId = null;
    state.activeEnemyVisual = null;
    state.sceneHistory = plot ? [{ role: 'assistant', content: plot }] : [];
    if (plot) {
      await api.addJournalEntry(newCampaign.id, 'assistant', plot).catch(() => {});
    }
    const initCp = saveCampaignCheckpoint(newCampaign.id);
    if (initCp) {
      api.saveServerCheckpoint(newCampaign.id, buildCheckpointPayload(initCp)).catch(() => {});
    }

    showToast('Комната создана. Можно звать спутников.', 'success');
    go('lobby');
  } catch (error) {
    showToast(`${t('error')}: ${error.message}`, 'error');
  }
}

async function handleJoinRoom(roomId) {
  if (!state.user) {
    showToast('Сначала войдите в аккаунт.', 'info');
    return go('login');
  }
  const code = roomId.trim().toUpperCase();
  if (!code) return;

  try {
    const joinRes = await api.joinRoom(code, getActiveHeroRoomMeta());
    state.currentRoom = joinRes?.room || (await api.getRoomDetails(code));
    state.isLobbyReady = isPlayerReadyInRoom(state.currentRoom);
    state.lobbyMessages = Array.isArray(state.currentRoom?.messages)
      ? state.currentRoom.messages.map((m) => ({
          sender: m.sender || t('companionWord'),
          text: m.text || '',
          timestamp: m.timestamp || '',
        }))
      : [];

    resetCampaignSessionState();
    state.currentCampaign = null;
    if (state.currentRoom?.campaign_id) {
      await hydrateCampaignFromServer(state.currentRoom.campaign_id, true).catch(() => {});
      if (state.currentCampaign?.name) {
        state.currentSceneCaption = state.currentCampaign.name;
        recordVisitedLocation(state.currentCampaign.name);
      }
    }
    applySharedRoomSceneState(state.currentRoom);
    syncGameMessagesFromRoom(state.currentRoom);

    if (state.currentRoom?.started) {
      const activeHero = getActiveHero();
      state.heroCurrentHp = activeHero ? computeMaxHp(activeHero.classId, activeHero.stats) : 20;
      api.syncRoomState(code, getActiveHeroRoomMeta() || {}).catch(() => {});
      go('game');
      return;
    }

    go('lobby');
  } catch (error) {
    showToast(`${t('error')}: ${error.message}`, 'error');
  }
}

async function syncUserCharacters() {
  const code = state.user?.user_code || 'guest';
  if (state.user) {
    try {
      state.characters = await fetchAndSyncCharacters(api, code);
    } catch {
      state.characters = loadCharacters(code);
    }
  } else {
    state.characters = loadCharacters(code);
  }
  if (!state.characters.some((c) => c.id === state.selectedCharacterId)) {
    state.selectedCharacterId = state.characters[0]?.id || null;
  }
}

function persistCharacters() {
  const code = state.user?.user_code || 'guest';
  saveCharacters(code, state.characters);
}

function openCharacterCreator(existingId = null, returnPage = 'profile') {
  state.characterReturnPage = returnPage;
  if (existingId) {
    const found = state.characters.find((c) => c.id === existingId);
    if (!found) return;
    state.characterDraft = normalizeCharacter(structuredClone(found));
  } else {
    state.characterDraft = createEmptyDraft('knight');
  }
  go('create-character');
}

async function handleSaveCharacter() {
  const draft = state.characterDraft;
  if (!draft) return;

  const name = (draft.name || '').trim();
  if (!name) {
    showToast('Введи имя персонажа перед сохранением.', 'error');
    return;
  }

  const normalized = normalizeCharacter({
    ...draft,
    id: draft.id || `char_${Date.now()}`,
    name,
    appearance: (draft.appearance || '').trim(),
    description: (draft.description || '').trim(),
  });

  const saveBtn = qs('#saveCharacterBtn');
  if (saveBtn) saveBtn.disabled = true;

  try {
    const existingIdx = state.characters.findIndex((c) => c.id === normalized.id);
    let savedHero = normalized;

    if (state.user) {
      if (existingIdx >= 0) {
        try {
          savedHero = normalizeCharacter(await api.updateCharacter(normalized.id, normalized));
        } catch (err) {
          if (/404|not found/i.test(err?.message || '')) {
            savedHero = normalizeCharacter(await api.createCharacter(normalized));
          } else {
            throw err;
          }
        }
      } else {
        savedHero = normalizeCharacter(await api.createCharacter(normalized));
      }
    }

    if (existingIdx >= 0) {
      state.characters[existingIdx] = savedHero;
      showToast(`Персонаж «${name}» обновлён.`, 'success');
    } else {
      state.characters.unshift(savedHero);
      showToast(`Персонаж «${name}» создан.`, 'success');
    }

    state.selectedCharacterId = savedHero.id;
    state.characterDraft = null;
    persistCharacters();

    const targetPage = state.characterReturnPage || 'profile';
    state.characterReturnPage = 'profile';
    go(targetPage);
  } catch (error) {
    showToast(`${t('error')}: ${error.message}`, 'error');
  } finally {
    if (saveBtn) saveBtn.disabled = false;
  }
}

async function handleDeleteCharacter(charId) {
  const target = state.characters.find((c) => c.id === charId);
  if (!target) return;
  const ok = await openConfirmModal({
    title: t('deleteHero'),
    message: `Удалить персонажа «${target.name}»? Это действие нельзя отменить.`,
    confirmLabel: t('deleteHero'),
    danger: true,
  });
  if (!ok) return;

  try {
    if (state.user) {
      await api.deleteCharacter(charId).catch((err) => {
        if (!/404|not found/i.test(err?.message || '')) throw err;
      });
    }
    state.characters = state.characters.filter((c) => c.id !== charId);
    if (state.selectedCharacterId === charId) {
      state.selectedCharacterId = state.characters[0]?.id || null;
    }
    persistCharacters();
    showToast(`Персонаж «${target.name}» удалён.`, 'info');
    render(false);
  } catch (error) {
    showToast(`${t('error')}: ${error.message}`, 'error');
  }
}

async function handleLogin(form) {
  const email = form.email.value.trim();
  const password = form.password.value.trim();
  if (!email || !password) return;

  try {
    const { user_code, session_token, profile } = await api.login(email, password);
    storage.saveUserCode(user_code);
    if (session_token) storage.saveSessionToken(session_token);
    state.user = profile;
    state.campaigns = await api.getCampaigns().catch(() => []);
    await syncUserCharacters();
    const srvSettings = await api.getUserSettings().catch(() => null);
    if (srvSettings) {
      if (srvSettings.theme) state.theme = srvSettings.theme;
      if (!localStorage.getItem('language') && (srvSettings.language === 'ru' || srvSettings.language === 'en')) {
        state.language = srvSettings.language;
        saveLanguagePreference();
      }
    }
    showToast(`С возвращением, ${profile.username}.`, 'success');
    go('landing');
  } catch (error) {
    showToast(`${t('error')}: ${error.message}`, 'error');
  }
}

async function handleRegister(form) {
  const username = form.username.value.trim();
  const email = form.email.value.trim();
  const password = form.password.value;
  const confirm = form.confirmPassword.value;

  const uCheck = validateUsernameValue(username);
  if (!uCheck.ok) {
    setFieldFeedback(qs('#regUsername'), qs('#regUsernameHint'), false, uCheck.msg);
    showToast(uCheck.msg, 'error');
    return;
  }

  const eCheck = validateEmailValue(email);
  if (!eCheck.ok) {
    setFieldFeedback(qs('#regEmail'), qs('#regEmailHint'), false, eCheck.msg);
    showToast(eCheck.msg, 'error');
    return;
  }

  if (password.length < 6) {
    showToast('Пароль должен быть не короче 6 символов.', 'error');
    return;
  }

  if (password !== confirm) {
    setFieldFeedback(qs('#regConfirm'), qs('#regConfirmHint'), false, 'Пароли не совпадают.');
    showToast('Пароли не совпадают.', 'error');
    return;
  }

  try {
    const { user_code, session_token, profile } = await api.register(username, email, password);
    rememberUsername(username);
    storage.saveUserCode(user_code);
    if (session_token) storage.saveSessionToken(session_token);
    state.user = profile;
    state.campaigns = [];
    await syncUserCharacters();
    showToast(`Аккаунт «${username}» создан. Добро пожаловать к костру.`, 'success');
    go('landing');
  } catch (error) {
    const rawMsg = error.message || '';
    if (/email/i.test(rawMsg)) {
      setFieldFeedback(qs('#regEmail'), qs('#regEmailHint'), false, 'Этот email уже зарегистрирован.');
      showToast('Этот email уже зарегистрирован.', 'error');
    } else if (/username/i.test(rawMsg)) {
      setFieldFeedback(qs('#regUsername'), qs('#regUsernameHint'), false, 'Этот никнейм уже занят.');
      showToast('Этот никнейм уже занят.', 'error');
    } else {
      showToast(`${t('error')}: ${rawMsg}`, 'error');
    }
  }
}

function handleLogout(skipServerRevoke = false) {
  stopLobbyPolling();
  const skipRevoke = skipServerRevoke === true;
  if (!skipRevoke && storage.getSessionToken?.()) {
    api.logout().catch(() => {});
  }
  storage.removeSessionToken?.();
  storage.removeUserCode();
  state.user = null;
  state.characters = [];
  state.selectedCharacterId = null;
  state.characterDraft = null;
  state.campaigns = [];
  state.currentRoom = null;
  state.currentCampaign = null;
  state.isLobbyReady = false;
  state.lobbyMessages = [];
  state.sceneHistory = [];
  state.chatMessages = [];
  state.journalEntries = [];
  state.pendingCheck = null;
  state.initiativeOrder = [];
  state.diceRoll = null;
  state.heroCurrentHp = null;
  state.currentSceneImage = null;
  state.currentSceneCaption = '';
  state.visitedLocations = [];
  state.currentLocationName = '';
  state.justDied = false;
  state.sceneImages = [];
  state.activeSceneImageId = null;
  state.activeEnemyVisual = null;
  saveActiveSession();
  showToast('Вы вышли из аккаунта.', 'info');
  go('landing');
}

async function handleChangeAvatar() {
  const newAvatarUrl = await openPromptModal({
    title: t('changeAvatar'),
    label: t('portraitUrl'),
    initialValue: state.user?.avatar_url || '',
    placeholder: 'https://...',
    inputType: 'url',
  });
  if (!newAvatarUrl || !newAvatarUrl.trim()) return;

  try {
    state.user = await api.updateAvatar(newAvatarUrl.trim());
    showToast('Аватар обновлён.', 'success');
    render(false);
  } catch (error) {
    showToast(`${t('error')}: ${error.message}`, 'error');
  }
}

async function handleChangeUsername() {
  const newUsername = await openPromptModal({
    title: t('changeUsername'),
    label: t('username'),
    initialValue: state.user?.username || '',
    placeholder: 'Siegward_77',
  });
  if (!newUsername || !newUsername.trim()) return;
  const check = validateUsernameValue(newUsername, { checkTaken: false });
  if (!check.ok) {
    showToast(check.msg, 'error');
    return;
  }

  try {
    state.user = await api.updateProfile(newUsername.trim());
    showToast('Никнейм обновлён.', 'success');
    render(false);
  } catch (error) {
    showToast(`${t('error')}: ${error.message}`, 'error');
  }
}

async function handleSelectCampaign(campaignId, checkpointId = null) {
  const found = (state.campaigns || []).find((c) => String(c.id) === String(campaignId));
  if (!found) return;
  state.currentCampaign = found;
  if (state.user) {
    const srvList = await api.listServerCheckpoints(found.id).catch(() => []);
    mergeServerCheckpoints(found.id, srvList);
  }
  const restored = restoreCampaignCheckpoint(found.id, checkpointId);
  if (restored) {
    persistCharacters();
    const activeHero = getActiveHero();
    if (state.user && activeHero?.id) {
      api.updateCharacter(activeHero.id, activeHero).catch(() => {});
    }
    if (checkpointId) {
      let srvRestored = false;
      if (state.user) {
        await api
          .restoreServerCheckpoint(found.id, restored.id || checkpointId)
          .then(() => {
            srvRestored = true;
          })
          .catch(() => {});
      }
      if ((restored.id || checkpointId) !== 'cp_auto') {
        deleteCampaignCheckpointSlot(found.id, 'cp_auto');
        if (state.user && !srvRestored) {
          await api.deleteServerCheckpoint(found.id, 'cp_auto').catch(() => {});
        }
      }
    }
  } else {
    // Очищаем состояние предыдущей кампании и подгружаем серверный журнал, если локального чекпоинта нет
    resetCampaignSessionState();
    state.currentSceneCaption = found.name;
    recordVisitedLocation(found.name);
    try {
      const details = await api.getCampaignDetails(found.id);
      const entries = details?.journal?.entries || [];
      if (entries.length > 0) {
        state.sceneHistory = entries.map((m) => ({
          role: m.role,
          content: m.content,
          sender: m.sender || null,
          time: m.timestamp
            ? new Date(m.timestamp).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })
            : '',
        }));
      }
    } catch {
      // ignore if campaign journal is empty
    }
  }
  try {
    state.currentRoom = await api.createRoom(true, found.name, getActiveHeroRoomMeta(), found.id);
    state.isLobbyReady = false;
    state.lobbyMessages = [];
    if (restored) {
      showToast(`Чекпоинт «${restored.label || found.name}» загружен.`, 'success');
    }
    go('lobby');
  } catch (error) {
    showToast(`${t('error')}: ${error.message}`, 'error');
  }
}

async function handleDeleteCampaign(campaignId) {
  const target = (state.campaigns || []).find((c) => String(c.id) === String(campaignId));
  const ok = await openConfirmModal({
    title: 'Удалить кампанию',
    message: target
      ? `Удалить кампанию «${target.name}» и все её чекпоинты?`
      : 'Удалить выбранную кампанию?',
    confirmLabel: 'Удалить',
    danger: true,
  });
  if (!ok) return;
  try {
    await api.deleteCampaign(campaignId);
    deleteCampaignCheckpoint(campaignId);
    state.campaigns = await api.getCampaigns();
    showToast('Кампания удалена.', 'info');
    render(false);
  } catch (error) {
    showToast(`${t('error')}: ${error.message}`, 'error');
  }
}

function bindEvents() {
  // Навигация
  on('toLogin', 'click', () => go('login'));
  on('toRegister', 'click', () => go('register'));
  on('btnCreateRoom', 'click', () => (state.user ? go('new-game') : go('login')));
  on('btnJoinRoom', 'click', () => go('join-room'));
  on('btnContinue', 'click', () => {
    if (!state.user) return go('login');
    if (state.campaigns && state.campaigns.length > 0) {
      go('saved-campaigns');
    } else {
      go('new-game');
    }
  });
  on('toProfile', 'click', () => go('profile'));
  on('toTutorial', 'click', () => go('tutorial'));
  on('toSettings', 'click', () => go('settings'));
  on('toggleLangBtn', 'click', () => {
    state.language = state.language === 'en' ? 'ru' : 'en';
    saveLanguagePreference();
    if (state.user) {
      api.updateUserSettings(state.theme, state.language).catch(() => {});
    }
    render();
  });
  on('doLogout', 'click', () => handleLogout(false));
  on('back', 'click', () => {
    if (state.currentPage === 'lobby' && state.currentRoom?.room_code) {
      if (state.user) {
        api.leaveRoom(state.currentRoom.room_code).catch(() => {});
      }
      state.currentRoom = null;
      state.isLobbyReady = false;
      state.lobbyMessages = [];
    }
    go('landing');
  });

  document.querySelectorAll('[data-landing-nav]').forEach((el) => {
    el.addEventListener('click', () => {
      const target = el.getAttribute('data-landing-nav');
      if (target === 'new-game') {
        if (!state.user) {
          showToast('Войдите в аккаунт, чтобы начать кампанию.', 'info');
          return go('login');
        }
        return go('new-game');
      }
      if (target === 'join-room') return go('join-room');
      if (target === 'continue') {
        if (!state.user) {
          showToast('Войдите в аккаунт, чтобы открыть хроники.', 'info');
          return go('login');
        }
        return state.campaigns && state.campaigns.length > 0 ? go('saved-campaigns') : go('new-game');
      }
      if (target === 'profile') {
        if (!state.user) {
          showToast('Войдите в аккаунт, чтобы открыть профиль.', 'info');
          return go('login');
        }
        return go('profile');
      }
    });
  });

  // Авторизация
  const lf = qs('#loginForm');
  if (lf) lf.addEventListener('submit', (e) => { e.preventDefault(); handleLogin(lf); });
  const rf = qs('#registerForm');
  if (rf) {
    rf.addEventListener('submit', (e) => { e.preventDefault(); handleRegister(rf); });

    const uInput = qs('#regUsername');
    const uHint = qs('#regUsernameHint');
    if (uInput) {
      uInput.addEventListener('input', () => {
        const res = validateUsernameValue(uInput.value);
        setFieldFeedback(uInput, uHint, res.ok, res.msg);
      });
    }

    const eInput = qs('#regEmail');
    const eHint = qs('#regEmailHint');
    if (eInput) {
      eInput.addEventListener('input', () => {
        const res = validateEmailValue(eInput.value);
        setFieldFeedback(eInput, eHint, res.ok, res.msg);
      });
    }

    const pInput = qs('#regPassword');
    const pBar = qs('#regPassBar');
    const pHint = qs('#regPassHint');
    const cInput = qs('#regConfirm');
    const cHint = qs('#regConfirmHint');

    const updateConfirm = () => {
      if (!cInput || !cInput.value) {
        if (cHint) cHint.textContent = '';
        return;
      }
      const match = pInput && pInput.value === cInput.value;
      setFieldFeedback(cInput, cHint, match, match ? 'Пароли совпадают.' : 'Пароли не совпадают.');
    };

    if (pInput) {
      pInput.addEventListener('input', () => {
        const st = getPasswordStrength(pInput.value);
        if (pBar) {
          pBar.style.width = `${st.pct}%`;
          pBar.style.backgroundColor = st.color;
        }
        if (pHint) {
          pHint.textContent = st.label;
          pHint.className = `field-hint ${st.score >= 3 ? 'field-hint--ok' : st.score > 0 ? 'field-hint--err' : 'field-hint--muted'}`;
        }
        updateConfirm();
      });
    }

    if (cInput) {
      cInput.addEventListener('input', updateConfirm);
    }
  }
  on('goRegister', 'click', () => go('register'));
  on('goLogin', 'click', () => go('login'));

  // Новая кампания
  const ngf = qs('#newGameForm');
  if (ngf) {
    ngf.addEventListener('submit', (e) => { e.preventDefault(); handleStartCampaign(ngf); });

    ngf.querySelectorAll('[data-plot-tpl]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const titleEl = qs('#campaignTitle');
        const plotEl = qs('#campaignPlot');
        if (titleEl) titleEl.value = btn.dataset.tplTitle || '';
        if (plotEl) plotEl.value = btn.dataset.tplPlot || '';
      });
    });

    ngf.querySelectorAll('input[name="heroId"]').forEach((r) => {
      r.addEventListener('change', (e) => {
        state.selectedCharacterId = e.target.value;
        ngf.querySelectorAll('input[name="heroId"]').forEach((other) => {
          other.closest('label')?.classList.toggle('hero-roster-card--active', other.checked);
        });
      });
    });

    on('newGameToProfile', 'click', () => go('profile'));
    on('newGameCreateHeroBtn', 'click', () => openCharacterCreator(null, 'new-game'));
  }

  // Вход в комнату
  const roomCodeInput = qs('#roomCode');
  on('joinHeroSelect', 'change', (e) => {
    state.selectedCharacterId = e.target.value;
    saveActiveSession();
  });
  on('joinByCode', 'click', () => {
    const rawCode = roomCodeInput ? roomCodeInput.value.trim() : '';
    if (rawCode.length >= 4) {
      handleJoinRoom(rawCode);
    } else {
      showToast('Введите 4-значный код комнаты.', 'error');
    }
  });
  if (roomCodeInput) {
    roomCodeInput.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') {
        e.preventDefault();
        qs('#joinByCode')?.click();
      }
    });
  }
  on('refreshPublicRoomsBtn', 'click', () => loadPublicRooms(true));
  if (state.currentPage === 'join-room') {
    loadPublicRooms(false);
  }

  // Сохранённые кампании
  on('toNewGame', 'click', () => go('new-game'));
  on('toNewGameTop', 'click', () => go('new-game'));
  document.querySelectorAll('[data-action="select-campaign"]').forEach((btn) => {
    btn.addEventListener('click', () => handleSelectCampaign(btn.dataset.id));
  });
  document.querySelectorAll('[data-action="open-checkpoints"]').forEach((btn) => {
    btn.addEventListener('click', async () => {
      const id = btn.dataset.id;
      const name = btn.dataset.name || '';
      if (state.user) {
        const srvList = await api.listServerCheckpoints(id).catch(() => []);
        mergeServerCheckpoints(id, srvList);
      }
      openCheckpointsModal(id, {
        campaignName: name,
        canCreate: false,
        onRollback: (cpId) => handleSelectCampaign(id, cpId),
        onDelete: (cpId) => {
          if (state.user) api.deleteServerCheckpoint(id, cpId).catch(() => {});
        },
        onListChange: () => render(false),
      });
    });
  });
  document.querySelectorAll('[data-action="delete-campaign"]').forEach((btn) => {
    btn.addEventListener('click', () => handleDeleteCampaign(btn.dataset.id));
  });

  // Лобби (точечные обновления без перерисовки страницы)
  on('copyRoomCodeBtn', 'click', async () => {
    const code = state.currentRoom?.room_code;
    if (!code) return;
    try {
      await navigator.clipboard.writeText(code);
      showToast(`Код комнаты ${code} скопирован.`, 'success');
    } catch {
      showToast(`Код комнаты: ${code}`, 'info');
    }
  });

  on('lobbyTone', 'change', (e) => {
    if (state.currentRoom && state.currentRoom.is_host === false) return;
    if (state.currentCampaign) {
      const nextTone = e.target.value;
      state.currentCampaign.tone = nextTone;
      const badge = qs('#lobbyToneTag');
      if (badge) badge.textContent = t(nextTone);
      saveActiveSession();
      if (state.user && state.currentCampaign.id) {
        api.updateCampaign(state.currentCampaign.id, { tone: nextTone }).catch(() => {});
      }
    }
  });

  on('lobbyDifficulty', 'change', (e) => {
    if (state.currentRoom && state.currentRoom.is_host === false) return;
    if (state.currentCampaign) {
      const nextDiff = e.target.value;
      state.currentCampaign.difficulty = nextDiff;
      const badge = qs('#lobbyDiffTag');
      if (badge) badge.textContent = t(nextDiff);
      saveActiveSession();
      if (state.user && state.currentCampaign.id) {
        api.updateCampaign(state.currentCampaign.id, { difficulty: nextDiff }).catch(() => {});
      }
    }
  });

  on('toggleReady', 'click', async () => {
    const nextReady = !state.isLobbyReady;
    const btn = qs('#toggleReady');
    if (btn) btn.disabled = true;

    try {
      if (state.user && state.currentRoom?.room_code) {
        const fresh = await api.toggleRoomReady(state.currentRoom.room_code, {
          ready: nextReady,
          ...(getActiveHeroRoomMeta() || {}),
        });
        state.currentRoom = fresh;
        state.isLobbyReady = isPlayerReadyInRoom(fresh);
      } else {
        state.isLobbyReady = nextReady;
      }
      applyLobbyReadyUi();
      saveActiveSession();
    } catch (error) {
      showToast(`${t('error')}: ${error.message}`, 'error');
    } finally {
      if (btn) btn.disabled = false;
    }
  });

  on('refreshLobbyBtn', 'click', () => pollLobbyRoom(true));
  if (state.currentPage === 'lobby') {
    startLobbyPolling();
  }

  on('leave', 'click', () => {
    if (state.user && state.currentRoom?.room_code) {
      api.leaveRoom(state.currentRoom.room_code).catch(() => {});
    }
    state.currentRoom = null;
    state.isLobbyReady = false;
    state.lobbyMessages = [];
    go('landing');
  });

  on('startGame', 'click', async () => {
    const isHost = !state.currentRoom || state.currentRoom.is_host !== false;
    if (!isHost && !state.currentRoom?.started) {
      showToast('Ожидайте, пока хост начнёт поход.', 'info');
      return;
    }
    if (isHost && !state.isLobbyReady) return;

    const startBtn = qs('#startGame');
    if (startBtn) startBtn.disabled = true;
    try {
      const activeHero = getActiveHero();
      if (state.heroCurrentHp === null) {
        state.heroCurrentHp = activeHero ? computeMaxHp(activeHero.classId, activeHero.stats) : 20;
      }
      if (!state.journalEntries || state.journalEntries.length === 0) {
        state.journalEntries = [
          {
            title: `${t('campaignStart')}: ${state.currentRoom?.name || state.currentCampaign?.name || 'Поход'}`,
            time: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
          },
        ];
      }
      if (!state.visitedLocations || state.visitedLocations.length === 0) {
        recordVisitedLocation(state.currentSceneCaption || state.currentRoom?.name || state.currentCampaign?.name || 'Костёр');
      }
      state.justDied = false;
      if (state.user && state.currentRoom?.room_code) {
        if (isHost) {
          state.currentRoom = await api.startRoomGame(state.currentRoom.room_code, getActiveHeroRoomMeta());
          api.syncRoomState(state.currentRoom.room_code, {
            ...(getActiveHeroRoomMeta() || {}),
            scene_image: state.currentSceneImage || null,
            scene_caption: state.currentSceneCaption || state.currentCampaign?.name || null,
            location_name: state.currentLocationName || null,
            visited_locations: Array.isArray(state.visitedLocations) ? state.visitedLocations.slice(-20) : [],
          }).catch(() => {});
        } else {
          api.syncRoomState(state.currentRoom.room_code, getActiveHeroRoomMeta() || {}).catch(() => {});
        }
      }
      const startCp = saveCampaignCheckpoint(state.currentCampaign?.id, { isAuto: true });
      if (startCp && state.user && state.currentCampaign?.id && isHost) {
        api.saveServerCheckpoint(state.currentCampaign.id, buildCheckpointPayload(startCp)).catch(() => {});
      }
      sound.playChime();
      go('game');
    } catch (error) {
      showToast(`${t('error')}: ${error.message}`, 'error');
    } finally {
      if (startBtn) startBtn.disabled = false;
    }
  });

  const lobbyChatBox = qs('#lobbyChatBox');
  if (lobbyChatBox) lobbyChatBox.scrollTop = lobbyChatBox.scrollHeight;

  const lobbyChatForm = qs('#lobbyChatForm');
  if (lobbyChatForm) {
    lobbyChatForm.addEventListener('submit', async (e) => {
      e.preventDefault();
      const inp = qs('#lobbyMsg');
      const sendBtn = qs('#lobbySend');
      const text = inp ? inp.value.trim() : '';
      if (!text) return;

      const activeHero = (state.characters || []).find((c) => c.id === state.selectedCharacterId);
      const senderName = activeHero?.name || state.user?.username || t('you');

      if (sendBtn) sendBtn.disabled = true;
      try {
        if (state.user && state.currentRoom?.room_code) {
          const res = await api.sendRoomChat(state.currentRoom.room_code, text, senderName);
          if (res?.room) {
            state.currentRoom = res.room;
            state.lobbyMessages = Array.isArray(res.room.messages)
              ? res.room.messages.map((m) => ({
                  sender: m.sender || senderName,
                  text: m.text || '',
                  timestamp: m.timestamp || '',
                }))
              : state.lobbyMessages;
          } else if (res?.message) {
            state.lobbyMessages.push(res.message);
          }
        } else {
          state.lobbyMessages.push({
            sender: senderName,
            text,
            timestamp: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
          });
        }
        sound.playClick();
        renderLobbyChatRows(lobbyChatBox, state.lobbyMessages);
        saveActiveSession();
        inp.value = '';
        inp.focus();
      } catch (error) {
        showToast(`${t('error')}: ${error.message}`, 'error');
      } finally {
        if (sendBtn) sendBtn.disabled = false;
      }
    });
  }

  // Игровой экран (точечные обновления без перерисовки всей страницы)
  const bindInlineSceneImages = () => {
    const sb = qs('#sceneBox');
    if (!sb) return;
    sb.querySelectorAll('[data-scene-inline-img]').forEach((img) => {
      img.addEventListener('click', () => {
        openImageLightbox(img.dataset.sceneInlineImg, state.currentSceneCaption || 'Иллюстрация сцены');
      });
    });
  };

  const updateGamePanels = () => {
    const sb = qs('#sceneBox');
    if (sb) {
      sb.innerHTML = renderSceneHistoryMarkup();
      sb.scrollTop = sb.scrollHeight;
      bindInlineSceneImages();
    }
    const cb = qs('#chatBox');
    if (cb) {
      cb.innerHTML = renderChatMessagesMarkup();
      cb.scrollTop = cb.scrollHeight;
    }
    const dh = qs('#diceResultHost');
    if (dh) {
      dh.innerHTML = renderDiceResultMarkup();
      bindPendingRollBtn();
    }
    const jb = qs('#journalBox');
    if (jb) jb.innerHTML = renderJournalMarkup();
    updateSceneImageHost();
    // Синхронизация HP, инвентаря, инициативы и счётчика чекпоинтов
    const activeHero = getActiveHero();
    if (activeHero && state.heroCurrentHp !== null) {
      const maxHp = computeMaxHp(activeHero.classId, activeHero.stats);
      const clamped = Math.max(0, Math.min(maxHp, state.heroCurrentHp));
      const txt = qs('#heroHpText');
      const bar = qs('#heroHpBar');
      if (txt) txt.textContent = `${clamped} / ${maxHp} HP`;
      if (bar) bar.style.width = `${Math.round((clamped / maxHp) * 100)}%`;
    }
    const invHost = qs('#heroInventoryList');
    if (invHost) invHost.innerHTML = renderHeroInventoryMarkup(activeHero);

    const initHost = qs('#initiativeHost');
    if (initHost) initHost.innerHTML = renderInitiative();

    const playersHost = qs('#playersHost');
    if (playersHost) playersHost.innerHTML = renderPlayers();

    const mapHost = qs('#locationMapHost');
    if (mapHost) mapHost.innerHTML = renderLocationMapMarkup();

    const cpBadge = qs('#checkpointsCountBadge');
    if (cpBadge && state.currentCampaign?.id) {
      cpBadge.textContent = String(listCampaignCheckpoints(state.currentCampaign.id).length);
    }

    // Если HP героя упало до 0 — показываем баннер «ВЫ ПОГИБЛИ» с откатом к последнему костру
    if (state.justDied) {
      state.justDied = false;
      triggerDeathOverlay();
    }

    // Блокировка ввода на время ожидания ответа Мастера
    const busy = Boolean(state.isRolling);
    const inputEl = qs('#gameInput');
    const sendBtn = qs('#gameSend');
    if (inputEl) inputEl.disabled = busy;
    if (sendBtn) {
      sendBtn.disabled = busy;
      sendBtn.classList.toggle('opacity-50', busy);
      sendBtn.classList.toggle('cursor-not-allowed', busy);
    }
    document.querySelectorAll('[data-quick]').forEach((b) => {
      b.disabled = busy;
      b.classList.toggle('opacity-50', busy);
    });
    if (!busy && inputEl && document.activeElement === document.body) {
      inputEl.focus();
    }
  };

  const bindPendingRollBtn = () => {
    const btn = qs('#rollPendingCheckBtn');
    if (!btn) return;
    btn.addEventListener('click', () => {
      if (state.isRolling) return;
      const sides = Number(btn.dataset.pendingSides) || 20;
      const checkCtx = state.pendingCheck ? { ...state.pendingCheck } : { sides, reason: 'Проверка Мастера', dc: null };
      sound.playDice();
      rollDice(sides, updateGamePanels, false, checkCtx);
    });
  };
  bindPendingRollBtn();

  const sceneBox = qs('#sceneBox');
  if (sceneBox) sceneBox.scrollTop = sceneBox.scrollHeight;
  const chatBox = qs('#chatBox');
  if (chatBox) chatBox.scrollTop = chatBox.scrollHeight;

  on('backToLobby', 'click', () => go('lobby'));
  on('openSettings', 'click', () => openSettingsModal(render));
  if (state.currentPage === 'game') {
    activeUpdateGamePanels = updateGamePanels;
    bindSceneImageEvents(qs('#sceneImageHost') || document);
    bindInlineSceneImages();
    if (state.currentRoom?.room_code) {
      startLobbyPolling();
    }

    if (!document._neuroRedrawListenerAttached) {
      document._neuroRedrawListenerAttached = true;
      document.addEventListener('neuro-dnd:redraw-scene', () => {
        generateCurrentSceneIllustration({
          randomize: true,
          onDone: (res, err) => {
            if (err) {
              showToast(`Не удалось сгенерировать локацию: ${err.message}`, 'error');
            } else if (res?.url) {
              showToast('Локация обновлена!', 'success');
            }
          },
        });
      });
    }

    // Если кампания только началась и локация ещё без иллюстрации — рисуем стартовую сцену (хост/соло)
    if (
      state.user &&
      (!state.currentRoom || state.currentRoom.is_host !== false) &&
      !state.currentSceneImage &&
      (!state.sceneImages || state.sceneImages.length === 0) &&
      Array.isArray(state.sceneHistory) &&
      state.sceneHistory.length > 0 &&
      !state.isRolling
    ) {
      generateCurrentSceneIllustration({ randomize: false });
    }

    // Мобильное переключение вкладок игры (Сцена / Герой / Чат и кубы)
    const tabBtns = document.querySelectorAll('[data-game-tab]');
    const panels = document.querySelectorAll('[data-game-panel]');
    if (tabBtns.length > 0 && panels.length > 0) {
      tabBtns.forEach((btn) => {
        btn.addEventListener('click', () => {
          const activeTab = btn.dataset.gameTab;
          tabBtns.forEach((b) => {
            const isSel = b.dataset.gameTab === activeTab;
            b.className = `${isSel ? 'btn-ember' : 'btn-iron'} !py-1.5 !px-2 !text-[11px]`;
          });
          panels.forEach((p) => {
            const isMatch = p.dataset.gamePanel === activeTab;
            p.classList.toggle('hidden', !isMatch);
          });
        });
      });
    }
  }

  on('gameBonfireSound', 'click', () => {
    sound.setVolumes(state.ambienceVolume, state.sfxVolume);
    state.ambienceEnabled = sound.toggleBonfire();
    const btn = qs('#gameBonfireSound');
    if (btn) {
      btn.innerHTML = state.ambienceEnabled
        ? '<svg class="w-4 h-4 shrink-0" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><polygon points="11 5 6 9 2 9 2 15 6 15 11 19 11 5"/><path d="M15.54 8.46a5 5 0 0 1 0 7.07"/><path d="M19.07 4.93a10 10 0 0 1 0 14.14"/></svg>'
        : '<svg class="w-4 h-4 shrink-0" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><polygon points="11 5 6 9 2 9 2 15 6 15 11 19 11 5"/><line x1="23" y1="9" x2="17" y2="15"/><line x1="17" y1="9" x2="23" y2="15"/></svg>';
    }
  });

  on('saveCheckpointBtn', 'click', () => {
    if (state.currentRoom && state.currentRoom.is_host === false) {
      showToast('Сохранение чекпоинта доступно только хосту комнаты.', 'info');
      return;
    }
    const time = new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
    state.journalEntries.unshift({ title: 'Чекпоинт у костра сохранён', time });
    saveActiveSession();
    const cp = saveCampaignCheckpoint(state.currentCampaign?.id, { isAuto: false });
    if (state.user && state.currentCampaign?.id) {
      api.saveServerCheckpoint(state.currentCampaign.id, buildCheckpointPayload(cp)).catch(() => {});
    }
    sound.playChime();
    showToast('Ручной чекпоинт сохранён.', 'success');
    updateGamePanels();
  });

  const performCheckpointRollback = async (campId, cpId, toastPrefix = 'Откат') => {
    const isRoomOwner = !state.currentRoom || state.currentRoom.is_host !== false;
    if (!isRoomOwner) {
      showToast('Откат чекпоинта доступен только хосту комнаты.', 'info');
      return null;
    }

    const restored = restoreCampaignCheckpoint(campId, cpId);
    if (!restored) return null;
    const resolvedId = restored.id || cpId;

    persistCharacters();
    const activeHero = getActiveHero();
    if (state.user && activeHero?.id) {
      api.updateCharacter(activeHero.id, activeHero).catch(() => {});
    }
    let srvRestored = false;
    if (state.user) {
      await api
        .restoreServerCheckpoint(campId, resolvedId)
        .then(() => {
          srvRestored = true;
        })
        .catch((err) => {
          if (err && err.status === 403) {
            showToast('Серверный журнал может откатить только владелец кампании.', 'info');
          }
        });
    }
    if (resolvedId !== 'cp_auto') {
      deleteCampaignCheckpointSlot(campId, 'cp_auto');
      if (state.user && !srvRestored) {
        await api.deleteServerCheckpoint(campId, 'cp_auto').catch(() => {});
      }
    }
    if (state.user && state.currentRoom?.room_code && isRoomOwner) {
      const heroMeta = getActiveHeroRoomMeta() || {};
      const freshRoom = await api
        .syncRoomState(state.currentRoom.room_code, {
          ...heroMeta,
          scene_image: state.currentSceneImage || null,
          scene_caption: state.currentSceneCaption || null,
          location_name: state.currentLocationName || null,
          visited_locations: Array.isArray(state.visitedLocations) ? state.visitedLocations.slice(-20) : [],
          active_enemy: state.activeEnemyVisual || null,
          initiative: Array.isArray(state.initiativeOrder) ? state.initiativeOrder : [],
          pending_check: state.pendingCheck || null,
          bump_revision: false,
        })
        .catch(() => null);
      if (freshRoom) {
        state.currentRoom = freshRoom;
      }
    }
    saveActiveSession();
    sound.playConfirm();
    showToast(`${toastPrefix} к «${restored.label || 'чекпоинту'}» выполнен.`, 'success');
    updateGamePanels();
    return restored;
  };

  const openCheckpointsForActive = async () => {
    const campId = state.currentCampaign?.id;
    if (!campId) {
      showToast('Активная кампания не найдена.', 'error');
      return;
    }
    if (state.user) {
      const srvList = await api.listServerCheckpoints(campId).catch(() => []);
      mergeServerCheckpoints(campId, srvList);
    }
    const isRoomOwner = !state.currentRoom || state.currentRoom.is_host !== false;
    openCheckpointsModal(campId, {
      campaignName: state.currentCampaign?.name || '',
      canCreate: isRoomOwner,
      readOnly: !isRoomOwner,
      onCreate: (label) => {
        const time = new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
        state.journalEntries.unshift({ title: label ? `Чекпоинт: ${label}` : 'Чекпоинт у костра сохранён', time });
        const cp = saveCampaignCheckpoint(campId, { isAuto: false, label });
        if (state.user) {
          api.saveServerCheckpoint(campId, buildCheckpointPayload(cp)).catch(() => {});
        }
        saveActiveSession();
        sound.playConfirm();
        showToast('Чекпоинт сохранён.', 'success');
        updateGamePanels();
      },
      onRollback: async (cpId) => {
        await performCheckpointRollback(campId, cpId, 'Откат');
      },
      onDelete: (cpId) => {
        if (state.user) api.deleteServerCheckpoint(campId, cpId).catch(() => {});
      },
      onListChange: () => {
        const cpBadge = qs('#checkpointsCountBadge');
        if (cpBadge) cpBadge.textContent = String(listCampaignCheckpoints(campId).length);
      },
    });
  };

  const triggerDeathOverlay = () => {
    const hero = getActiveHero();
    const campId = state.currentCampaign?.id;
    const cps = campId ? listCampaignCheckpoints(campId) : [];
    const aliveCp = cps.find((c) => c.heroCurrentHp === null || c.heroCurrentHp > 0) || cps[0] || null;
    sound.playDeath();
    openDeathOverlay({
      heroName: hero?.name || '',
      canRollback: Boolean(aliveCp),
      onRollback: async () => {
        if (!campId || !aliveCp) return;
        await performCheckpointRollback(campId, aliveCp.id, 'Возвращение к костру');
      },
      onOpenCheckpoints: cps.length > 0 ? openCheckpointsForActive : null,
      onStay: () => {},
    });
  };

  // Хук предпросмотра/тестирования эффектов (YOU DIED, d20-анимация, карта локаций)
  if (state.currentPage === 'game' && typeof window !== 'undefined') {
    window.NeuroFX = {
      triggerDeathBanner: triggerDeathOverlay,
      previewDiceRoll: (sides = 20, reason = 'Проверка судьбы') => {
        sound.playDice();
        return rollDice(sides, updateGamePanels, true, { sides, reason, dc: 14 });
      },
      addLocation: (locName) => {
        recordVisitedLocation(locName);
        updateGamePanels();
      },
    };
  }

  on('openCheckpointsBtn', 'click', openCheckpointsForActive);

  const gi = qs('#gameInput');
  on('gameSend', 'click', () => {
    if (gi && gi.value.trim()) {
      const value = gi.value;
      gi.value = '';
      sound.playClick();
      sendAction(value, updateGamePanels);
    }
  });
  if (gi) {
    gi.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') {
        e.preventDefault();
        qs('#gameSend')?.click();
      }
    });
  }

  const ci = qs('#chatInput');
  on('chatSend', 'click', () => {
    if (ci && ci.value.trim()) {
      const value = ci.value;
      ci.value = '';
      sound.playClick();
      sendChatMessage(value, updateGamePanels);
    }
  });
  if (ci) {
    ci.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') {
        e.preventDefault();
        qs('#chatSend')?.click();
      }
    });
  }

  document.querySelectorAll('[data-quick]').forEach((b) => {
    b.addEventListener('click', () => {
      const label = b.getAttribute('data-quick');
      const input = qs('#gameInput');
      if (input) {
        input.value = `${label}: `;
        input.focus();
      }
    });
  });

  // Настройки (фон костра, язык, звук Web Audio)
  on('navBonfireSound', 'click', () => {
    sound.setVolumes(state.ambienceVolume, state.sfxVolume);
    state.ambienceEnabled = sound.toggleBonfire();
    const btn = qs('#navBonfireSound');
    if (btn) {
      btn.textContent = state.ambienceEnabled ? '🔊' : '🔇';
      btn.title = state.ambienceEnabled ? t('bonfireOn') : t('bonfireOff');
    }
  });

  document.querySelectorAll('[data-hero-scene]').forEach((btn) => {
    btn.addEventListener('click', () => {
      state.heroScene = btn.dataset.heroScene;
      saveScenePreference();
      applyTheme();

      // Точечное обновление активной карточки и фона настроек без перерисовки страницы
      const sceneObj = HERO_SCENES.find((s) => s.id === state.heroScene) || HERO_SCENES[0];
      const bgImg = qs('#settingsBgImg');
      if (bgImg) bgImg.setAttribute('src', sceneObj.img);

      document.querySelectorAll('[data-hero-scene]').forEach((card) => {
        const isSel = card.dataset.heroScene === state.heroScene;
        card.classList.toggle('hero-roster-card--active', isSel);
        const existingBadge = card.querySelector('.scene-active-badge, span.absolute');
        if (isSel && !existingBadge) {
          const badge = document.createElement('span');
          badge.className = 'scene-active-badge absolute top-3 right-3 px-2.5 py-1 text-[10px] font-display uppercase tracking-[0.16em] bg-[#0b0d10]/90 border border-[#c88b3a] text-[#ffcf7a]';
          badge.textContent = t('activeScene');
          card.querySelector('.relative')?.appendChild(badge);
        } else if (!isSel && existingBadge) {
          existingBadge.remove();
        }
      });
    });
  });

  document.querySelectorAll('input[name="language"]').forEach((r) => {
    r.addEventListener('change', (e) => {
      state.language = e.target.value;
      saveLanguagePreference();
      if (state.user) {
        api.updateUserSettings(state.theme, state.language).catch(() => {});
      }
      render();
    });
  });

  on('ambVolSlider', 'input', (e) => {
    state.ambienceVolume = Number(e.target.value);
    saveAudioPreferences();
    sound.setVolumes(state.ambienceVolume, state.sfxVolume);
    const lbl = qs('#ambVolLabel');
    if (lbl) lbl.textContent = `${state.ambienceVolume}%`;
  });

  on('sfxVolSlider', 'input', (e) => {
    state.sfxVolume = Number(e.target.value);
    saveAudioPreferences();
    sound.setVolumes(state.ambienceVolume, state.sfxVolume);
    const lbl = qs('#sfxVolLabel');
    if (lbl) lbl.textContent = `${state.sfxVolume}%`;
  });

  on('toggleBonfireAudio', 'click', () => {
    sound.setVolumes(state.ambienceVolume, state.sfxVolume);
    state.ambienceEnabled = sound.toggleBonfire();
    const btn = qs('#toggleBonfireAudio');
    if (btn) btn.textContent = state.ambienceEnabled ? t('bonfireOn') : t('bonfireOff');
  });

  on('testSfxBtn', 'click', () => {
    sound.setVolumes(state.ambienceVolume, state.sfxVolume);
    sound.playChime();
  });

  // Туториал (записки Dark Souls — точечное обновление без перерисовки всей страницы)
  on('tutorialStart', 'click', () => (state.user ? go('new-game') : go('login')));

  const updateTutorialNotesOnly = () => {
    const host = qs('#tutorialNotesHost');
    if (!host) return;
    host.innerHTML = renderTutorialNotesMarkup();

    const toggleBtn = qs('#toggleAllNotes');
    if (toggleBtn) {
      toggleBtn.textContent = state.tutorialShowAll ? t('showOneNote') : t('showAllNotes');
    }

    document.querySelectorAll('[data-rune-select]').forEach((btn) => {
      const idx = Number(btn.dataset.runeSelect);
      btn.classList.toggle('soapstone-card--active', !state.tutorialShowAll && idx === state.tutorialActiveIdx);
    });

    bindTutorialNoteActions();
  };

  const bindTutorialNoteActions = () => {
    const host = qs('#tutorialNotesHost');
    if (!host) return;

    host.querySelectorAll('[data-note-next]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const idx = Number(btn.dataset.noteNext);
        state.tutorialActiveIdx = (idx + 1) % TUTORIAL_NOTES.length;
        state.tutorialShowAll = false;
        updateTutorialNotesOnly();
      });
    });

    host.querySelectorAll('[data-note-vote]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const idx = Number(btn.dataset.noteIdx);
        const dir = btn.dataset.noteVote;
        const prev = state.tutorialVoted[idx];
        if (prev === dir) return;

        if (prev === 'up') state.tutorialRatings[idx] -= 1;
        if (prev === 'down') state.tutorialRatings[idx] += 1;

        state.tutorialVoted[idx] = dir;
        state.tutorialRatings[idx] += dir === 'up' ? 1 : -1;
        showToast(dir === 'up' ? 'Записка оценена: Хорошо.' : 'Записка оценена: Плохо.', 'info', 2000);
        updateTutorialNotesOnly();
      });
    });
  };

  on('toggleAllNotes', 'click', () => {
    state.tutorialShowAll = !state.tutorialShowAll;
    updateTutorialNotesOnly();
  });

  document.querySelectorAll('[data-rune-select]').forEach((btn) => {
    btn.addEventListener('click', () => {
      state.tutorialActiveIdx = Number(btn.dataset.runeSelect);
      state.tutorialShowAll = false;
      updateTutorialNotesOnly();
    });
  });

  bindTutorialNoteActions();

  on('changeUsernameBtn', 'click', handleChangeUsername);
  on('changeAvatarBtn', 'click', handleChangeAvatar);
  on('openCreateCharacter', 'click', () => openCharacterCreator());
  on('createFirstCharacter', 'click', () => openCharacterCreator());

  // Просмотр 4 карточек героя (Раса / Класс / Черта / Способность) в лайтбоксе
  const bindSlotLightbox = (rootEl) => {
    if (!rootEl) return;
    rootEl.querySelectorAll('[data-slot-lightbox-src]').forEach((btn) => {
      btn.addEventListener('click', () => {
        openImageLightbox(btn.dataset.slotLightboxSrc, btn.dataset.slotLightboxTitle || 'Карточка героя');
      });
    });
  };

  // Профиль: точечное переключение героя без перерисовки всей страницы
  const bindProfileSheetEvents = () => {
    const host = qs('#profileSheetHost');
    if (!host) return;
    const activeChar = state.characters.find((c) => c.id === state.selectedCharacterId) || state.characters[0];
    if (!activeChar) return;

    host.querySelectorAll('[data-char-edit]').forEach((btn) => {
      btn.addEventListener('click', () => openCharacterCreator(btn.dataset.charEdit, 'profile'));
    });

    host.querySelectorAll('[data-char-delete]').forEach((btn) => {
      btn.addEventListener('click', () => handleDeleteCharacter(btn.dataset.charDelete));
    });

    bindSlotLightbox(host);
  };

  const updateProfileSheetOnly = () => {
    const host = qs('#profileSheetHost');
    if (!host) return;
    const activeChar = state.characters.find((c) => c.id === state.selectedCharacterId) || state.characters[0] || null;
    host.innerHTML = activeChar ? renderProfileSheetMarkup(activeChar) : '';
    bindProfileSheetEvents();
  };

  document.querySelectorAll('[data-char-select]').forEach((btn) => {
    btn.addEventListener('click', () => {
      state.selectedCharacterId = btn.dataset.charSelect;
      saveActiveSession();
      document.querySelectorAll('[data-char-select]').forEach((card) => {
        card.classList.toggle('hero-roster-card--active', card.dataset.charSelect === state.selectedCharacterId);
      });
      updateProfileSheetOnly();
    });
  });

  if (state.currentPage === 'profile') {
    bindProfileSheetEvents();
  }

  // Экран создания / редактирования персонажа (точечные обновления без мигания страницы)
  if (state.currentPage === 'create-character' && state.characterDraft) {
    const draft = state.characterDraft;

    const refreshDraftAvatar = () => {
      const host = qs('#draftAvatarHost');
      if (host) host.innerHTML = renderDraftAvatarMarkup(draft);
      saveActiveSession();
    };

    const refreshDraftTags = () => {
      const host = qs('#draftTagsHost');
      if (host) host.innerHTML = renderDraftTagsMarkup(draft);
      saveActiveSession();
    };

    const refreshDraftSlots = () => {
      const host = qs('#draftSlotsHost');
      if (!host) return;
      host.innerHTML = renderCharacterSlotsMarkup(draft);
      bindSlotLightbox(host);
      saveActiveSession();
    };

    const bindDraftStats = () => {
      const host = qs('#draftStatsHost');
      if (!host) return;
      const base = getBaseStatsForClass(draft.classId);

      host.querySelectorAll('[data-stat-inc]').forEach((btn) => {
        btn.addEventListener('click', () => {
          const key = btn.dataset.statInc;
          const remaining = getRemainingBonusPoints(draft.stats, draft.classId);
          if (remaining <= 0 || (draft.stats[key] ?? base[key]) >= 20) return;
          draft.stats[key] = (draft.stats[key] ?? base[key]) + 1;
          refreshDraftStats();
          refreshDraftTags();
        });
      });

      host.querySelectorAll('[data-stat-dec]').forEach((btn) => {
        btn.addEventListener('click', () => {
          const key = btn.dataset.statDec;
          const minVal = base[key] ?? 8;
          if ((draft.stats[key] ?? minVal) <= minVal) return;
          draft.stats[key] -= 1;
          refreshDraftStats();
          refreshDraftTags();
        });
      });

      host.querySelector('#autoAllocateStatsBtn')?.addEventListener('click', () => {
        draft.stats = autoAllocateStats(draft.classId);
        sound.playConfirm();
        showToast('Свободные очки распределены по приоритетам класса.', 'success', 2200);
        refreshDraftStats();
        refreshDraftTags();
      });

      host.querySelector('#resetStatsBtn')?.addEventListener('click', () => {
        draft.stats = getBaseStatsForClass(draft.classId);
        sound.playBack();
        refreshDraftStats();
        refreshDraftTags();
      });
    };

    const refreshDraftStats = () => {
      const host = qs('#draftStatsHost');
      if (!host) return;
      host.innerHTML = renderDraftStatsMarkup(draft);
      bindDraftStats();
      saveActiveSession();
    };

    const refreshDraftLists = () => {
      const host = qs('#draftListsHost');
      if (!host) return;
      host.innerHTML = renderDraftListsMarkup(draft);
      saveActiveSession();
    };

    on('cancelCharacter', 'click', () => {
      const backTo = state.characterReturnPage || 'profile';
      state.characterReturnPage = 'profile';
      state.characterDraft = null;
      go(backTo);
    });
    on('cancelCharacterBottom', 'click', () => {
      const backTo = state.characterReturnPage || 'profile';
      state.characterReturnPage = 'profile';
      state.characterDraft = null;
      go(backTo);
    });
    on('saveCharacterBtn', 'click', handleSaveCharacter);

    on('charName', 'input', (e) => {
      draft.name = e.target.value;
      if (!draft.avatarUrl) refreshDraftAvatar();
      saveActiveSession();
    });
    on('charAppearancePrompt', 'input', (e) => {
      draft.appearance = e.target.value;
      saveActiveSession();
    });
    on('charDescription', 'input', (e) => {
      draft.description = e.target.value;
      saveActiveSession();
    });
    on('charAvatarUrl', 'change', (e) => {
      draft.avatarUrl = e.target.value.trim();
      refreshDraftAvatar();
    });

    const fileInput = qs('#charAvatarFile');
    if (fileInput) {
      fileInput.addEventListener('change', (e) => {
        const file = e.target.files?.[0];
        if (!file) return;
        if (file.size > 1_400_000) {
          showToast('Файл портрета слишком большой (максимум 1.4 МБ).', 'error');
          fileInput.value = '';
          return;
        }
        const reader = new FileReader();
        reader.onload = () => {
          draft.avatarUrl = reader.result;
          refreshDraftAvatar();
        };
        reader.readAsDataURL(file);
      });
    }

    on('stubGenerateAvatar', 'click', async () => {
      if (!state.user) {
        showToast('Войдите в аккаунт для генерации портрета.', 'info');
        return;
      }
      const genBtn = qs('#stubGenerateAvatar');
      const prevText = genBtn ? genBtn.textContent : '';
      if (genBtn) {
        genBtn.disabled = true;
        genBtn.textContent = 'Генерация...';
      }
      try {
        const promptSig = JSON.stringify([
          draft.race,
          draft.classId,
          (draft.appearance || '').trim(),
          (draft.description || '').trim(),
        ]);
        const isRepeatClick = draft._lastPortraitSig === promptSig && Boolean(draft.avatarUrl);
        const payload = {
          name: draft.name || '',
          race: draft.race,
          classId: draft.classId,
          appearance: (draft.appearance || '').trim(),
          description: draft.description || '',
        };
        if (isRepeatClick) {
          payload.seed = Math.floor(Math.random() * 1_000_000_000) + 1;
        }
        const res = await api.generatePortrait(payload);
        if (res?.url) {
          draft._lastPortraitSig = promptSig;
          draft.avatarUrl = res.url;
          const urlInput = qs('#charAvatarUrl');
          if (urlInput) urlInput.value = res.url;
          refreshDraftAvatar();
          sound.playChime();
          showToast(
            res.cached
              ? 'Портрет из кэша. Нажми «Сгенерировать» ещё раз, если нужен новый вариант.'
              : 'Портрет героя сгенерирован!',
            'success'
          );
        }
      } catch (error) {
        showToast(`Не удалось сгенерировать портрет: ${error.message}`, 'error', 4500);
      } finally {
        if (genBtn) {
          genBtn.disabled = false;
          genBtn.textContent = prevText || t('generateBtn');
        }
      }
    });

    on('charRace', 'change', (e) => {
      draft.race = e.target.value;
      draft.traits = getFixedTraits(draft.race, draft.classId);
      refreshDraftSlots();
      refreshDraftLists();
      refreshDraftTags();
    });

    on('charClass', 'change', (e) => {
      applyClassAndRaceToDraft(draft, draft.race, e.target.value);
      refreshDraftStats();
      refreshDraftSlots();
      refreshDraftLists();
      refreshDraftTags();
    });

    bindDraftStats();
    bindSlotLightbox(qs('#draftSlotsHost'));
  }
}

function initScrollReveal() {
  const nodes = document.querySelectorAll('.reveal');
  if (!nodes.length) return;

  if (!('IntersectionObserver' in window)) {
    nodes.forEach((n) => n.classList.add('is-visible'));
    return;
  }

  const observer = new IntersectionObserver(
    (entries) => {
      entries.forEach((entry) => {
        if (entry.isIntersecting) {
          entry.target.classList.add('is-visible');
          observer.unobserve(entry.target);
        }
      });
    },
    { threshold: 0.14 }
  );

  nodes.forEach((n) => observer.observe(n));
}

export function render(animate = false) {
  const prevScrollY = window.scrollY;
  applyTheme();
  saveActiveSession();
  const root = document.getElementById('app');
  if (!root) return;
  root.innerHTML = (pages[state.currentPage] || pages.landing)();
  if (!animate) {
    root.querySelectorAll('.page-enter').forEach((el) => el.classList.remove('page-enter'));
    window.scrollTo(0, prevScrollY);
  }
  bindEvents();
  initScrollReveal();
}

async function init() {
  loadSavedPreferences();
  loadActiveSession();
  sound.setVolumes(state.ambienceVolume, state.sfxVolume);
  setupGlobalUiSounds();

  api.setUnauthorizedHandler(() => {
    if (state.user) {
      handleLogout(true);
      go('login');
    }
  });

  const hasAuth = Boolean(storage.getSessionToken?.() || storage.getUserCode());
  if (hasAuth) {
    try {
      state.user = await api.getMe();
      if (state.user?.user_code) {
        storage.saveUserCode(state.user.user_code);
      }
      state.campaigns = await api.getCampaigns();
      await syncUserCharacters();
      const srvSettings = await api.getUserSettings().catch(() => null);
      if (srvSettings) {
        if (srvSettings.theme) state.theme = srvSettings.theme;
        if (!localStorage.getItem('language') && (srvSettings.language === 'ru' || srvSettings.language === 'en')) {
          state.language = srvSettings.language;
          saveLanguagePreference();
        }
      }
      if (localStorage.getItem('language')) {
        api.updateUserSettings(state.theme, state.language).catch(() => {});
      }
    } catch {
      storage.removeSessionToken?.();
      storage.removeUserCode();
      state.user = null;
    }
  }

  state.currentPage = getPageFromHash() || 'landing';

  window.addEventListener('hashchange', () => {
    const next = getPageFromHash();
    if (next && next !== state.currentPage) {
      go(next, false);
    }
  });

  render(true);
}

init();
