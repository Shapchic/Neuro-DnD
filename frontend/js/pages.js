import { state } from './state.js';
import { t, themePresets } from './i18n.js';
import { renderPlayers, renderInitiative } from './game.js';

export const pages = {
  login() {
    return `
      <div class="min-h-screen bg-[var(--background)] text-white flex items-center justify-center p-6">
        <div class="w-full max-w-md">
          <div class="bg-black/50 rounded-xl p-8 border border-gray-800">
            <div class="text-center mb-8">
              <div class="w-16 h-16 bg-gradient-to-br from-[var(--primary)] to-[var(--secondary)] rounded-lg flex items-center justify-center mx-auto mb-4">
                <svg class="w-8 h-8 text-white" fill="currentColor" viewBox="0 0 24 24">
                  <path d="M12 2L2 7l10 5 10-5-10-5zM2 17l10 5 10-5M2 12l10 5 10-5"/>
                </svg>
              </div>
              <h2 class="text-2xl font-bold">${t('login')}</h2>
              <p class="text-gray-400 mt-2">${t('welcomeBack')}</p>
            </div>
            <form id="loginForm" class="space-y-4">
              <div>
                <label class="block text-sm font-medium mb-1">${t('email')}</label>
                <input type="email" name="email" class="w-full bg-gray-800 border border-gray-700 rounded-lg px-4 py-2" required />
              </div>
              <div>
                <label class="block text-sm font-medium mb-1">${t('password')}</label>
                <input type="password" name="password" class="w-full bg-gray-800 border border-gray-700 rounded-lg px-4 py-2" required />
              </div>
              <div class="flex items-center justify-between">
                <label class="flex items-center"><input type="checkbox" class="mr-2"><span class="text-sm">${t('rememberMe')}</span></label>
                <a class="text-sm text-[var(--primary)] hover:text-[var(--primary)]/80" href="#">${t('forgotPassword')}</a>
              </div>
              <button type="submit" class="w-full bg-gradient-to-r from-[var(--primary)] to-[var(--secondary)] hover:from-[var(--primary)]/90 hover:to-[var(--secondary)]/90 py-2 rounded-lg font-semibold transition-all">${t('login')}</button>
              <div class="text-center text-sm text-gray-400 mt-4">
                ${t('needAccount')} <button type="button" id="goRegister" class="text-[var(--primary)] hover:text-[var(--primary)]/80 font-medium">${t('register')}</button>
              </div>
            </form>
          </div>
        </div>
      </div>`;
  },

  register() {
    return `
      <div class="min-h-screen bg-[var(--background)] text-white flex items-center justify-center p-6">
        <div class="w-full max-w-md">
          <div class="bg-black/50 rounded-xl p-8 border border-gray-800">
            <div class="text-center mb-8">
              <div class="w-16 h-16 bg-gradient-to-br from-[var(--primary)] to-[var(--secondary)] rounded-lg flex items-center justify-center mx-auto mb-4">
                <svg class="w-8 h-8 text-white" fill="currentColor" viewBox="0 0 24 24">
                  <path d="M16 11c1.66 0 3-1.34 3-3s-1.34-3-3-3-3 1.34-3 3 1.34 3 3 3zm-8 0c1.66 0 3-1.34 3-3S9.66 5 8 5 5 6.34 5 8s1.34 3 3 3z"/>
                </svg>
              </div>
              <h2 class="text-2xl font-bold">${t('register')}</h2>
              <p class="text-gray-400 mt-2">${t('createYourAccount')}</p>
            </div>
            <form id="registerForm" class="space-y-4">
              <div>
                <label class="block text-sm font-medium mb-1">${t('email')}</label>
                <input type="email" name="email" class="w-full bg-gray-800 border border-gray-700 rounded-lg px-4 py-2" required />
              </div>
              <div>
                <label class="block text-sm font-medium mb-1">${t('password')}</label>
                <input type="password" name="password" class="w-full bg-gray-800 border border-gray-700 rounded-lg px-4 py-2" required minlength="6" />
              </div>
              <div>
                <label class="block text-sm font-medium mb-1">${t('confirmPassword')}</label>
                <input type="password" name="confirmPassword" class="w-full bg-gray-800 border border-gray-700 rounded-lg px-4 py-2" required minlength="6" />
              </div>
              <button type="submit" class="w-full bg-gradient-to-r from-[var(--primary)] to-[var(--secondary)] hover:from-[var(--primary)]/90 hover:to-[var(--secondary)]/90 py-2 rounded-lg font-semibold transition-all">${t('createAccount')}</button>
              <div class="text-center text-sm text-gray-400 mt-4">
                ${t('alreadyHaveAccount')} <button type="button" id="goLogin" class="text-[var(--primary)] hover:text-[var(--primary)]/80 font-medium">${t('login')}</button>
              </div>
            </form>
          </div>
        </div>
      </div>`;
  },

  landing() {
    const authNav = !state.user
      ? `<button id="toLogin" class="hover:text-[var(--primary)] transition-colors">${t('login')}</button>
         <button id="toRegister" class="bg-gradient-to-r from-[var(--primary)] to-[var(--secondary)] px-4 py-2 rounded-lg hover:from-[var(--primary)]/90 hover:to-[var(--secondary)]/90">${t('register')}</button>`
      : `<button id="toProfile" class="hover:text-[var(--primary)] transition-colors">${t('profile')}</button>
         <button id="toTutorial" class="hover:text-[var(--primary)] transition-colors">${t('howToPlay')}</button>
         <button id="toSettings" class="hover:text-[var(--primary)] transition-colors">${t('settings')}</button>
         <button id="doLogout" class="text-red-400 hover:text-red-300 transition-colors">${t('logout')}</button>`;

    const steps = [
      { title: t('createRoom'), desc: "Нажми 'Новая игра' и получи уникальный код комнаты" },
      { title: t('joinByCode'), desc: 'Поделись кодом с друзьями, максимум 4 игрока' },
      { title: t('setPlot'), desc: 'Выбери тон повествования: эпический, тёмный или юмористический' },
      { title: 'Играй с Мастером', desc: 'Мастер подземелий ведёт историю и реагирует на ваши действия' },
    ];

    return `
      <div class="min-h-screen bg-[var(--background)] text-white relative overflow-hidden">
        <div class="fixed inset-0 overflow-hidden pointer-events-none">
          <div class="absolute top-20 left-10 w-3 h-3 bg-[var(--primary)] rounded-full animate-pulse"></div>
          <div class="absolute top-40 right-20 w-2 h-2 bg-[var(--secondary)] rounded-full animate-ping"></div>
          <div class="absolute bottom-32 left-1/3 w-2.5 h-2.5 bg-[var(--primary)] rounded-full animate-pulse"></div>
        </div>
        <div class="relative z-10 container mx-auto px-6 py-12">
          <header class="flex justify-between items-center mb-20">
            <div class="flex items-center space-x-3">
              <div class="w-12 h-12 bg-gradient-to-br from-[var(--primary)] to-[var(--secondary)] rounded-lg flex items-center justify-center">
                <svg class="w-8 h-8 text-white" fill="currentColor" viewBox="0 0 24 24">
                  <path d="M12 2L2 7l10 5 10-5-10-5zM2 17l10 5 10-5M2 12l10 5 10-5"/>
                </svg>
              </div>
              <h1 class="text-3xl font-bold bg-gradient-to-r from-[var(--primary)] to-[var(--secondary)] bg-clip-text text-transparent">Neuro D&amp;D</h1>
            </div>
            <nav class="flex items-center space-x-6">${authNav}</nav>
          </header>

          <div class="text-center mb-20">
            <h2 class="text-5xl md:text-7xl font-bold mb-6 leading-tight">${t('sceneDescription')}</h2>
            <p class="text-xl text-gray-300 mb-12 max-w-3xl mx-auto">${t('gameReady')}</p>
            <div class="flex flex-col sm:flex-row gap-4 justify-center mb-16">
              <button id="btnCreateRoom" class="bg-gradient-to-r from-[var(--primary)] to-[var(--secondary)] hover:from-[var(--primary)]/90 hover:to-[var(--secondary)]/90 px-8 py-4 rounded-xl font-semibold text-lg transition-all transform hover:scale-105 shadow-lg">${t('newGame')}</button>
              <button id="btnJoinRoom" class="border-2 border-[var(--primary)] hover:bg-[var(--primary)]/10 px-8 py-4 rounded-xl font-semibold text-lg transition-all">${t('joinRoom')}</button>
              <button id="btnContinue" class="border-2 border-[var(--secondary)] hover:bg-[var(--secondary)]/10 px-8 py-4 rounded-xl font-semibold text-lg transition-all">${t('continue')}</button>
            </div>
          </div>

          <div class="mb-20">
            <h3 class="text-3xl font-bold text-center mb-12">${t('howToPlay')}</h3>
            <div class="grid md:grid-cols-4 gap-8 max-w-6xl mx-auto">
              ${steps
                .map(
                  (s, i) => `
                <div class="text-center p-6 rounded-xl bg-black/50 border border-gray-800 hover:border-[var(--primary)]/50 transition-all">
                  <div class="w-12 h-12 bg-gradient-to-r from-[var(--primary)] to-[var(--secondary)] rounded-full flex items-center justify-center mx-auto mb-4 text-lg font-bold">${i + 1}</div>
                  <h4 class="text-xl font-semibold mb-2">${s.title}</h4>
                  <p class="text-gray-400">${s.desc}</p>
                </div>`
                )
                .join('')}
            </div>
          </div>
        </div>
      </div>`;
  },

  'new-game'() {
    return `
      <div class="min-h-screen bg-[var(--background)] text-white p-6">
        <div class="max-w-4xl mx-auto">
          <button id="back" class="mb-8 flex items-center text-[var(--primary)] hover:text-[var(--primary)]/80">&larr; ${t('back')}</button>
          <h2 class="text-4xl font-bold mb-8">${t('newGame')}</h2>
          <form id="newGameForm">
            <div class="grid lg:grid-cols-2 gap-8">
              <div class="space-y-6">
                <div class="bg-black/50 p-6 rounded-xl border border-gray-800">
                  <h3 class="text-xl font-semibold mb-4">${t('tone')}</h3>
                  <select id="toneSelect" class="w-full bg-gray-800 border border-gray-700 rounded-lg px-4 py-2">
                    <option value="epic_fantasy">${t('epic')}</option>
                    <option value="dark_fantasy">${t('dark')}</option>
                    <option value="humorous">${t('humorous')}</option>
                  </select>
                </div>
                <div class="bg-black/50 p-6 rounded-xl border border-gray-800">
                  <h3 class="text-xl font-semibold mb-4">${t('difficulty')}</h3>
                  <div class="space-y-2">
                    <label class="flex items-center"><input type="radio" name="difficulty" value="easy" class="mr-2"/> ${t('easy')}</label>
                    <label class="flex items-center"><input type="radio" name="difficulty" value="medium" class="mr-2" checked/> ${t('medium')}</label>
                    <label class="flex items-center"><input type="radio" name="difficulty" value="hard" class="mr-2"/> ${t('hard')}</label>
                  </div>
                </div>
              </div>
              <div class="space-y-6">
                <div class="bg-black/50 p-6 rounded-xl border border-gray-800">
                  <h3 class="text-xl font-semibold mb-4">${t('setPlot')}</h3>
                  <textarea placeholder="${t('campaignName')}" class="w-full bg-gray-800 border border-gray-700 rounded-lg px-4 py-2 h-48 resize-none"></textarea>
                </div>
              </div>
            </div>
            <div class="mt-8 text-center">
              <button type="submit" class="bg-gradient-to-r from-[var(--primary)] to-[var(--secondary)] hover:from-[var(--primary)]/90 hover:to-[var(--secondary)]/90 px-8 py-4 rounded-xl font-semibold text-lg transition-all transform hover:scale-105 shadow-lg">${t('createRoom')}</button>
            </div>
          </form>
        </div>
      </div>`;
  },

  'join-room'() {
    return `
      <div class="min-h-screen bg-[var(--background)] text-white p-6">
        <div class="max-w-4xl mx-auto">
          <button id="back" class="mb-8 flex items-center text-[var(--primary)] hover:text-[var(--primary)]/80">&larr; ${t('back')}</button>
          <h2 class="text-4xl font-bold mb-8">${t('joinRoom')}</h2>
          <div class="grid lg:grid-cols-2 gap-8">
            <div class="bg-black/50 p-8 rounded-xl border border-gray-800">
              <h3 class="text-2xl font-semibold mb-6">${t('enterRoomCode')}</h3>
              <div class="space-y-4">
                <input id="roomCode" type="text" placeholder="ABCD" maxlength="4" class="w-full bg-gray-800 border border-gray-700 rounded-lg px-4 py-3 text-2xl text-center tracking-widest uppercase"/>
                <button id="joinByCode" class="w-full bg-gradient-to-r from-[var(--primary)] to-[var(--secondary)] hover:from-[var(--primary)]/90 hover:to-[var(--secondary)]/90 py-3 rounded-lg font-semibold transition-all">${t('join')}</button>
              </div>
            </div>
          </div>
        </div>
      </div>`;
  },

  'saved-campaigns'() {
    const hasCampaigns = state.campaigns && state.campaigns.length > 0;
    return `
      <div class="min-h-screen bg-[var(--background)] text-white p-6">
        <div class="max-w-6xl mx-auto">
          <button id="back" class="mb-8 flex items-center text-[var(--primary)] hover:text-[var(--primary)]/80">&larr; ${t('back')}</button>
          <h2 class="text-4xl font-bold mb-8">${t('continue')}</h2>
          ${
            hasCampaigns
              ? `
            <div class="grid md:grid-cols-2 lg:grid-cols-3 gap-6">
              ${state.campaigns
                .map(
                  (c) => `
                <div class="bg-black/50 p-6 rounded-xl border border-gray-800 flex flex-col justify-between">
                  <div>
                    <h3 class="text-xl font-bold text-[var(--primary)] truncate">${c.name}</h3>
                    <p class="text-sm text-gray-400 mt-2">${t('tone')}: ${t(c.tone)}</p>
                    <p class="text-sm text-gray-400">${t('difficulty')}: ${t(c.difficulty)}</p>
                  </div>
                  <div class="flex gap-2 mt-4">
                    <button data-action="select-campaign" data-id="${c.id}" class="flex-grow bg-gray-700 hover:bg-gray-600 px-4 py-2 rounded-lg text-sm transition-colors">${t('continue')}</button>
                    <button data-action="delete-campaign" data-id="${c.id}" class="bg-red-800 hover:bg-red-700 px-4 py-2 rounded-lg text-sm transition-colors">🗑️</button>
                  </div>
                </div>`
                )
                .join('')}
            </div>`
              : `
            <div class="text-center py-16">
              <div class="text-6xl mb-4">📁</div>
              <h3 class="text-2xl font-semibold mb-2">${t('noSavedCampaigns')}</h3>
              <p class="text-gray-400 mb-6">${t('startNewGame')}</p>
              <button id="toNewGame" class="bg-gradient-to-r from-[var(--primary)] to-[var(--secondary)] hover:from-[var(--primary)]/90 hover:to-[var(--secondary)]/90 px-8 py-3 rounded-lg font-semibold transition-all">${t('newGame')}</button>
            </div>`
          }
        </div>
      </div>`;
  },

  lobby() {
    const room = state.currentRoom;
    return `
      <div class="min-h-screen bg-[var(--background)] text-white">
        <div class="container mx-auto px-6 py-8">
          <button id="back" class="mb-6 flex items-center text-[var(--primary)] hover:text-[var(--primary)]/80">&larr; ${t('back')}</button>
          <div class="grid lg:grid-cols-3 gap-8">
            <div class="lg:col-span-1">
              <div class="bg-black/50 rounded-xl p-6 border border-gray-800">
                <h3 class="text-2xl font-semibold mb-6">${t('players')} (${room?.players?.length || 0}/4)</h3>
                <div class="space-y-4 mb-6">
                  ${(room?.players || [])
                    .map(
                      (pCode) => `
                    <div class="p-4 bg-gray-800/50 rounded-lg">
                      <div class="flex items-center justify-between">
                        <div class="flex items-center space-x-3">
                          <div class="w-10 h-10 bg-gradient-to-br from-[var(--primary)] to-[var(--secondary)] rounded-full flex items-center justify-center text-sm font-bold">${pCode === state.user?.user_code ? state.user.username.charAt(0) : '?'}</div>
                          <div>
                            <p class="font-semibold">${pCode === state.user?.user_code ? t('you') : 'Player'}</p>
                            <span class="text-xs text-purple-400">${pCode === room.host_user_code ? t('host') : ''}</span>
                          </div>
                        </div>
                        <div class="w-3 h-3 rounded-full bg-green-400"></div>
                      </div>
                    </div>`
                    )
                    .join('')}
                </div>
                <button id="toggleReady" class="w-full py-3 rounded-lg font-semibold transition-all bg-gray-600 hover:bg-gray-700">${t('notReady')}</button>
              </div>
            </div>
            <div class="lg:col-span-2 space-y-8">
              <div class="bg-black/50 rounded-xl p-8 border border-gray-800">
                <div class="flex justify-between items-start mb-6">
                  <div>
                    <h2 class="text-3xl font-bold mb-2">${room?.name || t('campaignName')}</h2>
                    <p class="text-gray-400">Код комнаты: <span class="font-mono bg-gray-800 px-2 py-1 rounded">${room?.room_code || '____'}</span></p>
                  </div>
                  <div class="text-right">
                    <p class="text-sm text-gray-400">${t('host')}:</p>
                    <p class="font-semibold">${room?.host_user_code || '____'}</p>
                  </div>
                </div>
                <div class="grid md:grid-cols-2 gap-6">
                  <div>
                    <h3 class="text-lg font-semibold mb-3">${t('campaignSettings')}</h3>
                    <div class="space-y-3">
                      <div>
                        <label class="block text-sm text-gray-400 mb-1">${t('tone')}</label>
                        <select id="tone" class="w-full bg-gray-800 border border-gray-700 rounded-lg px-3 py-2">
                          <option>${t('classicDnD')}</option>
                          <option>${t('epic')}</option>
                          <option>${t('dark')}</option>
                          <option>${t('humorous')}</option>
                          <option>${t('rulesFirst')}</option>
                        </select>
                      </div>
                      <div>
                        <label class="block text-sm text-gray-400 mb-1">${t('difficulty')}</label>
                        <select id="difficulty" class="w-full bg-gray-800 border border-gray-700 rounded-lg px-3 py-2">
                          <option>${t('easy')}</option>
                          <option selected>${t('medium')}</option>
                          <option>${t('hard')}</option>
                        </select>
                      </div>
                    </div>
                  </div>
                  <div>
                    <h3 class="text-lg font-semibold mb-3">${t('chat')}</h3>
                    <div class="bg-gray-800/50 rounded-lg h-48 p-4 mb-3 overflow-y-auto">
                      <div class="space-y-2 text-sm">
                        <div class="text-[var(--primary)]">${t('system')}: ${t('youJoined')}</div>
                      </div>
                    </div>
                    <div class="flex gap-2">
                      <input id="lobbyMsg" class="flex-1 bg-gray-800 border border-gray-700 rounded-lg px-3 py-2 text-sm" placeholder="${t('message')}">
                      <button id="lobbySend" class="bg-[var(--primary)] hover:bg-[var(--primary)]/90 px-4 py-2 rounded-lg text-sm font-semibold transition-colors">&crarr;</button>
                    </div>
                  </div>
                </div>
              </div>
              <div class="flex justify-end space-x-4">
                <button id="leave" class="px-6 py-3 border border-gray-700 rounded-lg hover:bg-gray-800 transition-colors">${t('logout')}</button>
                <button id="startGame" class="px-8 py-3 bg-gradient-to-r from-[var(--primary)] to-[var(--secondary)] hover:from-[var(--primary)]/90 hover:to-[var(--secondary)]/90 rounded-lg font-semibold transition-all opacity-50 cursor-not-allowed">${t('startGame')}</button>
              </div>
            </div>
          </div>
        </div>
      </div>`;
  },

  game() {
    return `
      <div class="min-h-screen bg-[var(--background)] text-white relative">
        <div class="container mx-auto px-6 py-4">
          <div class="flex justify-between items-center mb-6">
            <div class="flex items-center space-x-4">
              <button id="backToLobby" class="text-[var(--primary)] hover:text-[var(--primary)]/80">&larr; ${t('back')}</button>
              <h1 class="text-2xl font-bold">${state.currentRoom?.name || t('campaignName')}</h1>
            </div>
            <div class="flex items-center space-x-4">
              <button id="toggleMute" class="w-10 h-10 rounded-full flex items-center justify-center bg-gray-800 hover:bg-gray-700 transition-colors" title="${state.isMuted ? t('unmute') : t('mute')}">${state.isMuted ? '🔇' : '🔊'}</button>
              <button id="toggleMic" class="w-10 h-10 rounded-full flex items-center justify-center ${state.isMicrophoneActive ? 'bg-red-600' : 'bg-gray-800 hover:bg-gray-700'} transition-colors" title="${state.isMicrophoneActive ? t('microphoneOn') : t('microphoneOff')}">🎤</button>
              <button id="openSettings" class="w-10 h-10 rounded-full flex items-center justify-center bg-gray-800 hover:bg-gray-700 transition-colors" title="${t('settings')}">⚙️</button>
              <button id="saveCheckpointBtn" class="bg-green-600 hover:bg-green-700 px-4 py-2 rounded-lg font-semibold text-sm transition-colors">${t('saveCheckpoint')}</button>
            </div>
          </div>

          <div class="grid lg:grid-cols-4 gap-6">
            <div class="lg:col-span-1 space-y-6">
              ${renderPlayers()}
              ${renderInitiative()}
            </div>

            <div class="lg:col-span-2 space-y-6">
              <div class="bg-black/50 rounded-xl overflow-hidden border border-gray-800">
                <div class="p-6 h-[60vh] overflow-y-auto" id="sceneBox">
                  ${
                    state.sceneHistory.length === 0
                      ? `<div class="text-center py-12 text-gray-500">${t('sceneDescription')}</div>`
                      : state.sceneHistory
                          .map(
                            (scene) => `
                        <div class="mb-6 ${scene.role === 'assistant' ? 'text-[var(--primary)]' : 'text-white'}">
                          <p class="text-lg leading-relaxed mb-4">${scene.content}</p>
                          ${scene.image ? `<img src="${scene.image}" alt="Сцена" class="w-full h-80 object-cover rounded-lg mb-4">` : ''}
                        </div>`
                          )
                          .join('')
                  }
                  ${
                    state.isRolling
                      ? `
                    <div class="flex items-center space-x-2 text-[var(--primary)]">
                      <div class="w-2 h-2 bg-[var(--primary)] rounded-full animate-bounce"></div>
                      <div class="w-2 h-2 bg-[var(--primary)] rounded-full animate-bounce" style="animation-delay:.1s"></div>
                      <div class="w-2 h-2 bg-[var(--primary)] rounded-full animate-bounce" style="animation-delay:.2s"></div>
                      <span class="text-sm">${t('aiGenerating')}</span>
                    </div>`
                      : ''
                  }
                </div>
              </div>

              <div class="bg-black/50 rounded-xl p-6 border border-gray-800">
                <div class="grid grid-cols-2 md:grid-cols-5 gap-3 mb-4">
                  ${[
                    { label: t('attack'), icon: '⚔️' },
                    { label: t('explore'), icon: '🔍' },
                    { label: t('negotiate'), icon: '💬' },
                    { label: t('useItem'), icon: '🎒' },
                    { label: t('rollCube'), icon: '🎲' },
                  ]
                    .map(
                      (a) =>
                        `<button data-quick="${a.label}" class="p-3 rounded-lg font-semibold text-sm transition-all hover:scale-105 bg-gray-800 hover:bg-gray-700"><div class="text-lg mb-1">${a.icon}</div><div>${a.label}</div></button>`
                    )
                    .join('')}
                </div>
                <div class="flex items-center space-x-2">
                  <input id="gameInput" type="text" placeholder="${t('enterAction')}" class="flex-1 bg-gray-800 border border-gray-700 rounded-lg px-4 py-3">
                  <button id="gameSend" class="bg-gradient-to-r from-[var(--primary)] to-[var(--secondary)] hover:from-[var(--primary)]/90 hover:to-[var(--secondary)]/90 px-6 py-3 rounded-lg font-semibold transition-all">${t('send')}</button>
                </div>
              </div>
            </div>

            <div class="lg:col-span-1 space-y-6">
              <div class="bg-black/50 rounded-xl border border-gray-800">
                <div class="p-4 border-b border-gray-800"><h3 class="text-xl font-semibold">${t('chat')}</h3></div>
                <div id="chatBox" class="p-4 h-96 overflow-y-auto">
                  <div class="space-y-3 text-sm">
                    ${state.chatMessages
                      .map(
                        (msg) => `
                      <div class="${msg.sender === 'system' ? 'text-[var(--primary)] italic' : ''}">
                        ${msg.sender !== 'system' ? `<div class="font-semibold text-[var(--primary)]">${msg.sender}</div>` : ''}
                        <div>${msg.text}</div>
                        <div class="text-xs text-gray-500">${msg.timestamp}</div>
                      </div>`
                      )
                      .join('')}
                  </div>
                </div>
                <div class="p-4 border-t border-gray-800">
                  <div class="flex gap-2">
                    <input id="chatInput" type="text" placeholder="${t('message')}" class="flex-1 bg-gray-800 border border-gray-700 rounded-lg px-3 py-2 text-sm">
                    <button id="chatSend" class="bg-[var(--primary)] hover:bg-[var(--primary)]/90 px-3 py-2 rounded-lg text-sm font-semibold transition-colors">&crarr;</button>
                  </div>
                </div>
              </div>
              <div class="bg-black/50 rounded-xl p-6 border border-gray-800">
                <h3 class="text-xl font-semibold mb-4">${t('journal')}</h3>
                <div class="space-y-3 text-sm text-gray-300">
                  <div class="p-3 bg-gray-800/50 rounded-lg">
                    <div class="font-semibold text-[var(--primary)]">${t('campaignStart')}</div>
                    <div class="text-xs text-gray-500">15:23</div>
                  </div>
                </div>
              </div>
            </div>
          </div>
        </div>
        <div id="modals"></div>
      </div>`;
  },

  settings() {
    const presets = themePresets();
    return `
      <div class="min-h-screen bg-[var(--background)] text-white p-6">
        <div class="max-w-4xl mx-auto">
          <button id="back" class="mb-8 flex items-center text-[var(--primary)] hover:text-[var(--primary)]/80">&larr; ${t('back')}</button>
          <h2 class="text-4xl font-bold mb-8">${t('settings')}</h2>
          <div class="grid md:grid-cols-2 gap-8">
            <div class="space-y-6">
              <div class="bg-black/50 p-6 rounded-xl border border-gray-800">
                <h3 class="text-2xl font-semibold mb-4">${t('themeSettings')}</h3>
                <div class="space-y-4">
                  ${presets
                    .map(
                      (p, i) => `
                    <div class="p-4 rounded-lg border cursor-pointer transition-all border-gray-700 hover:border-gray-500" data-preset="${i}">
                      <div class="font-semibold">${p.name}</div>
                      <div class="h-2 rounded mt-2" style="background:linear-gradient(to right, ${p.primary}, ${p.secondary})"></div>
                    </div>`
                    )
                    .join('')}
                </div>
                <div class="mt-6 p-4 bg-gray-800/50 rounded-lg">
                  <h4 class="font-semibold mb-3">${t('customTheme')}</h4>
                  <div class="grid grid-cols-3 gap-4">
                    <div><label class="block text-sm mb-1">${t('primary')}</label><input id="cPrimary" type="color" value="${state.customTheme.primary}" class="w-full h-10 cursor-pointer"></div>
                    <div><label class="block text-sm mb-1">${t('secondary')}</label><input id="cSecondary" type="color" value="${state.customTheme.secondary}" class="w-full h-10 cursor-pointer"></div>
                    <div><label class="block text-sm mb-1">${t('background')}</label><input id="cBackground" type="color" value="${state.customTheme.background}" class="w-full h-10 cursor-pointer"></div>
                  </div>
                </div>
              </div>
            </div>
            <div class="space-y-6">
              <div class="bg-black/50 p-6 rounded-xl border border-gray-800">
                <h3 class="text-2xl font-semibold mb-4">${t('languageSettings')}</h3>
                <div class="space-y-3">
                  <label class="flex items-center p-3 bg-gray-800/50 rounded-lg"><input type="radio" name="language" value="ru" class="mr-3 w-5 h-5" ${state.language === 'ru' ? 'checked' : ''}><span class="text-lg">Русский</span></label>
                  <label class="flex items-center p-3 bg-gray-800/50 rounded-lg"><input type="radio" name="language" value="en" class="mr-3 w-5 h-5" ${state.language === 'en' ? 'checked' : ''}><span class="text-lg">English</span></label>
                </div>
              </div>
              <div class="bg-black/50 p-6 rounded-xl border border-gray-800">
                <h3 class="text-2xl font-semibold mb-4">${t('sound')}</h3>
                <div class="space-y-4">
                  <div class="flex justify-between items-center"><span>${t('mainVolume')}</span><input type="range" class="w-40" min="0" max="100"></div>
                  <div class="flex justify-between items-center"><span>${t('effectsVolume')}</span><input type="range" class="w-40" min="0" max="100"></div>
                </div>
              </div>
            </div>
          </div>
        </div>
      </div>`;
  },

  profile() {
    const avatarDisplay = state.user?.avatar_url
      ? `<img src="${state.user.avatar_url}" alt="Avatar" class="w-32 h-32 rounded-full object-cover mx-auto mb-4">`
      : `<div class="w-32 h-32 bg-gradient-to-br from-[var(--primary)] to-[var(--secondary)] rounded-full mx-auto mb-4 flex items-center justify-center text-4xl">${state.user?.username?.charAt(0) || '🎭'}</div>`;

    return `
      <div class="min-h-screen bg-[var(--background)] text-white p-6">
        <div class="max-w-4xl mx-auto">
          <button id="back" class="mb-8 flex items-center text-[var(--primary)] hover:text-[var(--primary)]/80">&larr; ${t('back')}</button>
          <div class="grid lg:grid-cols-3 gap-8">
            <div class="lg:col-span-1">
              <div class="bg-black/50 rounded-xl p-6 border border-gray-800 text-center">
                ${avatarDisplay}
                <h2 class="text-2xl font-bold mb-2">${state.user?.username || 'Игрок'}</h2>
                <p class="text-gray-400 mb-6">${t('activeMember')}</p>
                <div class="space-y-3">
                  <button id="changeAvatarBtn" class="w-full bg-gray-800 hover:bg-gray-700 py-2 rounded-lg transition-colors">${t('changeAvatar')}</button>
                  <button id="changeUsernameBtn" class="w-full bg-gray-800 hover:bg-gray-700 py-2 rounded-lg transition-colors">${t('changeUsername')}</button>
                </div>
              </div>
            </div>
            <div class="lg:col-span-2 space-y-6">
              <div class="bg-black/50 rounded-xl p-6 border border-gray-800">
                <h3 class="text-2xl font-semibold mb-6">${t('statistics')}</h3>
                <div class="grid md:grid-cols-3 gap-6">
                  <div class="text-center p-4 bg-gray-800/50 rounded-lg"><div class="text-3xl font-bold text-[var(--primary)]">0</div><div class="text-gray-400">${t('gamesPlayed')}</div></div>
                  <div class="text-center p-4 bg-gray-800/50 rounded-lg"><div class="text-3xl font-bold text-[var(--secondary)]">0</div><div class="text-gray-400">${t('hoursPlayed')}</div></div>
                  <div class="text-center p-4 bg-gray-800/50 rounded-lg"><div class="text-3xl font-bold text-yellow-400">0</div><div class="text-gray-400">${t('achievements')}</div></div>
                </div>
              </div>
              <div class="bg-black/50 rounded-xl p-6 border border-gray-800">
                <h3 class="text-2xl font-semibold mb-6">${t('recentCampaigns')}</h3>
                <div class="text-center py-12 text-gray-500">${t('noSavedCampaigns')}</div>
              </div>
            </div>
          </div>
        </div>
      </div>`;
  },

  tutorial() {
    const steps = [
      { title: t('createRoom'), content: "Нажмите 'Новая игра', чтобы создать комнату. Система выдаст уникальный 4-значный код." },
      { title: t('joinByCode'), content: "Нажмите 'Войти в комнату' и введите 4-значный код, чтобы присоединиться." },
      { title: t('gameReady'), content: "В лобби нажмите 'Готов'. Хост может начать игру, когда все готовы." },
      { title: 'Игровой процесс', content: 'Мастер описывает сцены и реагирует на действия. Используйте кнопки действий или ввод текста.' },
    ];

    return `
      <div class="min-h-screen bg-[var(--background)] text-white p-6">
        <div class="max-w-4xl mx-auto">
          <button id="back" class="mb-8 flex items-center text-[var(--primary)] hover:text-[var(--primary)]/80">&larr; ${t('back')}</button>
          <h2 class="text-4xl font-bold mb-8 text-center">${t('howToPlay')}</h2>
          <div class="space-y-8">
            ${steps
              .map(
                (step, i) => `
              <div class="bg-black/50 rounded-xl overflow-hidden border border-gray-800">
                <div class="p-6">
                  <div class="flex items-center mb-4">
                    <div class="w-8 h-8 bg-gradient-to-r from-[var(--primary)] to-[var(--secondary)] rounded-full flex items-center justify-center font-bold mr-3">${i + 1}</div>
                    <h3 class="text-2xl font-semibold">${step.title}</h3>
                  </div>
                  <p class="text-lg text-gray-300">${step.content}</p>
                </div>
              </div>`
              )
              .join('')}
          </div>
          <div class="text-center mt-12">
            <button id="tutorialStart" class="bg-gradient-to-r from-[var(--primary)] to-[var(--secondary)] hover:from-[var(--primary)]/90 hover:to-[var(--secondary)]/90 px-8 py-3 rounded-lg font-semibold text-lg transition-all">${t('startGame')}</button>
          </div>
        </div>
      </div>`;
  },
};
