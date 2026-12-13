export const storage = {
  getUserCode: () => localStorage.getItem('user_code'),
  saveUserCode: (code) => localStorage.setItem('user_code', code),
  removeUserCode: () => localStorage.removeItem('user_code'),
  getSessionToken: () => localStorage.getItem('session_token'),
  saveSessionToken: (token) => {
    if (token) localStorage.setItem('session_token', token);
  },
  removeSessionToken: () => localStorage.removeItem('session_token'),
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
  visitedLocations: [], // [{ name, time, visits }]
  currentLocationName: '',
  justDied: false,
  sceneImages: [], // [{ id, src, type: 'location'|'enemy'|'prop', title, time }]
  activeSceneImageId: null,
  activeEnemyVisual: null, // { src, name, subtitle }
  isGeneratingImage: false,
  imageLoadingLabel: '',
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
  sceneAutoGenMode: 'location', // 'location' | 'every_turn' | 'manual'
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

export function getActiveHero() {
  const list = state.characters || [];
  return list.find((c) => c.id === state.selectedCharacterId) || list[0] || null;
}

export function loadSavedPreferences() {
  const savedLang = localStorage.getItem('language');
  const savedScene = localStorage.getItem('heroScene');
  const savedAutoGen = localStorage.getItem('sceneAutoGenMode');
  const savedAmb = localStorage.getItem('ambienceVolume');
  const savedSfx = localStorage.getItem('sfxVolume');

  if (savedLang === 'ru' || savedLang === 'en') state.language = savedLang;
  if (savedScene === 'majula') {
    state.heroScene = 'portal';
  } else if (['castle', 'shrine', 'portal', 'firelink3'].includes(savedScene)) {
    state.heroScene = savedScene;
  }
  if (['location', 'every_turn', 'manual'].includes(savedAutoGen)) state.sceneAutoGenMode = savedAutoGen;
  if (savedAmb !== null && !Number.isNaN(Number(savedAmb))) state.ambienceVolume = Number(savedAmb);
  if (savedSfx !== null && !Number.isNaN(Number(savedSfx))) state.sfxVolume = Number(savedSfx);
}

export function saveScenePreference() {
  localStorage.setItem('heroScene', state.heroScene);
}

export function saveSceneAutoGenPreference() {
  localStorage.setItem('sceneAutoGenMode', state.sceneAutoGenMode);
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
      visitedLocations: (state.visitedLocations || []).slice(-20),
      currentLocationName: state.currentLocationName || '',
      sceneImages: (state.sceneImages || []).slice(-16),
      activeSceneImageId: state.activeSceneImageId,
      activeEnemyVisual: state.activeEnemyVisual,
      pendingCheck: state.pendingCheck,
      initiativeOrder: state.initiativeOrder,
    };
    sessionStorage.setItem(SESSION_KEY, JSON.stringify(payload));
  } catch {
    // ignore quota errors
  }
}

function sanitizeSceneHistory(items) {
  if (!Array.isArray(items)) return [];
  return items.map((entry) => {
    if (!entry || typeof entry !== 'object') return entry;
    const { streaming, ...rest } = entry;
    return rest;
  });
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
      sceneHistory: sanitizeSceneHistory(data.sceneHistory),
      chatMessages: Array.isArray(data.chatMessages) ? data.chatMessages : [],
      journalEntries: Array.isArray(data.journalEntries) ? data.journalEntries : [],
      heroCurrentHp: data.heroCurrentHp ?? null,
      currentSceneImage: data.currentSceneImage ?? null,
      currentSceneCaption: data.currentSceneCaption ?? '',
      visitedLocations: Array.isArray(data.visitedLocations) ? data.visitedLocations : [],
      currentLocationName: data.currentLocationName ?? '',
      sceneImages: Array.isArray(data.sceneImages) ? data.sceneImages : [],
      activeSceneImageId: data.activeSceneImageId ?? null,
      activeEnemyVisual: data.activeEnemyVisual ?? null,
      pendingCheck: data.pendingCheck ?? null,
      initiativeOrder: Array.isArray(data.initiativeOrder) ? data.initiativeOrder : [],
    });
  } catch {
    sessionStorage.removeItem(SESSION_KEY);
  }
}

