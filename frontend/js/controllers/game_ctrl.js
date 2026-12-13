import {
  state,
  getActiveHero,
  saveActiveSession,
  saveCampaignCheckpoint,
  restoreCampaignCheckpoint,
  deleteCampaignCheckpointSlot,
  listCampaignCheckpoints,
  buildCheckpointPayload,
  mergeServerCheckpoints,
} from '../state.js';
import { api } from '../api.js';
import {
  rollDice,
  generateCurrentSceneIllustration,
  sendAction,
  sendChatMessage,
  recordVisitedLocation,
  renderHeroInventoryMarkup,
  renderPlayers,
  renderInitiative,
  renderLocationMapMarkup,
  renderSceneHistoryMarkup,
  renderChatMessagesMarkup,
  renderDiceResultMarkup,
  renderJournalMarkup,
} from '../game.js';
import {
  bindSceneImageEvents,
  updateSceneImageHost,
  openImageLightbox,
} from '../image_display.js';
import { showToast } from '../components/toast.js';
import { openSettingsModal, openCheckpointsModal, openDeathOverlay } from '../components/modals.js';
import {
  showLocationBanner,
  showBonfireLitBanner,
  enqueueLootPopup,
  playGrimoireOpenTransition,
} from '../components/souls_fx.js';
import { sound } from '../audio.js';
import { computeMaxHp } from '../characters.js';
import {
  startLobbyPolling,
  setActiveGamePanelUpdater,
  getActiveHeroRoomMeta,
} from '../coop_sync.js';
import { persistCharacters } from './characters_ctrl.js';
import { qs, on } from './dom.js';

let lastAnnouncedGameEntryKey = '';

export function bindGameScreenEvents({ go, render }) {
  const bindInlineSceneImages = () => {
    const sb = qs('#sceneBox');
    if (!sb) return;
    sb.querySelectorAll('[data-scene-inline-img]').forEach((img) => {
      img.addEventListener('click', () => {
        openImageLightbox(img.dataset.sceneInlineImg, state.currentSceneCaption || 'Иллюстрация сцены');
      });
    });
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

    const activeHero = getActiveHero();
    if (activeHero && state.heroCurrentHp !== null) {
      const maxHp = computeMaxHp(activeHero.classId, activeHero.stats);
      const clamped = Math.max(0, Math.min(maxHp, state.heroCurrentHp));
      const nextPct = `${Math.round((clamped / maxHp) * 100)}%`;
      const txt = qs('#heroHpText');
      const bar = qs('#heroHpBar');
      const trail = qs('#heroHpTrail');
      const panel = qs('#heroCardPanel');
      if (txt) txt.textContent = `${clamped} / ${maxHp} HP`;
      if (bar) {
        const prevHp = bar.dataset.prevHp !== undefined ? Number(bar.dataset.prevHp) : clamped;
        bar.dataset.prevHp = String(clamped);
        bar.style.width = nextPct;
        if (trail) {
          if (clamped > prevHp) {
            trail.style.transition = 'width 0.25s ease-out';
            trail.style.width = nextPct;
            setTimeout(() => {
              trail.style.transition = '';
            }, 300);
          } else {
            trail.style.transition = '';
            trail.style.width = nextPct;
          }
        }
        if (panel && clamped < prevHp) {
          panel.classList.remove('hp-hit-shake', 'hp-heal-glow');
          void panel.offsetWidth;
          panel.classList.add('hp-hit-shake');
          setTimeout(() => panel.classList.remove('hp-hit-shake'), 480);
        } else if (panel && clamped > prevHp) {
          panel.classList.remove('hp-hit-shake', 'hp-heal-glow');
          panel.classList.add('hp-heal-glow');
          setTimeout(() => panel.classList.remove('hp-heal-glow'), 650);
        }
      }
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

    if (state.justDied) {
      state.justDied = false;
      triggerDeathOverlay();
    }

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
        showBonfireLitBanner(label || state.currentLocationName || '');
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

  bindPendingRollBtn();

  const sceneBox = qs('#sceneBox');
  if (sceneBox) sceneBox.scrollTop = sceneBox.scrollHeight;
  const chatBox = qs('#chatBox');
  if (chatBox) chatBox.scrollTop = chatBox.scrollHeight;

  on('backToLobby', 'click', () => go('lobby'));
  on('openSettings', 'click', () => openSettingsModal(render));

  if (state.currentPage === 'game') {
    setActiveGamePanelUpdater(updateGamePanels);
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

    // Стартовая иллюстрация (хост/соло), если автогенерация не отключена вручную
    if (
      state.user &&
      (state.sceneAutoGenMode || 'location') !== 'manual' &&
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

    if (typeof window !== 'undefined') {
      window.NeuroFX = {
        triggerDeathBanner: triggerDeathOverlay,
        previewDiceRoll: (sides = 20, reason = 'Проверка судьбы') => {
          sound.playDice();
          return rollDice(sides, updateGamePanels, true, { sides, reason, dc: 14 });
        },
        addLocation: (locName) => {
          recordVisitedLocation(locName);
          updateGamePanels();
          showLocationBanner(locName);
        },
        showLocation: (locName) => showLocationBanner(locName),
        bonfireLit: (subtitle = '') => showBonfireLitBanner(subtitle),
        showLoot: (name, kind = 'item', iconSrc = null) => enqueueLootPopup({ name, kind, iconSrc }),
        showGrimoire: (title = state.currentCampaign?.name || 'Хроники Пепла') =>
          playGrimoireOpenTransition({ title }),
        damageHero: (amount = 5) => {
          const hero = getActiveHero();
          const maxHp = hero ? computeMaxHp(hero.classId, hero.stats) : 20;
          const cur = state.heroCurrentHp !== null ? state.heroCurrentHp : maxHp;
          state.heroCurrentHp = Math.max(0, cur - Math.abs(Number(amount) || 4));
          if (state.heroCurrentHp === 0 && cur > 0) state.justDied = true;
          updateGamePanels();
        },
      };
    }

    const entryLoc = state.currentLocationName || state.currentSceneCaption || state.currentCampaign?.name || '';
    const entryKey = `${state.currentCampaign?.id || 'local'}::${entryLoc}`;
    if (entryLoc && lastAnnouncedGameEntryKey !== entryKey) {
      lastAnnouncedGameEntryKey = entryKey;
      setTimeout(() => {
        if (state.currentPage === 'game') {
          showLocationBanner(entryLoc, { playSound: false });
        }
      }, 650);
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
    showBonfireLitBanner(state.currentLocationName || state.currentSceneCaption || '');
    updateGamePanels();
  });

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
}
