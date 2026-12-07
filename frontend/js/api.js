import { storage } from './state.js';

export const api = {
  BASE_URL: '/api',

  async fetchJSON(path, options = {}) {
    const url = this.BASE_URL + path;
    const headers = { ...options.headers };
    const userCode = storage.getUserCode();

    if (userCode) {
      headers['X-User-Code'] = userCode;
    }

    const fetchOptions = { ...options, headers };
    if (options.body) {
      headers['Content-Type'] = 'application/json';
      fetchOptions.body = JSON.stringify(options.body);
    }

    const response = await fetch(url, fetchOptions);
    if (!response.ok) {
      const errorData = await response.json().catch(() => ({ detail: response.statusText }));
      throw new Error(errorData.detail || 'Unknown server error');
    }

    if (response.status === 204) return null;
    return response.json();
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
