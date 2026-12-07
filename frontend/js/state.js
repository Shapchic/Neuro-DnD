export const storage = {
  getUserCode: () => localStorage.getItem('user_code'),
  saveUserCode: (code) => localStorage.setItem('user_code', code),
  removeUserCode: () => localStorage.removeItem('user_code'),
};

export const state = {
  currentPage: 'landing',
  user: null,
  characters: [],
  selectedCharacterId: null,
  characterDraft: null,
  characterReturnPage: 'profile',
  heroCurrentHp: null,
  journalEntries: [],
  currentSceneImage: null,
  currentSceneCaption: '',
  tutorialActiveIdx: 0,
  tutorialShowAll: false,
  tutorialRatings: [139, 87, 64, 112, 204],
  tutorialVoted: {},
  campaigns: [],
  currentCampaign: null,
  rooms: [],
  currentRoom: null,
  isLobbyReady: false,
  lobbyMessages: [],
  initiativeOrder: [],
  sceneHistory: [],
  diceRoll: null,
  pendingCheck: null, // { sides: 20, reason: '...' } — приходит от Мастера по API
  isRolling: false,
  isMuted: false,
  isMicrophoneActive: false,
  theme: 'dark',
  language: 'ru',
  heroScene: 'castle',
  ambienceVolume: 45,
  sfxVolume: 60,
  ambienceEnabled: false,
  customTheme: {
    primary: '#c88b3a',
    secondary: '#7a2828',
    background: '#0b0d10',
  },
  chatMessages: [],
};

export function loadSavedPreferences() {
  const savedLang = localStorage.getItem('language');
  const savedScene = localStorage.getItem('heroScene');
  const savedAmb = localStorage.getItem('ambienceVolume');
  const savedSfx = localStorage.getItem('sfxVolume');

  if (savedLang === 'ru' || savedLang === 'en') state.language = savedLang;
  if (savedScene === 'castle' || savedScene === 'shrine') state.heroScene = savedScene;
  if (savedAmb !== null && !Number.isNaN(Number(savedAmb))) state.ambienceVolume = Number(savedAmb);
  if (savedSfx !== null && !Number.isNaN(Number(savedSfx))) state.sfxVolume = Number(savedSfx);
}

export function saveScenePreference() {
  localStorage.setItem('heroScene', state.heroScene);
}

export function saveAudioPreferences() {
  localStorage.setItem('ambienceVolume', String(state.ambienceVolume));
  localStorage.setItem('sfxVolume', String(state.sfxVolume));
}

export function saveLanguagePreference() {
  localStorage.setItem('language', state.language);
}

const SESSION_KEY = 'neuro_dnd_active_session';

export function saveActiveSession() {
  try {
    const payload = {
      selectedCharacterId: state.selectedCharacterId,
      characterDraft: state.characterDraft,
      characterReturnPage: state.characterReturnPage,
      currentCampaign: state.currentCampaign,
      currentRoom: state.currentRoom,
      isLobbyReady: state.isLobbyReady,
      lobbyMessages: state.lobbyMessages,
      sceneHistory: state.sceneHistory,
      chatMessages: state.chatMessages,
      journalEntries: state.journalEntries,
      heroCurrentHp: state.heroCurrentHp,
      currentSceneImage: state.currentSceneImage,
      currentSceneCaption: state.currentSceneCaption,
    };
    sessionStorage.setItem(SESSION_KEY, JSON.stringify(payload));
  } catch {
    // ignore quota errors
  }
}

export function loadActiveSession() {
  try {
    const raw = sessionStorage.getItem(SESSION_KEY);
    if (!raw) return;
    const data = JSON.parse(raw);
    if (!data || typeof data !== 'object') return;
    Object.assign(state, {
      selectedCharacterId: data.selectedCharacterId ?? state.selectedCharacterId,
      characterDraft: data.characterDraft ?? null,
      characterReturnPage: data.characterReturnPage ?? 'profile',
      currentCampaign: data.currentCampaign ?? null,
      currentRoom: data.currentRoom ?? null,
      isLobbyReady: Boolean(data.isLobbyReady),
      lobbyMessages: Array.isArray(data.lobbyMessages) ? data.lobbyMessages : [],
      sceneHistory: Array.isArray(data.sceneHistory) ? data.sceneHistory : [],
      chatMessages: Array.isArray(data.chatMessages) ? data.chatMessages : [],
      journalEntries: Array.isArray(data.journalEntries) ? data.journalEntries : [],
      heroCurrentHp: data.heroCurrentHp ?? null,
      currentSceneImage: data.currentSceneImage ?? null,
      currentSceneCaption: data.currentSceneCaption ?? '',
    });
  } catch {
    sessionStorage.removeItem(SESSION_KEY);
  }
}

export function applyTheme() {
  document.documentElement.style.setProperty('--primary', state.customTheme.primary);
  document.documentElement.style.setProperty('--secondary', state.customTheme.secondary);
  document.documentElement.style.setProperty('--background', state.customTheme.background);
  document.documentElement.classList.add('dark');
}
