import {
  state,
  saveScenePreference,
  saveSceneAutoGenPreference,
  saveLanguagePreference,
  listCampaignCheckpoints,
  deleteCampaignCheckpointSlot,
} from '../state.js';
import { t, HERO_SCENES } from '../i18n.js';
import { api } from '../api.js';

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

// Общая обёртка доступного модального окна (aria-modal, Escape, возврат фокуса)
function mountDialog(ariaLabel) {
  const host = qs('#modals') || document.body;
  const prevFocus = document.activeElement instanceof HTMLElement ? document.activeElement : null;

  const overlay = document.createElement('div');
  overlay.className = 'fixed inset-0 bg-black/80 backdrop-blur-sm flex items-center justify-center z-50 p-4';
  overlay.setAttribute('role', 'dialog');
  overlay.setAttribute('aria-modal', 'true');
  overlay.setAttribute('aria-label', ariaLabel);

  let closed = false;
  const onKeyDown = (e) => {
    if (e.key === 'Escape') close();
  };

  const close = () => {
    if (closed) return;
    closed = true;
    overlay.remove();
    window.removeEventListener('keydown', onKeyDown);
    prevFocus?.focus?.();
  };

  overlay.addEventListener('click', (e) => {
    if (e.target === overlay) close();
  });

  window.addEventListener('keydown', onKeyDown);
  host.appendChild(overlay);
  return { overlay, close };
}

/**
 * Тематический диалог подтверждения вместо системного confirm()
 * @returns {Promise<boolean>}
 */
export function openConfirmModal({
  title = 'Подтверждение',
  message = '',
  confirmLabel = t('apply'),
  cancelLabel = t('cancel'),
  danger = false,
} = {}) {
  return new Promise((resolve) => {
    const { overlay, close } = mountDialog(title);
    const finish = (val) => {
      close();
      resolve(val);
    };

    overlay.innerHTML = `
      <div class="grimoire-card p-6 sm:p-7 max-w-md w-full space-y-5">
        <div class="flex items-start justify-between gap-3 border-b border-[#c88b3a]/25 pb-3">
          <h3 class="font-display text-lg sm:text-xl uppercase tracking-wider text-[#f3ead8]">${escapeHtml(title)}</h3>
          <button type="button" data-close class="text-[#9c9484] hover:text-white text-2xl leading-none px-1" aria-label="${escapeHtml(cancelLabel)}">&times;</button>
        </div>
        ${message ? `<p class="font-lore text-lg text-[#d8cfc0] leading-relaxed">${escapeHtml(message)}</p>` : ''}
        <div class="flex items-center justify-end gap-3 pt-2">
          <button type="button" data-close class="btn-iron !py-2 !px-4 !text-xs">${escapeHtml(cancelLabel)}</button>
          <button type="button" data-confirm class="${
            danger
              ? 'py-2 px-5 text-xs font-display uppercase tracking-[0.14em] text-[#ffd6d6] bg-[#7a2828]/80 border border-[#b53838] hover:bg-[#993030] transition-colors'
              : 'btn-ember !py-2 !px-5 !text-xs'
          }">${escapeHtml(confirmLabel)}</button>
        </div>
      </div>`;

    overlay.querySelectorAll('[data-close]').forEach((b) => b.addEventListener('click', () => finish(false)));
    const confirmBtn = overlay.querySelector('[data-confirm]');
    confirmBtn?.addEventListener('click', () => finish(true));
    overlay.addEventListener('click', (e) => {
      if (e.target === overlay) resolve(false);
    });
    const onEsc = (e) => {
      if (e.key === 'Escape') {
        window.removeEventListener('keydown', onEsc);
        resolve(false);
      }
    };
    window.addEventListener('keydown', onEsc);
    confirmBtn?.focus();
  });
}

/**
 * Тематический диалог ввода строки вместо системного prompt()
 * @returns {Promise<string|null>}
 */
