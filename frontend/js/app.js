import {
  state,
  storage,
  applyTheme,
  loadSavedPreferences,
  saveThemePreferences,
  saveLanguagePreference,
} from './state.js';
import { api } from './api.js';
import { t, themePresets } from './i18n.js';
import { pages } from './pages.js';
import { rollDice, sendAction, sendChatMessage } from './game.js';
import { openDiceModal, openSettingsModal } from './components/modals.js';

function qs(sel, root = document) {
  return root.querySelector(sel);
}

function on(id, evt, handler) {
  const el = document.getElementById(id);
  if (el) el.addEventListener(evt, handler);
}

function go(page) {
  state.currentPage = page;
  render();
}

async function handleStartCampaign(form) {
  const name = form.querySelector('textarea').value.trim();
  const tone = form.querySelector('#toneSelect').value;
  const difficulty = form.querySelector('input[name="difficulty"]:checked').value;

  if (!name) {
    alert('Введите название или завязку кампании.');
    return;
  }

  try {
    const newCampaign = await api.createCampaign(name, tone, difficulty);
    state.currentCampaign = newCampaign;
    const newRoom = await api.createRoom(true, newCampaign.name);
    state.currentRoom = newRoom;
    go('lobby');
  } catch (error) {
    alert(`${t('error')}: ${error.message}`);
  }
}

async function handleJoinRoom(roomId) {
  if (!state.user) return go('login');
  const code = roomId.trim().toUpperCase();
  if (!code) return;

  try {
    await api.joinRoom(code);
    state.currentRoom = await api.getRoomDetails(code);
    go('lobby');
  } catch (error) {
    alert(`${t('error')}: ${error.message}`);
  }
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
    go('landing');
  } catch (error) {
    alert(`${t('error')}: ${error.message}`);
  }
}

async function handleRegister(form) {
  const email = form.email.value.trim();
  const password = form.password.value.trim();
  const confirm = form.confirmPassword.value.trim();
  const username = email.split('@')[0];

  if (!email || !password || password !== confirm) {
    alert('Проверьте правильность заполнения полей.');
    return;
  }

  try {
    const { user_code, profile } = await api.register(username, email, password);
    storage.saveUserCode(user_code);
    state.user = profile;
    state.campaigns = [];
    go('landing');
  } catch (error) {
    alert(`${t('error')}: ${error.message}`);
  }
}

function handleLogout() {
  storage.removeUserCode();
  state.user = null;
  state.campaigns = [];
  state.currentRoom = null;
  state.currentCampaign = null;
  go('landing');
}

async function handleChangeAvatar() {
  const newAvatarUrl = prompt('Введите URL нового аватара:');
  if (!newAvatarUrl || !newAvatarUrl.trim()) return;

  try {
    state.user = await api.updateAvatar(newAvatarUrl.trim());
    render();
  } catch (error) {
    alert(`${t('error')}: ${error.message}`);
  }
}

async function handleChangeUsername() {
  const newUsername = prompt('Введите новый ник:', state.user?.username || '');
  if (!newUsername || !newUsername.trim()) return;

  try {
    state.user = await api.updateProfile(newUsername.trim());
    render();
  } catch (error) {
    alert(`${t('error')}: ${error.message}`);
  }
}

async function handleSelectCampaign(campaignId) {
  const found = (state.campaigns || []).find((c) => String(c.id) === String(campaignId));
  if (!found) return;
  state.currentCampaign = found;
  try {
    state.currentRoom = await api.createRoom(true, found.name);
    go('lobby');
  } catch (error) {
    alert(`${t('error')}: ${error.message}`);
  }
}

