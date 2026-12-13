import { openImageLightbox } from '../image_display.js';

export function qs(sel, root = document) {
  return root.querySelector(sel);
}

export function on(id, evt, handler) {
  const el = document.getElementById(id);
  if (el) el.addEventListener(evt, handler);
}

// Просмотр 4 карточек героя (Раса / Класс / Черта / Способность) в лайтбоксе
export function bindSlotLightbox(rootEl) {
  if (!rootEl) return;
  rootEl.querySelectorAll('[data-slot-lightbox-src]').forEach((btn) => {
    btn.addEventListener('click', () => {
      openImageLightbox(btn.dataset.slotLightboxSrc, btn.dataset.slotLightboxTitle || 'Карточка героя');
    });
  });
}