function getCheckpointKey(userCode) {
  return `neuro_dnd_checkpoints_${userCode || 'guest'}`;
}

function readAllCheckpoints(userCode) {
  try {
    const raw = localStorage.getItem(getCheckpointKey(userCode));
    const parsed = raw ? JSON.parse(raw) : {};
    return parsed && typeof parsed === 'object' ? parsed : {};
  } catch {
    return {};
  }
}

function writeAllCheckpoints(userCode, all) {
  localStorage.setItem(getCheckpointKey(userCode), JSON.stringify(all));
}

function normalizeCheckpointList(entry) {
  if (!entry) return [];
  if (Array.isArray(entry)) return entry.filter((x) => x && typeof x === 'object');
  // Миграция старого формата (один объект чекпоинта) в массив слотов
  if (typeof entry === 'object' && entry.savedAt) {
    return [{ id: 'cp_legacy', label: 'Последний чекпоинт', isAuto: true, ...entry }];
  }
  return [];
}

export function listCampaignCheckpoints(campaignId = state.currentCampaign?.id) {
  if (!campaignId) return [];
  const userCode = state.user?.user_code || storage.getUserCode() || 'guest';
  const all = readAllCheckpoints(userCode);
  return normalizeCheckpointList(all[String(campaignId)]);
}

// Не сохраняем огромные inline base64-картинки (>60KB) внутри кэша чекпоинтов (серверные URL сохраняются всегда)
function stripHeavyBase64(url) {
  if (typeof url === 'string' && url.startsWith('data:image/') && url.length > 60000) {
    return null;
  }
  return url || null;
}

function compactSceneHistory(list) {
  return (list || []).slice(-60).map((item) => ({
    ...item,
    image: stripHeavyBase64(item.image),
  }));
}

function compactSceneImages(list) {
  return (list || [])
    .slice(-12)
    .map((img) => ({ ...img, src: stripHeavyBase64(img.src) }))
    .filter((img) => Boolean(img.src));
}

let cpSeq = 0;

export function saveCampaignCheckpoint(campaignId = state.currentCampaign?.id, options = {}) {
  if (!campaignId) return null;
  const { isAuto = true, label = '' } = options;
  try {
    const userCode = state.user?.user_code || storage.getUserCode() || 'guest';
    const all = readAllCheckpoints(userCode);
    const list = normalizeCheckpointList(all[String(campaignId)]);

    const activeHero = (state.characters || []).find((c) => c.id === state.selectedCharacterId) || null;
    const now = new Date();
    const defaultLabel = isAuto
      ? `Автосохранение • ${state.currentSceneCaption || state.currentCampaign?.name || 'Поход'}`
      : label.trim() || `Костёр • ${state.currentSceneCaption || state.currentCampaign?.name || 'Поход'}`;

    const snapshot = {
      id: isAuto ? 'cp_auto' : `cp_${Date.now()}_${++cpSeq}`,
      label: defaultLabel,
      isAuto: Boolean(isAuto),
      savedAt: now.toISOString(),
      selectedCharacterId: state.selectedCharacterId,
      heroCurrentHp: state.heroCurrentHp,
      heroInventorySnapshot: activeHero ? JSON.parse(JSON.stringify(activeHero.inventory || [])) : null,
      heroAbilitiesSnapshot: activeHero ? JSON.parse(JSON.stringify(activeHero.abilities || [])) : null,
      heroCustomAbilityImage: stripHeavyBase64(activeHero?.customAbilityImage),
      heroCustomAbilityLabel: activeHero?.customAbilityLabel || null,
      sceneHistory: compactSceneHistory(state.sceneHistory),
      chatMessages: (state.chatMessages || []).slice(-80),
      journalEntries: (state.journalEntries || []).slice(0, 40),
      pendingCheck: state.pendingCheck || null,
      initiativeOrder: state.initiativeOrder || [],
      currentSceneImage: stripHeavyBase64(state.currentSceneImage),
      currentSceneCaption: state.currentSceneCaption || '',
      visitedLocations: (state.visitedLocations || []).slice(-20),
      currentLocationName: state.currentLocationName || '',
      sceneImages: compactSceneImages(state.sceneImages),
      activeSceneImageId: state.activeSceneImageId || null,
      activeEnemyVisual: state.activeEnemyVisual
        ? { ...state.activeEnemyVisual, src: stripHeavyBase64(state.activeEnemyVisual.src) }
        : null,
    };

    const nextList = isAuto
      ? [snapshot, ...list.filter((c) => !c.isAuto)].slice(0, 12)
      : [snapshot, ...list].slice(0, 12);

    all[String(campaignId)] = nextList;
    writeAllCheckpoints(userCode, all);
    return snapshot;
  } catch {
    return null;
  }
}

