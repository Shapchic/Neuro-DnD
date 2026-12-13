import {
  state,
  applyTheme,
  saveScenePreference,
  saveSceneAutoGenPreference,
  saveAudioPreferences,
  saveLanguagePreference,
} from '../state.js';
import { api } from '../api.js';
import { t, HERO_SCENES } from '../i18n.js';
import { TUTORIAL_NOTES, renderTutorialNotesMarkup } from '../pages.js';
import { showToast } from '../components/toast.js';
import { sound } from '../audio.js';
import { qs, on } from './dom.js';

export function bindSettingsAndTutorialEvents({ go, render }) {
  // Настройки (фон костра, язык, автогенерация сцен, звук Web Audio)
  on('navBonfireSound', 'click', () => {
    sound.setVolumes(state.ambienceVolume, state.sfxVolume);
    state.ambienceEnabled = sound.toggleBonfire();
    const btn = qs('#navBonfireSound');
    if (btn) {
      btn.textContent = state.ambienceEnabled ? '🔊' : '🔇';
      btn.title = state.ambienceEnabled ? t('bonfireOn') : t('bonfireOff');
    }
  });

  document.querySelectorAll('[data-hero-scene]').forEach((btn) => {
    btn.addEventListener('click', () => {
      state.heroScene = btn.dataset.heroScene;
      saveScenePreference();
      applyTheme();

      const sceneObj = HERO_SCENES.find((s) => s.id === state.heroScene) || HERO_SCENES[0];
      const bgImg = qs('#settingsBgImg');
      if (bgImg) bgImg.setAttribute('src', sceneObj.img);

      document.querySelectorAll('[data-hero-scene]').forEach((card) => {
        const isSel = card.dataset.heroScene === state.heroScene;
        card.classList.toggle('hero-roster-card--active', isSel);
        const existingBadge = card.querySelector('.scene-active-badge, span.absolute');
        if (isSel && !existingBadge) {
          const badge = document.createElement('span');
          badge.className = 'scene-active-badge absolute top-3 right-3 px-2.5 py-1 text-[10px] font-display uppercase tracking-[0.16em] bg-[#0b0d10]/90 border border-[#c88b3a] text-[#ffcf7a]';
          badge.textContent = t('activeScene');
          card.querySelector('.relative')?.appendChild(badge);
        } else if (!isSel && existingBadge) {
          existingBadge.remove();
        }
      });
    });
  });

  document.querySelectorAll('input[name="language"]').forEach((r) => {
    r.addEventListener('change', (e) => {
      state.language = e.target.value;
      saveLanguagePreference();
      if (state.user) {
        api.updateUserSettings(state.theme, state.language).catch(() => {});
      }
      render();
    });
  });

  document.querySelectorAll('input[name="sceneAutoGenMode"]').forEach((r) => {
    r.addEventListener('change', (e) => {
      const val = e.target.value;
      if (!['location', 'every_turn', 'manual'].includes(val)) return;
      state.sceneAutoGenMode = val;
      saveSceneAutoGenPreference();
      document.querySelectorAll('[data-autogen-card]').forEach((card) => {
        const isSel = card.dataset.autogenCard === val;
        card.classList.toggle('border-[#c88b3a]', isSel);
        card.classList.toggle('border-[#c88b3a]/15', !isSel);
      });
    });
  });

  on('ambVolSlider', 'input', (e) => {
    state.ambienceVolume = Number(e.target.value);
    saveAudioPreferences();
    sound.setVolumes(state.ambienceVolume, state.sfxVolume);
    const lbl = qs('#ambVolLabel');
    if (lbl) lbl.textContent = `${state.ambienceVolume}%`;
  });

  on('sfxVolSlider', 'input', (e) => {
    state.sfxVolume = Number(e.target.value);
    saveAudioPreferences();
    sound.setVolumes(state.ambienceVolume, state.sfxVolume);
    const lbl = qs('#sfxVolLabel');
    if (lbl) lbl.textContent = `${state.sfxVolume}%`;
  });

  on('toggleBonfireAudio', 'click', () => {
    sound.setVolumes(state.ambienceVolume, state.sfxVolume);
    state.ambienceEnabled = sound.toggleBonfire();
    const btn = qs('#toggleBonfireAudio');
    if (btn) btn.textContent = state.ambienceEnabled ? t('bonfireOn') : t('bonfireOff');
  });

  on('testSfxBtn', 'click', () => {
    sound.setVolumes(state.ambienceVolume, state.sfxVolume);
    sound.playChime();
  });

  // Туториал (записки Dark Souls — точечное обновление без перерисовки всей страницы)
  on('tutorialStart', 'click', () => (state.user ? go('new-game') : go('login')));

  const updateTutorialNotesOnly = () => {
    const host = qs('#tutorialNotesHost');
    if (!host) return;
    host.innerHTML = renderTutorialNotesMarkup();

    const toggleBtn = qs('#toggleAllNotes');
    if (toggleBtn) {
      toggleBtn.textContent = state.tutorialShowAll ? t('showOneNote') : t('showAllNotes');
    }

    document.querySelectorAll('[data-rune-select]').forEach((btn) => {
      const idx = Number(btn.dataset.runeSelect);
      btn.classList.toggle('soapstone-card--active', !state.tutorialShowAll && idx === state.tutorialActiveIdx);
    });

    bindTutorialNoteActions();
  };

  const bindTutorialNoteActions = () => {
    const host = qs('#tutorialNotesHost');
    if (!host) return;

    host.querySelectorAll('[data-note-next]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const idx = Number(btn.dataset.noteNext);
        state.tutorialActiveIdx = (idx + 1) % TUTORIAL_NOTES.length;
        state.tutorialShowAll = false;
        updateTutorialNotesOnly();
      });
    });

    host.querySelectorAll('[data-note-vote]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const idx = Number(btn.dataset.noteIdx);
        const dir = btn.dataset.noteVote;
        const prev = state.tutorialVoted[idx];
        if (prev === dir) return;

        if (prev === 'up') state.tutorialRatings[idx] -= 1;
        if (prev === 'down') state.tutorialRatings[idx] += 1;

        state.tutorialVoted[idx] = dir;
        state.tutorialRatings[idx] += dir === 'up' ? 1 : -1;
        showToast(dir === 'up' ? 'Записка оценена: Хорошо.' : 'Записка оценена: Плохо.', 'info', 2000);
        updateTutorialNotesOnly();
      });
    });
  };

  on('toggleAllNotes', 'click', () => {
    state.tutorialShowAll = !state.tutorialShowAll;
    updateTutorialNotesOnly();
  });

  document.querySelectorAll('[data-rune-select]').forEach((btn) => {
    btn.addEventListener('click', () => {
      state.tutorialActiveIdx = Number(btn.dataset.runeSelect);
      state.tutorialShowAll = false;
      updateTutorialNotesOnly();
    });
  });

  bindTutorialNoteActions();
}
