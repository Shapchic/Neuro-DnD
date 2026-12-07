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
  listCampaignCheckpoints,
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
  sendAction,
  sendChatMessage,
  getActiveHero,
  renderHeroInventoryMarkup,
  renderInitiative,
  renderSceneHistoryMarkup,
  renderChatMessagesMarkup,
  renderDiceResultMarkup,
  renderJournalMarkup,
} from './game.js';
import {
  openImageLightbox,
  bindSceneImageEvents,
  updateSceneImageHost,
} from './image_display.js';
import { openSettingsModal, openCheckpointsModal } from './components/modals.js';
import { showToast } from './components/toast.js';
import { sound } from './audio.js';
import {
  computeMaxHp,
  loadCharacters,
  saveCharacters,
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

function stopLobbyPolling() {
  if (lobbyPollTimer) {
    clearInterval(lobbyPollTimer);
    lobbyPollTimer = null;
  }
}

async function pollLobbyRoom(notifyManual = false) {
  if (state.currentPage !== 'lobby' || !state.currentRoom?.room_code) {
    stopLobbyPolling();
    return;
  }
  if (!notifyManual && document.hidden) return;

  try {
    const prevPlayers = (state.currentRoom.players || []).join(',');
    const prevCount = (state.currentRoom.players || []).length;
    const fresh = await api.getRoomDetails(state.currentRoom.room_code);
    if (!fresh) return;

    state.currentRoom = fresh;
    const nextPlayers = (fresh.players || []).join(',');
    const nextCount = (fresh.players || []).length;

    if (nextPlayers !== prevPlayers || notifyManual) {
      const host = qs('#lobbyPlayersHost');
      const cnt = qs('#lobbyPlayersCount');
      if (host) host.innerHTML = renderLobbyPlayersMarkup();
      if (cnt) cnt.textContent = String(nextCount);
      saveActiveSession();

      if (nextCount > prevCount) {
        sound.playSelect();
        showToast('К костру присоединился новый путник!', 'success', 2600);
      } else if (notifyManual) {
        showToast('Состав отряда обновлён.', 'info', 1800);
      }
    }
  } catch {
    if (notifyManual) {
      showToast('Не удалось обновить комнату.', 'error');
    }
  }
}

function startLobbyPolling() {
  stopLobbyPolling();
  if (state.currentPage !== 'lobby' || !state.currentRoom?.room_code) return;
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
  stopLobbyPolling();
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
    state.currentCampaign = newCampaign;
    state.campaigns = await api.getCampaigns().catch(() => state.campaigns);

    const newRoom = await api.createRoom(isPublic, newCampaign.name);
    state.currentRoom = newRoom;
    state.isLobbyReady = false;
    state.lobbyMessages = [];
    state.chatMessages = [];
    state.journalEntries = [];
    state.pendingCheck = null;
    state.initiativeOrder = [];
    state.diceRoll = null;
    state.heroCurrentHp = null;
    state.currentSceneImage = null;
    state.currentSceneCaption = newCampaign.name;
    state.sceneImages = [];
    state.activeSceneImageId = null;
    state.activeEnemyVisual = null;
    state.sceneHistory = plot ? [{ role: 'assistant', content: plot }] : [];
    if (plot) {
      api.addJournalEntry(newCampaign.id, 'assistant', plot).catch(() => {});
    }
    saveCampaignCheckpoint(newCampaign.id);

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
    await api.joinRoom(code);
    state.currentRoom = await api.getRoomDetails(code);
    go('lobby');
  } catch (error) {
    showToast(`${t('error')}: ${error.message}`, 'error');
  }
}

function syncUserCharacters() {
  const code = state.user?.user_code || 'guest';
  state.characters = loadCharacters(code);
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
    state.characterDraft = normalizeCharacter(JSON.parse(JSON.stringify(found)));
  } else {
    state.characterDraft = createEmptyDraft('knight');
  }
  go('create-character');
}

