export const storage = {
  getUserCode: () => localStorage.getItem('user_code'),
  saveUserCode: (code) => localStorage.setItem('user_code', code),
  removeUserCode: () => localStorage.removeItem('user_code'),
};

export const state = {
  currentPage: 'landing',
  user: null,
  campaigns: [],
  currentCampaign: null,
  rooms: [],
  currentRoom: null,
  initiativeOrder: [],
  sceneHistory: [],
  diceRoll: null,
  isRolling: false,
  isMuted: false,
  isMicrophoneActive: false,
  theme: 'dark',
  language: 'ru',
  customTheme: {
    primary: '#ff4500',
    secondary: '#8b0000',
    background: '#000000',
  },
  chatMessages: [],
};

export function loadSavedPreferences() {
  const savedLang = localStorage.getItem('language');
  const savedTheme = localStorage.getItem('theme');
  const savedCustomTheme = localStorage.getItem('customTheme');

  if (savedLang) state.language = savedLang;
  if (savedTheme) state.theme = savedTheme;

  if (savedCustomTheme) {
    try {
      const parsed = JSON.parse(savedCustomTheme);
      if (parsed && parsed.primary && parsed.secondary && parsed.background) {
        state.customTheme = parsed;
      }
    } catch {
      localStorage.removeItem('customTheme');
    }
  }
}

export function saveThemePreferences() {
  localStorage.setItem('theme', state.theme);
  localStorage.setItem('customTheme', JSON.stringify(state.customTheme));
}

export function saveLanguagePreference() {
  localStorage.setItem('language', state.language);
}

export function applyTheme() {
  document.documentElement.style.setProperty('--primary', state.customTheme.primary);
  document.documentElement.style.setProperty('--secondary', state.customTheme.secondary);
  document.documentElement.style.setProperty('--background', state.customTheme.background);
  if (state.theme === 'dark') {
    document.documentElement.classList.add('dark');
  } else {
    document.documentElement.classList.remove('dark');
  }
}