export function getCampaignCheckpointMeta(campaignId) {
  const list = listCampaignCheckpoints(campaignId);
  if (!list.length) return null;
  return {
    count: list.length,
    latest: list[0],
    savedAt: list[0].savedAt,
    sceneHistory: list[0].sceneHistory || [],
  };
}

export function restoreCampaignCheckpoint(campaignId, checkpointId = null) {
  const list = listCampaignCheckpoints(campaignId);
  const cp = checkpointId ? list.find((item) => item.id === checkpointId) : list[0];
  if (!cp) {
    state.sceneHistory = [];
    state.chatMessages = [];
    state.journalEntries = [];
    state.heroCurrentHp = null;
    state.pendingCheck = null;
    state.initiativeOrder = [];
    state.currentSceneImage = null;
    state.currentSceneCaption = '';
    state.visitedLocations = [];
    state.currentLocationName = '';
    state.sceneImages = [];
    state.activeSceneImageId = null;
    state.activeEnemyVisual = null;
    return null;
  }

  if (cp.selectedCharacterId && (state.characters || []).some((c) => c.id === cp.selectedCharacterId)) {
    state.selectedCharacterId = cp.selectedCharacterId;
  }
  state.heroCurrentHp = cp.heroCurrentHp ?? null;
  state.sceneHistory = sanitizeSceneHistory(
    Array.isArray(cp.sceneHistory) ? JSON.parse(JSON.stringify(cp.sceneHistory)) : []
  );
  state.chatMessages = Array.isArray(cp.chatMessages) ? JSON.parse(JSON.stringify(cp.chatMessages)) : [];
  state.journalEntries = Array.isArray(cp.journalEntries) ? JSON.parse(JSON.stringify(cp.journalEntries)) : [];
  state.pendingCheck = cp.pendingCheck ? JSON.parse(JSON.stringify(cp.pendingCheck)) : null;
  state.initiativeOrder = Array.isArray(cp.initiativeOrder) ? JSON.parse(JSON.stringify(cp.initiativeOrder)) : [];
  state.currentSceneImage = cp.currentSceneImage ?? null;
  state.currentSceneCaption = cp.currentSceneCaption ?? '';
  state.visitedLocations = Array.isArray(cp.visitedLocations) ? JSON.parse(JSON.stringify(cp.visitedLocations)) : [];
  state.currentLocationName = cp.currentLocationName ?? '';
  state.justDied = false;
  state.sceneImages = Array.isArray(cp.sceneImages) ? JSON.parse(JSON.stringify(cp.sceneImages)) : [];
  state.activeSceneImageId = cp.activeSceneImageId ?? null;
  state.activeEnemyVisual = cp.activeEnemyVisual ? JSON.parse(JSON.stringify(cp.activeEnemyVisual)) : null;

  // Восстановление инвентаря и способностей героя на момент чекпоинта (черты всегда фиксированы)
  const activeHero = (state.characters || []).find((c) => c.id === state.selectedCharacterId);
  if (activeHero) {
    if (Array.isArray(cp.heroInventorySnapshot)) {
      activeHero.inventory = JSON.parse(JSON.stringify(cp.heroInventorySnapshot));
    }
    if (Array.isArray(cp.heroAbilitiesSnapshot)) {
      activeHero.abilities = JSON.parse(JSON.stringify(cp.heroAbilitiesSnapshot));
    }
    activeHero.customAbilityImage = cp.heroCustomAbilityImage ?? null;
    activeHero.customAbilityLabel = cp.heroCustomAbilityLabel ?? null;
  }

  saveActiveSession();
  return cp;
}

