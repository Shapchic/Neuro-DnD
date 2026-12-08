import { storage } from './state.js';

const DEFAULT_TIMEOUT_MS = 15000;
const MASTER_TIMEOUT_MS = 130000;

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
    const userCode = storage.getUserCode();

    if (userCode) {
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

      if (response.status === 401 && path !== '/auth/login' && path !== '/auth/register') {
        if (onUnauthorizedCb) onUnauthorizedCb();
        throw new Error('Сессия истекла. Войдите в аккаунт заново.');
      }

      if (!response.ok) {
        const errorData = await response.json().catch(() => ({ detail: response.statusText }));
        throw new Error(errorData.detail || `HTTP ${response.status}`);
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

  getMe: () => api.fetchJSON('/auth/me'),

  getCampaigns: () => api.fetchJSON('/campaigns'),

  getCampaignDetails: (campaignId) => api.fetchJSON(`/campaigns/${campaignId}`),

  createCampaign: (name, tone, difficulty) =>
    api.fetchJSON('/campaigns', { method: 'POST', body: { name, tone, difficulty } }),

  addJournalEntry: (campaignId, role, content) =>
    api.fetchJSON(`/campaigns/${campaignId}/journal`, {
      method: 'POST',
      body: { message: { role, content } },
    }),

  saveServerCheckpoint: (campaignId) =>
    api.fetchJSON(`/campaigns/${campaignId}/checkpoint`, { method: 'POST' }),

  deleteCampaign: (campaignId) =>
    api.fetchJSON(`/campaigns/${campaignId}`, { method: 'DELETE' }),

  updateProfile: (username) =>
    api.fetchJSON('/users/profile', { method: 'PUT', body: { username } }),

  updateAvatar: (avatar_url) =>
    api.fetchJSON('/users/profile', { method: 'PUT', body: { avatar_url } }),

  getUserSettings: () => api.fetchJSON('/users/settings'),

  updateUserSettings: (theme, language) =>
    api.fetchJSON('/users/settings', { method: 'PUT', body: { theme, language } }),

  getAiCompletion: (campaignId, messages, context = null) =>
    api.fetchJSON('/ai/complete', {
      method: 'POST',
      timeoutMs: MASTER_TIMEOUT_MS,
      body: context ? { campaign_id: campaignId, messages, context } : { campaign_id: campaignId, messages },
    }),

  createRoom: (isPublic, name) =>
    api.fetchJSON('/rooms', { method: 'POST', body: { is_public: isPublic, name } }),

  joinRoom: (roomCode) =>
    api.fetchJSON('/rooms/join', { method: 'POST', body: { room_code: roomCode } }),

  getRoomDetails: (roomCode) => api.fetchJSON(`/rooms/${roomCode}`),

  getPublicRooms: () => api.fetchJSON('/rooms/public'),

  rollDice: (sides) =>
    api.fetchJSON('/dice/roll', { method: 'POST', body: { sides } }),
};
