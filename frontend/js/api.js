import { storage } from './state.js';

const DEFAULT_TIMEOUT_MS = 15000;
const MASTER_TIMEOUT_MS = 180000;

/**
 * @typedef {Object} MasterMeta
 * @property {number} [hp]
 * @property {number} [hp_delta]
 * @property {number} [roll_sides]
 * @property {string} [roll_reason]
 * @property {number} [roll_dc]
 * @property {Array<string|{name:string,equipped?:boolean,image?:string}>} [inventory_add]
 * @property {Array<string>} [inventory_remove]
 * @property {Array<string|{name:string,image?:string}>} [abilities_add]
 * @property {Array<string>} [abilities_remove]
 * @property {Array<{name:string,roll:number,is_current?:boolean}>|null} [initiative]
 * @property {string|Array<string>} [journal]
 * @property {string} [location]
 * @property {string} [location_image]
 * @property {string|null} [enemy_image]
 * @property {string} [enemy_name]
 * @property {boolean} [enemy_defeated]
 * @property {string} [prop_image]
 */

let onUnauthorizedCb = null;

export function formatApiErrorDetail(detail, fallback = 'Request failed') {
  if (Array.isArray(detail)) {
    const parts = detail
      .map((item) => {
        if (typeof item === 'string') return item;
        if (item && typeof item === 'object') {
          const field = Array.isArray(item.loc)
            ? item.loc.filter((seg) => seg !== 'body').join('.')
            : '';
          const msg = item.msg || JSON.stringify(item);
          return field ? `${field}: ${msg}` : msg;
        }
        return String(item ?? '');
      })
      .filter(Boolean);
    return parts.length > 0 ? parts.join('; ') : fallback;
  }
  if (detail && typeof detail === 'object') {
    return detail.msg || detail.message || JSON.stringify(detail);
  }
  return detail ? String(detail) : fallback;
}

