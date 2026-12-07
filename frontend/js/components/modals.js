import { state, saveScenePreference, saveLanguagePreference } from '../state.js';
import { t, HERO_SCENES } from '../i18n.js';

function qs(sel, root = document) {
  return root.querySelector(sel);
}

export function openDiceModal(onRoll) {
  const host = qs('#modals') || document.body;
  const box = document.createElement('div');
  box.innerHTML = `
    <div class="fixed inset-0 bg-black/75 flex items-center justify-center z-50 p-4">
      <div class="grimoire-card p-6 max-w-md w-full">
        <div class="flex justify-between items-center mb-6">
          <h3 class="font-display text-xl uppercase tracking-widest text-[#f3ead8]">${t('diceRoll')}</h3>
          <button class="text-[#9c9484] hover:text-white text-xl" data-close>&times;</button>
        </div>
        <div class="grid grid-cols-3 gap-3 mb-6">
          ${[4, 6, 8, 10, 12, 20]
            .map((s) => `<button data-dice="${s}" class="btn-iron !py-3 !text-base">d${s}</button>`)
            .join('')}
        </div>
        ${
          state.diceRoll
            ? `
          <div class="text-center p-4 bg-[#141210] border border-[#c88b3a]/40 mb-4">
            <div class="font-display text-4xl text-[#c88b3a] mb-1">${state.diceRoll.result}</div>
            <div class="text-xs text-[#9c9484]">d${state.diceRoll.sides} &bull; ${state.diceRoll.timestamp}</div>
          </div>`
            : ''
        }
        <div class="flex justify-end">
          <button data-close class="btn-iron !py-2 !px-4 !text-xs">${t('cancel')}</button>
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

export function openSettingsModal(onChange) {
  const host = qs('#modals') || document.body;
  const box = document.createElement('div');
  box.innerHTML = `
    <div class="fixed inset-0 bg-black/75 flex items-center justify-center z-50 p-4">
      <div class="grimoire-card p-6 max-w-md w-full space-y-5">
        <h3 class="font-display text-xl uppercase tracking-widest text-[#f3ead8]">${t('settings')}</h3>
        <div>
          <h4 class="font-display text-xs uppercase tracking-[0.16em] text-[#c88b3a] mb-2">${t('themeSettings')}</h4>
          <div class="grid grid-cols-2 gap-3">
            ${HERO_SCENES.map(
              (s) => `
              <button data-modal-scene="${s.id}" class="p-2.5 border ${state.heroScene === s.id ? 'border-[#c88b3a]' : 'border-[#c88b3a]/20'} text-left bg-[#0e1014]">
                <div class="font-display text-xs text-[#f3ead8]">${t(s.nameKey)}</div>
              </button>`
            ).join('')}
          </div>
        </div>
        <div>
          <h4 class="font-display text-xs uppercase tracking-[0.16em] text-[#c88b3a] mb-2">${t('languageSettings')}</h4>
          <div class="space-y-2">
            <label class="flex items-center p-2.5 bg-[#0e1014] border border-[#c88b3a]/20 cursor-pointer"><input type="radio" name="mlang" value="ru" class="mr-3 accent-[#c88b3a]" ${state.language === 'ru' ? 'checked' : ''}>Русский</label>
            <label class="flex items-center p-2.5 bg-[#0e1014] border border-[#c88b3a]/20 cursor-pointer"><input type="radio" name="mlang" value="en" class="mr-3 accent-[#c88b3a]" ${state.language === 'en' ? 'checked' : ''}>English</label>
          </div>
        </div>
        <div class="flex justify-end">
          <button data-close class="btn-ember !py-2 !px-5 !text-xs">${t('apply')}</button>
        </div>
      </div>
    </div>`;

  const modal = box.firstElementChild;
  host.appendChild(modal);

  modal.querySelectorAll('[data-modal-scene]').forEach((btn) => {
    btn.addEventListener('click', () => {
      state.heroScene = btn.getAttribute('data-modal-scene');
      saveScenePreference();
      modal.remove();
      onChange();
    });
  });
  modal.querySelectorAll('input[name="mlang"]').forEach((r) => {
    r.addEventListener('change', (e) => {
      state.language = e.target.value;
      saveLanguagePreference();
      modal.remove();
      onChange();
    });
  });
  modal.querySelectorAll('[data-close]').forEach((b) => b.addEventListener('click', () => modal.remove()));
}
