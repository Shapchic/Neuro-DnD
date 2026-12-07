import { state } from './state.js';

export function getCurrentSceneImage() {
  for (let i = state.sceneHistory.length - 1; i >= 0; i -= 1) {
    if (state.sceneHistory[i]?.image) {
      return state.sceneHistory[i].image;
    }
  }
  return state.currentSceneImage || '/assets/art/menu_chronicles.jpg';
}

export function renderSceneImageCard() {
  const src = getCurrentSceneImage();
  const isDefault = src === '/assets/art/menu_chronicles.jpg';
  const caption = state.currentSceneCaption || (isDefault ? 'Текущая локация' : 'Иллюстрация сцены');

  return `
    <div id="sceneImageCard" class="grimoire-card overflow-hidden">
      <div class="relative aspect-[16/7] bg-[#090b0e] overflow-hidden group cursor-pointer" id="openSceneLightbox">
        <img
          id="sceneImgEl"
          src="${src}"
          alt="${caption}"
          class="w-full h-full object-cover pixel-art vivid-art transition-transform duration-700 group-hover:scale-105"
        />
        <div class="absolute inset-0 bg-gradient-to-t from-[#0b0d10]/85 via-transparent to-transparent"></div>
        <div class="absolute bottom-3 left-4 right-4 flex items-end justify-between gap-3">
          <div>
            <div class="font-display text-[10px] uppercase tracking-[0.22em] text-[#c88b3a]">Сцена</div>
            <div class="font-lore text-lg text-[#f3ead8] leading-tight">${caption}</div>
          </div>
          <span class="text-[11px] font-display uppercase tracking-wider px-2.5 py-1 bg-[#0b0d10]/80 border border-[#c88b3a]/40 text-[#e2d9c8]">
            Увеличить
          </span>
        </div>
      </div>
    </div>`;
}

export function openImageLightbox(src, caption = 'Иллюстрация сцены') {
  const host = document.getElementById('modals') || document.body;
  const wrapper = document.createElement('div');
  wrapper.innerHTML = `
    <div class="fixed inset-0 bg-black/90 z-50 flex items-center justify-center p-4 sm:p-8 backdrop-blur-sm">
      <div class="relative max-w-5xl w-full grimoire-card p-3 sm:p-4">
        <button type="button" data-close class="absolute top-5 right-5 z-10 w-9 h-9 bg-[#0b0d10]/85 border border-[#c88b3a]/50 text-[#f3ead8] hover:border-[#c88b3a] flex items-center justify-center text-xl">&times;</button>
        <img src="${src}" alt="${caption}" class="w-full max-h-[78vh] object-contain pixel-art bg-[#090b0e]" />
        <div class="pt-3 px-2 flex items-center justify-between text-xs text-[#a9a091]">
          <span class="font-display uppercase tracking-[0.16em] text-[#c88b3a]">${caption}</span>
          <span>Esc или клик по фону — закрыть</span>
        </div>
      </div>
    </div>`;

  const modal = wrapper.firstElementChild;
  host.appendChild(modal);

  const close = () => {
    modal.remove();
    window.removeEventListener('keydown', onKey);
  };
  const onKey = (e) => {
    if (e.key === 'Escape') close();
  };

  modal.addEventListener('click', (e) => {
    if (e.target === modal) close();
  });
  modal.querySelectorAll('[data-close]').forEach((b) => b.addEventListener('click', close));
  window.addEventListener('keydown', onKey);
}
