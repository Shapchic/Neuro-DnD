// Валидация полей регистрации, никнейма и оценки сложности пароля

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[a-zA-Z]{2,}$/;
const USERNAME_RE = /^[a-zA-Zа-яА-ЯёЁ0-9_-]{3,24}$/;
const KNOWN_USERNAMES_KEY = 'neuro_dnd_known_usernames';

export function getKnownUsernames() {
  try {
    const raw = localStorage.getItem(KNOWN_USERNAMES_KEY);
    return raw ? JSON.parse(raw) : [];
  } catch {
    return [];
  }
}

export function rememberUsername(username) {
  const list = getKnownUsernames();
  const low = String(username || '').trim().toLowerCase();
  if (low && !list.includes(low)) {
    list.push(low);
    localStorage.setItem(KNOWN_USERNAMES_KEY, JSON.stringify(list));
  }
}

export function validateUsernameValue(raw, { checkTaken = true } = {}) {
  const val = String(raw || '').trim();
  if (!val) return { ok: false, msg: 'Введите никнейм.' };
  if (val.length < 3) return { ok: false, msg: 'Минимум 3 символа.' };
  if (val.length > 24) return { ok: false, msg: 'Максимум 24 символа.' };
  if (!USERNAME_RE.test(val)) return { ok: false, msg: 'Только буквы, цифры, «_» и «-» (без пробелов).' };
  if (checkTaken && getKnownUsernames().includes(val.toLowerCase())) {
    return { ok: false, msg: 'Этот никнейм уже занят.' };
  }
  return { ok: true, msg: 'Никнейм свободен и подходит.' };
}

export function validateEmailValue(raw) {
  const val = String(raw || '').trim();
  if (!val) return { ok: false, msg: 'Введите адрес электронной почты.' };
  if (!EMAIL_RE.test(val)) return { ok: false, msg: 'Некорректный формат email (пример: hero@mail.ru).' };
  return { ok: true, msg: 'Корректный формат почты.' };
}

export function getPasswordStrength(pwd) {
  if (!pwd) {
    return { score: 0, label: 'Минимум 6 символов (лучше с цифрами и заглавными)', color: 'transparent', pct: 0 };
  }
  if (pwd.length < 6) {
    return { score: 1, label: 'Слишком короткий пароль (минимум 6 символов)', color: '#c44545', pct: 25 };
  }
  let score = 1;
  if (pwd.length >= 8) score += 1;
  if (/[A-ZА-ЯЁ]/.test(pwd) && /[a-zа-яё]/.test(pwd)) score += 1;
  if (/\d/.test(pwd)) score += 1;
  if (/[^a-zA-Zа-яА-ЯёЁ0-9]/.test(pwd)) score += 1;
  if (score <= 2) {
    return { score: 2, label: 'Слабый пароль — добавь цифры или заглавные буквы', color: '#c44545', pct: 40 };
  }
  if (score === 3) return { score: 3, label: 'Средний пароль', color: '#c88b3a', pct: 70 };
  return { score: 4, label: 'Надёжный пароль', color: '#6e9e6e', pct: 100 };
}

export function setFieldFeedback(inputEl, hintEl, ok, msg) {
  if (inputEl) {
    inputEl.classList.toggle('ds-input--valid', ok);
    inputEl.classList.toggle('ds-input--invalid', !ok);
  }
  if (hintEl) {
    hintEl.textContent = msg;
    hintEl.className = `field-hint ${ok ? 'field-hint--ok' : 'field-hint--err'}`;
  }
}
