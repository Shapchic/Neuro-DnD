import {
  state,
  storage,
  saveLanguagePreference,
  saveActiveSession,
} from '../state.js';
import { api } from '../api.js';
import { t } from '../i18n.js';
import { showToast } from '../components/toast.js';
import {
  rememberUsername,
  validateUsernameValue,
  validateEmailValue,
  getPasswordStrength,
  setFieldFeedback,
} from '../validation.js';
import { stopLobbyPolling, resetCampaignSessionState } from '../coop_sync.js';
import { syncUserCharacters } from './characters_ctrl.js';
import { qs, on } from './dom.js';

export async function handleLogin(form, go) {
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

export async function handleRegister(form, go) {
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

export function handleLogout(go, skipServerRevoke = false) {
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
  resetCampaignSessionState();
  saveActiveSession();
  showToast('Вы вышли из аккаунта.', 'info');
  go('landing');
}

export function bindAuthEvents({ go }) {
  const lf = qs('#loginForm');
  if (lf) lf.addEventListener('submit', (e) => { e.preventDefault(); handleLogin(lf, go); });

  const rf = qs('#registerForm');
  if (rf) {
    rf.addEventListener('submit', (e) => { e.preventDefault(); handleRegister(rf, go); });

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
}
