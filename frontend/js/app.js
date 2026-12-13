import {
  state,
  storage,
  applyTheme,
  loadSavedPreferences,
  saveLanguagePreference,
  saveActiveSession,
  loadActiveSession,
} from './state.js';
import { api } from './api.js';
import { pages } from './pages.js';
import { showToast } from './components/toast.js';
import { sound } from './audio.js';
import { setupGlobalUiSounds } from './sound_bindings.js';
import { createEmptyDraft } from './characters.js';
import {
  configureCoopSync,
  stopLobbyPolling,
  setActiveGamePanelUpdater,
} from './coop_sync.js';
import { on } from './controllers/dom.js';
import { handleLogout, bindAuthEvents } from './controllers/auth_ctrl.js';
import { syncUserCharacters, bindProfileAndCreatorEvents } from './controllers/characters_ctrl.js';
import { bindCampaignAndLobbyEvents } from './controllers/lobby_ctrl.js';
import { bindGameScreenEvents } from './controllers/game_ctrl.js';
import { bindSettingsAndTutorialEvents } from './controllers/settings_ctrl.js';

const VALID_PAGES = new Set([
  'landing',
  'login',
  'register',
  'new-game',
  'join-room',
  'saved-campaigns',
  'lobby',
  'game',
  'settings',
  'profile',
  'create-character',
  'tutorial',
]);

const AUTH_REQUIRED_PAGES = new Set([
  'new-game',
  'saved-campaigns',
  'profile',
  'create-character',
  'lobby',
  'game',
]);

function getPageFromHash() {
  const raw = (window.location.hash || '').replace(/^#/, '').trim();
  if (!raw || !VALID_PAGES.has(raw)) return null;
  if (AUTH_REQUIRED_PAGES.has(raw) && !state.user) return 'login';
  if (raw === 'create-character' && !state.characterDraft) {
    state.characterDraft = createEmptyDraft('knight');
  }
  if ((raw === 'lobby' || raw === 'game') && !state.currentRoom && !state.currentCampaign) {
    return 'landing';
  }
  return raw;
}

function go(page, updateHash = true) {
  if (page !== 'lobby' && page !== 'game') {
    stopLobbyPolling();
  }
  setActiveGamePanelUpdater(null);
  state.currentPage = page;
  saveActiveSession();
  if (updateHash && window.location.hash !== `#${page}`) {
    window.location.hash = `#${page}`;
  }
  window.scrollTo(0, 0);
  render(true);
}

function bindNavigationEvents() {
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
  on('doLogout', 'click', () => handleLogout(go, false));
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
}

function bindEvents() {
  const ctx = { go, render };
  bindNavigationEvents();
  bindAuthEvents(ctx);
  bindCampaignAndLobbyEvents(ctx);
  bindGameScreenEvents(ctx);
  bindSettingsAndTutorialEvents(ctx);
  bindProfileAndCreatorEvents(ctx);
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
  document.body.dataset.page = state.currentPage || 'landing';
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
  configureCoopSync({ go });
  loadSavedPreferences();
  loadActiveSession();
  sound.setVolumes(state.ambienceVolume, state.sfxVolume);
  setupGlobalUiSounds();

  api.setUnauthorizedHandler(() => {
    if (state.user) {
      handleLogout(go, true);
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
