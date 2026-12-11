import { state, saveActiveSession } from './state.js';
import { t } from './i18n.js';

export const DEFAULT_SCENE_IMAGE = '/assets/art/menu_chronicles.webp';

const TYPE_META = {
  location: {
    labelKey: 'locationWord',
    badgeClass: 'border-[#c88b3a]/55 text-[#ffcf7a] bg-[#0b0d10]/85',
  },
  enemy: {
    labelKey: 'enemyWord',
    badgeClass: 'border-[#b53838]/70 text-[#f29b9b] bg-[#1a0b0b]/90',
  },
  prop: {
    labelKey: 'propWord',
    badgeClass: 'border-[#9cb3a6]/55 text-[#cfe3d8] bg-[#0b0d10]/85',
  },
};

function getTypeLabel(type) {
  const meta = TYPE_META[type] || TYPE_META.location;
  return t(meta.labelKey);
}

function escapeHtml(str) {
  return String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function nowTime() {
  return new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
}

// Поддержка URL, относительных путей (/data/images/...) и base64-строк от генератора изображений
export function normalizeImageSource(raw) {
  if (!raw || typeof raw !== 'string') return null;
  const trimmed = raw.trim();
  if (!trimmed) return null;
  if (
    trimmed.startsWith('http://') ||
    trimmed.startsWith('https://') ||
    trimmed.startsWith('/') ||
    trimmed.startsWith('data:image/') ||
    trimmed.startsWith('blob:')
  ) {
    return trimmed;
  }
  // Похоже на чистый base64 без data-префикса
  if (/^[A-Za-z0-9+/=]{80,}$/.test(trimmed)) {
    const mime = trimmed.startsWith('iVBOR')
      ? 'image/png'
      : trimmed.startsWith('UklGR')
      ? 'image/webp'
      : 'image/jpeg';
    return `data:${mime};base64,${trimmed}`;
  }
  return `/${trimmed.replace(/^\.?\//, '')}`;
}

export function getCampaignImages() {
  return Array.isArray(state.sceneImages) ? state.sceneImages : [];
}

export function getActiveSceneEntry() {
  const list = getCampaignImages();
  if (list.length > 0) {
    const picked = state.activeSceneImageId
      ? list.find((img) => img.id === state.activeSceneImageId)
      : null;
    if (picked) return picked;
    return list[list.length - 1];
  }

  for (let i = (state.sceneHistory || []).length - 1; i >= 0; i -= 1) {
    const src = normalizeImageSource(state.sceneHistory[i]?.image);
    if (src) {
      return {
        id: `hist_${i}`,
        src,
        type: 'location',
        title: state.currentSceneCaption || 'Иллюстрация сцены',
        time: state.sceneHistory[i]?.time || '',
      };
    }
  }

  const fallbackSrc = normalizeImageSource(state.currentSceneImage) || DEFAULT_SCENE_IMAGE;
  const isDefault = fallbackSrc === DEFAULT_SCENE_IMAGE;
  return {
    id: 'default_scene',
    src: fallbackSrc,
    type: 'location',
    title: state.currentSceneCaption || (isDefault ? 'Текущая локация' : 'Иллюстрация сцены'),
    time: '',
    isDefault,
  };
}

export function getCurrentSceneImage() {
  return getActiveSceneEntry().src;
}

// Добавление нового кадра сцены (локация / враг / декорация) — контракт для игровой логики и генератора
export function pushSceneImage({ src, type = 'location', title = '', subtitle = '' } = {}) {
  const normalized = normalizeImageSource(src);
  if (!normalized) return null;

  const cleanType = TYPE_META[type] ? type : 'location';
  if (!Array.isArray(state.sceneImages)) state.sceneImages = [];

  const existing = state.sceneImages.find((item) => item.src === normalized && item.type === cleanType);
  if (existing) {
    if (title) existing.title = title;
    if (subtitle) existing.subtitle = subtitle;
    state.activeSceneImageId = existing.id;
    state.currentSceneImage = existing.src;
    if (existing.title) state.currentSceneCaption = existing.title;
    saveActiveSession();
    return existing;
  }

  const entry = {
    id: `img_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
    src: normalized,
    type: cleanType,
    title: title || getTypeLabel(cleanType),
    subtitle: subtitle || '',
    time: nowTime(),
  };

  state.sceneImages.push(entry);
  if (state.sceneImages.length > 16) {
    state.sceneImages = state.sceneImages.slice(-16);
  }
  state.activeSceneImageId = entry.id;
  state.currentSceneImage = entry.src;
  if (cleanType === 'location' && entry.title) {
    state.currentSceneCaption = entry.title;
  }
  if (cleanType === 'enemy') {
    state.activeEnemyVisual = {
      id: entry.id,
      src: entry.src,
      name: entry.title,
      subtitle: entry.subtitle,
    };
  }
  saveActiveSession();
  return entry;
}

export function setEnemyVisual({ src, name = 'Противник', subtitle = '' } = {}) {
  const entry = pushSceneImage({ src, type: 'enemy', title: name, subtitle });
  if (entry) {
    state.activeEnemyVisual = { id: entry.id, src: entry.src, name: entry.title, subtitle: entry.subtitle };
    saveActiveSession();
  }
  return entry;
}

export function clearEnemyVisual() {
  state.activeEnemyVisual = null;
  saveActiveSession();
}

export function setImageLoading(isLoading, label = 'Создание иллюстрации сцены...') {
  state.isGeneratingImage = Boolean(isLoading);
  state.imageLoadingLabel = label;
}

// Автоматически извлекает все картинки из ответа Мастера (локация, враг, декорация или массив images)
export function extractImagesFromMasterResponse(response) {
  if (!response || typeof response !== 'object') return [];
  const meta = response.meta && typeof response.meta === 'object' ? response.meta : {};
  const added = [];

  const locTitle = (typeof meta.location === 'string' && meta.location.trim()) || state.currentSceneCaption || 'Локация';
  const locImg = meta.location_image || response.image || meta.image;
  if (locImg) {
    const item = pushSceneImage({ src: locImg, type: 'location', title: locTitle });
    if (item) added.push(item);
  }

  const propImg = meta.prop_image || meta.decoration_image || meta.scene_object_image;
  if (propImg) {
    const item = pushSceneImage({
      src: propImg,
      type: 'prop',
      title: meta.prop_name || meta.decoration_name || 'Деталь сцены',
    });
    if (item) added.push(item);
  }

  const enemyImg = meta.enemy_image || meta.npc_image;
  if (enemyImg) {
    const item = setEnemyVisual({
      src: enemyImg,
      name: meta.enemy_name || meta.npc_name || 'Встреченный враг',
      subtitle: meta.enemy_status || '',
    });
    if (item) added.push(item);
  } else if (meta.enemy_defeated === true || meta.enemy_image === null) {
    clearEnemyVisual();
  }

  if (Array.isArray(response.images)) {
    response.images.forEach((raw) => {
      if (typeof raw === 'string') {
        const item = pushSceneImage({ src: raw, type: 'location', title: locTitle });
        if (item) added.push(item);
      } else if (raw && typeof raw === 'object' && (raw.src || raw.url || raw.image)) {
        const item = pushSceneImage({
          src: raw.src || raw.url || raw.image,
          type: raw.type || 'location',
          title: raw.title || raw.name || locTitle,
          subtitle: raw.subtitle || '',
        });
        if (item) added.push(item);
      }
    });
  }

  return added;
}

export function renderSceneImageCard() {
  const active = getActiveSceneEntry();
  const list = getCampaignImages();
  const typeInfo = TYPE_META[active.type] || TYPE_META.location;
  const enemy = state.activeEnemyVisual;
  const showEnemyPill = enemy && enemy.src && enemy.src !== active.src;

  return `
    <div id="sceneImageCard" class="grimoire-card overflow-hidden">
      <div class="relative aspect-[16/7] bg-[#090b0e] overflow-hidden group cursor-pointer" id="openSceneLightbox">
        <img
          id="sceneImgEl"
          src="${escapeHtml(active.src)}"
          alt="${escapeHtml(active.title)}"
          onerror="this.onerror=null;this.src='${DEFAULT_SCENE_IMAGE}'"
          class="w-full h-full object-cover object-[center_28%] pixel-art vivid-art transition-all duration-700 group-hover:scale-105"
        />
        <div class="absolute inset-0 bg-gradient-to-t from-[#0b0d10]/90 via-[#0b0d10]/15 to-transparent pointer-events-none"></div>

        <!-- Тип кадра (Локация / Враг / Декорация) -->
        <div class="absolute top-3 left-3 flex items-center gap-2 z-10">
          <span class="px-2.5 py-0.5 border text-[10px] font-display uppercase tracking-[0.18em] ${typeInfo.badgeClass}">
            ${escapeHtml(getTypeLabel(active.type))}
          </span>
          ${
            list.length > 1
              ? `<span class="px-2 py-0.5 bg-[#0b0d10]/80 border border-[#c88b3a]/25 text-[10px] font-mono text-[#a9a091]">${list.length}</span>`
              : ''
          }
        </div>

        <!-- Мини-карточка активного врага/NPC, если сейчас показана локация -->
        ${
          showEnemyPill
            ? `
          <button
            type="button"
            data-select-scene-img="${escapeHtml(enemy.id)}"
            class="absolute top-3 right-3 z-20 flex items-center gap-2 p-1.5 pr-3 bg-[#170c0c]/90 border border-[#b53838]/70 hover:border-[#e07070] transition-colors"
            title="Показать противника"
          >
            <img src="${escapeHtml(enemy.src)}" alt="" class="w-9 h-9 object-cover pixel-art border border-[#b53838]/60" onerror="this.style.display='none'" />
            <div class="text-left">
              <div class="text-[9px] font-display uppercase tracking-[0.14em] text-[#f29b9b]">${t('enemyWord')}</div>
              <div class="text-xs font-display text-[#f3ead8] max-w-[120px] truncate">${escapeHtml(enemy.name)}</div>
            </div>
          </button>`
            : ''
        }

        <!-- Оверлей загрузки изображения -->
        ${
          state.isGeneratingImage
            ? `
          <div class="absolute inset-0 z-20 bg-[#0b0d10]/75 backdrop-blur-[2px] flex flex-col items-center justify-center gap-2">
            <span class="w-2.5 h-2.5 rounded-full bg-[#c88b3a] animate-ping"></span>
            <span class="font-display text-xs uppercase tracking-[0.2em] text-[#ffcf7a]">${escapeHtml(state.imageLoadingLabel || 'Подготовка иллюстрации...')}</span>
          </div>`
            : ''
        }

        <div class="absolute bottom-3 left-4 right-4 flex items-end justify-between gap-3 z-10">
          <div class="min-w-0">
            <div class="font-display text-[10px] uppercase tracking-[0.22em] text-[#c88b3a]">${escapeHtml(getTypeLabel(active.type))}${active.time ? ` &bull; ${escapeHtml(active.time)}` : ''}</div>
            <div id="sceneCaptionEl" class="font-lore text-lg sm:text-xl text-[#f3ead8] leading-tight truncate">${escapeHtml(active.title)}</div>
          </div>
          <div class="flex items-center gap-1.5 shrink-0">
            <button
              type="button"
              id="redrawSceneBtn"
              data-redraw-scene
              ${state.isRolling || state.isGeneratingImage ? 'disabled' : ''}
              class="text-[11px] font-display uppercase tracking-wider px-2.5 py-1 bg-[#0b0d10]/85 border border-[#c88b3a]/40 text-[#ffcf7a] hover:border-[#c88b3a] hover:bg-[#1a150e] transition-colors ${
                state.isRolling || state.isGeneratingImage ? 'opacity-45 cursor-not-allowed pointer-events-none' : ''
              }"
              title="${t('redrawSceneBtn')}"
            >
              ${t('redrawSceneBtn')}
            </button>
            <span class="text-[11px] font-display uppercase tracking-wider px-2.5 py-1 bg-[#0b0d10]/85 border border-[#c88b3a]/40 text-[#e2d9c8]">
              ${t('enlargeBtn')}
            </span>
          </div>
        </div>
      </div>

      ${
        list.length > 1
          ? `
        <div class="px-3 py-2.5 bg-[#0d1015]/95 border-t border-[#c88b3a]/20 flex items-center gap-2 overflow-x-auto">
          ${list
            .slice(-8)
            .map((item) => {
              const isSel = item.id === active.id;
              const badge = getTypeLabel(item.type);
              return `
                <button
                  type="button"
                  data-select-scene-img="${escapeHtml(item.id)}"
                  class="relative w-20 h-12 shrink-0 overflow-hidden border transition-all ${
                    isSel ? 'border-[#c88b3a] ring-1 ring-[#c88b3a]/60 opacity-100' : 'border-[#c88b3a]/20 opacity-65 hover:opacity-100'
                  }"
                  title="${escapeHtml(`${badge}: ${item.title}`)}"
                >
                  <img src="${escapeHtml(item.src)}" alt="${escapeHtml(item.title)}" class="w-full h-full object-cover pixel-art" onerror="this.onerror=null;this.src='${DEFAULT_SCENE_IMAGE}'" />
                  <span class="absolute bottom-0 inset-x-0 bg-[#0b0d10]/80 text-[8px] font-display uppercase tracking-wider text-[#e2d9c8] px-1 truncate">${escapeHtml(badge)}</span>
                </button>`;
            })
            .join('')}
        </div>`
          : ''
      }
    </div>`;
}

export function bindSceneImageEvents(root = document) {
  const redrawBtn = root.querySelector('#redrawSceneBtn');
  if (redrawBtn) {
    redrawBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      document.dispatchEvent(new CustomEvent('neuro-dnd:redraw-scene'));
    });
  }

  const openBtn = root.querySelector('#openSceneLightbox');
  if (openBtn) {
    openBtn.addEventListener('click', (e) => {
      if (e.target instanceof Element && e.target.closest('[data-select-scene-img], [data-redraw-scene]')) return;
      const active = getActiveSceneEntry();
      const list = getCampaignImages();
      const idx = list.findIndex((item) => item.id === active.id);
      if (idx >= 0 && list.length > 1) {
        openImageLightbox(active.src, active.title, list, idx);
      } else {
        openImageLightbox(active.src, active.title);
      }
    });
  }

  root.querySelectorAll('[data-select-scene-img]').forEach((btn) => {
    btn.addEventListener('click', (e) => {
      e.stopPropagation();
      const id = btn.getAttribute('data-select-scene-img');
      if (!id) return;
      state.activeSceneImageId = id;
      saveActiveSession();
      updateSceneImageHost();
    });
  });
}

export function updateSceneImageHost() {
  const host = document.getElementById('sceneImageHost');
  if (!host) return;
  host.innerHTML = renderSceneImageCard();
  bindSceneImageEvents(host);
}

export function openImageLightbox(src, caption = 'Иллюстрация сцены', gallery = null, startIndex = 0) {
  const host = document.getElementById('modals') || document.body;
  const items =
    Array.isArray(gallery) && gallery.length > 0
      ? gallery
      : [{ src, title: caption, type: 'location' }];
  let currentIdx = Math.max(0, Math.min(items.length - 1, startIndex));

  const prevFocus = document.activeElement instanceof HTMLElement ? document.activeElement : null;
  const modal = document.createElement('div');
  modal.className = 'fixed inset-0 bg-black/90 z-50 flex items-center justify-center p-4 sm:p-8 backdrop-blur-sm';
  modal.setAttribute('role', 'dialog');
  modal.setAttribute('aria-modal', 'true');
  modal.setAttribute('aria-label', caption);

  const renderModal = () => {
    const cur = items[currentIdx];
    const typeLabel = cur.type ? getTypeLabel(cur.type) : '';
    const hasNav = items.length > 1;
    modal.innerHTML = `
      <div class="relative max-w-5xl w-full grimoire-card p-3 sm:p-4">
        <button type="button" data-close class="lightbox-close absolute top-5 right-5 z-20 w-9 h-9 bg-[#0b0d10]/85 border border-[#c88b3a]/50 text-[#f3ead8] hover:border-[#c88b3a] flex items-center justify-center text-xl">&times;</button>
        ${
          hasNav
            ? `
          <button type="button" data-lb-prev class="absolute left-5 top-1/2 -translate-y-1/2 z-20 w-10 h-10 bg-[#0b0d10]/85 border border-[#c88b3a]/50 text-[#f3ead8] hover:border-[#c88b3a] flex items-center justify-center text-lg">&larr;</button>
          <button type="button" data-lb-next class="absolute right-5 top-1/2 -translate-y-1/2 z-20 w-10 h-10 bg-[#0b0d10]/85 border border-[#c88b3a]/50 text-[#f3ead8] hover:border-[#c88b3a] flex items-center justify-center text-lg">&rarr;</button>`
            : ''
        }
        <img
          src="${escapeHtml(cur.src)}"
          alt="${escapeHtml(cur.title || caption)}"
          onerror="this.onerror=null;this.src='${DEFAULT_SCENE_IMAGE}'"
          class="w-full max-h-[78vh] object-contain pixel-art bg-[#090b0e]"
        />
        <div class="pt-3 px-2 flex flex-wrap items-center justify-between gap-2 text-xs text-[#a9a091]">
          <span class="font-display uppercase tracking-[0.16em] text-[#c88b3a]">
            ${typeLabel ? `${escapeHtml(typeLabel)} • ` : ''}${escapeHtml(cur.title || caption)}
          </span>
          <span>${hasNav ? `${currentIdx + 1} / ${items.length} • ` : ''}${t('closeEscHint')}</span>
        </div>
      </div>`;

    modal.querySelectorAll('[data-close]').forEach((b) => b.addEventListener('click', close));
    modal.querySelector('[data-lb-prev]')?.addEventListener('click', () => {
      currentIdx = (currentIdx - 1 + items.length) % items.length;
      renderModal();
    });
    modal.querySelector('[data-lb-next]')?.addEventListener('click', () => {
      currentIdx = (currentIdx + 1) % items.length;
      renderModal();
    });
  };

  const close = () => {
    modal.remove();
    window.removeEventListener('keydown', onKey);
    prevFocus?.focus?.();
  };
  const onKey = (e) => {
    if (e.key === 'Escape') close();
    if (items.length > 1 && e.key === 'ArrowLeft') {
      currentIdx = (currentIdx - 1 + items.length) % items.length;
      renderModal();
    }
    if (items.length > 1 && e.key === 'ArrowRight') {
      currentIdx = (currentIdx + 1) % items.length;
      renderModal();
    }
  };

  modal.addEventListener('click', (e) => {
    if (e.target === modal) close();
  });

  renderModal();
  host.appendChild(modal);
  window.addEventListener('keydown', onKey);
}

// Публичный хук для интеграции с модулями галереи и генерации изображений
if (typeof window !== 'undefined') {
  window.NeuroImages = {
    pushSceneImage: (payload) => {
      const res = pushSceneImage(payload);
      updateSceneImageHost();
      return res;
    },
    setEnemyVisual: (payload) => {
      const res = setEnemyVisual(payload);
      updateSceneImageHost();
      return res;
    },
    clearEnemyVisual: () => {
      clearEnemyVisual();
      updateSceneImageHost();
    },
    setImageLoading: (flag, label) => {
      setImageLoading(flag, label);
      updateSceneImageHost();
    },
    getCampaignImages,
    openImageLightbox,
  };
}