function handleSaveCharacter() {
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
    description: (draft.description || '').trim(),
  });

  const existingIdx = state.characters.findIndex((c) => c.id === normalized.id);
  if (existingIdx >= 0) {
    state.characters[existingIdx] = normalized;
    showToast(`Персонаж «${name}» обновлён.`, 'success');
  } else {
    state.characters.unshift(normalized);
    showToast(`Персонаж «${name}» создан.`, 'success');
  }

  state.selectedCharacterId = normalized.id;
  state.characterDraft = null;
  persistCharacters();

  const targetPage = state.characterReturnPage || 'profile';
  state.characterReturnPage = 'profile';
  go(targetPage);
}

function handleDeleteCharacter(charId) {
  const target = state.characters.find((c) => c.id === charId);
  if (!target) return;
  if (!confirm(`Удалить персонажа «${target.name}»?`)) return;

  state.characters = state.characters.filter((c) => c.id !== charId);
  if (state.selectedCharacterId === charId) {
    state.selectedCharacterId = state.characters[0]?.id || null;
  }
  persistCharacters();
  showToast(`Персонаж «${target.name}» удалён.`, 'info');
  render(false);
}

async function handleLogin(form) {
  const email = form.email.value.trim();
  const password = form.password.value.trim();
  if (!email || !password) return;

  try {
    const { user_code, profile } = await api.login(email, password);
    storage.saveUserCode(user_code);
    state.user = profile;
    state.campaigns = await api.getCampaigns().catch(() => []);
    syncUserCharacters();
    showToast(`С возвращением, ${profile.username}.`, 'success');
    go('landing');
  } catch (error) {
    showToast(`${t('error')}: ${error.message}`, 'error');
  }
}

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[a-zA-Z]{2,}$/;
const USERNAME_RE = /^[a-zA-Zа-яА-ЯёЁ0-9_-]{3,24}$/;

function getKnownUsernames() {
  try {
    const raw = localStorage.getItem('neuro_dnd_known_usernames');
    return raw ? JSON.parse(raw) : [];
  } catch {
    return [];
  }
}

function rememberUsername(username) {
  const list = getKnownUsernames();
  const low = username.toLowerCase();
  if (!list.includes(low)) {
    list.push(low);
    localStorage.setItem('neuro_dnd_known_usernames', JSON.stringify(list));
  }
}

function validateUsernameValue(raw) {
  const val = raw.trim();
  if (!val) return { ok: false, msg: 'Введите никнейм.' };
  if (val.length < 3) return { ok: false, msg: 'Минимум 3 символа.' };
  if (val.length > 24) return { ok: false, msg: 'Максимум 24 символа.' };
  if (!USERNAME_RE.test(val)) return { ok: false, msg: 'Только буквы, цифры, «_» и «-» (без пробелов).' };
  if (getKnownUsernames().includes(val.toLowerCase())) {
    return { ok: false, msg: 'Этот никнейм уже занят.' };
  }
  return { ok: true, msg: 'Никнейм свободен и подходит.' };
}

function validateEmailValue(raw) {
  const val = raw.trim();
  if (!val) return { ok: false, msg: 'Введите адрес электронной почты.' };
  if (!EMAIL_RE.test(val)) return { ok: false, msg: 'Некорректный формат email (пример: hero@mail.ru).' };
  return { ok: true, msg: 'Корректный формат почты.' };
}

function getPasswordStrength(pwd) {
  if (!pwd) return { score: 0, label: 'Минимум 6 символов (лучше с цифрами и заглавными)', color: 'transparent', pct: 0 };
  if (pwd.length < 6) return { score: 1, label: 'Слишком короткий пароль (минимум 6 символов)', color: '#c44545', pct: 25 };
  let score = 1;
  if (pwd.length >= 8) score += 1;
  if (/[A-ZА-ЯЁ]/.test(pwd) && /[a-zа-яё]/.test(pwd)) score += 1;
  if (/\d/.test(pwd)) score += 1;
  if (/[^a-zA-Zа-яА-ЯёЁ0-9]/.test(pwd)) score += 1;
  if (score <= 2) return { score: 2, label: 'Слабый пароль — добавь цифры или заглавные буквы', color: '#c44545', pct: 40 };
  if (score === 3) return { score: 3, label: 'Средний пароль', color: '#c88b3a', pct: 70 };
  return { score: 4, label: 'Надёжный пароль', color: '#6e9e6e', pct: 100 };
}

