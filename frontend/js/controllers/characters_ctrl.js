import { state, saveActiveSession } from '../state.js';
import { api } from '../api.js';
import { t } from '../i18n.js';
import {
  renderProfileSheetMarkup,
  renderCharacterSlotsMarkup,
  renderDraftAvatarMarkup,
  renderDraftTagsMarkup,
  renderDraftStatsMarkup,
  renderDraftListsMarkup,
} from '../pages.js';
import { showToast } from '../components/toast.js';
import { openPromptModal, openConfirmModal } from '../components/modals.js';
import { sound } from '../audio.js';
import { validateUsernameValue } from '../validation.js';
import {
  loadCharacters,
  saveCharacters,
  fetchAndSyncCharacters,
  createEmptyDraft,
  getBaseStatsForClass,
  getRemainingBonusPoints,
  autoAllocateStats,
  applyClassAndRaceToDraft,
  normalizeCharacter,
  getFixedTraits,
} from '../characters.js';
import { qs, on, bindSlotLightbox } from './dom.js';

export async function syncUserCharacters() {
  const code = state.user?.user_code || 'guest';
  if (state.user) {
    try {
      state.characters = await fetchAndSyncCharacters(api, code);
    } catch {
      state.characters = loadCharacters(code);
    }
  } else {
    state.characters = loadCharacters(code);
  }
  if (!state.characters.some((c) => c.id === state.selectedCharacterId)) {
    state.selectedCharacterId = state.characters[0]?.id || null;
  }
}

export function persistCharacters() {
  const code = state.user?.user_code || 'guest';
  saveCharacters(code, state.characters);
}

export function openCharacterCreator(go, existingId = null, returnPage = 'profile') {
  state.characterReturnPage = returnPage;
  if (existingId) {
    const found = state.characters.find((c) => c.id === existingId);
    if (!found) return;
    state.characterDraft = normalizeCharacter(structuredClone(found));
  } else {
    state.characterDraft = createEmptyDraft('knight');
  }
  go('create-character');
}

export async function handleSaveCharacter(go) {
  const draft = state.characterDraft;
  if (!draft) return;

  const name = (draft.name || '').trim();
  if (!name) {
    showToast('Введи имя персонажа перед сохранением.', 'error');
    return;
  }

  const normalized = normalizeCharacter({
    ...draft,
    id: draft.id || `char_${Date.now()}`,
    name,
    appearance: (draft.appearance || '').trim(),
    description: (draft.description || '').trim(),
  });

  const saveBtn = qs('#saveCharacterBtn');
  if (saveBtn) saveBtn.disabled = true;

  try {
    const existingIdx = state.characters.findIndex((c) => c.id === normalized.id);
    let savedHero = normalized;

    if (state.user) {
      if (existingIdx >= 0) {
        try {
          savedHero = normalizeCharacter(await api.updateCharacter(normalized.id, normalized));
        } catch (err) {
          if (/404|not found/i.test(err?.message || '')) {
            savedHero = normalizeCharacter(await api.createCharacter(normalized));
          } else {
            throw err;
          }
        }
      } else {
        savedHero = normalizeCharacter(await api.createCharacter(normalized));
      }
    }

    if (existingIdx >= 0) {
      state.characters[existingIdx] = savedHero;
      showToast(`Персонаж «${name}» обновлён.`, 'success');
    } else {
      state.characters.unshift(savedHero);
      showToast(`Персонаж «${name}» создан.`, 'success');
    }

    state.selectedCharacterId = savedHero.id;
    state.characterDraft = null;
    persistCharacters();

    const targetPage = state.characterReturnPage || 'profile';
    state.characterReturnPage = 'profile';
    go(targetPage);
  } catch (error) {
    showToast(`${t('error')}: ${error.message}`, 'error');
  } finally {
    if (saveBtn) saveBtn.disabled = false;
  }
}

export async function handleDeleteCharacter(charId, render) {
  const target = state.characters.find((c) => c.id === charId);
  if (!target) return;
  const ok = await openConfirmModal({
    title: t('deleteHero'),
    message: `Удалить персонажа «${target.name}»? Это действие нельзя отменить.`,
    confirmLabel: t('deleteHero'),
    danger: true,
  });
  if (!ok) return;

  try {
    if (state.user) {
      await api.deleteCharacter(charId).catch((err) => {
        if (!/404|not found/i.test(err?.message || '')) throw err;
      });
    }
    state.characters = state.characters.filter((c) => c.id !== charId);
    if (state.selectedCharacterId === charId) {
      state.selectedCharacterId = state.characters[0]?.id || null;
    }
    persistCharacters();
    showToast(`Персонаж «${target.name}» удалён.`, 'info');
    render(false);
  } catch (error) {
    showToast(`${t('error')}: ${error.message}`, 'error');
  }
}