export function deleteCampaignCheckpointSlot(campaignId, checkpointId) {
  if (!campaignId || !checkpointId) return [];
  try {
    const userCode = state.user?.user_code || storage.getUserCode() || 'guest';
    const all = readAllCheckpoints(userCode);
    const next = normalizeCheckpointList(all[String(campaignId)]).filter((c) => c.id !== checkpointId);
    all[String(campaignId)] = next;
    writeAllCheckpoints(userCode, all);
    return next;
  } catch {
    return [];
  }
}

export function deleteCampaignCheckpoint(campaignId) {
  if (!campaignId) return;
  try {
    const userCode = state.user?.user_code || storage.getUserCode() || 'guest';
    const all = readAllCheckpoints(userCode);
    delete all[String(campaignId)];
    writeAllCheckpoints(userCode, all);
  } catch {
    // ignore
  }
}

export function buildCheckpointPayload(cp) {
  if (!cp || typeof cp !== 'object') return null;
  return {
    id: cp.id || null,
    label: cp.label || '',
    is_auto: Boolean(cp.isAuto),
    snapshot: cp,
  };
}

export function mergeServerCheckpoints(campaignId, serverItems) {
  if (!campaignId || !Array.isArray(serverItems) || serverItems.length === 0) {
    return listCampaignCheckpoints(campaignId);
  }
  try {
    const userCode = state.user?.user_code || storage.getUserCode() || 'guest';
    const all = readAllCheckpoints(userCode);
    const localList = normalizeCheckpointList(all[String(campaignId)]);
    const byId = new Map();

    localList.forEach((cp) => {
      if (cp && cp.id) byId.set(cp.id, cp);
    });

    serverItems.forEach((srv) => {
      if (!srv || !srv.id) return;
      const snap = srv.snapshot && typeof srv.snapshot === 'object' ? srv.snapshot : null;
      const merged = snap
        ? { ...snap, id: srv.id, label: srv.label || snap.label, isAuto: Boolean(srv.is_auto), savedAt: snap.savedAt || srv.saved_at }
        : null;
      if (merged) {
        const existing = byId.get(srv.id);
        if (!existing || new Date(merged.savedAt || 0) >= new Date(existing.savedAt || 0)) {
          byId.set(srv.id, merged);
        }
      }
    });

    const sorted = Array.from(byId.values())
      .sort((a, b) => new Date(b.savedAt || 0) - new Date(a.savedAt || 0))
      .slice(0, 12);
    all[String(campaignId)] = sorted;
    writeAllCheckpoints(userCode, all);
    return sorted;
  } catch {
    return listCampaignCheckpoints(campaignId);
  }
}

export const SCENE_PALETTES = {
  // Оригинальная палитра Грозовой крепости (не трогаем!)
  castle: {
    primary: '#c88b3a',
    secondary: '#7a2828',
    background: '#0b0d10',
    papyrus: '#1f1b17',
  },
  // Храм Огня в лесу (DS1): мшистый изумруд и древнее золото
  shrine: {
    primary: '#93b874',
    secondary: '#2d593e',
    background: '#080d0a',
    papyrus: '#151e18',
  },
  // Багровый Портал: пылающий алый разлом, ночной индиго и обсидиановый камень
  portal: {
    primary: '#ea5c36',
    secondary: '#8a1e1c',
    background: '#0a0b12',
    papyrus: '#1b1418',
  },
  // Храм Огня Пепла (DS3): холодный пепельный сланец, серебро и винный багрянец
  firelink3: {
    primary: '#9eb4ca',
    secondary: '#6b2535',
    background: '#090b10',
    papyrus: '#171a22',
  },
};

export function getActiveScenePalette() {
  return SCENE_PALETTES[state.heroScene] || SCENE_PALETTES.castle;
}

export function applyTheme() {
  const sceneId = SCENE_PALETTES[state.heroScene] ? state.heroScene : 'castle';
  const pal = SCENE_PALETTES[sceneId];
  document.documentElement.dataset.scene = sceneId;
  document.documentElement.style.setProperty('--primary', pal.primary);
  document.documentElement.style.setProperty('--secondary', pal.secondary);
  document.documentElement.style.setProperty('--background', pal.background);
  document.documentElement.classList.add('dark');
}