function setFieldFeedback(inputEl, hintEl, ok, msg) {
  if (inputEl) {
    inputEl.classList.toggle('ds-input--valid', ok);
    inputEl.classList.toggle('ds-input--invalid', !ok);
  }
  if (hintEl) {
    hintEl.textContent = msg;
    hintEl.className = `field-hint ${ok ? 'field-hint--ok' : 'field-hint--err'}`;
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
    const { user_code, profile } = await api.register(username, email, password);
    rememberUsername(username);
    storage.saveUserCode(user_code);
    state.user = profile;
    state.campaigns = [];
    syncUserCharacters();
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

function handleLogout() {
  stopLobbyPolling();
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
  state.sceneImages = [];
  state.activeSceneImageId = null;
  state.activeEnemyVisual = null;
  saveActiveSession();
  showToast('Вы вышли из аккаунта.', 'info');
  go('landing');
}

async function handleChangeAvatar() {
  const newAvatarUrl = prompt('Введите URL нового аватара:');
  if (!newAvatarUrl || !newAvatarUrl.trim()) return;

  try {
    state.user = await api.updateAvatar(newAvatarUrl.trim());
    showToast('Аватар обновлён.', 'success');
    render();
  } catch (error) {
    showToast(`${t('error')}: ${error.message}`, 'error');
  }
}

async function handleChangeUsername() {
  const newUsername = prompt('Введите новый ник:', state.user?.username || '');
  if (!newUsername || !newUsername.trim()) return;

  try {
    state.user = await api.updateProfile(newUsername.trim());
    showToast('Имя героя обновлено.', 'success');
    render();
  } catch (error) {
    showToast(`${t('error')}: ${error.message}`, 'error');
  }
}

async function handleSelectCampaign(campaignId, checkpointId = null) {
  const found = (state.campaigns || []).find((c) => String(c.id) === String(campaignId));
  if (!found) return;
  state.currentCampaign = found;
  const restored = restoreCampaignCheckpoint(found.id, checkpointId);
  if (restored) {
    persistCharacters();
  } else {
    // Если локального кэша нет (другой браузер / очищен кэш) — подгружаем журнал кампании с сервера
    try {
      const details = await api.getCampaignDetails(found.id);
      const entries = details?.journal?.entries || [];
      if (entries.length > 0) {
        state.sceneHistory = entries.map((m) => ({
          role: m.role,
          content: m.content,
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
    state.currentRoom = await api.createRoom(true, found.name);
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
  if (!confirm('Удалить выбранную кампанию?')) return;
  try {
    await api.deleteCampaign(campaignId);
    deleteCampaignCheckpoint(campaignId);
    state.campaigns = await api.getCampaigns();
    showToast('Кампания удалена.', 'info');
    render();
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
  on('doLogout', 'click', handleLogout);
  on('back', 'click', () => go('landing'));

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
    if (roomCodeInput && roomCodeInput.value.trim()) {
      handleJoinRoom(roomCodeInput.value);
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
    btn.addEventListener('click', () => {
      const id = btn.dataset.id;
      const name = btn.dataset.name || '';
      openCheckpointsModal(id, {
        campaignName: name,
        canCreate: false,
        onRollback: (cpId) => handleSelectCampaign(id, cpId),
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
    if (state.currentCampaign) {
      state.currentCampaign.tone = e.target.value;
      const badge = qs('#lobbyToneTag');
      if (badge) badge.textContent = t(e.target.value);
      saveActiveSession();
    }
  });

  on('lobbyDifficulty', 'change', (e) => {
    if (state.currentCampaign) {
      state.currentCampaign.difficulty = e.target.value;
      const badge = qs('#lobbyDiffTag');
      if (badge) badge.textContent = t(e.target.value);
      saveActiveSession();
    }
  });

  on('toggleReady', 'click', () => {
    state.isLobbyReady = !state.isLobbyReady;

    const btn = qs('#toggleReady');
    if (btn) {
      btn.textContent = state.isLobbyReady ? `${t('ready')} ✓` : t('notReady');
      btn.className = `${state.isLobbyReady ? 'btn-ember' : 'btn-iron'} w-full`;
    }

    const host = qs('#lobbyPlayersHost');
    if (host) host.innerHTML = renderLobbyPlayersMarkup();

    const startBtn = qs('#startGame');
    if (startBtn) {
      startBtn.disabled = !state.isLobbyReady;
      startBtn.classList.toggle('opacity-45', !state.isLobbyReady);
      startBtn.classList.toggle('cursor-not-allowed', !state.isLobbyReady);
    }
    saveActiveSession();
  });

  on('refreshLobbyBtn', 'click', () => pollLobbyRoom(true));
  if (state.currentPage === 'lobby') {
    startLobbyPolling();
  }

  on('leave', 'click', () => {
    state.isLobbyReady = false;
    state.lobbyMessages = [];
    go('landing');
  });

  on('startGame', 'click', () => {
    if (!state.isLobbyReady) return;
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
    saveCampaignCheckpoint(state.currentCampaign?.id, { isAuto: true });
    sound.playChime();
    go('game');
  });

  const lobbyChatBox = qs('#lobbyChatBox');
  if (lobbyChatBox) lobbyChatBox.scrollTop = lobbyChatBox.scrollHeight;

  const lobbyChatForm = qs('#lobbyChatForm');
  if (lobbyChatForm) {
    lobbyChatForm.addEventListener('submit', (e) => {
      e.preventDefault();
      const inp = qs('#lobbyMsg');
      const text = inp ? inp.value.trim() : '';
      if (!text) return;

      const activeHero = (state.characters || []).find((c) => c.id === state.selectedCharacterId);
      const msg = {
        sender: activeHero?.name || state.user?.username || t('you'),
        text,
        timestamp: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
      };
      state.lobbyMessages.push(msg);
      sound.playClick();

      if (lobbyChatBox) {
        const row = document.createElement('div');
        row.innerHTML = `<span class="font-display text-xs text-[#9cb3a6]"></span><span class="text-[#e2d9c8] ml-1"></span><span class="text-[10px] text-[#6d675e] ml-1.5"></span>`;
        row.children[0].textContent = `${msg.sender}:`;
        row.children[1].textContent = msg.text;
        row.children[2].textContent = msg.timestamp;
        lobbyChatBox.appendChild(row);
        lobbyChatBox.scrollTop = lobbyChatBox.scrollHeight;
      }
      inp.value = '';
      inp.focus();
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

    const cpBadge = qs('#checkpointsCountBadge');
    if (cpBadge && state.currentCampaign?.id) {
      cpBadge.textContent = String(listCampaignCheckpoints(state.currentCampaign.id).length);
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
    bindSceneImageEvents(qs('#sceneImageHost') || document);
    bindInlineSceneImages();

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
    const time = new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
    state.journalEntries.unshift({ title: 'Чекпоинт у костра сохранён', time });
    saveActiveSession();
    saveCampaignCheckpoint(state.currentCampaign?.id, { isAuto: false });
    if (state.currentCampaign?.id) {
      api.saveServerCheckpoint(state.currentCampaign.id).catch(() => {});
    }
    sound.playChime();
    showToast('Ручной чекпоинт сохранён.', 'success');
    updateGamePanels();
  });

  on('openCheckpointsBtn', 'click', () => {
    const campId = state.currentCampaign?.id;
    if (!campId) {
      showToast('Активная кампания не найдена.', 'error');
      return;
    }
    openCheckpointsModal(campId, {
      campaignName: state.currentCampaign?.name || '',
      canCreate: true,
      onCreate: (label) => {
        const time = new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
        state.journalEntries.unshift({ title: label ? `Чекпоинт: ${label}` : 'Чекпоинт у костра сохранён', time });
        saveCampaignCheckpoint(campId, { isAuto: false, label });
        api.saveServerCheckpoint(campId).catch(() => {});
        saveActiveSession();
        sound.playConfirm();
        showToast('Чекпоинт сохранён.', 'success');
        updateGamePanels();
      },
      onRollback: (cpId) => {
        const restored = restoreCampaignCheckpoint(campId, cpId);
        if (!restored) return;
        persistCharacters();
        sound.playConfirm();
        showToast(`Откат к «${restored.label || 'чекпоинту'}» выполнен.`, 'success');
        updateGamePanels();
      },
      onListChange: () => {
        const cpBadge = qs('#checkpointsCountBadge');
        if (cpBadge) cpBadge.textContent = String(listCampaignCheckpoints(campId).length);
      },
    });
  });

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
        const reader = new FileReader();
        reader.onload = () => {
          draft.avatarUrl = reader.result;
          refreshDraftAvatar();
        };
        reader.readAsDataURL(file);
      });
    }

    on('stubGenerateAvatar', 'click', () => {
      const raceLabel = getRaceName(draft.race);
      const classLabel = getClassName(draft.classId);
      const heroName = draft.name ? `«${draft.name}»` : 'героя';
      showToast(
        `Генерация портрета ${heroName} (${raceLabel}, ${classLabel}) — заглушка, скоро подключится к сервису изображений.`,
        'info',
        4500
      );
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

function setupGlobalUiSounds() {
  const INTERACTIVE_SEL = [
    'button:not(:disabled)',
    'a[href]',
    '.soapstone-card',
    '.hero-roster-card',
    '.art-frame',
    'label.cursor-pointer',
    'input[type="range"]',
  ].join(', ');

  const BACK_SEL = [
    '#back',
    '#leave',
    '#backToLobby',
    '#cancelCharacter',
    '#cancelCharacterBottom',
    '#logoutBtn',
    '[data-close]',
    '[data-action="delete-campaign"]',
    '[data-char-delete]',
    '[data-inv-remove]',
    '[data-draft-remove-inv]',
    '[data-draft-remove-trait]',
    '[data-draft-remove-ability]',
    '.lightbox-close',
  ].join(', ');

  const SELECT_SEL = [
    '.soapstone-card',
    '.hero-roster-card',
    '[data-hero-scene]',
    '[data-plot-tpl]',
    '[data-quick]',
    '[data-modal-scene]',
    '[data-note-vote]',
    '[data-inv-toggle]',
    '.btn-ember',
  ].join(', ');

  const CUSTOM_SFX_IDS = new Set([
    'testSfxBtn',
    'startGame',
    'saveCheckpointBtn',
    'rollPendingCheckBtn',
    'autoAllocateStatsBtn',
    'resetStatsBtn',
  ]);

  let lastHovered = null;

  // Разблокируем аудиоконтекст на первом же пользовательском действии
  const unlockOnce = () => {
    sound.unlock();
  };
  document.addEventListener('pointerdown', unlockOnce, { passive: true });
  document.addEventListener('keydown', unlockOnce, { passive: true });

  // Тихий фортепианный отклик при наведении на любой интерактивный элемент
  document.addEventListener(
    'pointerover',
    (e) => {
      if (e.pointerType && e.pointerType !== 'mouse') return;
      const target = e.target instanceof Element ? e.target.closest(INTERACTIVE_SEL) : null;
      if (!target) {
        lastHovered = null;
        return;
      }
      if (target === lastHovered) return;
      lastHovered = target;
      sound.playHover();
    },
    { passive: true }
  );

  // Отклик на нажатие по всему сайту с учётом роли кнопки
  document.addEventListener('click', (e) => {
    const target = e.target instanceof Element ? e.target.closest(INTERACTIVE_SEL) : null;
    if (!target) return;
    if (target.id && CUSTOM_SFX_IDS.has(target.id)) return;
    if (target.matches('input[type="range"]')) return;

    if (target.matches(BACK_SEL)) {
      sound.playBack();
      return;
    }
    if (target.id === 'saveCharacterBtn' || target.matches('button[type="submit"]')) {
      sound.playConfirm();
      return;
    }
    if (target.matches(SELECT_SEL)) {
      sound.playSelect();
      return;
    }
    sound.playClick();
  });

  // Выбор пунктов в выпадающих списках и радио-переключателях
  document.addEventListener('change', (e) => {
    const target = e.target;
    if (!(target instanceof Element)) return;
    if (target.matches('select, input[type="radio"], input[type="checkbox"]')) {
      sound.playSelect();
    }
  });
}

async function init() {
  loadSavedPreferences();
  loadActiveSession();
  sound.setVolumes(state.ambienceVolume, state.sfxVolume);
  setupGlobalUiSounds();

  const userCode = storage.getUserCode();
  if (userCode) {
    try {
      state.user = await api.getMe();
      state.campaigns = await api.getCampaigns();
      syncUserCharacters();
      api.updateUserSettings(state.theme, state.language).catch(() => {});
    } catch {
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