async function handleChangeAvatar(render) {
  const newAvatarUrl = await openPromptModal({
    title: t('changeAvatar'),
    label: t('portraitUrl'),
    initialValue: state.user?.avatar_url || '',
    placeholder: 'https://...',
    inputType: 'url',
  });
  if (!newAvatarUrl || !newAvatarUrl.trim()) return;

  try {
    state.user = await api.updateAvatar(newAvatarUrl.trim());
    showToast('Аватар обновлён.', 'success');
    render(false);
  } catch (error) {
    showToast(`${t('error')}: ${error.message}`, 'error');
  }
}

async function handleChangeUsername(render) {
  const newUsername = await openPromptModal({
    title: t('changeUsername'),
    label: t('username'),
    initialValue: state.user?.username || '',
    placeholder: 'Siegward_77',
  });
  if (!newUsername || !newUsername.trim()) return;
  const check = validateUsernameValue(newUsername, { checkTaken: false });
  if (!check.ok) {
    showToast(check.msg, 'error');
    return;
  }

  try {
    state.user = await api.updateProfile(newUsername.trim());
    showToast('Никнейм обновлён.', 'success');
    render(false);
  } catch (error) {
    showToast(`${t('error')}: ${error.message}`, 'error');
  }
}

export function bindProfileAndCreatorEvents({ go, render }) {
  on('changeUsernameBtn', 'click', () => handleChangeUsername(render));
  on('changeAvatarBtn', 'click', () => handleChangeAvatar(render));
  on('openCreateCharacter', 'click', () => openCharacterCreator(go));
  on('createFirstCharacter', 'click', () => openCharacterCreator(go));

  // Профиль: точечное переключение героя без перерисовки всей страницы
  const bindProfileSheetEvents = () => {
    const host = qs('#profileSheetHost');
    if (!host) return;
    const activeChar = state.characters.find((c) => c.id === state.selectedCharacterId) || state.characters[0];
    if (!activeChar) return;

    host.querySelectorAll('[data-char-edit]').forEach((btn) => {
      btn.addEventListener('click', () => openCharacterCreator(go, btn.dataset.charEdit, 'profile'));
    });

    host.querySelectorAll('[data-char-delete]').forEach((btn) => {
      btn.addEventListener('click', () => handleDeleteCharacter(btn.dataset.charDelete, render));
    });

    bindSlotLightbox(host);
  };

  const updateProfileSheetOnly = () => {
    const host = qs('#profileSheetHost');
    if (!host) return;
    const activeChar = state.characters.find((c) => c.id === state.selectedCharacterId) || state.characters[0] || null;
    host.innerHTML = activeChar ? renderProfileSheetMarkup(activeChar) : '';
    bindProfileSheetEvents();
  };

  document.querySelectorAll('[data-char-select]').forEach((btn) => {
    btn.addEventListener('click', () => {
      state.selectedCharacterId = btn.dataset.charSelect;
      saveActiveSession();
      document.querySelectorAll('[data-char-select]').forEach((card) => {
        card.classList.toggle('hero-roster-card--active', card.dataset.charSelect === state.selectedCharacterId);
      });
      updateProfileSheetOnly();
    });
  });

  if (state.currentPage === 'profile') {
    bindProfileSheetEvents();
  }

  // Экран создания / редактирования персонажа (точечные обновления без мигания страницы)
  if (state.currentPage === 'create-character' && state.characterDraft) {
    const draft = state.characterDraft;

    const refreshDraftAvatar = () => {
      const host = qs('#draftAvatarHost');
      if (host) host.innerHTML = renderDraftAvatarMarkup(draft);
      saveActiveSession();
    };

    const refreshDraftTags = () => {
      const host = qs('#draftTagsHost');
      if (host) host.innerHTML = renderDraftTagsMarkup(draft);
      saveActiveSession();
    };

    const refreshDraftSlots = () => {
      const host = qs('#draftSlotsHost');
      if (!host) return;
      host.innerHTML = renderCharacterSlotsMarkup(draft);
      bindSlotLightbox(host);
      saveActiveSession();
    };

    const bindDraftStats = () => {
      const host = qs('#draftStatsHost');
      if (!host) return;
      const base = getBaseStatsForClass(draft.classId);

      host.querySelectorAll('[data-stat-inc]').forEach((btn) => {
        btn.addEventListener('click', () => {
          const key = btn.dataset.statInc;
          const remaining = getRemainingBonusPoints(draft.stats, draft.classId);
          if (remaining <= 0 || (draft.stats[key] ?? base[key]) >= 20) return;
          draft.stats[key] = (draft.stats[key] ?? base[key]) + 1;
          refreshDraftStats();
          refreshDraftTags();
        });
      });

      host.querySelectorAll('[data-stat-dec]').forEach((btn) => {
        btn.addEventListener('click', () => {
          const key = btn.dataset.statDec;
          const minVal = base[key] ?? 8;
          if ((draft.stats[key] ?? minVal) <= minVal) return;
          draft.stats[key] -= 1;
          refreshDraftStats();
          refreshDraftTags();
        });
      });

      host.querySelector('#autoAllocateStatsBtn')?.addEventListener('click', () => {
        draft.stats = autoAllocateStats(draft.classId);
        sound.playConfirm();
        showToast('Свободные очки распределены по приоритетам класса.', 'success', 2200);
        refreshDraftStats();
        refreshDraftTags();
      });

      host.querySelector('#resetStatsBtn')?.addEventListener('click', () => {
        draft.stats = getBaseStatsForClass(draft.classId);
        sound.playBack();
        refreshDraftStats();
        refreshDraftTags();
      });
    };

    const refreshDraftStats = () => {
      const host = qs('#draftStatsHost');
      if (!host) return;
      host.innerHTML = renderDraftStatsMarkup(draft);
      bindDraftStats();
      saveActiveSession();
    };

    const refreshDraftLists = () => {
      const host = qs('#draftListsHost');
      if (!host) return;
      host.innerHTML = renderDraftListsMarkup(draft);
      saveActiveSession();
    };

    const cancelDraft = () => {
      const backTo = state.characterReturnPage || 'profile';
      state.characterReturnPage = 'profile';
      state.characterDraft = null;
      go(backTo);
    };

    on('cancelCharacter', 'click', cancelDraft);
    on('cancelCharacterBottom', 'click', cancelDraft);
    on('saveCharacterBtn', 'click', () => handleSaveCharacter(go));

    on('charName', 'input', (e) => {
      draft.name = e.target.value;
      if (!draft.avatarUrl) refreshDraftAvatar();
      saveActiveSession();
    });
    on('charAppearancePrompt', 'input', (e) => {
      draft.appearance = e.target.value;
      saveActiveSession();
    });
    on('charDescription', 'input', (e) => {
      draft.description = e.target.value;
      saveActiveSession();
    });
    on('charAvatarUrl', 'change', (e) => {
      draft.avatarUrl = e.target.value.trim();
      refreshDraftAvatar();
    });

    const fileInput = qs('#charAvatarFile');
    if (fileInput) {
      fileInput.addEventListener('change', (e) => {
        const file = e.target.files?.[0];
        if (!file) return;
        if (file.size > 1_400_000) {
          showToast('Файл портрета слишком большой (максимум 1.4 МБ).', 'error');
          fileInput.value = '';
          return;
        }
        const reader = new FileReader();
        reader.onload = () => {
          draft.avatarUrl = reader.result;
          refreshDraftAvatar();
        };
        reader.readAsDataURL(file);
      });
    }

    on('generateAvatarBtn', 'click', async () => {
      if (!state.user) {
        showToast('Войдите в аккаунт для генерации портрета.', 'info');
        return;
      }
      const genBtn = qs('#generateAvatarBtn');
      const prevText = genBtn ? genBtn.textContent : '';
      if (genBtn) {
        genBtn.disabled = true;
        genBtn.textContent = t('generatingLabel');
      }
      try {
        const promptSig = JSON.stringify([
          draft.race,
          draft.classId,
          (draft.appearance || '').trim(),
          (draft.description || '').trim(),
        ]);
        const isRepeatClick = draft._lastPortraitSig === promptSig && Boolean(draft.avatarUrl);
        const payload = {
          name: draft.name || '',
          race: draft.race,
          classId: draft.classId,
          appearance: (draft.appearance || '').trim(),
          description: draft.description || '',
        };
        if (isRepeatClick) {
          payload.seed = Math.floor(Math.random() * 1_000_000_000) + 1;
        }
        const res = await api.generatePortrait(payload);
        if (res?.url) {
          draft._lastPortraitSig = promptSig;
          draft.avatarUrl = res.url;
          const urlInput = qs('#charAvatarUrl');
          if (urlInput) urlInput.value = res.url;
          refreshDraftAvatar();
          sound.playChime();
          showToast(
            res.cached
              ? 'Портрет из кэша. Нажми «Сгенерировать» ещё раз, если нужен новый вариант.'
              : 'Портрет героя сгенерирован!',
            'success'
          );
        }
      } catch (error) {
        showToast(`Не удалось сгенерировать портрет: ${error.message}`, 'error', 4500);
      } finally {
        if (genBtn) {
          genBtn.disabled = false;
          genBtn.textContent = prevText || t('generateBtn');
        }
      }
    });

    on('charRace', 'change', (e) => {
      draft.race = e.target.value;
      draft.traits = getFixedTraits(draft.race, draft.classId);
      refreshDraftSlots();
      refreshDraftLists();
      refreshDraftTags();
    });

    on('charClass', 'change', (e) => {
      applyClassAndRaceToDraft(draft, draft.race, e.target.value);
      refreshDraftStats();
      refreshDraftSlots();
      refreshDraftLists();
      refreshDraftTags();
    });

    bindDraftStats();
    bindSlotLightbox(qs('#draftSlotsHost'));
  }
}