export function openPromptModal({
  title = '',
  label = '',
  initialValue = '',
  placeholder = '',
  confirmLabel = t('apply'),
  cancelLabel = t('cancel'),
  inputType = 'text',
} = {}) {
  return new Promise((resolve) => {
    const { overlay, close } = mountDialog(title || label);
    let settled = false;
    const finish = (val) => {
      if (settled) return;
      settled = true;
      close();
      resolve(val);
    };

    overlay.innerHTML = `
      <form class="grimoire-card p-6 sm:p-7 max-w-md w-full space-y-5">
        <div class="flex items-start justify-between gap-3 border-b border-[#c88b3a]/25 pb-3">
          <h3 class="font-display text-lg sm:text-xl uppercase tracking-wider text-[#f3ead8]">${escapeHtml(title)}</h3>
          <button type="button" data-close class="text-[#9c9484] hover:text-white text-2xl leading-none px-1" aria-label="${escapeHtml(cancelLabel)}">&times;</button>
        </div>
        <div>
          ${label ? `<label for="promptModalInput" class="block text-xs uppercase tracking-[0.14em] text-[#b4ab9c] mb-2">${escapeHtml(label)}</label>` : ''}
          <input id="promptModalInput" type="${escapeHtml(inputType)}" value="${escapeHtml(initialValue)}" placeholder="${escapeHtml(placeholder)}" class="ds-input" autocomplete="off" />
        </div>
        <div class="flex items-center justify-end gap-3 pt-1">
          <button type="button" data-close class="btn-iron !py-2 !px-4 !text-xs">${escapeHtml(cancelLabel)}</button>
          <button type="submit" class="btn-ember !py-2 !px-5 !text-xs">${escapeHtml(confirmLabel)}</button>
        </div>
      </form>`;

    const form = overlay.querySelector('form');
    const inp = overlay.querySelector('#promptModalInput');
    overlay.querySelectorAll('[data-close]').forEach((b) => b.addEventListener('click', () => finish(null)));
    form?.addEventListener('submit', (e) => {
      e.preventDefault();
      finish(inp ? inp.value : '');
    });
    overlay.addEventListener('click', (e) => {
      if (e.target === overlay) finish(null);
    });
    const onEsc = (e) => {
      if (e.key === 'Escape') {
        window.removeEventListener('keydown', onEsc);
        finish(null);
      }
    };
    window.addEventListener('keydown', onEsc);
    inp?.focus();
    inp?.select?.();
  });
}

