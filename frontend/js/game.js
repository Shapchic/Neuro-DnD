import { state } from './state.js';
import { api } from './api.js';
import { t } from './i18n.js';

export function rollDice(sides, onUpdate, isPrivate = false) {
  state.isRolling = true;
  onUpdate();

  setTimeout(() => {
    const result = Math.floor(Math.random() * sides) + 1;
    const timestamp = new Date().toLocaleTimeString();
    const player = state.user?.username || 'Игрок';

    state.diceRoll = { sides, result, isPrivate, timestamp, player };
    state.isRolling = false;

    if (!isPrivate) {
      state.chatMessages.push({
        id: Date.now(),
        text: `${player} ${t('rolled')} d${sides}: ${result}`,
        sender: 'system',
        timestamp,
      });
    }
    onUpdate();
  }, 600);
}

export function sendChatMessage(text, onUpdate) {
  const message = text.trim();
  if (!message) return;

  state.chatMessages.push({
    id: Date.now(),
    text: message,
    sender: state.user?.username || 'Игрок',
    timestamp: new Date().toLocaleTimeString(),
  });
  onUpdate();
}

export async function sendAction(text, onUpdate) {
  const action = text.trim();
  if (!action) return;

  const userMessage = { role: 'user', content: action };
  state.chatMessages.push({
    id: Date.now(),
    text: action,
    sender: state.user?.username || 'Игрок',
    timestamp: new Date().toLocaleTimeString(),
  });
  state.sceneHistory.push(userMessage);

  state.isRolling = true;
  onUpdate();

  try {
    if (!state.currentCampaign?.id) {
      throw new Error('Активная кампания не найдена.');
    }

    const campaignId = state.currentCampaign.id;
    const messagesForApi = state.sceneHistory.map((h) => ({
      role: h.role,
      content: h.content,
    }));

    const response = await api.getAiCompletion(campaignId, messagesForApi);
    const assistantMessage = {
      role: 'assistant',
      content: response.text,
      image: response.image || null,
    };

    state.sceneHistory.push(assistantMessage);
    state.chatMessages.push({
      id: Date.now(),
      text: response.text,
      sender: 'Мастер',
      timestamp: new Date().toLocaleTimeString(),
    });
  } catch (error) {
    state.sceneHistory.push({ role: 'system', content: `Ошибка: ${error.message}` });
    state.chatMessages.push({
      id: Date.now(),
      text: `Ошибка: ${error.message}`,
      sender: 'system',
      timestamp: new Date().toLocaleTimeString(),
    });
  } finally {
    state.isRolling = false;
    onUpdate();
  }
}

export function renderPlayers() {
  if (!state.currentRoom?.players || state.currentRoom.players.length === 0) {
    return '';
  }

  return `
    <div class="bg-black/50 rounded-xl p-6 border border-gray-800">
      <h3 class="text-xl font-semibold mb-4">${t('players')}</h3>
      <div class="space-y-3">
        ${state.currentRoom.players
          .map((raw) => {
            const isObj = typeof raw === 'object' && raw !== null;
            const isMe = isObj ? raw.is_me : raw === state.user?.user_code;
            const name = isMe ? t('you') : isObj ? raw.name : 'Игрок';
            const cls = (isObj && raw.class) || 'Adventurer';
            const hp = isObj && typeof raw.hp === 'number' ? raw.hp : 20;
            const maxHp = isObj && typeof raw.max_hp === 'number' && raw.max_hp > 0 ? raw.max_hp : 20;
            const pct = Math.max(0, Math.min(100, (hp / maxHp) * 100));

            return `
              <div class="p-3 bg-gray-800/50 rounded-lg">
                <div class="flex justify-between items-start mb-2">
                  <span class="font-semibold">${name}</span>
                  <span class="text-xs bg-purple-600 px-2 py-1 rounded">${cls}</span>
                </div>
                <div class="w-full bg-gray-700 rounded-full h-2">
                  <div class="bg-gradient-to-r from-green-400 to-red-400 h-2 rounded-full" style="width:${pct}%"></div>
                </div>
                <div class="text-xs text-gray-400 mt-1">${hp} / ${maxHp} HP</div>
              </div>
            `;
          })
          .join('')}
      </div>
    </div>`;
}

export function renderInitiative() {
  if (!state.initiativeOrder || state.initiativeOrder.length === 0) {
    return '';
  }

  return `
    <div class="bg-black/50 rounded-xl p-6 border border-gray-800">
      <h3 class="text-xl font-semibold mb-4">${t('initiative')}</h3>
      <div class="space-y-2">
        ${state.initiativeOrder
          .map(
            (c) => `
          <div class="p-2 rounded-lg text-sm ${c.is_current ? 'bg-red-900/50 border border-red-500/50' : 'bg-gray-800/50'}">
            ${c.name} <span class="text-gray-400">(${c.roll})</span>
          </div>`
          )
          .join('')}
      </div>
    </div>`;
}
