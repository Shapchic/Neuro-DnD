import { sound } from './audio.js';

// Глобальная делегация звуков наведения, кликов и переключателей по всему интерфейсу
export function setupGlobalUiSounds() {
  const INTERACTIVE_SEL = [
    'button:not(:disabled)',
    'a[href]',
    '.soapstone-card',
    '.hero-roster-card',
    '.art-frame',
    'label.cursor-pointer',
    'input[type="range"]',
  ].join(', ');

  const BACK_SEL = [
    '#back',
    '#leave',
    '#backToLobby',
    '#cancelCharacter',
    '#cancelCharacterBottom',
    '#logoutBtn',
    '[data-close]',
    '[data-action="delete-campaign"]',
    '[data-char-delete]',
    '[data-cp-delete]',
    '.lightbox-close',
  ].join(', ');

  const SELECT_SEL = [
    '.soapstone-card',
    '.hero-roster-card',
    '[data-hero-scene]',
    '[data-plot-tpl]',
    '[data-quick]',
    '[data-modal-scene]',
    '[data-note-vote]',
    '[data-game-tab]',
    '[data-select-scene-img]',
    '.btn-ember',
  ].join(', ');

  const CUSTOM_SFX_IDS = new Set([
    'testSfxBtn',
    'startGame',
    'saveCheckpointBtn',
    'rollPendingCheckBtn',
    'autoAllocateStatsBtn',
    'resetStatsBtn',
  ]);

  let lastHovered = null;

  const unlockOnce = () => sound.unlock();
  document.addEventListener('pointerdown', unlockOnce, { passive: true });
  document.addEventListener('keydown', unlockOnce, { passive: true });

  document.addEventListener(
    'pointerover',
    (e) => {
      if (e.pointerType && e.pointerType !== 'mouse') return;
      const target = e.target instanceof Element ? e.target.closest(INTERACTIVE_SEL) : null;
      if (!target) {
        lastHovered = null;
        return;
      }
      if (target === lastHovered) return;
      lastHovered = target;
      sound.playHover();
    },
    { passive: true }
  );

  document.addEventListener('click', (e) => {
    const target = e.target instanceof Element ? e.target.closest(INTERACTIVE_SEL) : null;
    if (!target) return;
    if (target.id && CUSTOM_SFX_IDS.has(target.id)) return;
    if (target.matches('input[type="range"]')) return;

    if (target.matches(BACK_SEL)) {
      sound.playBack();
      return;
    }
    if (target.id === 'saveCharacterBtn' || target.matches('button[type="submit"]')) {
      sound.playConfirm();
      return;
    }
    if (target.matches(SELECT_SEL)) {
      sound.playSelect();
      return;
    }
    sound.playClick();
  });

  document.addEventListener('change', (e) => {
    const target = e.target;
    if (!(target instanceof Element)) return;
    if (target.matches('select, input[type="radio"], input[type="checkbox"]')) {
      sound.playSelect();
    }
  });
}
