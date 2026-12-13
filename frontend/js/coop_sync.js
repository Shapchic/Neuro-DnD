import {
  state,
  getActiveHero,
  saveActiveSession,
  saveCampaignCheckpoint,
} from './state.js';
import { api } from './api.js';
import { t } from './i18n.js';
import { renderPublicRoomsMarkup, renderLobbyPlayersMarkup } from './pages.js';
import { syncGameMessagesFromRoom, recordVisitedLocation } from './game.js';
import { pushSceneImage } from './image_display.js';
import { showToast } from './components/toast.js';
import { playGrimoireOpenTransition } from './components/souls_fx.js';
import { sound } from './audio.js';
import { computeMaxHp, getClassName } from './characters.js';
import { qs } from './controllers/dom.js';

let lobbyPollTimer = null;
let lobbyPollInFlight = false;
let lobbyPollEpoch = 0;
let activeUpdateGamePanels = null;
let navigateTo = () => {};

export function configureCoopSync({ go } = {}) {
  if (typeof go === 'function') navigateTo = go;
}

export function setActiveGamePanelUpdater(fn) {
  activeUpdateGamePanels = typeof fn === 'function' ? fn : null;
}

export function stopLobbyPolling() {
  lobbyPollEpoch += 1;
  if (lobbyPollTimer) {
    clearInterval(lobbyPollTimer);
    lobbyPollTimer = null;
  }
}

export function resetCampaignSessionState() {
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

export function isPlayerReadyInRoom(room) {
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

export function getActiveHeroRoomMeta() {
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

export function applySharedRoomSceneState(room, isRollback = false) {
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
        const trimmed =
          matchIdx >= 0 ? list.slice(0, matchIdx + 1) : [{ name: nextLoc, time: '', visits: 1 }];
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

export async function hydrateCampaignFromServer(campaignId, replaceHistory = false) {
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

export function renderLobbyChatRows(chatBox, messages) {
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

export function applyLobbyReadyUi() {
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

export async function pollLobbyRoom(notifyManual = false) {
  const activePage = state.currentPage;
  if ((activePage !== 'lobby' && activePage !== 'game') || !state.currentRoom?.room_code) {
    stopLobbyPolling();
    return;
  }
  if (!notifyManual && document.hidden) return;
  if (lobbyPollInFlight) return;

  const prevRoom = state.currentRoom;
  const requestedRoomCode = prevRoom.room_code;
  const pollEpoch = lobbyPollEpoch;
  const isPollStale = () =>
    pollEpoch !== lobbyPollEpoch ||
    state.currentPage !== activePage ||
    state.currentRoom?.room_code !== requestedRoomCode;

  lobbyPollInFlight = true;
  try {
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

    const fresh = await api.getRoomDetails(requestedRoomCode);
    if (!fresh || isPollStale()) return;

    state.currentRoom = fresh;
    state.isLobbyReady = isPlayerReadyInRoom(fresh);
    const nextRev = Number(fresh.campaign_rev || 0);

    if (activePage === 'lobby') {
      if (!fresh.is_host && fresh.started) {
        const activeHero = getActiveHero();
        if (state.heroCurrentHp === null) {
          state.heroCurrentHp = activeHero ? computeMaxHp(activeHero.classId, activeHero.stats) : 20;
        }
        if (fresh.campaign_id) {
          await hydrateCampaignFromServer(fresh.campaign_id, state.sceneHistory.length === 0).catch(() => {});
          if (isPollStale()) return;
        }
        applySharedRoomSceneState(fresh);
        syncGameMessagesFromRoom(fresh);
        if (state.user) {
          api.syncRoomState(fresh.room_code, getActiveHeroRoomMeta() || {}).catch(() => {});
        }
        showToast('Хост начал поход!', 'success', 2600);
        playGrimoireOpenTransition({
          title: fresh.name || state.currentCampaign?.name || 'Neuro D&D',
          subtitle: state.currentCampaign?.tone ? t(state.currentCampaign.tone) : '',
          onMidpoint: () => navigateTo('game'),
        });
        return;
      }

      const shouldRefreshCampaignMeta =
        !fresh.is_host &&
        fresh.campaign_id &&
        (nextRev !== prevRev || notifyManual || state.currentCampaign?.id !== fresh.campaign_id);
      if (shouldRefreshCampaignMeta) {
        const details = await api.getCampaignDetails(fresh.campaign_id).catch(() => null);
        if (isPollStale()) return;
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
        rev: nextRev,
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
    if (!state.isRolling && nextRev !== prevRev && state.currentCampaign?.id) {
      const prevNonSys = (state.sceneHistory || []).filter((h) => h.role !== 'system');
      const prevHistSig = JSON.stringify(prevNonSys.map((h) => [h.role, h.content]));
      await hydrateCampaignFromServer(state.currentCampaign.id, true).catch(() => {});
      if (isPollStale()) return;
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
    if (isPollStale()) return;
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
      navigateTo('landing');
      return;
    }
    if (notifyManual && activePage === 'lobby') {
      showToast('Не удалось обновить комнату.', 'error');
    }
  } finally {
    lobbyPollInFlight = false;
  }
}

export function startLobbyPolling() {
  stopLobbyPolling();
  if ((state.currentPage !== 'lobby' && state.currentPage !== 'game') || !state.currentRoom?.room_code) return;
  lobbyPollTimer = setInterval(() => pollLobbyRoom(false), 3500);
}

export async function loadPublicRooms(showFeedback = false, onJoinRoom = null) {
  const host = qs('#publicRoomsHost');
  if (!host) return;
  host.innerHTML = renderPublicRoomsMarkup([], 'loading');

  try {
    const list = await api.getPublicRooms();
    state.rooms = Array.isArray(list) ? list : [];
    host.innerHTML = renderPublicRoomsMarkup(state.rooms, 'ready');
    host.querySelectorAll('[data-join-public-room]').forEach((btn) => {
      btn.addEventListener('click', () => {
        if (typeof onJoinRoom === 'function') onJoinRoom(btn.dataset.joinPublicRoom);
      });
    });
    if (showFeedback) {
      showToast(`Найдено открытых комнат: ${state.rooms.length}`, 'info', 2000);
    }
  } catch {
    state.rooms = [];
    host.innerHTML = renderPublicRoomsMarkup([], 'unavailable');
  }
}
