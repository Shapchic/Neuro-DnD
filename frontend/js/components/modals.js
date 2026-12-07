import { state, applyTheme, saveThemePreferences, saveLanguagePreference } from '../state.js';
import { t, themePresets } from '../i18n.js';

function qs(sel, root = document) {
  return root.querySelector(sel);
}

function onIn(root, sel, evt, handler) {
  const el = qs(sel, root);
  if (el) el.addEventListener(evt, handler);
}

export function openDiceModal(onRoll) {
  const host = qs('#modals') || document.body;
  const box = document.createElement('div');
  box.innerHTML = `
    <div class="fixed inset-0 bg-black/70 flex items-center justify-center z-50">
      <div class="bg-black/90 rounded-xl p-6 border border-gray-800 max-w-md w-full">
        <div class="flex justify-between items-center mb-6">
          <h3 class="text-2xl font-semibold">${t('diceRoll')}</h3>
          <button class="text-gray-400 hover:text-white text-xl" data-close>&times;</button>
        </div>
        <div class="grid grid-cols-3 gap-4 mb-6">
          ${[4, 6, 8, 10, 12, 20]
            .map(
              (s) =>
                `<button data-dice="${s}" class="p-4 bg-gray-800 hover:bg-gray-700 rounded-lg font-bold text-lg transition-all">d${s}</button>`
            )
            .join('')}
        </div>
        ${
          state.diceRoll
            ? `
          <div class="text-center p-4 bg-gradient-to-r from-[var(--primary)]/20 to-[var(--secondary)]/20 rounded-lg border border-[var(--primary)]/50">
            <div class="text-4xl font-bold text-[var(--primary)] mb-2">${state.diceRoll.result}</div>
            <div class="text-sm text-gray-400">d${state.diceRoll.sides} &bull; ${state.diceRoll.timestamp}</div>
          </div>`
            : ''
        }
        <div class="flex justify-end mt-6">
          <button data-close class="px-6 py-2 border border-gray-700 rounded-lg hover:bg-gray-800 transition-colors">${t('cancel')}</button>
        </div>
      </div>
    </div>`;

  const modal = box.firstElementChild;
  host.appendChild(modal);

  const close = () => modal.remove();

  modal.querySelectorAll('[data-dice]').forEach((btn) => {
    btn.addEventListener('click', () => {
      onRoll(parseInt(btn.getAttribute('data-dice'), 10));
      close();
    });
  });
  modal.querySelectorAll('[data-close]').forEach((btn) => btn.addEventListener('click', close));
}

export function openSettingsModal(onLanguageChange) {
  const host = qs('#modals') || document.body;
  const presets = themePresets();
  const box = document.createElement('div');

  box.innerHTML = `
    <div class="fixed inset-0 bg-black/70 flex items-center justify-center z-50">
      <div class="bg-black/90 rounded-xl p-6 border border-gray-800 max-w-md w-full">
        <h3 class="text-2xl font-semibold mb-6">${t('settings')}</h3>
        <div class="mb-6">
          <h4 class="text-lg font-semibold mb-3">${t('themeSettings')}</h4>
          <div class="grid grid-cols-2 gap-3">
            ${presets
              .map(
                (p, i) => `
              <button data-preset="${i}" class="p-3 rounded-lg border border-gray-700 hover:border-[var(--primary)] transition-colors text-left">
                <div class="font-semibold">${p.name}</div>
                <div class="h-2 rounded mt-2" style="background:linear-gradient(to right, ${p.primary}, ${p.secondary})"></div>
              </button>`
              )
              .join('')}
          </div>
          <div class="mt-4 p-4 bg-gray-800/50 rounded-lg">
            <h5 class="font-semibold mb-2">${t('customTheme')}</h5>
            <div class="grid grid-cols-3 gap-2">
              <div><label class="block text-xs mb-1">${t('primary')}</label><input id="mcPrimary" type="color" value="${state.customTheme.primary}" class="w-full h-8 cursor-pointer"></div>
              <div><label class="block text-xs mb-1">${t('secondary')}</label><input id="mcSecondary" type="color" value="${state.customTheme.secondary}" class="w-full h-8 cursor-pointer"></div>
              <div><label class="block text-xs mb-1">${t('background')}</label><input id="mcBackground" type="color" value="${state.customTheme.background}" class="w-full h-8 cursor-pointer"></div>
            </div>
          </div>
        </div>
        <div class="mb-6">
          <h4 class="text-lg font-semibold mb-3">${t('languageSettings')}</h4>
          <div class="space-y-2">
            <label class="flex items-center p-2 bg-gray-800/50 rounded-lg"><input type="radio" name="mlang" value="ru" class="mr-3" ${state.language === 'ru' ? 'checked' : ''}>Русский</label>
            <label class="flex items-center p-2 bg-gray-800/50 rounded-lg"><input type="radio" name="mlang" value="en" class="mr-3" ${state.language === 'en' ? 'checked' : ''}>English</label>
          </div>
        </div>
        <div class="flex justify-end space-x-4">
          <button data-close class="px-6 py-2 border border-gray-700 rounded-lg hover:bg-gray-800 transition-colors">${t('cancel')}</button>
          <button data-close class="px-6 py-2 bg-gradient-to-r from-[var(--primary)] to-[var(--secondary)] rounded-lg font-semibold transition-all">${t('apply')}</button>
        </div>
      </div>
    </div>`;

  const modal = box.firstElementChild;
  host.appendChild(modal);

  modal.querySelectorAll('[data-preset]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const p = presets[+btn.getAttribute('data-preset')];
      state.theme = 'custom';
      state.customTheme = { primary: p.primary, secondary: p.secondary, background: p.background };
      applyTheme();
      saveThemePreferences();
    });
  });

  onIn(modal, '#mcPrimary', 'input', (e) => {
    state.customTheme.primary = e.target.value;
    applyTheme();
    saveThemePreferences();
  });
  onIn(modal, '#mcSecondary', 'input', (e) => {
    state.customTheme.secondary = e.target.value;
    applyTheme();
    saveThemePreferences();
  });
  onIn(modal, '#mcBackground', 'input', (e) => {
    state.customTheme.background = e.target.value;
    applyTheme();
    saveThemePreferences();
  });

  modal.querySelectorAll('input[name="mlang"]').forEach((r) => {
    r.addEventListener('change', (e) => {
      state.language = e.target.value;
      saveLanguagePreference();
      onLanguageChange();
    });
  });

  modal.querySelectorAll('[data-close]').forEach((b) => {
    b.addEventListener('click', () => modal.remove());
  });
}
