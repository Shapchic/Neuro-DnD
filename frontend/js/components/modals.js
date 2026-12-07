import {
  state,
  saveScenePreference,
  saveLanguagePreference,
  listCampaignCheckpoints,
  deleteCampaignCheckpointSlot,
} from '../state.js';
import { t, HERO_SCENES } from '../i18n.js';

function escapeHtml(str) {
  return String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function qs(sel, root = document) {
  return root.querySelector(sel);
}

export function openCheckpointsModal(campaignId, { campaignName = '', canCreate = false, onCreate, onRollback, onListChange } = {}) {
  const host = qs('#modals') || document.body;
  const overlay = document.createElement('div');
  overlay.className = 'fixed inset-0 bg-black/80 backdrop-blur-sm flex items-center justify-center z-50 p-4';

  const renderInner = () => {
    const list = listCampaignCheckpoints(campaignId);
    overlay.innerHTML = `
      <div class="grimoire-card p-5 sm:p-7 max-w-2xl w-full max-h-[85vh] flex flex-col gap-5">
        <div class="flex items-start justify-between gap-4 border-b border-[#c88b3a]/25 pb-3">
          <div>
            <div class="font-display text-[10px] uppercase tracking-[0.22em] text-[#c88b3a]">${t('bonfiresOfMemory')}</div>
            <h3 class="font-display text-xl sm:text-2xl uppercase tracking-wider text-[#f3ead8] mt-0.5">
              ${t('checkpointsBtn')}${campaignName ? ` • ${escapeHtml(campaignName)}` : ''}
            </h3>
          </div>
          <button type="button" data-close class="text-[#9c9484] hover:text-white text-2xl leading-none px-1">&times;</button>
        </div>

        ${
          canCreate
            ? `
          <form id="newCheckpointForm" class="flex flex-col sm:flex-row gap-2">
            <input id="newCheckpointLabel" type="text" placeholder="${t('newCheckpointPlaceholder')}" class="ds-input !py-2 !text-sm min-w-0" />
            <button type="submit" class="btn-ember !py-2 !px-4 !text-xs shrink-0">${t('saveShortBtn')}</button>
          </form>`
            : ''
        }

        <div class="overflow-y-auto space-y-3 pr-1 flex-1">
          ${
            list.length > 0
              ? list
                  .map((cp) => {
                    const dt = cp.savedAt
                      ? new Date(cp.savedAt).toLocaleString([], {
                          day: '2-digit',
                          month: '2-digit',
                          hour: '2-digit',
                          minute: '2-digit',
                        })
                      : '';
                    const turns = cp.sceneHistory?.length || 0;
                    const hpText = cp.heroCurrentHp !== null && cp.heroCurrentHp !== undefined ? `HP ${cp.heroCurrentHp}` : null;
                    return `
                      <div class="p-4 bg-[#0e1014]/95 border border-[#c88b3a]/25 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                        <div class="min-w-0">
                          <div class="flex items-center gap-2 flex-wrap mb-1">
                            <span class="text-[10px] font-display uppercase tracking-[0.16em] px-2 py-0.5 border ${
                              cp.isAuto
                                ? 'border-[#9cb3a6]/40 text-[#9cb3a6]'
                                : 'border-[#c88b3a]/60 text-[#ffcf7a]'
                            }">${cp.isAuto ? t('autoBadge') : t('manualBadge')}</span>
                            <span class="text-[11px] text-[#8b8579]">${escapeHtml(dt)}</span>
                            ${hpText ? `<span class="text-[11px] text-[#cfc7b8]">&bull; ${escapeHtml(hpText)}</span>` : ''}
                            <span class="text-[11px] text-[#8b8579]">&bull; ${t('entriesWord')}: ${turns}</span>
                          </div>
                          <div class="font-display text-sm text-[#f3ead8] truncate">${escapeHtml(cp.label || t('checkpointWord'))}</div>
                        </div>

                        <div class="flex items-center gap-2 shrink-0">
                          <button type="button" data-cp-rollback="${escapeHtml(cp.id)}" class="btn-ember !py-1.5 !px-3.5 !text-[11px]">${t('rollbackBtn')}</button>
                          <button type="button" data-cp-delete="${escapeHtml(cp.id)}" class="btn-iron !py-1.5 !px-2.5 !text-[11px] hover:!border-[#b53838] hover:!text-[#e07070]" title="Delete">&times;</button>
                        </div>
                      </div>`;
                  })
                  .join('')
              : `<div class="py-10 text-center font-lore italic text-lg text-[#8b8579]">
                   ${t('noCheckpointsYet')}
                 </div>`
          }
        </div>

        <div class="flex justify-end border-t border-[#c88b3a]/20 pt-3">
          <button type="button" data-close class="btn-iron !py-2 !px-5 !text-xs">${t('closeBtn')}</button>
        </div>
      </div>`;

    overlay.querySelectorAll('[data-close]').forEach((b) => b.addEventListener('click', () => overlay.remove()));

    const createForm = overlay.querySelector('#newCheckpointForm');
    if (createForm && onCreate) {
      createForm.addEventListener('submit', (e) => {
        e.preventDefault();
        const inp = overlay.querySelector('#newCheckpointLabel');
        const label = inp ? inp.value.trim() : '';
        onCreate(label);
        if (onListChange) onListChange();
        renderInner();
      });
    }

    overlay.querySelectorAll('[data-cp-rollback]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const cpId = btn.getAttribute('data-cp-rollback');
        overlay.remove();
        if (onRollback) onRollback(cpId);
      });
    });

    overlay.querySelectorAll('[data-cp-delete]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const cpId = btn.getAttribute('data-cp-delete');
        deleteCampaignCheckpointSlot(campaignId, cpId);
        if (onListChange) onListChange();
        renderInner();
      });
    });
  };

  overlay.addEventListener('click', (e) => {
    if (e.target === overlay) overlay.remove();
  });

  renderInner();
  host.appendChild(overlay);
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