async function handleDeleteCampaign(campaignId) {
  if (!confirm('Удалить выбранную кампанию?')) return;
  try {
    await api.deleteCampaign(campaignId);
    state.campaigns = await api.getCampaigns();
    render();
  } catch (error) {
    alert(`${t('error')}: ${error.message}`);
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

  // Авторизация
  const lf = qs('#loginForm');
  if (lf) lf.addEventListener('submit', (e) => { e.preventDefault(); handleLogin(lf); });
  const rf = qs('#registerForm');
  if (rf) rf.addEventListener('submit', (e) => { e.preventDefault(); handleRegister(rf); });
  on('goRegister', 'click', () => go('register'));
  on('goLogin', 'click', () => go('login'));

  // Новая кампания
  const ngf = qs('#newGameForm');
  if (ngf) ngf.addEventListener('submit', (e) => { e.preventDefault(); handleStartCampaign(ngf); });

  // Вход в комнату
  on('joinByCode', 'click', () => {
    const roomCodeInput = qs('#roomCode');
    if (roomCodeInput && roomCodeInput.value.trim()) {
      handleJoinRoom(roomCodeInput.value);
    }
  });

  // Сохранённые кампании
  on('toNewGame', 'click', () => go('new-game'));
  document.querySelectorAll('[data-action="select-campaign"]').forEach((btn) => {
    btn.addEventListener('click', () => handleSelectCampaign(btn.dataset.id));
  });
  document.querySelectorAll('[data-action="delete-campaign"]').forEach((btn) => {
    btn.addEventListener('click', () => handleDeleteCampaign(btn.dataset.id));
  });

  // Лобби
  let ready = false;
  const toggleReadyBtn = qs('#toggleReady');
  if (toggleReadyBtn) {
    toggleReadyBtn.addEventListener('click', () => {
      ready = !ready;
      toggleReadyBtn.textContent = ready ? `${t('ready')} ✓` : t('notReady');
      toggleReadyBtn.className = `w-full py-3 rounded-lg font-semibold transition-all ${
        ready ? 'bg-green-600 hover:bg-green-700' : 'bg-gray-600 hover:bg-gray-700'
      }`;
      const startBtn = qs('#startGame');
      if (startBtn) {
        if (ready) {
          startBtn.classList.remove('opacity-50', 'cursor-not-allowed');
          startBtn.dataset.enabled = '1';
        } else {
          startBtn.classList.add('opacity-50', 'cursor-not-allowed');
          startBtn.dataset.enabled = '';
        }
      }
    });
  }
  on('leave', 'click', () => go('landing'));
  const startBtn = qs('#startGame');
  if (startBtn) {
    startBtn.addEventListener('click', () => {
      if (startBtn.dataset.enabled === '1') go('game');
    });
  }
  on('lobbySend', 'click', () => {
    const inp = qs('#lobbyMsg');
    if (inp && inp.value.trim()) {
      sendChatMessage(inp.value, render);
      inp.value = '';
    }
  });

  // Игровой экран
  const sceneBox = qs('#sceneBox');
  if (sceneBox) sceneBox.scrollTop = sceneBox.scrollHeight;
  const chatBox = qs('#chatBox');
  if (chatBox) chatBox.scrollTop = chatBox.scrollHeight;

  on('backToLobby', 'click', () => go('lobby'));
  on('toggleMute', 'click', () => { state.isMuted = !state.isMuted; render(); });
  on('toggleMic', 'click', () => { state.isMicrophoneActive = !state.isMicrophoneActive; render(); });
  on('openSettings', 'click', () => openSettingsModal(render));

  const gi = qs('#gameInput');
  on('gameSend', 'click', () => {
    if (gi && gi.value.trim()) {
      const value = gi.value;
      gi.value = '';
      sendAction(value, render);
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
      sendChatMessage(value, render);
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
      if (label === t('rollCube')) {
        openDiceModal((sides) => rollDice(sides, render));
        return;
      }
      if (input) {
        input.value = `${label}: `;
        input.focus();
      }
    });
  });

  // Настройки
  themePresets().forEach((p, i) => {
    document.querySelectorAll(`[data-preset="${i}"]`).forEach((el) => {
      el.addEventListener('click', () => {
        state.theme = 'custom';
        state.customTheme = { primary: p.primary, secondary: p.secondary, background: p.background };
        saveThemePreferences();
        render();
      });
    });
  });
  on('cPrimary', 'input', (e) => {
    state.customTheme.primary = e.target.value;
    applyTheme();
    saveThemePreferences();
  });
  on('cSecondary', 'input', (e) => {
    state.customTheme.secondary = e.target.value;
    applyTheme();
    saveThemePreferences();
  });
  on('cBackground', 'input', (e) => {
    state.customTheme.background = e.target.value;
    applyTheme();
    saveThemePreferences();
  });
  document.querySelectorAll('input[name="language"]').forEach((r) => {
    r.addEventListener('change', (e) => {
      state.language = e.target.value;
      saveLanguagePreference();
      render();
    });
  });

  // Туториал и профиль
  on('tutorialStart', 'click', () => go('landing'));
  on('changeUsernameBtn', 'click', handleChangeUsername);
  on('changeAvatarBtn', 'click', handleChangeAvatar);
}

export function render() {
  applyTheme();
  const root = document.getElementById('app');
  if (!root) return;
  root.innerHTML = (pages[state.currentPage] || pages.landing)();
  bindEvents();
}

async function init() {
  loadSavedPreferences();

  const userCode = storage.getUserCode();
  if (userCode) {
    try {
      state.user = await api.getMe();
      state.campaigns = await api.getCampaigns();
      state.currentPage = 'landing';
    } catch {
      storage.removeUserCode();
      state.user = null;
      state.currentPage = 'landing';
    }
  } else {
    state.currentPage = 'landing';
  }

  render();
}

init();
