import {
  state,
  getActiveHero,
  saveActiveSession,
  saveCampaignCheckpoint,
  restoreCampaignCheckpoint,
  deleteCampaignCheckpoint,
  deleteCampaignCheckpointSlot,
  buildCheckpointPayload,
  mergeServerCheckpoints,
} from '../state.js';
import { api } from '../api.js';
import { t } from '../i18n.js';
import { syncGameMessagesFromRoom, recordVisitedLocation } from '../game.js';
import { showToast } from '../components/toast.js';
import { openConfirmModal, openCheckpointsModal } from '../components/modals.js';
import { playGrimoireOpenTransition } from '../components/souls_fx.js';
import { sound } from '../audio.js';
import { computeMaxHp } from '../characters.js';
import {
  resetCampaignSessionState,
  isPlayerReadyInRoom,
  getActiveHeroRoomMeta,
  applySharedRoomSceneState,
  hydrateCampaignFromServer,
  renderLobbyChatRows,
  applyLobbyReadyUi,
  pollLobbyRoom,
  startLobbyPolling,
  loadPublicRooms,
} from '../coop_sync.js';
import { persistCharacters, openCharacterCreator } from './characters_ctrl.js';
import { qs, on } from './dom.js';

export async function handleStartCampaign(form, go) {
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
    resetCampaignSessionState();
    state.currentSceneCaption = newCampaign.name;
    recordVisitedLocation(newCampaign.name);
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

export async function handleJoinRoom(roomId, go) {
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

export async function handleSelectCampaign(campaignId, go, checkpointId = null) {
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

export async function handleDeleteCampaign(campaignId, render) {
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

function updateLobbyCampaignField(field, value, badgeSelector) {
  if (state.currentRoom && state.currentRoom.is_host === false) return;
  if (!state.currentCampaign) return;

  state.currentCampaign[field] = value;
  const badge = qs(badgeSelector);
  if (badge) badge.textContent = t(value);
  saveActiveSession();

  if (state.user && state.currentCampaign.id) {
    const roomCode = state.currentRoom?.room_code;
    api
      .updateCampaign(state.currentCampaign.id, { [field]: value })
      .then(() => {
        if (!roomCode) return null;
        return api.syncRoomState(roomCode, { bump_revision: true });
      })
      .then((fresh) => {
        if (fresh && state.currentRoom?.room_code === fresh.room_code) {
          state.currentRoom = fresh;
        }
      })
      .catch(() => {});
  }
}

export function bindCampaignAndLobbyEvents({ go, render }) {
  // Новая кампания
  const ngf = qs('#newGameForm');
  if (ngf) {
    ngf.addEventListener('submit', (e) => { e.preventDefault(); handleStartCampaign(ngf, go); });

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
    on('newGameCreateHeroBtn', 'click', () => openCharacterCreator(go, null, 'new-game'));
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
      handleJoinRoom(rawCode, go);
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
  on('refreshPublicRoomsBtn', 'click', () => loadPublicRooms(true, (code) => handleJoinRoom(code, go)));
  if (state.currentPage === 'join-room') {
    loadPublicRooms(false, (code) => handleJoinRoom(code, go));
  }

  // Сохранённые кампании
  on('toNewGame', 'click', () => go('new-game'));
  on('toNewGameTop', 'click', () => go('new-game'));
  document.querySelectorAll('[data-action="select-campaign"]').forEach((btn) => {
    btn.addEventListener('click', () => handleSelectCampaign(btn.dataset.id, go));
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
        onRollback: (cpId) => handleSelectCampaign(id, go, cpId),
        onDelete: (cpId) => {
          if (state.user) api.deleteServerCheckpoint(id, cpId).catch(() => {});
        },
        onListChange: () => render(false),
      });
    });
  });
  document.querySelectorAll('[data-action="delete-campaign"]').forEach((btn) => {
    btn.addEventListener('click', () => handleDeleteCampaign(btn.dataset.id, render));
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

  on('lobbyTone', 'change', (e) => updateLobbyCampaignField('tone', e.target.value, '#lobbyToneTag'));
  on('lobbyDifficulty', 'change', (e) => updateLobbyCampaignField('difficulty', e.target.value, '#lobbyDiffTag'));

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
      const bookTitle = state.currentRoom?.name || state.currentCampaign?.name || 'Neuro D&D';
      const bookSub = state.currentCampaign?.tone ? t(state.currentCampaign.tone) : '';
      await playGrimoireOpenTransition({
        title: bookTitle,
        subtitle: bookSub,
        onMidpoint: () => go('game'),
      });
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
}
