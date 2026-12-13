import { t } from '../i18n.js';
import { sound } from '../audio.js';

function escapeHtml(str) {
  return String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function getFxRoot() {
  let root = document.getElementById('souls-fx-root');
  if (!root) {
    root = document.createElement('div');
    root.id = 'souls-fx-root';
    root.className = 'souls-fx-root';
    root.setAttribute('aria-live', 'polite');
    document.body.appendChild(root);
  }
  return root;
}

// ============================================================================
// 1. Титр новой локации в стиле Dark Souls (золотая черта + Cinzel)
// ============================================================================
let locationBannerTimer = null;

export function showLocationBanner(locationName, { playSound = true } = {}) {
  const name = String(locationName || '').trim();
  if (!name) return;

  const root = getFxRoot();
  const prev = root.querySelector('.ds-location-banner');
  if (prev) prev.remove();
  if (locationBannerTimer) {
    clearTimeout(locationBannerTimer);
    locationBannerTimer = null;
  }

  const el = document.createElement('div');
  el.className = 'ds-location-banner';
  el.setAttribute('role', 'status');
  el.innerHTML = `
    <div class="ds-location-banner__inner">
      <div class="ds-location-banner__title">${escapeHtml(name)}</div>
      <div class="ds-location-banner__line"></div>
    </div>`;
  root.appendChild(el);

  if (playSound) sound.playLocationChime();

  locationBannerTimer = setTimeout(() => {
    el.classList.add('ds-location-banner--out');
    setTimeout(() => el.remove(), 700);
  }, 2500);
}

// ============================================================================
// 2. «КОСТЁР ЗАЖЖЁН / BONFIRE LIT» с расходящимися кольцами-волнами
// ============================================================================
let bonfireLitTimer = null;

export function showBonfireLitBanner(subtitle = '', { playSound = true } = {}) {
  const root = getFxRoot();
  const prev = root.querySelector('.ds-bonfire-lit');
  if (prev) prev.remove();
  if (bonfireLitTimer) {
    clearTimeout(bonfireLitTimer);
    bonfireLitTimer = null;
  }

  const sub = String(subtitle || '').trim();
  const el = document.createElement('div');
  el.className = 'ds-bonfire-lit';
  el.setAttribute('role', 'status');
  el.innerHTML = `
    <div class="ds-bonfire-lit__band">
      <div class="ds-bonfire-lit__rings" aria-hidden="true">
        <span class="ds-bell-ring"></span>
        <span class="ds-bell-ring ds-bell-ring--second"></span>
      </div>
      <div class="ds-bonfire-lit__title">${escapeHtml(t('bonfireLitTitle'))}</div>
      <div class="ds-bonfire-lit__line"></div>
      ${sub ? `<div class="ds-bonfire-lit__sub">${escapeHtml(sub)}</div>` : ''}
    </div>`;
  root.appendChild(el);

  if (playSound) sound.playBonfireLit();

  bonfireLitTimer = setTimeout(() => {
    el.classList.add('ds-bonfire-lit--out');
    setTimeout(() => el.remove(), 750);
  }, 2550);
}

// ============================================================================
// 3. 3D Pop-Up таблички получения предметов и способностей (как в книге-театре)
// ============================================================================
const lootQueue = [];
let lootActive = false;

function defaultLootIconSvg(kind) {
  if (kind === 'ability') {
    return `<svg class="w-5 h-5" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><path d="M12 2c2.5 3.2 5 6.2 5 10a5 5 0 1 1-10 0c0-3.8 2.5-6.8 5-10Z"/><path d="M12 12v5"/></svg>`;
  }
  return `<svg class="w-5 h-5" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><path d="M9 3h6"/><path d="M10 3v4.5L6.5 13A4.5 4.5 0 0 0 10.3 20h3.4a4.5 4.5 0 0 0 3.8-7L14 7.5V3"/><path d="M8.5 14.5h7"/></svg>`;
}

function drainLootQueue() {
  if (lootActive || lootQueue.length === 0) return;
  lootActive = true;
  const item = lootQueue.shift();

  let tray = document.getElementById('ds-loot-tray');
  if (!tray) {
    tray = document.createElement('div');
    tray.id = 'ds-loot-tray';
    tray.className = 'ds-loot-tray';
    getFxRoot().appendChild(tray);
  }

  const label = item.kind === 'ability' ? t('abilityUnlocked') : t('itemAcquired');
  const iconHtml = item.iconSrc
    ? `<img src="${escapeHtml(item.iconSrc)}" alt="" class="w-full h-full object-cover pixel-art" onerror="this.style.display='none'" />`
    : defaultLootIconSvg(item.kind);

  const card = document.createElement('div');
  card.className = 'ds-loot-popup';
  card.setAttribute('role', 'status');
  card.innerHTML = `
    <div class="ds-loot-popup__sign">
      <div class="ds-loot-popup__medallion">${iconHtml}</div>
      <div class="ds-loot-popup__body">
        <div class="ds-loot-popup__tag">${escapeHtml(label)}</div>
        <div class="ds-loot-popup__name">${escapeHtml(item.name)}</div>
      </div>
    </div>
    <div class="ds-loot-popup__peg" aria-hidden="true"></div>`;

  tray.replaceChildren(card);
  sound.playLootPopup();

  setTimeout(() => {
    card.classList.add('ds-loot-popup--out');
    setTimeout(() => {
      card.remove();
      lootActive = false;
      drainLootQueue();
    }, 420);
  }, 2800);
}

export function enqueueLootPopup({ name, kind = 'item', iconSrc = null } = {}) {
  const cleanName = String(name || '').trim();
  if (!cleanName) return;
  lootQueue.push({ name: cleanName, kind, iconSrc });
  drainLootQueue();
}

// ============================================================================
// 4. 3D-открытие кожаного Гримуара при старте похода
// ============================================================================
export function playGrimoireOpenTransition({ title = 'Neuro D&D', subtitle = '', onMidpoint = null } = {}) {
  return new Promise((resolve) => {
    const existing = document.getElementById('dsGrimoireOverlay');
    if (existing) existing.remove();

    const overlay = document.createElement('div');
    overlay.id = 'dsGrimoireOverlay';
    overlay.className = 'ds-grimoire-overlay';
    overlay.innerHTML = `
      <div class="ds-grimoire-scene">
        <div class="ds-grimoire-book">
          <!-- Правая страница разворота (неподвижная основа книги) -->
          <div class="ds-grimoire-page-base">
            <div class="ds-grimoire-page-sheet ds-grimoire-page-sheet--right">
              <div class="ds-grimoire-page-ornament">
                <div class="ds-grimoire-page-tag">${escapeHtml(t('grimoireChronicle'))}</div>
                <div class="ds-grimoire-page-title">${escapeHtml(title || 'Neuro D&D')}</div>
                <div class="ds-grimoire-page-divider"></div>
                ${subtitle ? `<div class="ds-grimoire-page-sub">${escapeHtml(subtitle)}</div>` : ''}
              </div>
            </div>
          </div>

          <!-- Поворачивающаяся передняя обложка (2 грани: кожаная обложка + левая страница разворота) -->
          <div class="ds-grimoire-cover">
            <div class="ds-grimoire-cover-front">
              <span class="ds-grimoire-corner ds-grimoire-corner--tl"></span>
              <span class="ds-grimoire-corner ds-grimoire-corner--tr"></span>
              <span class="ds-grimoire-corner ds-grimoire-corner--bl"></span>
              <span class="ds-grimoire-corner ds-grimoire-corner--br"></span>
              <div class="ds-grimoire-spine"></div>
              <div class="ds-grimoire-cover-content">
                <div class="ds-grimoire-cover-title">${escapeHtml(title || 'Neuro D&D')}</div>
                <div class="ds-grimoire-emblem" aria-hidden="true">
                  <svg viewBox="0 0 80 80" fill="none">
                    <circle cx="40" cy="40" r="28" stroke="#c88b3a" stroke-width="2" stroke-dasharray="10 4" />
                    <path d="M40 16 C48 28 54 36 52 47 C50 56 44 61 40 61 C36 61 30 56 28 47 C26 36 32 28 40 16 Z" fill="#c88b3a" fill-opacity="0.88" />
                    <path d="M40 31 C44 38 46 43 45 49 C44 53 42 56 40 56 C38 56 36 53 35 49 C34 43 36 38 40 31 Z" fill="#1d130c" />
                  </svg>
                </div>
                <div class="ds-grimoire-cover-sub">${escapeHtml(t('grimoireChronicle'))}</div>
              </div>
            </div>

            <div class="ds-grimoire-cover-back">
              <div class="ds-grimoire-page-sheet ds-grimoire-page-sheet--left">
                <div class="ds-grimoire-page-ornament">
                  <div class="ds-grimoire-sigil" aria-hidden="true">
                    <svg viewBox="0 0 64 64" fill="none">
                      <circle cx="32" cy="32" r="22" stroke="#c88b3a" stroke-opacity="0.55" stroke-width="1.4" stroke-dasharray="5 3" />
                      <path d="M32 13 L37 26 L32 31 L27 26 Z" fill="#c88b3a" fill-opacity="0.82" />
                      <line x1="32" y1="31" x2="32" y2="51" stroke="#c88b3a" stroke-width="1.6" />
                      <line x1="23" y1="38" x2="41" y2="38" stroke="#c88b3a" stroke-width="1.4" />
                    </svg>
                  </div>
                  <div class="ds-grimoire-epigraph">${escapeHtml(t('heroEpigraph'))}</div>
                </div>
              </div>
            </div>
          </div>
        </div>
        <div class="ds-grimoire-skip">${escapeHtml(t('grimoireSkipHint'))}</div>
      </div>`;

    document.body.appendChild(overlay);
    sound.playLocationChime();

    let midpointCalled = false;
    let finished = false;
    const timers = [];

    const callMidpointOnce = () => {
      if (midpointCalled) return;
      midpointCalled = true;
      if (typeof onMidpoint === 'function') onMidpoint();
    };

    const cleanup = () => {
      if (finished) return;
      finished = true;
      timers.forEach((id) => clearTimeout(id));
      document.removeEventListener('keydown', onKey);
      callMidpointOnce();
      overlay.remove();
      resolve();
    };

    const onKey = (e) => {
      if (e.key === 'Escape' || e.key === ' ' || e.key === 'Enter') {
        cleanup();
      }
    };

    overlay.addEventListener('click', cleanup);
    document.addEventListener('keydown', onKey);

    // Короткая пауза, чтобы была видна закрытая обложка, затем 3D-раскрытие
    timers.push(
      setTimeout(() => {
        overlay.classList.add('ds-grimoire-overlay--open');
      }, 220)
    );

    // На середине раскрытия подгружаем сам игровой экран под книгой
    timers.push(
      setTimeout(() => {
        callMidpointOnce();
      }, 1150)
    );

    // Плавно растворяем раскрытую книгу прямо в сцену
    timers.push(
      setTimeout(() => {
        overlay.classList.add('ds-grimoire-overlay--fade');
      }, 1620)
    );

    timers.push(setTimeout(cleanup, 2080));
  });
}