export const api = {
  BASE_URL: '/api',

  /** @param {(() => void)|null} handler */
  setUnauthorizedHandler(handler) {
    onUnauthorizedCb = typeof handler === 'function' ? handler : null;
  },

  async fetchJSON(path, options = {}) {
    if (typeof navigator !== 'undefined' && navigator.onLine === false) {
      throw new Error('Нет подключения к сети.');
    }

    const url = this.BASE_URL + path;
    const headers = { ...options.headers };
    const sessionToken = storage.getSessionToken?.();
    const userCode = storage.getUserCode();

    if (sessionToken) {
      headers['Authorization'] = `Bearer ${sessionToken}`;
    } else if (userCode) {
      headers['X-User-Code'] = userCode;
    }

    const timeoutMs = Number(options.timeoutMs || DEFAULT_TIMEOUT_MS);
    const controller = typeof AbortController !== 'undefined' ? new AbortController() : null;
    const timer = controller ? setTimeout(() => controller.abort(), timeoutMs) : null;

    const fetchOptions = {
      method: options.method || 'GET',
      headers,
      signal: controller ? controller.signal : undefined,
    };

    if (options.body !== undefined) {
      headers['Content-Type'] = 'application/json';
      fetchOptions.body = JSON.stringify(options.body);
    }

    try {
      const response = await fetch(url, fetchOptions);

      if (response.status === 401 && path !== '/auth/login' && path !== '/auth/register' && path !== '/auth/logout') {
        if (onUnauthorizedCb) onUnauthorizedCb();
        throw new Error('Сессия истекла. Войдите в аккаунт заново.');
      }

      if (!response.ok) {
        const errorData = await response.json().catch(() => ({ detail: response.statusText }));
        const apiErr = new Error(formatApiErrorDetail(errorData?.detail, `HTTP ${response.status}`));
        apiErr.status = response.status;
        throw apiErr;
      }

      if (response.status === 204) return null;
      return response.json();
    } catch (err) {
      if (err && err.name === 'AbortError') {
        throw new Error('Превышено время ожидания ответа сервера (timeout).');
      }
      throw err;
    } finally {
      if (timer) clearTimeout(timer);
    }
  },

  register: (username, email, password) =>
    api.fetchJSON('/auth/register', { method: 'POST', body: { username, email, password } }),

  login: (email, password) =>
    api.fetchJSON('/auth/login', { method: 'POST', body: { email, password } }),

  logout: () => api.fetchJSON('/auth/logout', { method: 'POST' }),

  logoutAll: () => api.fetchJSON('/auth/logout-all', { method: 'POST' }),

  getMe: () => api.fetchJSON('/auth/me'),

  getCampaigns: () => api.fetchJSON('/campaigns'),

  getCampaignDetails: (campaignId) => api.fetchJSON(`/campaigns/${campaignId}`),

  createCampaign: (name, tone, difficulty) =>
    api.fetchJSON('/campaigns', { method: 'POST', body: { name, tone, difficulty } }),

  updateCampaign: (campaignId, payload) =>
    api.fetchJSON(`/campaigns/${campaignId}`, { method: 'PATCH', body: payload }),

  addJournalEntry: (campaignId, role, content, sender = null) =>
    api.fetchJSON(`/campaigns/${campaignId}/journal`, {
      method: 'POST',
      body: { message: sender ? { role, content, sender } : { role, content } },
    }),

  saveServerCheckpoint: (campaignId, payload = null) =>
    api.fetchJSON(`/campaigns/${campaignId}/checkpoint`, {
      method: 'POST',
      body: payload || {},
    }),

  listServerCheckpoints: (campaignId) =>
    api.fetchJSON(`/campaigns/${campaignId}/checkpoints`),

  restoreServerCheckpoint: (campaignId, checkpointId) =>
    api.fetchJSON(`/campaigns/${campaignId}/checkpoints/${checkpointId}/restore`, {
      method: 'POST',
    }),

  deleteServerCheckpoint: (campaignId, checkpointId) =>
    api.fetchJSON(`/campaigns/${campaignId}/checkpoints/${checkpointId}`, {
      method: 'DELETE',
    }),

  deleteCampaign: (campaignId) =>
    api.fetchJSON(`/campaigns/${campaignId}`, { method: 'DELETE' }),

  getCharacters: () => api.fetchJSON('/characters'),

  createCharacter: (payload) =>
    api.fetchJSON('/characters', { method: 'POST', body: payload }),

  updateCharacter: (characterId, payload) =>
    api.fetchJSON(`/characters/${characterId}`, { method: 'PUT', body: payload }),

  deleteCharacter: (characterId) =>
    api.fetchJSON(`/characters/${characterId}`, { method: 'DELETE' }),

  generatePortrait: (payload) =>
    api.fetchJSON('/images/generate-portrait', {
      method: 'POST',
      body: payload,
      timeoutMs: MASTER_TIMEOUT_MS,
    }),

  generateSceneImage: (payload) =>
    api.fetchJSON('/images/generate-scene', {
      method: 'POST',
      body: payload,
      timeoutMs: MASTER_TIMEOUT_MS,
    }),

  updateProfile: (username) =>
    api.fetchJSON('/users/profile', { method: 'PUT', body: { username } }),

  updateAvatar: (avatar_url) =>
    api.fetchJSON('/users/profile', { method: 'PUT', body: { avatar_url } }),

  getUserSettings: () => api.fetchJSON('/users/settings'),

  updateUserSettings: (theme, language) =>
    api.fetchJSON('/users/settings', { method: 'PUT', body: { theme, language } }),

  getAiCompletion: async (campaignId, messages, context = null, onToken = null, options = {}) => {
    if (typeof navigator !== 'undefined' && navigator.onLine === false) {
      throw new Error('Нет подключения к сети.');
    }

    const headers = {
      'Content-Type': 'application/json',
      Accept: 'text/event-stream, application/x-ndjson, application/json',
    };
    const sessionToken = storage.getSessionToken?.();
    const userCode = storage.getUserCode();
    if (sessionToken) {
      headers['Authorization'] = `Bearer ${sessionToken}`;
    } else if (userCode) {
      headers['X-User-Code'] = userCode;
    }

    const controller = typeof AbortController !== 'undefined' ? new AbortController() : null;
    const timer = controller ? setTimeout(() => controller.abort(), MASTER_TIMEOUT_MS) : null;
    const deferImages = options?.deferImages !== false;
    const body = context
      ? { campaign_id: campaignId, messages, context, defer_images: deferImages }
      : { campaign_id: campaignId, messages, defer_images: deferImages };

    try {
      const response = await fetch(`${api.BASE_URL}/ai/complete`, {
        method: 'POST',
        headers,
        body: JSON.stringify(body),
        signal: controller ? controller.signal : undefined,
      });

      if (response.status === 401) {
        if (onUnauthorizedCb) onUnauthorizedCb();
        throw new Error('Сессия истекла. Войдите в аккаунт заново.');
      }

      if (!response.ok) {
        const errorData = await response.json().catch(() => ({ detail: response.statusText }));
        const apiErr = new Error(formatApiErrorDetail(errorData?.detail, `HTTP ${response.status}`));
        apiErr.status = response.status;
        throw apiErr;
      }

      const contentType = (response.headers.get('content-type') || '').toLowerCase();
      const isStream =
        response.body &&
        (contentType.includes('text/event-stream') ||
          contentType.includes('application/x-ndjson') ||
          contentType.includes('text/plain'));

      // Обычный JSON-ответ (текущая реализация server/api/ai.py)
      if (!isStream) {
        return response.json();
      }

      // Потоковый ответ (SSE / NDJSON) — обновляем текст сцены по словам в реальном времени
      const reader = response.body.getReader();
      const decoder = new TextDecoder('utf-8');
      let buffer = '';
      let fullText = '';
      let finalMeta = null;
      let finalImage = null;
      let finalImages = null;

      const stripTrailingMetaBlock = (raw) => {
        const m = raw.match(/```(?:[ \t]*json)?[ \t]*(?:\r?\n[ \t]*\{|\{)/i);
        return m ? raw.slice(0, m.index).trimEnd() : raw;
      };

      const processLine = (line) => {
        const trimmed = line.trim();
        if (!trimmed || trimmed.startsWith(':')) return;
        const payloadStr = trimmed.startsWith('data:') ? trimmed.slice(5).trim() : trimmed;
        if (!payloadStr || payloadStr === '[DONE]') return;

        let obj = null;
        try {
          obj = JSON.parse(payloadStr);
        } catch {
          // Если сервер шлёт чистый текстовый поток без JSON-обёртки
          fullText += payloadStr;
          if (onToken) onToken(stripTrailingMetaBlock(fullText));
          return;
        }

        if (obj && typeof obj === 'object') {
          if (obj.error) {
            throw new Error(String(obj.error));
          }
          const chunk = obj.token ?? obj.delta ?? obj.chunk ?? obj.response ?? '';
          if (typeof chunk === 'string' && chunk) {
            fullText += chunk;
            if (onToken) onToken(stripTrailingMetaBlock(fullText));
          } else if (typeof obj.text === 'string' && obj.done) {
            fullText = obj.text;
            if (onToken) onToken(stripTrailingMetaBlock(fullText));
          }
          if (obj.meta && typeof obj.meta === 'object') finalMeta = obj.meta;
          if (obj.image) finalImage = obj.image;
          if (Array.isArray(obj.images)) finalImages = obj.images;
        }
      };

      while (true) {
        const { value, done } = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, { stream: true });
        const lines = buffer.split(/\r?\n/);
        buffer = lines.pop() || '';
        lines.forEach(processLine);
      }
      if (buffer.trim()) processLine(buffer);

      // Если сервер слал сырой текст модели с ```json / ``` блоком в конце — вырезаем meta
      let cleanText = fullText;
      if (!finalMeta) {
        const m = fullText.match(/```(?:[ \t]*json)?[ \t]*\r?\n?([\s\S]*?)\r?\n?[ \t]*```/i);
        if (m) {
          cleanText = fullText.replace(m[0], '').trim();
          try {
            finalMeta = JSON.parse(m[1]);
          } catch {
            // ignore malformed meta
          }
        }
      }

      return {
        text: cleanText.trim(),
        meta: finalMeta,
        image: finalImage,
        images: finalImages,
      };
    } catch (err) {
      if (err && err.name === 'AbortError') {
        throw new Error('Превышено время ожидания ответа сервера (timeout).');
      }
      throw err;
    } finally {
      if (timer) clearTimeout(timer);
    }
  },

  createRoom: (isPublic, name, heroMeta = null, campaignId = null) =>
    api.fetchJSON('/rooms', {
      method: 'POST',
      body: {
        is_public: isPublic,
        name,
        ...(campaignId ? { campaign_id: campaignId } : {}),
        ...(heroMeta || {}),
      },
    }),

  joinRoom: (roomCode, heroMeta = null) =>
    api.fetchJSON('/rooms/join', {
      method: 'POST',
      body: { room_code: roomCode, ...(heroMeta || {}) },
    }),

  getRoomDetails: (roomCode) => api.fetchJSON(`/rooms/${roomCode}`),

  getPublicRooms: () => api.fetchJSON('/rooms/public'),

  toggleRoomReady: (roomCode, payload = {}) =>
    api.fetchJSON(`/rooms/${roomCode}/ready`, { method: 'POST', body: payload }),

  startRoomGame: (roomCode, heroMeta = null) =>
    api.fetchJSON(`/rooms/${roomCode}/start`, { method: 'POST', body: heroMeta || {} }),

  syncRoomState: (roomCode, payload = {}) =>
    api.fetchJSON(`/rooms/${roomCode}/state`, { method: 'POST', body: payload }),

  sendRoomChat: (roomCode, text, sender = null, channel = 'lobby') =>
    api.fetchJSON(`/rooms/${roomCode}/chat`, {
      method: 'POST',
      body: { text, ...(sender ? { sender } : {}), channel },
    }),

  leaveRoom: (roomCode) =>
    api.fetchJSON(`/rooms/${roomCode}/leave`, { method: 'POST' }),

  rollDice: (sides) =>
    api.fetchJSON('/dice/roll', { method: 'POST', body: { sides } }),
};