export function openCheckpointsModal(
  campaignId,
  { campaignName = '', canCreate = false, readOnly = false, onCreate, onRollback, onDelete, onListChange } = {}
) {
  const { overlay, close } = mountDialog(t('checkpointsBtn'));
  const isGuestInRoom = Boolean(state.currentRoom && state.currentRoom.is_host === false);
  const lockMutations = Boolean(readOnly || isGuestInRoom);
  const effectiveCanCreate = Boolean(canCreate && !lockMutations);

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
          <button type="button" data-close class="text-[#9c9484] hover:text-white text-2xl leading-none px-1" aria-label="${t('closeBtn')}">&times;</button>
        </div>

        ${
          effectiveCanCreate
            ? `
          <form id="newCheckpointForm" class="flex flex-col sm:flex-row gap-2">
            <input id="newCheckpointLabel" type="text" maxlength="160" placeholder="${t('newCheckpointPlaceholder')}" class="ds-input !py-2 !text-sm min-w-0" />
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
                          <button type="button" data-cp-rollback="${escapeHtml(cp.id)}" class="btn-ember !py-1.5 !px-3.5 !text-[11px] ${lockMutations ? 'opacity-45 cursor-not-allowed' : ''}" ${lockMutations ? 'disabled title="Доступно только хосту комнаты"' : ''}>${t('rollbackBtn')}</button>
                          <button type="button" data-cp-delete="${escapeHtml(cp.id)}" class="btn-iron !py-1.5 !px-2.5 !text-[11px] ${lockMutations ? 'opacity-45 cursor-not-allowed' : 'hover:!border-[#b53838] hover:!text-[#e07070]'}" ${lockMutations ? 'disabled title="Доступно только хосту комнаты"' : ''} aria-label="Delete">&times;</button>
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

    overlay.querySelectorAll('[data-close]').forEach((b) => b.addEventListener('click', close));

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
        if (lockMutations) return;
        const cpId = btn.getAttribute('data-cp-rollback');
        close();
        if (onRollback) onRollback(cpId);
      });
    });

    overlay.querySelectorAll('[data-cp-delete]').forEach((btn) => {
      btn.addEventListener('click', () => {
        if (lockMutations) return;
        const cpId = btn.getAttribute('data-cp-delete');
        deleteCampaignCheckpointSlot(campaignId, cpId);
        if (onDelete) onDelete(cpId);
        if (onListChange) onListChange();
        renderInner();
      });
    });
  };

  renderInner();
}

export function openSettingsModal(onChange) {
  const { overlay, close } = mountDialog(t('settings'));
  overlay.innerHTML = `
    <div class="grimoire-card p-6 max-w-md w-full space-y-5">
      <div class="flex items-center justify-between border-b border-[#c88b3a]/20 pb-2">
        <h3 class="font-display text-xl uppercase tracking-widest text-[#f3ead8]">${t('settings')}</h3>
        <button type="button" data-close class="text-[#9c9484] hover:text-white text-2xl leading-none px-1" aria-label="${t('closeBtn')}">&times;</button>
      </div>
      <div>
        <h4 class="font-display text-xs uppercase tracking-[0.16em] text-[#c88b3a] mb-2">${t('themeSettings')}</h4>
        <div class="grid grid-cols-2 gap-3">
          ${HERO_SCENES.map(
            (s) => `
            <button type="button" data-modal-scene="${s.id}" class="p-2.5 border ${state.heroScene === s.id ? 'border-[#c88b3a]' : 'border-[#c88b3a]/20'} text-left bg-[#0e1014]">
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
      <div>
        <h4 class="font-display text-xs uppercase tracking-[0.16em] text-[#c88b3a] mb-2">${t('sceneAutoGenTitle')}</h4>
        <select id="modalSceneAutoGen" class="ds-input !text-xs">
          <option value="location" ${(state.sceneAutoGenMode || 'location') === 'location' ? 'selected' : ''}>${t('sceneAutoGenLocation')}</option>
          <option value="every_turn" ${state.sceneAutoGenMode === 'every_turn' ? 'selected' : ''}>${t('sceneAutoGenEveryTurn')}</option>
          <option value="manual" ${state.sceneAutoGenMode === 'manual' ? 'selected' : ''}>${t('sceneAutoGenManual')}</option>
        </select>
      </div>
      <div class="flex justify-end">
        <button type="button" data-close class="btn-ember !py-2 !px-5 !text-xs">${t('apply')}</button>
      </div>
    </div>`;

  overlay.querySelectorAll('[data-modal-scene]').forEach((btn) => {
    btn.addEventListener('click', () => {
      state.heroScene = btn.getAttribute('data-modal-scene');
      saveScenePreference();
      close();
      onChange();
    });
  });
  const autoGenSel = overlay.querySelector('#modalSceneAutoGen');
  if (autoGenSel) {
    autoGenSel.addEventListener('change', (e) => {
      const val = e.target.value;
      if (['location', 'every_turn', 'manual'].includes(val)) {
        state.sceneAutoGenMode = val;
        saveSceneAutoGenPreference();
      }
    });
  }
  overlay.querySelectorAll('input[name="mlang"]').forEach((r) => {
    r.addEventListener('change', (e) => {
      state.language = e.target.value;
      saveLanguagePreference();
      if (state.user) {
        api.updateUserSettings(state.theme, state.language).catch(() => {});
      }
      close();
      onChange();
    });
  });
  overlay.querySelectorAll('[data-close]').forEach((b) => b.addEventListener('click', close));
}

/**
 * Полноэкранный баннер «ВЫ ПОГИБЛИ» / «YOU DIED» в духе Dark Souls
 */
export function openDeathOverlay({
  heroName = '',
  canRollback = false,
  onRollback,
  onOpenCheckpoints,
  onStay,
} = {}) {
  const existing = document.getElementById('dsDeathOverlay');
  if (existing) existing.remove();

  const host = qs('#modals') || document.body;
  const overlay = document.createElement('div');
  overlay.id = 'dsDeathOverlay';
  overlay.className = 'ds-death-overlay';
  overlay.setAttribute('role', 'dialog');
  overlay.setAttribute('aria-modal', 'true');
  overlay.setAttribute('aria-label', t('youDiedTitle'));

  overlay.innerHTML = `
    <div class="ds-death-band">
      <div class="ds-death-title">${escapeHtml(t('youDiedTitle'))}</div>
      ${
        heroName
          ? `<div class="ds-death-sub">${escapeHtml(heroName)} ${escapeHtml(t('youDiedSub'))}</div>`
          : ''
      }
    </div>
    <div class="ds-death-actions">
      ${
        canRollback
          ? `<button type="button" id="deathRollbackBtn" class="btn-ember !px-6">${escapeHtml(t('returnToBonfire'))}</button>`
          : ''
      }
      ${
        onOpenCheckpoints
          ? `<button type="button" id="deathCheckpointsBtn" class="btn-iron !px-5">${escapeHtml(t('chooseCheckpoint'))}</button>`
          : ''
      }
      <button type="button" id="deathStayBtn" class="btn-iron !px-5">${escapeHtml(t('remainInScene'))}</button>
    </div>`;

  const close = () => {
    overlay.remove();
    window.removeEventListener('keydown', onKey);
  };
  const onKey = (e) => {
    if (e.key === 'Escape') {
      close();
      if (onStay) onStay();
    }
  };

  overlay.querySelector('#deathRollbackBtn')?.addEventListener('click', () => {
    close();
    if (onRollback) onRollback();
  });
  overlay.querySelector('#deathCheckpointsBtn')?.addEventListener('click', () => {
    close();
    if (onOpenCheckpoints) onOpenCheckpoints();
  });
  overlay.querySelector('#deathStayBtn')?.addEventListener('click', () => {
    close();
    if (onStay) onStay();
  });

  window.addEventListener('keydown', onKey);
  host.appendChild(overlay);
}
