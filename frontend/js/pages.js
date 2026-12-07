import { state, getCampaignCheckpointMeta, listCampaignCheckpoints } from './state.js';
import { t, HERO_SCENES } from './i18n.js';
import {
  renderPlayers,
  renderInitiative,
  renderHeroInventoryMarkup,
  renderSceneHistoryMarkup,
  renderChatMessagesMarkup,
  renderDiceResultMarkup,
  renderJournalMarkup,
} from './game.js';
import { renderSceneImageCard } from './image_display.js';
import {
  RACES,
  CLASSES,
  STAT_META,
  BONUS_STAT_POINTS,
  computeMaxHp,
  buildCharacterTags,
  getRaceName,
  getClassName,
  getBaseStatsForClass,
  getRemainingBonusPoints,
  getCharacterCardSlots,
  normalizeCharacter,
  getStatLabel,
  getStatShort,
} from './characters.js';

function escapeHtml(str) {
  return String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function soapstoneSvg(variant = 0) {
  const paths = [
    [
      'M6 6 L10 3 L12 8 M16 3 L16 9 M16 5 L21 4 M26 8 L29 3 L32 8 M37 3 L37 9 L42 6 M47 4 L52 8 M52 4 L47 8 M57 3 L61 6 L57 9 M66 8 L69 3 L72 7',
      'M4 6 L8 3 L11 8 M15 4 L20 4 L17 9 M25 3 L25 9 M25 6 L30 3 M35 8 L38 3 L42 8 M47 3 L51 6 L47 9 M56 4 L60 9 M64 3 L64 9 L69 5 M74 4 L78 8',
      'M8 3 L12 8 L16 3 M21 8 L24 3 L27 8 M32 4 L37 4 L34 9 M42 3 L42 9 M47 4 L52 7 L47 9 M57 8 L61 3',
    ],
    [
      'M7 8 L10 3 L13 8 M18 3 L22 6 L18 9 M27 3 L27 9 M27 5 L32 8 M37 4 L42 4 L39 9 M47 8 L51 3 L54 8 M59 3 L59 9 L64 6 M69 4 L73 8',
      'M5 4 L9 8 M9 4 L5 8 M14 3 L18 6 L14 9 M23 8 L26 3 L29 8 M34 3 L34 9 M34 6 L39 4 M44 8 L48 3 L52 8 M57 4 L62 4 L59 9 M67 3 L71 8 L75 4',
      'M9 4 L14 8 M18 3 L18 9 L23 5 M28 8 L31 3 L35 8 M40 3 L44 6 L40 9 M49 4 L54 8 M58 3 L62 8',
    ],
  ];
  const set = paths[variant % paths.length];
  return `
    <div class="soapstone-strips" aria-hidden="true">
      ${set
        .map(
          (d) => `
        <span class="soapstone-strip">
          <svg viewBox="0 0 84 12" class="w-[82px] h-[11px]" fill="none" stroke="rgba(16,8,3,0.92)" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round">
            <path d="${d}" />
          </svg>
        </span>`
        )
        .join('')}
    </div>`;
}

function tornEdge(fillColor, idSuffix, flip = false) {
  const transform = flip ? 'transform: scaleY(-1);' : '';
  return `
    <svg class="torn-edge-svg" style="${transform}" viewBox="0 0 1440 44" preserveAspectRatio="none" aria-hidden="true">
      <defs>
        <filter id="tear-${idSuffix}" x="-5%" y="-40%" width="110%" height="180%">
          <feTurbulence type="fractalNoise" baseFrequency="0.025 0.14" numOctaves="5" seed="${idSuffix === 'top' ? 11 : 27}" result="noise" />
          <feDisplacementMap in="SourceGraphic" in2="noise" scale="13" xChannelSelector="R" yChannelSelector="G" />
        </filter>
      </defs>
      <rect x="-20" y="16" width="1480" height="40" fill="rgba(0,0,0,0.55)" filter="url(#tear-${idSuffix})" />
      <rect x="-20" y="20" width="1480" height="40" fill="${fillColor}" filter="url(#tear-${idSuffix})" />
    </svg>`;
}

function bonfireEffects(mode = 'hero') {
  if (mode === 'hero') {
    const scene = HERO_SCENES.find((s) => s.id === state.heroScene) || HERO_SCENES[0];
    const baseLeft = parseFloat(scene.fireX);
    const baseY = parseFloat(scene.fireY);
    const embers = [
      { dx: -2.5, dy: 0, size: 3, dur: 4.1, delay: 0.1, sway: 22, drift: 34, alt: false, soft: false },
      { dx: -1.2, dy: 2, size: 5, dur: 5.4, delay: 1.2, sway: 28, drift: -20, alt: true, soft: true },
      { dx: -0.5, dy: 1, size: 3, dur: 3.6, delay: 0.5, sway: 18, drift: 26, alt: false, soft: false },
      { dx: 0.0, dy: 3, size: 4, dur: 4.8, delay: 2.1, sway: 32, drift: -28, alt: true, soft: false },
      { dx: 0.4, dy: 1, size: 6, dur: 6.2, delay: 3.0, sway: 36, drift: 42, alt: false, soft: true },
      { dx: 1.0, dy: 2, size: 3, dur: 3.8, delay: 1.7, sway: 20, drift: 18, alt: true, soft: false },
      { dx: 1.6, dy: 0, size: 4, dur: 4.5, delay: 0.9, sway: 26, drift: 38, alt: false, soft: false },
      { dx: 2.4, dy: 1, size: 5, dur: 5.7, delay: 2.6, sway: 30, drift: -16, alt: true, soft: true },
      { dx: -0.8, dy: 4, size: 3, dur: 3.4, delay: 2.3, sway: 16, drift: 22, alt: false, soft: false },
      { dx: 0.8, dy: 4, size: 3, dur: 3.9, delay: 3.5, sway: 24, drift: -24, alt: true, soft: false },
      { dx: -1.8, dy: 3, size: 4, dur: 5.0, delay: 1.5, sway: 28, drift: 30, alt: false, soft: false },
      { dx: 1.9, dy: 2, size: 3, dur: 4.3, delay: 0.3, sway: 22, drift: 46, alt: true, soft: false },
      { dx: -0.2, dy: 1, size: 5, dur: 5.9, delay: 3.8, sway: 34, drift: 52, alt: false, soft: true },
      { dx: 0.5, dy: 2, size: 2.5, dur: 3.2, delay: 1.9, sway: 14, drift: 16, alt: true, soft: false },
      { dx: 3.0, dy: 0, size: 3, dur: 4.7, delay: 2.9, sway: 26, drift: 40, alt: false, soft: false },
      { dx: -3.0, dy: 1, size: 3, dur: 5.1, delay: 0.8, sway: 20, drift: -18, alt: true, soft: false },
    ];

    return `
      <div class="bonfire-glow" style="--fire-x:${scene.fireX};--fire-y:${scene.fireY};" aria-hidden="true"></div>
      ${scene.lightning ? '<div class="lightning-sky-glint" aria-hidden="true"></div><div class="lightning-flash" aria-hidden="true"></div>' : ''}
      <div class="ember-field" aria-hidden="true">
        ${embers
          .map(
            (e) =>
              `<span class="ember ${e.alt ? 'ember--alt' : ''} ${e.soft ? 'ember--soft' : ''}" style="left:${baseLeft + e.dx}%;--start-y:${baseY + e.dy}%;width:${e.size}px;height:${e.size}px;--dur:${e.dur}s;--delay:${e.delay}s;--sway:${e.sway}px;--drift:${e.drift}px;"></span>`
          )
          .join('')}
      </div>`;
  }

  if (mode === 'login') {
    // Костёр на menu_campfire.jpg: x ~ 34.5%, y ~ 20% снизу
    const embers = [
      { left: 32.5, startY: 21, size: 3, dur: 4.2, delay: 0.2, sway: 20, drift: 26, alt: false, soft: false },
      { left: 33.4, startY: 22, size: 5, dur: 5.5, delay: 1.4, sway: 26, drift: -22, alt: true, soft: true },
      { left: 34.2, startY: 23, size: 3, dur: 3.7, delay: 0.7, sway: 18, drift: 20, alt: false, soft: false },
      { left: 34.8, startY: 22, size: 4, dur: 4.9, delay: 2.1, sway: 28, drift: -18, alt: true, soft: false },
      { left: 35.5, startY: 21, size: 5, dur: 5.8, delay: 2.9, sway: 30, drift: 30, alt: false, soft: true },
      { left: 36.2, startY: 22, size: 3, dur: 4.0, delay: 1.1, sway: 22, drift: 24, alt: true, soft: false },
      { left: 33.8, startY: 24, size: 3, dur: 3.5, delay: 2.5, sway: 16, drift: -16, alt: false, soft: false },
      { left: 35.0, startY: 23, size: 4, dur: 4.6, delay: 3.3, sway: 24, drift: 28, alt: true, soft: false },
      { left: 34.5, startY: 22, size: 3, dur: 3.3, delay: 1.8, sway: 14, drift: 14, alt: false, soft: false },
    ];

    return `
      <div class="bonfire-glow" style="--fire-x:34.5%;--fire-y:20%;" aria-hidden="true"></div>
      <div class="ember-field" aria-hidden="true">
        ${embers
          .map(
            (e) =>
              `<span class="ember ${e.alt ? 'ember--alt' : ''} ${e.soft ? 'ember--soft' : ''}" style="left:${e.left}%;--start-y:${e.startY}%;width:${e.size}px;height:${e.size}px;--dur:${e.dur}s;--delay:${e.delay}s;--sway:${e.sway}px;--drift:${e.drift}px;"></span>`
          )
          .join('')}
      </div>`;
  }

  // Лёгкие атмосферные искры для регистрации
  const softEmbers = [
    { left: 18, startY: 12, size: 3, dur: 5.8, delay: 0.4, sway: 24, drift: 22, alt: false, soft: true },
    { left: 48, startY: 10, size: 4, dur: 6.4, delay: 1.7, sway: 28, drift: -20, alt: true, soft: true },
    { left: 76, startY: 14, size: 3, dur: 5.5, delay: 2.8, sway: 22, drift: 18, alt: false, soft: false },
  ];
  return `
    <div class="ember-field" aria-hidden="true">
      ${softEmbers
        .map(
          (e) =>
            `<span class="ember ${e.alt ? 'ember--alt' : ''} ${e.soft ? 'ember--soft' : ''}" style="left:${e.left}%;--start-y:${e.startY}%;width:${e.size}px;height:${e.size}px;--dur:${e.dur}s;--delay:${e.delay}s;--sway:${e.sway}px;--drift:${e.drift}px;"></span>`
        )
        .join('')}
    </div>`;
}

function crestIcon(sizeClass = 'w-6 h-6') {
  return `
    <svg class="${sizeClass}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round">
      <path d="M12 2L14.5 9.5L12 12L9.5 9.5L12 2Z" />
      <path d="M12 12V22" />
      <path d="M7 15H17" />
      <path d="M9 19L12 22L15 19" />
    </svg>`;
}

export const TUTORIAL_NOTES = [
  { num: 'I', shortKey: 'note1Short', icon: '⚔', l1Key: 'note1L1', l2Key: 'note1L2', hintKey: 'note1Hint' },
  { num: 'II', shortKey: 'note2Short', icon: '🔥', l1Key: 'note2L1', l2Key: 'note2L2', hintKey: 'note2Hint' },
  { num: 'III', shortKey: 'note3Short', icon: '🛡', l1Key: 'note3L1', l2Key: 'note3L2', hintKey: 'note3Hint' },
  { num: 'IV', shortKey: 'note4Short', icon: '📜', l1Key: 'note4L1', l2Key: 'note4L2', hintKey: 'note4Hint' },
  { num: 'V', shortKey: 'note5Short', icon: '⬡', l1Key: 'note5L1', l2Key: 'note5L2', hintKey: 'note5Hint' },
];

export function renderTutorialNotesMarkup() {
  const renderNoteBox = (note, idx) => {
    const rating = state.tutorialRatings[idx] ?? 100;
    const voted = state.tutorialVoted[idx];
    return `
      <div class="ds-msg-box py-1">
        <div class="ds-msg-rule"></div>
        <div class="px-6 sm:px-10 py-6 flex flex-col sm:flex-row items-start sm:items-center gap-6">
          <div class="ds-msg-medallion font-display text-2xl">${note.icon}</div>

          <div class="flex-1 min-w-0">
            <div class="font-display text-[11px] uppercase tracking-[0.22em] text-[#c88b3a] mb-1.5">
              ${t('noteWord')} ${note.num} &bull; ${t(note.shortKey)}
            </div>
            <p class="font-lore text-xl sm:text-2xl text-[#ece5d7] leading-snug">
              ${t(note.l1Key)}
            </p>
            <p class="font-lore text-lg sm:text-xl text-[#cfc6b6] leading-snug mt-1">
              ${t(note.l2Key)}
            </p>
            <p class="text-xs text-[#8f887b] mt-3">${t(note.hintKey)}</p>
          </div>

          <div class="sm:self-end text-right shrink-0">
            <span class="font-lore text-base text-[#b8b0a0]">${t('ratingsWord')}</span>
            <span class="font-lore text-xl text-[#efe7d6] ml-3">${rating}</span>
          </div>
        </div>

        <div class="ds-msg-rule opacity-70"></div>

        <div class="px-6 py-2.5 flex flex-wrap items-center justify-center gap-6 sm:gap-10">
          <button type="button" data-note-next="${idx}" class="ds-msg-btn">
            <span class="ds-key-badge !text-[#7dd387] !border-[#7dd387]/50">A</span>
            <span>${idx < TUTORIAL_NOTES.length - 1 ? t('noteNext') : t('noteRestart')}</span>
          </button>
          <button type="button" data-note-vote="up" data-note-idx="${idx}" class="ds-msg-btn ${voted === 'up' ? '!text-[#ffcf7a]' : ''}">
            <span class="ds-key-badge">+</span>
            <span>${t('noteGood')}</span>
          </button>
          <button type="button" data-note-vote="down" data-note-idx="${idx}" class="ds-msg-btn ${voted === 'down' ? '!text-[#e07070]' : ''}">
            <span class="ds-key-badge">&minus;</span>
            <span>${t('noteBad')}</span>
          </button>
        </div>
        <div class="ds-msg-rule"></div>
      </div>`;
  };

  const activeIdx = Math.min(TUTORIAL_NOTES.length - 1, Math.max(0, state.tutorialActiveIdx || 0));
  return state.tutorialShowAll
    ? TUTORIAL_NOTES.map((n, i) => renderNoteBox(n, i)).join('')
    : renderNoteBox(TUTORIAL_NOTES[activeIdx], activeIdx);
}

export function renderCharacterSlotsMarkup(rawChar) {
  const slots = getCharacterCardSlots(rawChar);
  return `
    <div class="grid grid-cols-2 sm:grid-cols-4 gap-3">
      ${slots
        .map(
          (slot) => `
        <button
          type="button"
          data-slot-lightbox-src="${escapeHtml(slot.image)}"
          data-slot-lightbox-title="${escapeHtml(`${slot.kind}: ${slot.title}`)}"
          class="rpg-thumb group relative aspect-square overflow-hidden text-left cursor-pointer border border-[#c88b3a]/30 hover:border-[#c88b3a]/80 transition-colors"
        >
          <img src="${escapeHtml(slot.image)}" alt="${escapeHtml(slot.title)}" class="w-full h-full object-cover pixel-art group-hover:scale-105 transition-transform duration-300" />
          <div class="absolute inset-0 bg-gradient-to-t from-[#0b0d10]/95 via-[#0b0d10]/20 to-transparent"></div>
          <div class="absolute top-2 left-2 px-1.5 py-0.5 bg-[#0b0d10]/85 border border-[#c88b3a]/35 font-display text-[9px] uppercase tracking-[0.14em] text-[#ffcf7a]">
            ${escapeHtml(slot.kind)}
          </div>
          <div class="absolute bottom-2 inset-x-2">
            <div class="font-display text-[11px] leading-tight text-[#f3ead8] truncate drop-shadow">${escapeHtml(slot.title)}</div>
          </div>
        </button>`
        )
        .join('')}
    </div>`;
}

export function renderProfileSheetMarkup(rawChar) {
  if (!rawChar) return '';
  const char = normalizeCharacter(rawChar);

  const charAvatar = char.avatarUrl
    ? `<img src="${escapeHtml(char.avatarUrl)}" alt="${escapeHtml(char.name)}" class="w-36 h-36 rounded-full object-cover mx-auto border-2 border-[#c88b3a]/60 shadow-[0_0_25px_rgba(0,0,0,0.8)]">`
    : `<div class="w-36 h-36 rounded-full mx-auto border-2 border-[#c88b3a]/60 bg-gradient-to-b from-[#231d17] to-[#0f1115] flex items-center justify-center font-display text-5xl text-[#e2d9c8] shadow-[0_0_25px_rgba(0,0,0,0.8)]">${escapeHtml((char.name || '?').charAt(0).toUpperCase())}</div>`;

  const maxHp = computeMaxHp(char.classId, char.stats);
  const tags = buildCharacterTags(char);
  const inv = char.inventory || [];
  const traits = char.traits || [];
  const abilities = char.abilities || [];

  const metaRows = [
    { key: t('raceLabel'), val: getRaceName(char.race) },
    { key: t('classLabel'), val: getClassName(char.classId) },
    { key: t('levelLabel'), val: String(char.level || 1) },
    { key: t('healthLabel'), val: `${maxHp} HP` },
    { key: t('itemsLabel'), val: String(inv.length) },
  ];

  return `
    <div class="rpg-sheet grid lg:grid-cols-12 overflow-hidden">
      <!-- Левая колонка персонажа -->
      <aside class="rpg-sidebar lg:col-span-3 p-6 sm:p-7 flex flex-col justify-between">
        <div>
          <div class="text-center text-[#c88b3a] mb-4 flex justify-center">
            ${crestIcon('w-5 h-5')}
          </div>
          <div class="mb-5">${charAvatar}</div>
          <div class="text-center mb-6">
            <h3 class="font-display text-2xl text-[#f3ead8] uppercase tracking-widest break-words">${escapeHtml(char.name)}</h3>
            <p class="font-display text-xs uppercase tracking-[0.2em] text-[#8fa197] mt-1">${escapeHtml(getClassName(char.classId))}</p>
          </div>

          <div class="space-y-2.5 text-xs border-t border-[#c88b3a]/15 pt-5">
            ${metaRows
              .map(
                (row) => `
              <div class="flex items-center justify-between gap-2">
                <span class="uppercase tracking-[0.12em] text-[#8c8478]">${row.key}</span>
                <span class="text-[#dcd4c3] font-medium text-right">${escapeHtml(row.val)}</span>
              </div>`
              )
              .join('')}
          </div>
        </div>

        <div class="space-y-2 pt-6 mt-6 border-t border-[#c88b3a]/15">
          <button data-char-edit="${escapeHtml(char.id)}" class="btn-iron w-full !py-2 !text-xs">${t('editHero')}</button>
          <button data-char-delete="${escapeHtml(char.id)}" class="w-full py-2 text-xs font-display uppercase tracking-[0.14em] text-[#c96a6a] border border-[#7a2828]/50 hover:bg-[#7a2828]/25 transition-colors">${t('deleteHero')}</button>
        </div>
      </aside>

      <!-- Правая панель характеристик и снаряжения -->
      <div class="lg:col-span-9 p-6 sm:p-8 space-y-7 relative">
        <div class="grid md:grid-cols-12 gap-8">
          <div class="md:col-span-6">
            <div class="flex items-center justify-between border-b border-[#c88b3a]/20 pb-2 mb-4">
              <h4 class="font-display text-xl text-[#9cb3a6] uppercase tracking-[0.16em]">${t('heroDetails')}</h4>
              <span class="text-[#c88b3a] text-sm">✦</span>
            </div>
            ${
              char.description
                ? `<p class="font-lore text-lg text-[#cfc7b8] leading-relaxed whitespace-pre-line">${escapeHtml(char.description)}</p>`
                : `<p class="font-lore italic text-base text-[#7f786d]">${t('heroEmptyDesc')}</p>`
            }
          </div>

          <div class="md:col-span-6">
            <div class="flex items-center justify-between border-b border-[#c88b3a]/20 pb-2 mb-4">
              <h4 class="font-display text-xl text-[#9cb3a6] uppercase tracking-[0.16em]">${t('heroStats')}</h4>
              <span class="text-[#c88b3a] text-xs font-display">HP ${maxHp}</span>
            </div>
            <div class="space-y-2">
              ${STAT_META.map((st) => {
                const val = Number(char.stats?.[st.key] ?? 10);
                const pct = Math.min(100, Math.round((val / 20) * 100));
                return `
                  <div class="grid grid-cols-12 items-center gap-2">
                    <span class="col-span-5 text-[11px] uppercase tracking-[0.08em] text-[#b4ab9c] truncate">${escapeHtml(getStatLabel(st))}</span>
                    <div class="col-span-5 rpg-stat-track">
                      <div class="rpg-stat-fill" style="width:${pct}%"></div>
                    </div>
                    <span class="col-span-2 text-right text-xs font-mono text-[#e2d9c8]">${val}</span>
                  </div>`;
              }).join('')}
            </div>
          </div>
        </div>

        <div class="flex flex-wrap gap-2">
          ${tags.map((kw) => `<span class="rpg-tag">${escapeHtml(kw)}</span>`).join('')}
        </div>

        <!-- 4 тематические карты персонажа: Раса, Класс, Черта, Способность -->
        ${renderCharacterSlotsMarkup(char)}

        <div class="grid sm:grid-cols-3 gap-6 pt-3 border-t border-[#c88b3a]/15">
          <div>
            <div class="flex items-center justify-between mb-2">
              <h4 class="font-display text-base text-[#9cb3a6] uppercase tracking-[0.14em]">${t('inventory')}</h4>
              <span class="text-[10px] uppercase tracking-wider text-[#8b8579]">${t('masterLabel')}</span>
            </div>
            <ul class="space-y-1.5 text-sm text-[#c8c0b1]">
              ${
                inv.length > 0
                  ? inv
                      .map(
                        (item) => `
                    <li class="flex items-center gap-2 truncate">
                      <span class="${item.equipped ? 'text-[#c88b3a]' : 'text-[#7c8c84]'}">${item.equipped ? '◆' : '◇'}</span>
                      <span class="truncate">${escapeHtml(item.name)}</span>
                    </li>`
                      )
                      .join('')
                  : `<li class="text-xs italic text-[#7f786d]">${t('backpackEmpty')}</li>`
              }
            </ul>
          </div>

          <div>
            <div class="flex items-center justify-between mb-2">
              <h4 class="font-display text-base text-[#9cb3a6] uppercase tracking-[0.14em]">${t('traits')}</h4>
              <span class="text-[10px] uppercase tracking-wider text-[#8b8579]">${t('fixedShort')}</span>
            </div>
            <ul class="space-y-1.5 text-sm text-[#c8c0b1]">
              ${
                traits.length > 0
                  ? traits
                      .map(
                        (tr, i) => `
                    <li><span class="${i === 0 ? 'text-[#c88b3a]' : 'text-[#9cb3a6]'} mr-2">${i === 0 ? '◆' : '◇'}</span>${escapeHtml(tr)}</li>`
                      )
                      .join('')
                  : `<li class="text-xs italic text-[#7f786d]">—</li>`
              }
            </ul>
          </div>

          <div>
            <div class="flex items-center justify-between mb-2">
              <h4 class="font-display text-base text-[#9cb3a6] uppercase tracking-[0.14em]">${t('abilities')}</h4>
              <span class="text-[10px] uppercase tracking-wider text-[#8b8579]">${t('masterLabel')}</span>
            </div>
            <ul class="space-y-1.5 text-sm text-[#c8c0b1]">
              ${
                abilities.length > 0
                  ? abilities
                      .map(
                        (ab, i) => `
                    <li><span class="${i === 0 ? 'text-[#c88b3a]' : 'text-[#9cb3a6]'} mr-2">${i === 0 ? '◆' : '◇'}</span>${escapeHtml(typeof ab === 'string' ? ab : ab.name)}</li>`
                      )
                      .join('')
                  : `<li class="text-xs italic text-[#7f786d]">—</li>`
              }
            </ul>
          </div>
        </div>
      </div>
    </div>`;
}

export function renderDraftAvatarMarkup(draft) {
  return draft.avatarUrl
    ? `<img src="${escapeHtml(draft.avatarUrl)}" alt="Портрет" class="w-40 h-40 rounded-full object-cover mx-auto border-2 border-[#c88b3a]/60 shadow-[0_0_25px_rgba(0,0,0,0.85)]">`
    : `<div class="w-40 h-40 rounded-full mx-auto border-2 border-[#c88b3a]/40 bg-gradient-to-b from-[#231d17] to-[#0f1115] flex flex-col items-center justify-center text-[#9c9484]">
         <span class="font-display text-4xl text-[#e2d9c8]">${escapeHtml((draft.name || '?').charAt(0).toUpperCase())}</span>
         <span class="text-[10px] uppercase tracking-widest mt-1">Портрет</span>
       </div>`;
}

export function renderDraftTagsMarkup(draft) {
  const maxHp = computeMaxHp(draft.classId, draft.stats);
  const liveTags = buildCharacterTags(draft);
  return `
    <div class="flex items-center justify-between">
      <span class="font-display text-xs uppercase tracking-[0.18em] text-[#c88b3a]">${t('heroTags')}</span>
      <span class="text-xs font-mono text-[#9cb3a6]">HP: ${maxHp}</span>
    </div>
    <p class="text-xs text-[#8b8579]">${t('heroTagsDesc')}</p>
    <div class="flex flex-wrap gap-2">
      ${liveTags.map((tag) => `<span class="rpg-tag">${escapeHtml(tag)}</span>`).join('')}
    </div>`;
}

export function renderDraftStatsMarkup(draft) {
  const base = getBaseStatsForClass(draft.classId);
  const remainingPoints = getRemainingBonusPoints(draft.stats, draft.classId);
  return `
    <div class="flex flex-wrap items-center justify-between gap-3 border-b border-[#c88b3a]/20 pb-3">
      <div>
        <h3 class="font-display text-base uppercase tracking-[0.18em] text-[#9cb3a6]">${t('classStatsTitle')}</h3>
        <p class="text-[11px] text-[#8b8579] mt-0.5">${t('classStatsSub')}</p>
      </div>
      <div class="flex items-center gap-2 flex-wrap">
        <div class="text-xs font-mono ${remainingPoints === 0 ? 'text-[#9cb3a6]' : 'text-[#ffcf7a]'} mr-1">
          ${t('freePointsLabel')}: <span class="font-bold text-sm">${remainingPoints}</span> / ${BONUS_STAT_POINTS}
        </div>
        <button type="button" id="autoAllocateStatsBtn" class="btn-ember !py-1.5 !px-3 !text-[11px]">${t('autoAllocate')}</button>
        <button type="button" id="resetStatsBtn" class="btn-iron !py-1.5 !px-3 !text-[11px]">${t('resetPoints')}</button>
      </div>
    </div>

    <div class="grid sm:grid-cols-2 gap-3.5">
      ${STAT_META.map((st) => {
        const minVal = base[st.key] ?? 8;
        const val = Math.max(minVal, Number(draft.stats?.[st.key] ?? minVal));
        const bonusAdded = val - minVal;
        const pct = Math.min(100, Math.round((val / 20) * 100));
        return `
          <div class="p-3 bg-[#0e1014]/90 border ${bonusAdded > 0 ? 'border-[#c88b3a]/45' : 'border-[#c88b3a]/15'} space-y-2">
            <div class="flex items-center justify-between gap-2">
              <div class="min-w-0">
                <span class="text-xs uppercase tracking-[0.1em] text-[#cfc7b8]">${escapeHtml(getStatLabel(st))}</span>
                ${bonusAdded > 0 ? `<span class="text-[10px] font-mono text-[#ffcf7a] ml-1.5">+${bonusAdded}</span>` : `<span class="text-[10px] font-mono text-[#6d675e] ml-1.5">${t('baseLabel')} ${minVal}</span>`}
              </div>
              <div class="flex items-center gap-2 shrink-0">
                <button type="button" data-stat-dec="${st.key}" class="stat-step-btn" ${val <= minVal ? 'disabled' : ''}>&minus;</button>
                <span class="w-6 text-center font-mono text-sm text-[#f3ead8]">${val}</span>
                <button type="button" data-stat-inc="${st.key}" class="stat-step-btn" ${val >= 20 || remainingPoints <= 0 ? 'disabled' : ''}>+</button>
              </div>
            </div>
            <div class="rpg-stat-track">
              <div class="h-full bg-gradient-to-r from-[#6e7f77] to-[#c88b3a] transition-all duration-200" style="width:${pct}%"></div>
            </div>
          </div>`;
      }).join('')}
    </div>`;
}

export function renderDraftListsMarkup(draft) {
  const norm = normalizeCharacter(draft);
  return `
    <div class="md:col-span-3 flex flex-wrap items-center justify-between gap-2 border-b border-[#c88b3a]/20 pb-2 -mb-1">
      <span class="font-display text-xs uppercase tracking-[0.18em] text-[#c88b3a]">${t('startingKitTitle')}</span>
      <span class="text-[11px] text-[#8b8579]">${t('startingKitNote')}</span>
    </div>

    <div>
      <h4 class="font-display text-sm uppercase tracking-[0.14em] text-[#9cb3a6] mb-3">${t('inventory')}</h4>
      <ul class="space-y-1.5 text-sm text-[#c8c0b1]">
        ${(norm.inventory || [])
          .map(
            (item) => `
          <li class="flex items-center gap-2 truncate">
            <span class="${item.equipped ? 'text-[#c88b3a]' : 'text-[#7c8c84]'}">${item.equipped ? '◆' : '◇'}</span>
            <span class="truncate">${escapeHtml(item.name)}</span>
          </li>`
          )
          .join('')}
      </ul>
    </div>

    <div>
      <h4 class="font-display text-sm uppercase tracking-[0.14em] text-[#9cb3a6] mb-3">${t('traits')}</h4>
      <ul class="space-y-1.5 text-sm text-[#c8c0b1]">
        ${(norm.traits || [])
          .map(
            (tr, i) => `
          <li class="flex items-center gap-2">
            <span class="${i === 0 ? 'text-[#c88b3a]' : 'text-[#9cb3a6]'}">${i === 0 ? '◆' : '◇'}</span>
            <span>${escapeHtml(tr)}</span>
          </li>`
          )
          .join('')}
      </ul>
    </div>

    <div>
      <h4 class="font-display text-sm uppercase tracking-[0.14em] text-[#9cb3a6] mb-3">${t('abilities')}</h4>
      <ul class="space-y-1.5 text-sm text-[#c8c0b1]">
        ${(norm.abilities || [])
          .map(
            (ab, i) => `
          <li class="flex items-center gap-2">
            <span class="${i === 0 ? 'text-[#c88b3a]' : 'text-[#9cb3a6]'}">${i === 0 ? '◆' : '◇'}</span>
            <span>${escapeHtml(typeof ab === 'string' ? ab : ab.name)}</span>
          </li>`
          )
          .join('')}
      </ul>
    </div>`;
}

export function renderPublicRoomsMarkup(roomsList, status = 'idle') {
  if (status === 'loading') {
    return `<div class="py-6 text-center text-xs font-display uppercase tracking-[0.18em] text-[#c88b3a] animate-pulse">${t('searchingRooms')}</div>`;
  }
  if (status === 'unavailable') {
    return `
      <div class="py-5 px-4 bg-[#0e1014]/85 border border-[#c88b3a]/20 text-center space-y-1.5">
        <div class="font-display text-xs uppercase tracking-[0.16em] text-[#a9a091]">${t('publicRoomsUnavailable')}</div>
        <p class="font-lore italic text-sm text-[#7f786d]">${t('publicRoomsUnavailableDesc')}</p>
      </div>`;
  }
  if (!Array.isArray(roomsList) || roomsList.length === 0) {
    return `<div class="py-6 text-center font-lore italic text-base text-[#8b8579]">${t('noPublicRooms')}</div>`;
  }

  return `
    <div class="space-y-2.5">
      ${roomsList
        .map((r) => {
          const count = Array.isArray(r.players) ? r.players.length : 1;
          const isFull = count >= 4;
          return `
            <div class="p-3.5 bg-[#0e1014]/90 border border-[#c88b3a]/20 hover:border-[#c88b3a]/55 transition-colors flex items-center justify-between gap-3">
              <div class="min-w-0">
                <div class="font-display text-sm text-[#f3ead8] truncate">${escapeHtml(r.name || `Room ${r.room_code}`)}</div>
                <div class="flex items-center gap-2 text-[11px] text-[#9c9484] mt-0.5">
                  <span class="font-mono text-[#ffcf7a] tracking-widest">${escapeHtml(r.room_code)}</span>
                  <span>&bull;</span>
                  <span>${t('membersCount')}: ${count}/4</span>
                </div>
              </div>
              <button
                type="button"
                data-join-public-room="${escapeHtml(r.room_code)}"
                class="btn-ember !py-1.5 !px-3.5 !text-[11px] shrink-0 ${isFull ? 'opacity-45 cursor-not-allowed' : ''}"
                ${isFull ? 'disabled' : ''}
              >
                ${isFull ? t('roomFull') : t('join')}
              </button>
            </div>`;
        })
        .join('')}
    </div>`;
}

export function renderLobbyPlayersMarkup() {
  const room = state.currentRoom;
  const playersList = room?.players || [];
  const activeHero =
    (state.characters || []).find((c) => c.id === state.selectedCharacterId) ||
    (state.characters || [])[0] ||
    null;
  const ready = Boolean(state.isLobbyReady);

  return playersList
    .map((pCode, idx) => {
      const isMe = pCode === state.user?.user_code;
      const isHost = pCode === room?.host_user_code;
      const displayName = isMe
        ? activeHero?.name || state.user?.username || t('you')
        : `${t('companionWord')} #${idx + 1}`;
      const subLabel =
        isMe && activeHero
          ? `${getClassName(activeHero.classId)} • ${getRaceName(activeHero.race)}`
          : isMe
          ? state.user?.username || ''
          : t('joinedCampfire');
      const avatar =
        isMe && activeHero?.avatarUrl
          ? `<img src="${escapeHtml(activeHero.avatarUrl)}" alt="" class="w-11 h-11 rounded-full object-cover border border-[#c88b3a]/60 shrink-0" />`
          : `<div class="w-11 h-11 rounded-full border border-[#c88b3a]/50 bg-[#151820] flex items-center justify-center font-display text-base text-[#f3ead8] shrink-0">${escapeHtml(displayName.charAt(0).toUpperCase())}</div>`;

      return `
        <div class="p-3.5 bg-[#0e1014]/90 border ${isMe && ready ? 'border-[#c88b3a]' : 'border-[#c88b3a]/20'} flex items-center justify-between gap-3 transition-colors">
          <div class="flex items-center gap-3 min-w-0">
            ${avatar}
            <div class="min-w-0">
              <div class="font-display text-sm text-[#f3ead8] truncate flex items-center gap-2">
                <span>${escapeHtml(displayName)}</span>
                ${isHost ? `<span class="text-[10px] px-1.5 py-0.5 bg-[#c88b3a]/20 border border-[#c88b3a]/40 text-[#ffcf7a]">${t('host')}</span>` : ''}
              </div>
              <div class="text-xs text-[#9cb3a6] truncate">${escapeHtml(subLabel)}</div>
            </div>
          </div>
          <span class="w-2.5 h-2.5 rounded-full shrink-0 ${isMe ? (ready ? 'bg-[#7dd387] shadow-[0_0_8px_#7dd387]' : 'bg-[#6b655c]') : 'bg-[#7dd387]'}"></span>
        </div>`;
    })
    .join('');
}

export const pages = {
  login() {
    return `
      <div class="min-h-screen relative flex items-center justify-center p-6 overflow-hidden bg-[#0b0d10]">
        <img src="/assets/art/menu_campfire.jpg" alt="" class="absolute inset-0 w-full h-full object-cover pixel-art opacity-75 vivid-art" />
        <div class="absolute inset-0 bg-gradient-to-b from-[#0b0d10]/55 via-[#0b0d10]/30 to-[#0b0d10]/75"></div>
        ${bonfireEffects('login')}

        <div class="relative z-10 w-full max-w-md page-enter">
          <button id="back" class="ds-nav-link mb-6 inline-flex items-center gap-2">&larr; ${t('back')}</button>

          <div class="grimoire-card p-8 sm:p-10 backdrop-blur-md !bg-[#0d1015]/82">
            <div class="text-center mb-8">
              <div class="w-12 h-12 mx-auto mb-4 flex items-center justify-center border border-[#c88b3a]/50 bg-[#0b0d10]/80 text-[#c88b3a]">
                ${crestIcon('w-6 h-6')}
              </div>
              <h2 class="font-display text-2xl sm:text-3xl text-[#efe7d6] uppercase tracking-widest">${t('login')}</h2>
              <p class="font-lore italic text-lg text-[#b4ab9c] mt-1">${t('welcomeBack')}</p>
              <div class="ornament-divider mt-4"><span class="ornament-diamond"></span></div>
            </div>

            <form id="loginForm" class="space-y-5">
              <div>
                <label class="block text-xs uppercase tracking-[0.14em] text-[#cfc6b6] mb-2">${t('email')}</label>
                <input type="email" name="email" placeholder="wanderer@lordran.org" class="ds-input" required />
              </div>
              <div>
                <label class="block text-xs uppercase tracking-[0.14em] text-[#cfc6b6] mb-2">${t('password')}</label>
                <input type="password" name="password" placeholder="••••••••" class="ds-input" required />
              </div>
              <div class="flex items-center justify-between text-xs text-[#a8a093]">
                <label class="flex items-center gap-2 cursor-pointer">
                  <input type="checkbox" class="accent-[#c88b3a]">
                  <span>${t('rememberMe')}</span>
                </label>
                <span class="opacity-65">${t('forgotPassword')}</span>
              </div>
              <button type="submit" class="btn-ember w-full mt-2">${t('login')}</button>

              <div class="text-center text-sm text-[#a8a093] pt-4 border-t border-[#c88b3a]/15">
                ${t('needAccount')}
                <button type="button" id="goRegister" class="text-[#c88b3a] hover:text-[#e3a857] ml-1 underline underline-offset-4">${t('register')}</button>
              </div>
            </form>
          </div>
        </div>
      </div>`;
  },

  register() {
    return `
      <div class="min-h-screen relative flex items-center justify-center p-6 overflow-hidden bg-[#0b0d10]">
        <img src="/assets/art/menu_adventure.jpg" alt="" class="absolute inset-0 w-full h-full object-cover pixel-art opacity-70 vivid-art" />
        <div class="absolute inset-0 bg-gradient-to-b from-[#0b0d10]/55 via-[#0b0d10]/30 to-[#0b0d10]/75"></div>
        ${bonfireEffects('register')}

        <div class="relative z-10 w-full max-w-md page-enter">
          <button id="back" class="ds-nav-link mb-6 inline-flex items-center gap-2">&larr; ${t('back')}</button>

          <div class="grimoire-card p-8 sm:p-10 backdrop-blur-md !bg-[#0d1015]/82">
            <div class="text-center mb-7">
              <div class="w-12 h-12 mx-auto mb-4 flex items-center justify-center border border-[#c88b3a]/50 bg-[#0b0d10]/80 text-[#c88b3a]">
                ${crestIcon('w-6 h-6')}
              </div>
              <h2 class="font-display text-2xl sm:text-3xl text-[#efe7d6] uppercase tracking-widest">${t('register')}</h2>
              <p class="font-lore italic text-lg text-[#b4ab9c] mt-1">${t('createYourAccount')}</p>
              <div class="ornament-divider mt-4"><span class="ornament-diamond"></span></div>
            </div>

            <form id="registerForm" class="space-y-4" novalidate>
              <div>
                <label class="block text-xs uppercase tracking-[0.14em] text-[#cfc6b6] mb-1.5">Никнейм</label>
                <input id="regUsername" type="text" name="username" placeholder="Siegward_77" minlength="3" maxlength="24" class="ds-input" required />
                <div id="regUsernameHint" class="field-hint field-hint--muted">От 3 до 24 символов: буквы, цифры, «_» или «-»</div>
              </div>

              <div>
                <label class="block text-xs uppercase tracking-[0.14em] text-[#cfc6b6] mb-1.5">${t('email')}</label>
                <input id="regEmail" type="email" name="email" placeholder="wanderer@example.com" class="ds-input" required />
                <div id="regEmailHint" class="field-hint field-hint--muted">Укажи действующий адрес электронной почты</div>
              </div>

              <div>
                <label class="block text-xs uppercase tracking-[0.14em] text-[#cfc6b6] mb-1.5">${t('password')}</label>
                <input id="regPassword" type="password" name="password" placeholder="Минимум 6 символов" class="ds-input" required minlength="6" />
                <div class="mt-2 h-1 bg-white/10 overflow-hidden">
                  <div id="regPassBar" class="h-full w-0 transition-all duration-300"></div>
                </div>
                <div id="regPassHint" class="field-hint field-hint--muted">Минимум 6 символов (лучше с цифрами и заглавными)</div>
              </div>

              <div>
                <label class="block text-xs uppercase tracking-[0.14em] text-[#cfc6b6] mb-1.5">${t('confirmPassword')}</label>
                <input id="regConfirm" type="password" name="confirmPassword" placeholder="Повторите пароль" class="ds-input" required minlength="6" />
                <div id="regConfirmHint" class="field-hint field-hint--muted"></div>
              </div>

              <button type="submit" class="btn-ember w-full mt-2">${t('createAccount')}</button>

              <div class="text-center text-sm text-[#a8a093] pt-4 border-t border-[#c88b3a]/15">
                ${t('alreadyHaveAccount')}
                <button type="button" id="goLogin" class="text-[#c88b3a] hover:text-[#e3a857] ml-1 underline underline-offset-4">${t('login')}</button>
              </div>
            </form>
          </div>
        </div>
      </div>`;
  },

  landing() {
    const activeScene = HERO_SCENES.find((s) => s.id === state.heroScene) || HERO_SCENES[0];
    const soundBtn = `<button id="navBonfireSound" class="ds-nav-link !text-base" title="${state.ambienceEnabled ? t('bonfireOn') : t('bonfireOff')}">${state.ambienceEnabled ? '🔊' : '🔇'}</button>`;
    const authNav = !state.user
      ? `${soundBtn}
         <button id="toSettings" class="ds-nav-link">${t('settings')}</button>
         <button id="toLogin" class="ds-nav-link">${t('login')}</button>
         <button id="toRegister" class="btn-ember !py-2 !px-4 !text-xs">${t('register')}</button>`
      : `${soundBtn}
         <button id="toProfile" class="ds-nav-link">${t('profile')}</button>
         <button id="toSettings" class="ds-nav-link">${t('settings')}</button>
         <button id="doLogout" class="ds-nav-link !text-[#c96a6a] hover:!text-[#e88585]">${t('logout')}</button>`;

    const chapters = [
      {
        num: 'I',
        tag: t('ch1Tag'),
        title: t('newGame'),
        desc: t('ch1Desc'),
        img: '/assets/art/menu_adventure.jpg',
        action: 'new-game',
        btn: t('createRoom'),
      },
      {
        num: 'II',
        tag: t('ch2Tag'),
        title: t('joinRoom'),
        desc: t('ch2Desc'),
        img: '/assets/art/menu_campfire.jpg',
        action: 'join-room',
        btn: t('joinByCode'),
      },
      {
        num: 'III',
        tag: t('ch3Tag'),
        title: t('continue'),
        desc: t('ch3Desc'),
        img: '/assets/art/menu_chronicles.jpg',
        action: 'continue',
        btn: t('continue'),
      },
      {
        num: 'IV',
        tag: t('ch4Tag'),
        title: t('profile'),
        desc: t('ch4Desc'),
        img: '/assets/art/menu_profile.jpg',
        action: 'profile',
        btn: t('profile'),
      },
    ];

    return `
      <div class="min-h-screen bg-[#0b0d10] text-[#e2d9c8]">
        <!-- Верхняя панель -->
        <header class="ds-navbar fixed top-0 inset-x-0 z-40">
          <div class="max-w-6xl mx-auto px-6 h-16 flex items-center justify-between">
            <div class="hidden sm:flex items-center gap-6">
              <a href="#chronicles" class="ds-nav-link">${t('navPath')}</a>
              <button id="toTutorial" class="ds-nav-link">${t('howToPlay')}</button>
            </div>

            <div class="flex items-center gap-2.5 text-[#efe7d6]">
              <span class="text-[#c88b3a]">${crestIcon('w-5 h-5')}</span>
              <span class="font-display text-base sm:text-lg tracking-[0.2em] uppercase">Neuro D&amp;D</span>
            </div>

            <nav class="flex items-center gap-4 sm:gap-5">${authNav}</nav>
          </div>
        </header>

        <!-- Главный баннер -->
        <section class="relative min-h-[88vh] flex items-center justify-center pt-16 overflow-hidden dark-vignette">
          <img
            src="${activeScene.img}"
            alt="${t(activeScene.nameKey)}"
            class="absolute inset-0 w-full h-full object-cover object-center pixel-art opacity-95 vivid-art"
          />
          <div class="absolute inset-0 bg-gradient-to-b from-[#0b0d10]/55 via-[#0b0d10]/15 to-[#0b0d10]/88"></div>
          ${bonfireEffects('hero')}

          <div class="relative z-10 max-w-4xl mx-auto px-6 text-center py-20">
            <p class="anim-hero-epigraph font-lore italic text-xl sm:text-2xl text-[#efe5d4] drop-shadow-[0_2px_10px_rgba(0,0,0,0.9)] tracking-wide mb-3">
              ${t('heroEpigraph')}
            </p>
            <h1 class="anim-hero-title font-display text-5xl sm:text-7xl md:text-8xl font-semibold text-[#faf3e4] tracking-[0.12em] uppercase drop-shadow-[0_6px_28px_rgba(0,0,0,0.95)]">
              Neuro D&amp;D
            </h1>
            <div class="ornament-divider my-6 anim-hero-sub">
              <span class="ornament-diamond"></span>
            </div>
            <p class="anim-hero-sub font-lore text-lg sm:text-2xl text-[#e5dccb] drop-shadow-[0_2px_12px_rgba(0,0,0,0.95)] max-w-2xl mx-auto leading-relaxed mb-10">
              ${t('heroSubtitle')}
            </p>

            <div class="anim-hero-actions flex flex-col sm:flex-row items-center justify-center gap-4">
              <button id="btnCreateRoom" class="btn-ember w-full sm:w-auto">${t('newGame')}</button>
              <button id="btnJoinRoom" class="btn-iron w-full sm:w-auto">${t('joinRoom')}</button>
              <button id="btnContinue" class="btn-iron w-full sm:w-auto">${t('continue')}</button>
            </div>
          </div>

          <div class="absolute bottom-0 inset-x-0 z-20">
            ${tornEdge('#1f1b17', 'top')}
          </div>
        </section>

        <!-- Секция тёмного состаренного папируса -->
        <section class="papyrus-section py-16 sm:py-22 px-6 relative">
          <div class="max-w-5xl mx-auto text-center reveal">
            <p class="font-display text-xs uppercase tracking-[0.28em] text-[#c88b3a] mb-3">${t('papyrusTag')}</p>
            <h2 class="font-lore italic text-3xl sm:text-5xl font-semibold text-[#ede3d2] mb-6">
              ${t('papyrusTitle')}
            </h2>
            <p class="font-lore text-lg sm:text-xl text-[#b6aa97] max-w-2xl mx-auto leading-relaxed mb-12">
              ${t('papyrusDesc')}
            </p>

            <div class="grid sm:grid-cols-3 gap-6 text-left max-w-4xl mx-auto">
              <div class="p-6 border border-[#c88b3a]/20 bg-[#141210]/70 hover:border-[#c88b3a]/50 transition-colors">
                <div class="font-display text-xs uppercase tracking-[0.2em] text-[#c88b3a] mb-1.5">${t('pillar1Tag')}</div>
                <div class="font-lore text-2xl font-semibold text-[#efe6d6] mb-1.5">${t('pillar1Title')}</div>
                <p class="text-sm text-[#9c9284] leading-relaxed">${t('pillar1Desc')}</p>
              </div>
              <div class="p-6 border border-[#c88b3a]/20 bg-[#141210]/70 hover:border-[#c88b3a]/50 transition-colors">
                <div class="font-display text-xs uppercase tracking-[0.2em] text-[#c88b3a] mb-1.5">${t('pillar2Tag')}</div>
                <div class="font-lore text-2xl font-semibold text-[#efe6d6] mb-1.5">${t('pillar2Title')}</div>
                <p class="text-sm text-[#9c9284] leading-relaxed">${t('pillar2Desc')}</p>
              </div>
              <div class="p-6 border border-[#c88b3a]/20 bg-[#141210]/70 hover:border-[#c88b3a]/50 transition-colors">
                <div class="font-display text-xs uppercase tracking-[0.2em] text-[#c88b3a] mb-1.5">${t('pillar3Tag')}</div>
                <div class="font-lore text-2xl font-semibold text-[#efe6d6] mb-1.5">${t('pillar3Title')}</div>
                <p class="text-sm text-[#9c9284] leading-relaxed">${t('pillar3Desc')}</p>
              </div>
            </div>
          </div>
        </section>

        <!-- Рваный переход обратно в обсидиан -->
        <div class="bg-[#1f1b17]">
          ${tornEdge('#0b0d10', 'bottom')}
        </div>

        <!-- Зигзаг-меню разделов («Путь Странника») -->
        <section id="chronicles" class="py-20 sm:py-28 px-6 relative">
          <div class="max-w-5xl mx-auto">
            <div class="text-center mb-16 sm:mb-20 reveal">
              <p class="font-display text-xs uppercase tracking-[0.28em] text-[#c88b3a] mb-3">${t('sectionsLabel')}</p>
              <h2 class="font-display text-3xl sm:text-4xl text-[#f3ead8] uppercase tracking-[0.14em]">${t('wandererPath')}</h2>
              <div class="ornament-divider mt-5"><span class="ornament-diamond"></span></div>
            </div>

            <div class="space-y-16 sm:space-y-24 relative">
              <div class="hidden md:block absolute left-1/2 top-4 bottom-4 w-px -translate-x-1/2 bg-gradient-to-b from-transparent via-[#c88b3a]/30 to-transparent pointer-events-none"></div>

              ${chapters
                .map((ch, idx) => {
                  const isReversed = idx % 2 === 1;
                  return `
                    <div class="chronicle-row reveal grid md:grid-cols-2 gap-8 md:gap-14 items-center relative">
                      <div class="hidden md:flex absolute left-1/2 top-1/2 -translate-x-1/2 -translate-y-1/2 z-10">
                        <div class="chronicle-node"></div>
                      </div>

                      <div class="${isReversed ? 'md:order-2' : ''}">
                        <div class="art-frame aspect-[16/10] cursor-pointer" data-landing-nav="${ch.action}">
                          <img src="${ch.img}" alt="${ch.title}" class="w-full h-full object-cover pixel-art" />
                        </div>
                      </div>

                      <div class="${isReversed ? 'md:order-1 md:text-right' : ''}">
                        <div class="font-display text-xs uppercase tracking-[0.24em] text-[#c88b3a] mb-2">
                          ${t('chapterLabel')} ${ch.num} &bull; ${ch.tag}
                        </div>
                        <h3 class="font-display text-2xl sm:text-3xl text-[#f3ead8] uppercase tracking-wider mb-4">
                          ${ch.title}
                        </h3>
                        <p class="font-lore text-lg sm:text-xl text-[#a9a091] leading-relaxed mb-6">
                          ${ch.desc}
                        </p>
                        <button data-landing-nav="${ch.action}" class="btn-iron">
                          ${ch.btn}
                        </button>
                      </div>
                    </div>`;
                })
                .join('')}
            </div>
          </div>
        </section>

        <!-- Подвал -->
        <footer class="border-t border-[#c88b3a]/15 py-10 px-6 text-center text-xs tracking-[0.16em] uppercase text-[#6e685e]">
          <div class="flex items-center justify-center gap-2 mb-2 text-[#9c9484]">
            <span class="text-[#c88b3a]">${crestIcon('w-4 h-4')}</span>
            <span class="font-display">Neuro D&amp;D</span>
          </div>
          <p>Dark Fantasy Tabletop Chronicles</p>
        </footer>
      </div>`;
  },

  'new-game'() {
    const characters = state.characters || [];
    const activeCharId = state.selectedCharacterId || characters[0]?.id || null;

    const plotTemplates = [
      {
        title: 'Туманная застава',
        plot: 'Отряд встречает рассвет у заброшенного тракта. В густом тумане вдалеке слышен звон колокола и видны огни чужого лагеря.',
      },
      {
        title: 'Таверна у леса',
        plot: 'Проливной дождь загнал путников в старую придорожную таверну. Хозяин шепчет о пропавшем караване в соседнем лесу.',
      },
      {
        title: 'Поле забытых клятв',
        plot: 'Ветер колышет высокую траву на бескрайнем поле, посреди которого стоит древний межевой камень с высеченным предупреждением.',
      },
      {
        title: 'Осаждённая крепость',
        plot: 'Ночной костёр догорает у каменного моста. За воротами крепости погасли факелы, и стража больше не отвечает на сигналы.',
      },
    ];

    const tones = [
      { value: 'dark_fantasy', label: t('dark'), desc: t('toneDarkDesc') },
      { value: 'epic_fantasy', label: t('epic'), desc: t('toneEpicDesc') },
      { value: 'humorous', label: t('humorous'), desc: t('toneHumorDesc') },
    ];

    const diffs = [
      { value: 'easy', label: t('easy') },
      { value: 'medium', label: t('medium') },
      { value: 'hard', label: t('hard') },
    ];

    return `
      <div class="min-h-screen relative bg-[#0b0d10] text-[#e2d9c8] py-8 px-4 sm:px-6 overflow-hidden page-enter">
        <img src="/assets/art/menu_adventure.jpg" alt="" class="fixed inset-0 w-full h-full object-cover pixel-art opacity-35 vivid-art pointer-events-none" />
        <div class="fixed inset-0 bg-gradient-to-b from-[#0b0d10]/75 via-[#0b0d10]/72 to-[#0b0d10]/95 pointer-events-none"></div>

        <div class="relative z-10 max-w-5xl mx-auto">
          <div class="flex items-center justify-between mb-6">
            <button id="back" class="ds-nav-link inline-flex items-center gap-2">&larr; ${t('back')}</button>
            <div class="font-display text-xs uppercase tracking-[0.24em] text-[#c88b3a]">${t('ch1Tag')}</div>
          </div>

          <div class="text-center mb-8">
            <h2 class="font-display text-3xl sm:text-4xl text-[#f3ead8] uppercase tracking-[0.14em]">${t('newGame')}</h2>
            <div class="ornament-divider mt-4"><span class="ornament-diamond"></span></div>
          </div>

          <form id="newGameForm" class="space-y-6">
            <div class="grid lg:grid-cols-12 gap-6">
              <!-- Левая колонка: Название, завязка и шаблоны -->
              <div class="lg:col-span-7 space-y-6">
                <div class="grimoire-card p-6 space-y-5">
                  <h3 class="font-display text-base uppercase tracking-[0.18em] text-[#c88b3a] border-b border-[#c88b3a]/20 pb-2">
                    ${t('setPlot')}
                  </h3>

                  <div>
                    <label class="block text-xs uppercase tracking-[0.14em] text-[#b4ab9c] mb-1.5">${t('campaignName')}</label>
                    <input id="campaignTitle" name="title" type="text" placeholder="${t('campaignPlaceholder')}" class="ds-input" required />
                  </div>

                  <div>
                    <label class="block text-xs uppercase tracking-[0.14em] text-[#b4ab9c] mb-1.5">${t('plotAndSetting')}</label>
                    <textarea id="campaignPlot" name="plot" rows="5" placeholder="${t('plotPlaceholder')}" class="ds-input resize-y"></textarea>
                  </div>

                  <div>
                    <div class="text-[11px] uppercase tracking-[0.16em] text-[#8b8579] mb-2">${t('quickPlotIdeas')}</div>
                    <div class="flex flex-wrap gap-2">
                      ${plotTemplates
                        .map(
                          (tpl, i) =>
                            `<button type="button" data-plot-tpl="${i}" data-tpl-title="${escapeHtml(tpl.title)}" data-tpl-plot="${escapeHtml(tpl.plot)}" class="rpg-tag cursor-pointer">${escapeHtml(tpl.title)}</button>`
                        )
                        .join('')}
                    </div>
                  </div>
                </div>

                <!-- Выбор персонажа из профиля (обязательно) -->
                <div class="grimoire-card p-6 space-y-4">
                  <div class="flex items-center justify-between border-b border-[#c88b3a]/20 pb-2">
                    <div class="flex items-center gap-2">
                      <h3 class="font-display text-base uppercase tracking-[0.18em] text-[#9cb3a6]">${t('heroForJourney')}</h3>
                      <span class="text-[10px] font-display uppercase tracking-widest px-2 py-0.5 border border-[#c88b3a]/50 text-[#ffcf7a]">${t('requiredBadge')}</span>
                    </div>
                    <button type="button" id="newGameToProfile" class="text-xs text-[#c88b3a] hover:text-[#ffcf7a] underline underline-offset-4">
                      ${characters.length ? t('manageHeroes') : t('createHero')}
                    </button>
                  </div>

                  ${
                    characters.length > 0
                      ? `<div class="grid sm:grid-cols-2 gap-3">
                          ${characters
                            .map((c) => {
                              const isSel = c.id === activeCharId;
                              return `
                                <label class="hero-roster-card ${isSel ? 'hero-roster-card--active' : ''} p-3 flex items-center gap-3 cursor-pointer">
                                  <input type="radio" name="heroId" value="${escapeHtml(c.id)}" class="accent-[#c88b3a]" ${isSel ? 'checked' : ''} required />
                                  <div class="min-w-0">
                                    <div class="font-display text-sm text-[#f3ead8] truncate">${escapeHtml(c.name)}</div>
                                    <div class="text-xs text-[#9cb3a6] truncate">${escapeHtml(getClassName(c.classId))} &bull; ${escapeHtml(getRaceName(c.race))}</div>
                                  </div>
                                </label>`;
                            })
                            .join('')}
                        </div>`
                      : `<div class="p-5 bg-[#0e1014]/90 border border-[#7a2828]/60 text-center space-y-3">
                          <p class="text-sm text-[#d9c8b4]">${t('needHeroMsg')}</p>
                          <button type="button" id="newGameCreateHeroBtn" class="btn-ember !py-2 !px-5 !text-xs">+ ${t('createHero')}</button>
                        </div>`
                  }
                </div>
              </div>

              <!-- Правая колонка: Тон, сложность, приватность -->
              <div class="lg:col-span-5 space-y-6">
                <div class="grimoire-card p-6 space-y-3">
                  <h3 class="font-display text-base uppercase tracking-[0.18em] text-[#c88b3a] border-b border-[#c88b3a]/20 pb-2 mb-3">
                    ${t('tone')}
                  </h3>
                  ${tones
                    .map(
                      (item, idx) => `
                    <label class="block p-3.5 bg-[#0e1014]/90 border border-[#c88b3a]/20 hover:border-[#c88b3a]/60 cursor-pointer transition-colors">
                      <div class="flex items-center gap-2.5">
                        <input type="radio" name="tone" value="${item.value}" class="accent-[#c88b3a]" ${idx === 0 ? 'checked' : ''} />
                        <span class="font-display text-sm uppercase tracking-wider text-[#f3ead8]">${item.label}</span>
                      </div>
                      <p class="text-xs text-[#9c9484] mt-1 pl-6">${item.desc}</p>
                    </label>`
                    )
                    .join('')}
                </div>

                <div class="grimoire-card p-6 space-y-3">
                  <h3 class="font-display text-base uppercase tracking-[0.18em] text-[#c88b3a] border-b border-[#c88b3a]/20 pb-2 mb-3">
                    ${t('difficulty')}
                  </h3>
                  <div class="grid grid-cols-3 gap-2">
                    ${diffs
                      .map(
                        (d) => `
                      <label class="p-3 bg-[#0e1014]/90 border border-[#c88b3a]/20 hover:border-[#c88b3a]/60 cursor-pointer text-center transition-colors">
                        <input type="radio" name="difficulty" value="${d.value}" class="accent-[#c88b3a] mb-1.5" ${d.value === 'medium' ? 'checked' : ''} />
                        <div class="font-display text-xs uppercase tracking-wider text-[#f3ead8]">${d.label}</div>
                      </label>`
                      )
                      .join('')}
                  </div>
                </div>

                <div class="grimoire-card p-6 space-y-3">
                  <h3 class="font-display text-base uppercase tracking-[0.18em] text-[#c88b3a] border-b border-[#c88b3a]/20 pb-2 mb-3">
                    ${t('roomAccess')}
                  </h3>
                  <div class="grid grid-cols-2 gap-3">
                    <label class="p-3 bg-[#0e1014]/90 border border-[#c88b3a]/20 cursor-pointer flex items-center gap-2">
                      <input type="radio" name="roomVisibility" value="public" class="accent-[#c88b3a]" checked />
                      <span class="text-xs uppercase tracking-wider text-[#e2d9c8]">${t('publicRoom')}</span>
                    </label>
                    <label class="p-3 bg-[#0e1014]/90 border border-[#c88b3a]/20 cursor-pointer flex items-center gap-2">
                      <input type="radio" name="roomVisibility" value="private" class="accent-[#c88b3a]" />
                      <span class="text-xs uppercase tracking-wider text-[#e2d9c8]">${t('byCodeRoom')}</span>
                    </label>
                  </div>
                </div>
              </div>
            </div>

            <div class="flex justify-center pt-2">
              <button type="submit" class="btn-ember !px-10 !py-3.5 ${characters.length === 0 ? 'opacity-50 cursor-not-allowed' : ''}">${t('createRoom')}</button>
            </div>
          </form>
        </div>
      </div>`;
  },

  'join-room'() {
    const characters = state.characters || [];
    const activeCharId = state.selectedCharacterId || characters[0]?.id || null;

    return `
      <div class="min-h-screen relative bg-[#0b0d10] text-[#e2d9c8] py-8 px-4 sm:px-6 overflow-hidden page-enter">
        <img src="/assets/art/menu_campfire.jpg" alt="" class="fixed inset-0 w-full h-full object-cover pixel-art opacity-40 vivid-art pointer-events-none" />
        <div class="fixed inset-0 bg-gradient-to-b from-[#0b0d10]/70 via-[#0b0d10]/65 to-[#0b0d10]/95 pointer-events-none"></div>

        <div class="relative z-10 max-w-xl mx-auto">
          <div class="flex items-center justify-between mb-6">
            <button id="back" class="ds-nav-link inline-flex items-center gap-2">&larr; ${t('back')}</button>
            <span class="font-display text-xs uppercase tracking-[0.24em] text-[#c88b3a]">${t('ch2Tag')}</span>
          </div>

          <div class="grimoire-card p-8 sm:p-10 space-y-6">
            <div class="text-center">
              <div class="w-12 h-12 mx-auto mb-4 flex items-center justify-center border border-[#c88b3a]/50 bg-[#0b0d10]/80 text-[#c88b3a]">
                ${crestIcon('w-6 h-6')}
              </div>
              <h2 class="font-display text-2xl sm:text-3xl text-[#f3ead8] uppercase tracking-widest">${t('joinRoom')}</h2>
              <p class="font-lore italic text-lg text-[#a9a091] mt-1">${t('enterRoomCode')}</p>
              <div class="ornament-divider mt-4"><span class="ornament-diamond"></span></div>
            </div>

            <div class="space-y-4">
              <input
                id="roomCode"
                type="text"
                placeholder="ABCD"
                maxlength="4"
                class="ds-input !py-4 text-3xl font-mono text-center tracking-[0.42em] uppercase"
              />

              ${
                characters.length > 0
                  ? `<div>
                      <label class="block text-[11px] uppercase tracking-[0.14em] text-[#9c9484] mb-1.5">${t('heroForJoin')}</label>
                      <select id="joinHeroSelect" class="ds-select !py-2.5 !text-sm">
                        ${characters
                          .map(
                            (c) =>
                              `<option value="${escapeHtml(c.id)}" ${c.id === activeCharId ? 'selected' : ''}>${escapeHtml(c.name)} (${escapeHtml(getClassName(c.classId))})</option>`
                          )
                          .join('')}
                      </select>
                    </div>`
                  : ''
              }

              <button type="button" id="joinByCode" class="btn-ember w-full !py-3.5">${t('join')}</button>
            </div>
          </div>

          <!-- Публичные комнаты -->
          <div class="grimoire-card p-6 sm:p-7 mt-6 space-y-4">
            <div class="flex items-center justify-between border-b border-[#c88b3a]/20 pb-2.5">
              <div>
                <h3 class="font-display text-sm uppercase tracking-[0.2em] text-[#c88b3a]">${t('publicRooms')}</h3>
                <p class="text-[11px] text-[#8b8579] mt-0.5">${t('publicRoomsSub')}</p>
              </div>
              <button type="button" id="refreshPublicRoomsBtn" class="btn-iron !py-1.5 !px-3 !text-[11px] shrink-0">${t('refreshBtn')}</button>
            </div>
            <div id="publicRoomsHost">
              ${renderPublicRoomsMarkup(state.rooms, 'loading')}
            </div>
          </div>
        </div>
      </div>`;
  },

  'saved-campaigns'() {
    const hasCampaigns = state.campaigns && state.campaigns.length > 0;
    return `
      <div class="min-h-screen relative bg-[#0b0d10] text-[#e2d9c8] py-8 px-4 sm:px-6 overflow-hidden page-enter">
        <img src="/assets/art/menu_chronicles.jpg" alt="" class="fixed inset-0 w-full h-full object-cover pixel-art opacity-35 vivid-art pointer-events-none" />
        <div class="fixed inset-0 bg-gradient-to-b from-[#0b0d10]/75 via-[#0b0d10]/72 to-[#0b0d10]/95 pointer-events-none"></div>

        <div class="relative z-10 max-w-6xl mx-auto">
          <div class="flex items-center justify-between mb-6">
            <button id="back" class="ds-nav-link inline-flex items-center gap-2">&larr; ${t('back')}</button>
            <button id="toNewGameTop" class="btn-ember !py-2 !px-4 !text-xs">+ ${t('newGame')}</button>
          </div>

          <div class="text-center mb-10">
            <p class="font-display text-xs uppercase tracking-[0.28em] text-[#c88b3a] mb-2">${t('ch3Tag')}</p>
            <h2 class="font-display text-3xl sm:text-4xl text-[#f3ead8] uppercase tracking-[0.14em]">${t('continue')}</h2>
            <div class="ornament-divider mt-4"><span class="ornament-diamond"></span></div>
          </div>

          ${
            hasCampaigns
              ? `
            <div class="grid md:grid-cols-2 lg:grid-cols-3 gap-6">
              ${state.campaigns
                .map((c) => {
                  const cp = getCampaignCheckpointMeta(c.id);
                  const cpTime = cp?.savedAt
                    ? new Date(cp.savedAt).toLocaleString([], { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' })
                    : null;
                  const turns = cp?.sceneHistory?.length || 0;
                  return `
                <div class="grimoire-card p-6 flex flex-col justify-between gap-5">
                  <div>
                    <div class="flex items-center justify-between gap-2 mb-1.5">
                      <span class="font-display text-[10px] uppercase tracking-[0.2em] text-[#c88b3a]">${t('chronicleWord')}</span>
                      ${cpTime ? `<span class="text-[10px] text-[#9cb3a6]">${t('checkpointWord')} • ${escapeHtml(cpTime)}</span>` : ''}
                    </div>
                    <h3 class="font-display text-xl text-[#f3ead8] tracking-wider truncate">${escapeHtml(c.name)}</h3>
                    <div class="flex flex-wrap gap-2 mt-3">
                      <span class="rpg-tag">${escapeHtml(t(c.tone))}</span>
                      <span class="rpg-tag">${escapeHtml(t(c.difficulty))}</span>
                      ${turns > 0 ? `<span class="rpg-tag">${t('entriesWord')}: ${turns}</span>` : ''}
                    </div>
                  </div>
                  <div class="flex items-center gap-2 pt-3 border-t border-[#c88b3a]/15">
                    <button type="button" data-action="select-campaign" data-id="${escapeHtml(c.id)}" class="btn-ember flex-1 !py-2 !text-xs">${t('continue')}</button>
                    ${
                      cp?.count
                        ? `<button type="button" data-action="open-checkpoints" data-id="${escapeHtml(c.id)}" data-name="${escapeHtml(c.name)}" class="btn-iron !py-2 !px-2.5 !text-[11px]" title="${t('checkpointsBtn')}">${t('pointsBtn')} (${cp.count})</button>`
                        : ''
                    }
                    <button type="button" data-action="delete-campaign" data-id="${escapeHtml(c.id)}" class="btn-iron !py-2 !px-3 !text-xs hover:!border-[#b53838] hover:!text-[#e07070]" title="Удалить">
                      <svg class="w-4 h-4" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><polyline points="3 6 5 6 21 6"/><path d="M19 6l-1 14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2L5 6"/><path d="M10 11v6"/><path d="M14 11v6"/><path d="M9 6V4a1 1 0 0 1 1-1h4a1 1 0 0 1 1 1v2"/></svg>
                    </button>
                  </div>
                </div>`;
                })
                .join('')}
            </div>`
              : `
            <div class="grimoire-card max-w-xl mx-auto p-12 text-center space-y-4">
              <div class="w-12 h-12 mx-auto flex items-center justify-center border border-[#c88b3a]/40 text-[#c88b3a]">
                ${crestIcon('w-6 h-6')}
              </div>
              <h3 class="font-display text-2xl text-[#f3ead8] uppercase tracking-wider">${t('noSavedCampaigns')}</h3>
              <p class="font-lore text-lg text-[#a9a091]">${t('startNewGame')}</p>
              <div class="pt-2">
                <button id="toNewGame" class="btn-ember">${t('newGame')}</button>
              </div>
            </div>`
          }
        </div>
      </div>`;
  },

  lobby() {
    const room = state.currentRoom;
    const camp = state.currentCampaign;
    const activeHero =
      (state.characters || []).find((c) => c.id === state.selectedCharacterId) ||
      (state.characters || [])[0] ||
      null;
    const playersList = room?.players || [];
    const lobbyMsgs = state.lobbyMessages || [];
    const ready = Boolean(state.isLobbyReady);

    return `
      <div class="min-h-screen relative bg-[#0b0d10] text-[#e2d9c8] py-8 px-4 sm:px-6 overflow-hidden page-enter">
        <img src="/assets/art/menu_campfire.jpg" alt="" class="fixed inset-0 w-full h-full object-cover pixel-art opacity-35 vivid-art pointer-events-none" />
        <div class="fixed inset-0 bg-gradient-to-b from-[#0b0d10]/75 via-[#0b0d10]/72 to-[#0b0d10]/95 pointer-events-none"></div>

        <div class="relative z-10 max-w-6xl mx-auto space-y-6">
          <div class="flex items-center justify-between">
            <button id="back" class="ds-nav-link inline-flex items-center gap-2">&larr; ${t('back')}</button>
            <span class="font-display text-xs uppercase tracking-[0.24em] text-[#c88b3a]">${t('ch2Tag')}</span>
          </div>

          <!-- Шапка комнаты с кодом -->
          <div class="grimoire-card p-6 sm:p-7 flex flex-col md:flex-row md:items-center justify-between gap-5">
            <div>
              <div class="font-display text-[11px] uppercase tracking-[0.22em] text-[#9cb3a6] mb-1">${t('campBeforeJourney')}</div>
              <h2 class="font-display text-2xl sm:text-3xl text-[#f3ead8] tracking-wider">
                ${escapeHtml(room?.name || camp?.name || t('campaignName'))}
              </h2>
              <div class="flex flex-wrap items-center gap-3 mt-2 text-xs text-[#a9a091]">
                ${camp?.tone ? `<span id="lobbyToneTag" class="rpg-tag">${escapeHtml(t(camp.tone))}</span>` : ''}
                ${camp?.difficulty ? `<span id="lobbyDiffTag" class="rpg-tag">${escapeHtml(t(camp.difficulty))}</span>` : ''}
              </div>
            </div>

            <div class="flex items-center gap-3 bg-[#0d1015]/90 border border-[#c88b3a]/40 px-4 py-3">
              <div>
                <div class="text-[10px] font-display uppercase tracking-[0.2em] text-[#9c9484]">${t('roomCodeLabel')}</div>
                <div id="lobbyRoomCode" class="font-mono text-2xl tracking-[0.28em] text-[#ffcf7a] font-bold">
                  ${escapeHtml(room?.room_code || '____')}
                </div>
              </div>
              <button type="button" id="copyRoomCodeBtn" class="btn-iron !py-2 !px-3 !text-xs">${t('copyBtn')}</button>
            </div>
          </div>

          <div class="grid lg:grid-cols-12 gap-6">
            <!-- Левая колонка: Отряд у костра -->
            <div class="lg:col-span-4 space-y-6">
              <div class="grimoire-card p-6 space-y-5">
                <div class="flex items-center justify-between border-b border-[#c88b3a]/20 pb-2 gap-2">
                  <h3 class="font-display text-base uppercase tracking-[0.18em] text-[#c88b3a]">
                    ${t('players')} (<span id="lobbyPlayersCount">${playersList.length}</span>/4)
                  </h3>
                  <div class="flex items-center gap-2">
                    <span class="inline-flex items-center gap-1.5 text-[10px] uppercase tracking-wider text-[#9cb3a6]">
                      <span class="w-1.5 h-1.5 rounded-full bg-[#7dd387] animate-pulse"></span>
                      Live
                    </span>
                    <button type="button" id="refreshLobbyBtn" class="text-[11px] text-[#9c9484] hover:text-[#ffcf7a] px-1" title="Обновить состав отряда">&#x21bb;</button>
                  </div>
                </div>

                <div id="lobbyPlayersHost" class="space-y-3">
                  ${renderLobbyPlayersMarkup()}
                </div>

                <button type="button" id="toggleReady" class="${ready ? 'btn-ember' : 'btn-iron'} w-full">
                  ${ready ? `${t('ready')} ✓` : t('notReady')}
                </button>
              </div>
            </div>

            <!-- Правая колонка: Настройки похода + Чат лобби -->
            <div class="lg:col-span-8 space-y-6">
              <div class="grimoire-card p-6 space-y-5">
                <div class="grid md:grid-cols-2 gap-6">
                  <!-- Сводка кампании и героя -->
                  <div class="space-y-4">
                    <h3 class="font-display text-base uppercase tracking-[0.18em] text-[#9cb3a6] border-b border-[#c88b3a]/20 pb-2">
                      ${t('campaignSettings')}
                    </h3>

                    <div>
                      <label class="block text-xs uppercase tracking-[0.12em] text-[#9c9484] mb-1.5">${t('tone')}</label>
                      <select id="lobbyTone" class="ds-select !py-2 !text-sm">
                        <option value="dark_fantasy" ${camp?.tone === 'dark_fantasy' ? 'selected' : ''}>${t('dark')}</option>
                        <option value="epic_fantasy" ${camp?.tone === 'epic_fantasy' ? 'selected' : ''}>${t('epic')}</option>
                        <option value="humorous" ${camp?.tone === 'humorous' ? 'selected' : ''}>${t('humorous')}</option>
                      </select>
                    </div>

                    <div>
                      <label class="block text-xs uppercase tracking-[0.12em] text-[#9c9484] mb-1.5">${t('difficulty')}</label>
                      <select id="lobbyDifficulty" class="ds-select !py-2 !text-sm">
                        <option value="easy" ${camp?.difficulty === 'easy' ? 'selected' : ''}>${t('easy')}</option>
                        <option value="medium" ${!camp?.difficulty || camp?.difficulty === 'medium' ? 'selected' : ''}>${t('medium')}</option>
                        <option value="hard" ${camp?.difficulty === 'hard' ? 'selected' : ''}>${t('hard')}</option>
                      </select>
                    </div>

                    ${
                      activeHero
                        ? `<div class="p-3.5 bg-[#0e1014]/90 border border-[#c88b3a]/20">
                            <div class="text-[10px] font-display uppercase tracking-[0.18em] text-[#c88b3a] mb-1">Твой герой</div>
                            <div class="font-display text-sm text-[#f3ead8]">${escapeHtml(activeHero.name)}</div>
                            <div class="text-xs text-[#9cb3a6]">${escapeHtml(getClassName(activeHero.classId))} &bull; HP ${computeMaxHp(activeHero.classId, activeHero.stats)}</div>
                          </div>`
                        : ''
                    }
                  </div>

                  <!-- Чат у костра -->
                  <div class="flex flex-col">
                    <h3 class="font-display text-base uppercase tracking-[0.18em] text-[#9cb3a6] border-b border-[#c88b3a]/20 pb-2 mb-4">
                      ${t('chat')}
                    </h3>
                    <div id="lobbyChatBox" class="bg-[#0b0d10]/90 border border-[#c88b3a]/15 h-52 p-3.5 mb-3 overflow-y-auto space-y-2.5 text-sm">
                      <div class="text-[#c88b3a] italic text-xs">${t('system')}: ${t('youJoined')}</div>
                      ${lobbyMsgs
                        .map(
                          (m) => `
                        <div>
                          <span class="font-display text-xs text-[#9cb3a6]">${escapeHtml(m.sender)}:</span>
                          <span class="text-[#e2d9c8] ml-1">${escapeHtml(m.text)}</span>
                          <span class="text-[10px] text-[#6d675e] ml-1.5">${escapeHtml(m.timestamp)}</span>
                        </div>`
                        )
                        .join('')}
                    </div>
                    <form id="lobbyChatForm" class="flex gap-2">
                      <input id="lobbyMsg" type="text" class="ds-input !py-2 !text-sm" placeholder="${t('message')}" />
                      <button type="submit" id="lobbySend" class="btn-ember !py-2 !px-4 !text-xs">&crarr;</button>
                    </form>
                  </div>
                </div>
              </div>

              <div class="flex flex-wrap items-center justify-end gap-4">
                <button type="button" id="leave" class="btn-iron">${t('leaveRoom')}</button>
                <button type="button" id="startGame" class="btn-ember ${ready ? '' : 'opacity-45 cursor-not-allowed'}" ${ready ? '' : 'disabled'}>
                  ${t('startGame')}
                </button>
              </div>
            </div>
          </div>
        </div>
      </div>`;
  },

  game() {
    const camp = state.currentCampaign;
    const room = state.currentRoom;
    const activeHero =
      (state.characters || []).find((c) => c.id === state.selectedCharacterId) ||
      (state.characters || [])[0] ||
      null;
    const maxHp = activeHero ? computeMaxHp(activeHero.classId, activeHero.stats) : 20;
    const curHp = state.heroCurrentHp !== null ? Math.max(0, Math.min(maxHp, state.heroCurrentHp)) : maxHp;
    const hpPct = Math.round((curHp / maxHp) * 100);
    const cpCount = camp?.id ? listCampaignCheckpoints(camp.id).length : 0;

    const gameIcon = (name) => {
      const icons = {
        attack: '<path d="M14.5 17.5L3 6V3h3l11.5 11.5"/><path d="M13 19l6-6"/><path d="M16 16l4 4"/><path d="M19 21l2-2"/>',
        explore: '<circle cx="12" cy="12" r="9"/><polygon points="16.24 7.76 14.12 14.12 7.76 16.24 9.88 9.88 16.24 7.76"/>',
        negotiate: '<path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z"/>',
        item: '<path d="M6 2L3 6v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2V6l-3-4z"/><line x1="3" y1="6" x2="21" y2="6"/><path d="M16 10a4 4 0 0 1-8 0"/>',
        soundOn: '<polygon points="11 5 6 9 2 9 2 15 6 15 11 19 11 5"/><path d="M15.54 8.46a5 5 0 0 1 0 7.07"/><path d="M19.07 4.93a10 10 0 0 1 0 14.14"/>',
        soundOff: '<polygon points="11 5 6 9 2 9 2 15 6 15 11 19 11 5"/><line x1="23" y1="9" x2="17" y2="15"/><line x1="17" y1="9" x2="23" y2="15"/>',
        gear: '<circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 1 1-4 0v-.09a1.65 1.65 0 0 0-1-1.51 1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 1 1 0-4h.09a1.65 1.65 0 0 0 1.51-1 1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06a1.65 1.65 0 0 0 1.82.33H9a1.65 1.65 0 0 0 1-1.51V3a2 2 0 1 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82V9c0 .66.39 1.26 1 1.51.31.13.66.16 1 .16H21a2 2 0 1 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1z"/>',
      };
      return `<svg class="w-4 h-4 shrink-0" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round">${icons[name] || ''}</svg>`;
    };

    const heroCard = activeHero
      ? `
        <div class="grimoire-card p-4 space-y-4">
          <div class="flex items-center gap-3 min-w-0">
            ${
              activeHero.avatarUrl
                ? `<img src="${escapeHtml(activeHero.avatarUrl)}" alt="" class="w-12 h-12 rounded-full object-cover border border-[#c88b3a]/60 shrink-0" />`
                : `<div class="w-12 h-12 rounded-full border border-[#c88b3a]/60 bg-[#14171d] flex items-center justify-center font-display text-lg text-[#f3ead8] shrink-0">${escapeHtml(activeHero.name.charAt(0).toUpperCase())}</div>`
            }
            <div class="min-w-0 flex-1">
              <div class="font-display text-sm text-[#f3ead8] truncate">${escapeHtml(activeHero.name)}</div>
              <div class="text-[11px] text-[#9cb3a6] truncate">${escapeHtml(getClassName(activeHero.classId))} &bull; ${escapeHtml(getRaceName(activeHero.race))}</div>
            </div>
          </div>

          <div>
            <div class="flex items-center justify-between text-xs mb-1.5">
              <span class="uppercase tracking-widest text-[10px] text-[#b4ab9c]">${t('healthLabel')}</span>
              <span id="heroHpText" class="font-mono text-xs text-[#f3ead8]">${curHp} / ${maxHp} HP</span>
            </div>
            <div class="h-2 bg-white/10 border border-[#c88b3a]/20 overflow-hidden">
              <div id="heroHpBar" class="h-full bg-gradient-to-r from-[#7a2828] via-[#a3382c] to-[#c88b3a] transition-all duration-300" style="width:${hpPct}%"></div>
            </div>
          </div>

          <div class="grid grid-cols-4 gap-1.5 text-center">
            ${STAT_META.map(
              (st) => `
              <div class="py-1.5 px-1 bg-[#0e1014] border border-[#c88b3a]/15 min-w-0">
                <div class="text-[9px] uppercase tracking-wider text-[#8b8579] truncate">${escapeHtml(getStatShort(st))}</div>
                <div class="font-mono text-xs text-[#e2d9c8]">${activeHero.stats?.[st.key] ?? 10}</div>
              </div>`
            ).join('')}
          </div>

          <div>
            <div class="text-[10px] font-display uppercase tracking-[0.18em] text-[#c88b3a] mb-1.5">${t('inventory')}</div>
            <ul id="heroInventoryList" class="space-y-1 text-xs text-[#cfc7b8] max-h-28 overflow-y-auto">
              ${renderHeroInventoryMarkup(activeHero)}
            </ul>
          </div>
        </div>`
      : '';

    return `
      <div class="min-h-screen bg-[#0b0d10] text-[#e2d9c8] relative">
        <!-- Верхняя полоса игры -->
        <header class="ds-navbar sticky top-0 z-30">
          <div class="max-w-[1440px] mx-auto px-3 sm:px-6 h-14 flex items-center justify-between gap-2 sm:gap-4">
            <div class="flex items-center gap-2.5 sm:gap-4 min-w-0">
              <button id="backToLobby" class="ds-nav-link shrink-0">&larr; ${t('lobbyBack')}</button>
              <div class="h-4 w-px bg-[#c88b3a]/25 hidden sm:block"></div>
              <h1 class="font-display text-sm sm:text-lg text-[#f3ead8] tracking-wider truncate">
                ${escapeHtml(room?.name || camp?.name || t('campaignName'))}
              </h1>
            </div>

            <div class="flex items-center gap-1.5 sm:gap-3 shrink-0">
              <button type="button" id="gameBonfireSound" class="btn-iron !py-2 !px-2.5" title="${state.ambienceEnabled ? t('bonfireOn') : t('bonfireOff')}">
                ${gameIcon(state.ambienceEnabled ? 'soundOn' : 'soundOff')}
              </button>
              <button type="button" id="openSettings" class="btn-iron !py-2 !px-2.5" title="${t('settings')}">
                ${gameIcon('gear')}
              </button>
              <button type="button" id="openCheckpointsBtn" class="btn-iron !py-2 !px-2.5 sm:!px-3 !text-[10px] sm:!text-[11px]" title="${t('checkpointsBtn')}">
                <span class="hidden sm:inline">${t('checkpointsBtn')} </span>(<span id="checkpointsCountBadge">${cpCount}</span>)
              </button>
              <button type="button" id="saveCheckpointBtn" class="btn-ember !py-2 !px-2.5 sm:!px-3.5 !text-[10px] sm:!text-[11px]">
                <span class="sm:hidden">+ CP</span>
                <span class="hidden sm:inline">${t('saveCheckpoint')}</span>
              </button>
            </div>
          </div>
        </header>

        <!-- Мобильные вкладки игрового экрана (< lg) -->
        <div class="lg:hidden sticky top-14 z-20 bg-[#0d1015]/95 border-b border-[#c88b3a]/25 px-3 py-2">
          <div class="grid grid-cols-3 gap-2 max-w-xl mx-auto">
            <button type="button" data-game-tab="scene" class="btn-ember !py-1.5 !px-2 !text-[11px]">${t('tabScene')}</button>
            <button type="button" data-game-tab="hero" class="btn-iron !py-1.5 !px-2 !text-[11px]">${t('tabHero')}</button>
            <button type="button" data-game-tab="chat" class="btn-iron !py-1.5 !px-2 !text-[11px]">${t('tabChat')}</button>
          </div>
        </div>

        <!-- 3-колоночный игровой экран -->
        <main class="max-w-[1440px] mx-auto px-3 sm:px-6 py-4 sm:py-5 grid lg:grid-cols-12 gap-5 items-start">
          <!-- Левая колонка: Герой, Отряд, Инициатива -->
          <aside data-game-panel="hero" class="hidden lg:block lg:col-span-3 space-y-5 order-2 lg:order-1 min-w-0">
            ${heroCard}
            ${renderPlayers()}
            <div id="initiativeHost">${renderInitiative()}</div>
          </aside>

          <!-- Центр: Иллюстрация сцены, Повествование, Действия -->
          <section data-game-panel="scene" class="lg:col-span-6 space-y-5 order-1 lg:order-2 min-w-0">
            <div id="sceneImageHost">${renderSceneImageCard()}</div>

            <div class="grimoire-card overflow-hidden">
              <div class="px-5 py-3 border-b border-[#c88b3a]/20 flex items-center justify-between gap-2">
                <span class="font-display text-xs uppercase tracking-[0.2em] text-[#c88b3a]">${t('sceneChronicle')}</span>
                ${camp?.tone ? `<span class="text-[11px] text-[#8b8579] truncate">${escapeHtml(t(camp.tone))}</span>` : ''}
              </div>
              <div id="sceneBox" class="p-4 sm:p-5 h-[44vh] min-h-[260px] overflow-y-auto">
                ${renderSceneHistoryMarkup()}
              </div>
            </div>

            <!-- Панель действий -->
            <div class="grimoire-card p-3.5 sm:p-4 space-y-3">
              <div class="grid grid-cols-2 sm:grid-cols-4 gap-2">
                ${[
                  { label: t('attack'), icon: 'attack' },
                  { label: t('explore'), icon: 'explore' },
                  { label: t('negotiate'), icon: 'negotiate' },
                  { label: t('useItem'), icon: 'item' },
                ]
                  .map(
                    (a) =>
                      `<button type="button" data-quick="${escapeHtml(a.label)}" class="btn-iron !py-2.5 !px-3 !text-[11px] !tracking-[0.1em] min-w-0">
                        <span class="text-[#c88b3a]">${gameIcon(a.icon)}</span>
                        <span class="truncate">${escapeHtml(a.label)}</span>
                      </button>`
                  )
                  .join('')}
              </div>

              <div class="flex gap-2">
                <input id="gameInput" type="text" placeholder="${t('enterAction')}" class="ds-input min-w-0" />
                <button type="button" id="gameSend" class="btn-ember !px-4 sm:!px-6 shrink-0">${t('send')}</button>
              </div>
            </div>
          </section>

          <!-- Правая колонка: Проверки Мастера, Чат отряда, Журнал -->
          <aside data-game-panel="chat" class="hidden lg:block lg:col-span-3 space-y-5 order-3 min-w-0">
            <!-- Блок проверок Мастера (без ручного выбора куба игроком) -->
            <div class="grimoire-card p-4 space-y-3">
              <div class="flex items-center justify-between border-b border-[#c88b3a]/20 pb-2">
                <h3 class="font-display text-xs uppercase tracking-[0.2em] text-[#c88b3a]">${t('fateCheck')}</h3>
                <span class="text-[10px] text-[#8b8579] uppercase tracking-wider">${t('masterLabel')}</span>
              </div>
              <div id="diceResultHost">${renderDiceResultMarkup()}</div>
            </div>

            <!-- Чат отряда -->
            <div class="grimoire-card overflow-hidden">
              <div class="px-4 py-2.5 border-b border-[#c88b3a]/20">
                <h3 class="font-display text-xs uppercase tracking-[0.2em] text-[#9cb3a6]">${t('chat')}</h3>
              </div>
              <div id="chatBox" class="p-4 h-56 overflow-y-auto space-y-2.5 text-xs">
                ${renderChatMessagesMarkup()}
              </div>
              <div class="p-3 border-t border-[#c88b3a]/15 flex gap-2">
                <input id="chatInput" type="text" placeholder="${t('message')}" class="ds-input !py-1.5 !text-xs min-w-0" />
                <button type="button" id="chatSend" class="btn-ember !py-1.5 !px-3 !text-xs shrink-0">&crarr;</button>
              </div>
            </div>

            <!-- Журнал событий -->
            <div class="grimoire-card p-4 space-y-3">
              <h3 class="font-display text-xs uppercase tracking-[0.2em] text-[#9cb3a6] border-b border-[#c88b3a]/20 pb-2">${t('journal')}</h3>
              <div id="journalBox" class="space-y-2 max-h-40 overflow-y-auto">
                ${renderJournalMarkup()}
              </div>
            </div>
          </aside>
        </main>
        <div id="modals"></div>
      </div>`;
  },

  settings() {
    const activeSceneObj = HERO_SCENES.find((s) => s.id === state.heroScene) || HERO_SCENES[0];
    return `
      <div class="min-h-screen relative bg-[#0b0d10] text-[#e2d9c8] py-8 px-4 sm:px-6 overflow-hidden page-enter">
        <img id="settingsBgImg" src="${activeSceneObj.img}" alt="" class="fixed inset-0 w-full h-full object-cover pixel-art opacity-25 vivid-art pointer-events-none" />
        <div class="fixed inset-0 bg-gradient-to-b from-[#0b0d10]/80 via-[#0b0d10]/78 to-[#0b0d10]/95 pointer-events-none"></div>

        <div class="relative z-10 max-w-5xl mx-auto space-y-6">
          <div class="flex items-center justify-between">
            <button id="back" class="ds-nav-link inline-flex items-center gap-2">&larr; ${t('back')}</button>
            <h2 class="font-display text-2xl sm:text-3xl uppercase tracking-[0.16em] text-[#f3ead8]">${t('settings')}</h2>
          </div>

          <!-- Выбор фона костра (2 сцены) -->
          <div class="grimoire-card p-6 sm:p-8 space-y-5">
            <div class="border-b border-[#c88b3a]/20 pb-3">
              <h3 class="font-display text-lg uppercase tracking-[0.16em] text-[#c88b3a]">${t('themeSettings')}</h3>
            </div>

            <div class="grid md:grid-cols-2 gap-6">
              ${HERO_SCENES.map((scene) => {
                const isSelected = state.heroScene === scene.id;
                return `
                  <button type="button" data-hero-scene="${scene.id}" class="text-left hero-roster-card ${isSelected ? 'hero-roster-card--active' : ''} overflow-hidden group">
                    <div class="relative aspect-[16/9] overflow-hidden border-b border-[#c88b3a]/20">
                      <img src="${scene.img}" alt="${t(scene.nameKey)}" class="w-full h-full object-cover pixel-art vivid-art transition-transform duration-500 group-hover:scale-105" />
                      ${
                        isSelected
                          ? `<span class="absolute top-3 right-3 px-2.5 py-1 text-[10px] font-display uppercase tracking-[0.16em] bg-[#0b0d10]/90 border border-[#c88b3a] text-[#ffcf7a]">${t('activeScene')}</span>`
                          : ''
                      }
                    </div>
                    <div class="p-4">
                      <div class="font-display text-base uppercase tracking-wider text-[#f3ead8]">${t(scene.nameKey)}</div>
                      <p class="font-lore text-base text-[#a9a091] mt-1">${t(scene.descKey)}</p>
                    </div>
                  </button>`;
              }).join('')}
            </div>
          </div>

          <div class="grid md:grid-cols-2 gap-6">
            <!-- Язык -->
            <div class="grimoire-card p-6 sm:p-7 space-y-4">
              <h3 class="font-display text-lg uppercase tracking-[0.16em] text-[#c88b3a] border-b border-[#c88b3a]/20 pb-3">
                ${t('languageSettings')}
              </h3>
              <div class="space-y-3">
                <label class="flex items-center justify-between p-3.5 bg-[#0e1014]/90 border ${state.language === 'ru' ? 'border-[#c88b3a]' : 'border-[#c88b3a]/15'} cursor-pointer">
                  <span class="font-display text-sm tracking-wider uppercase">Русский</span>
                  <input type="radio" name="language" value="ru" class="accent-[#c88b3a] w-4 h-4" ${state.language === 'ru' ? 'checked' : ''} />
                </label>
                <label class="flex items-center justify-between p-3.5 bg-[#0e1014]/90 border ${state.language === 'en' ? 'border-[#c88b3a]' : 'border-[#c88b3a]/15'} cursor-pointer">
                  <span class="font-display text-sm tracking-wider uppercase">English</span>
                  <input type="radio" name="language" value="en" class="accent-[#c88b3a] w-4 h-4" ${state.language === 'en' ? 'checked' : ''} />
                </label>
              </div>
            </div>

            <!-- Звук (Web Audio костёр + эффекты) -->
            <div class="grimoire-card p-6 sm:p-7 space-y-5">
              <h3 class="font-display text-lg uppercase tracking-[0.16em] text-[#c88b3a] border-b border-[#c88b3a]/20 pb-3">
                ${t('sound')}
              </h3>

              <div class="space-y-4">
                <div>
                  <div class="flex justify-between text-xs uppercase tracking-[0.12em] text-[#cfc7b8] mb-2">
                    <span>${t('mainVolume')}</span>
                    <span id="ambVolLabel" class="font-mono text-[#c88b3a]">${state.ambienceVolume}%</span>
                  </div>
                  <input id="ambVolSlider" type="range" min="0" max="100" value="${state.ambienceVolume}" class="w-full accent-[#c88b3a] cursor-pointer" />
                </div>

                <div>
                  <div class="flex justify-between text-xs uppercase tracking-[0.12em] text-[#cfc7b8] mb-2">
                    <span>${t('effectsVolume')}</span>
                    <span id="sfxVolLabel" class="font-mono text-[#c88b3a]">${state.sfxVolume}%</span>
                  </div>
                  <input id="sfxVolSlider" type="range" min="0" max="100" value="${state.sfxVolume}" class="w-full accent-[#c88b3a] cursor-pointer" />
                </div>

                <div class="flex flex-wrap gap-3 pt-2">
                  <button type="button" id="toggleBonfireAudio" class="btn-ember !py-2 !px-4 !text-xs flex-1">
                    ${state.ambienceEnabled ? t('bonfireOn') : t('bonfireOff')}
                  </button>
                  <button type="button" id="testSfxBtn" class="btn-iron !py-2 !px-4 !text-xs">
                    ${t('testSfx')}
                  </button>
                </div>
              </div>
            </div>
          </div>
        </div>
      </div>`;
  },

  profile() {
    const username = state.user?.username || 'Странник';
    const campaignsCount = (state.campaigns || []).length;
    const characters = state.characters || [];
    const activeChar =
      characters.find((c) => c.id === state.selectedCharacterId) || characters[0] || null;

    const userAvatar = state.user?.avatar_url
      ? `<img src="${escapeHtml(state.user.avatar_url)}" alt="Avatar" class="w-20 h-20 rounded-full object-cover border-2 border-[#c88b3a]/60 shrink-0">`
      : `<div class="w-20 h-20 rounded-full border-2 border-[#c88b3a]/60 bg-gradient-to-b from-[#231d17] to-[#0f1115] flex items-center justify-center font-display text-3xl text-[#e2d9c8] shrink-0">${escapeHtml(username.charAt(0).toUpperCase())}</div>`;

    return `
      <div class="min-h-screen relative bg-[#0b0d10] text-[#e2d9c8] py-8 px-4 sm:px-6 overflow-hidden page-enter">
        <img src="/assets/art/menu_profile.jpg" alt="" class="fixed inset-0 w-full h-full object-cover pixel-art opacity-20 pointer-events-none" />
        <div class="fixed inset-0 bg-gradient-to-b from-[#0b0d10]/80 via-[#0b0d10]/70 to-[#0b0d10]/95 pointer-events-none"></div>

        <div class="relative z-10 max-w-6xl mx-auto space-y-6">
          <div class="flex items-center justify-between">
            <button id="back" class="ds-nav-link inline-flex items-center gap-2">&larr; ${t('back')}</button>
            <button id="openCreateCharacter" class="btn-ember !py-2 !px-5 !text-xs">+ Создать персонажа</button>
          </div>

          <!-- Карточка аккаунта игрока -->
          <div class="grimoire-card p-6 flex flex-col md:flex-row items-center justify-between gap-6">
            <div class="flex items-center gap-5">
              ${userAvatar}
              <div>
                <p class="font-display text-[11px] uppercase tracking-[0.22em] text-[#c88b3a]">Профиль игрока</p>
                <h2 class="font-display text-2xl sm:text-3xl text-[#f3ead8] tracking-wider">${escapeHtml(username)}</h2>
                <p class="text-xs text-[#9c9484] mt-1">
                  ${t('heroesWord')}: <span class="text-[#e2d9c8]">${characters.length}</span> &bull;
                  ${t('campaignsWord')}: <span class="text-[#e2d9c8]">${campaignsCount}</span>
                </p>
              </div>
            </div>
            <div class="flex flex-wrap items-center gap-3">
              <button id="changeAvatarBtn" class="btn-iron !py-2 !px-4 !text-xs">${t('changeAvatar')}</button>
              <button id="changeUsernameBtn" class="btn-iron !py-2 !px-4 !text-xs">${t('changeUsername')}</button>
            </div>
          </div>

          <!-- Список созданных персонажей -->
          <div>
            <div class="flex items-center justify-between mb-3 gap-2">
              <h3 class="font-display text-sm uppercase tracking-[0.2em] text-[#c88b3a]">${t('myHeroes')}</h3>
              <span class="text-xs text-[#8b8579] text-right">${t('selectHeroHint')}</span>
            </div>

            ${
              characters.length > 0
                ? `<div class="grid sm:grid-cols-2 lg:grid-cols-4 gap-4">
                    ${characters
                      .map((c) => {
                        const isActive = activeChar && c.id === activeChar.id;
                        const miniAvatar = c.avatarUrl
                          ? `<img src="${escapeHtml(c.avatarUrl)}" alt="" class="w-12 h-12 rounded-full object-cover border border-[#c88b3a]/50 shrink-0">`
                          : `<div class="w-12 h-12 rounded-full border border-[#c88b3a]/40 bg-[#14171d] flex items-center justify-center font-display text-lg text-[#e2d9c8] shrink-0">${escapeHtml((c.name || '?').charAt(0).toUpperCase())}</div>`;
                        return `
                          <button type="button" data-char-select="${escapeHtml(c.id)}" class="hero-roster-card ${isActive ? 'hero-roster-card--active' : ''} p-4 text-left flex items-center gap-3.5">
                            ${miniAvatar}
                            <div class="min-w-0">
                              <div class="font-display text-sm text-[#f3ead8] truncate">${escapeHtml(c.name)}</div>
                              <div class="text-xs text-[#9cb3a6] truncate">${escapeHtml(getClassName(c.classId))}</div>
                              <div class="text-[11px] text-[#8b8579] truncate">${escapeHtml(getRaceName(c.race))} &bull; ${t('lvlShort')} ${c.level || 1}</div>
                            </div>
                          </button>`;
                      })
                      .join('')}
                  </div>`
                : `<div class="grimoire-card p-10 text-center">
                    <div class="font-display text-xl text-[#efe7d6] uppercase tracking-widest mb-2">${t('noHeroesYet')}</div>
                    <p class="font-lore text-lg text-[#9c9484] mb-6">${t('noHeroesDesc')}</p>
                    <button id="createFirstCharacter" class="btn-ember">${t('createHero')}</button>
                  </div>`
            }
          </div>

          <!-- Лист выбранного персонажа (обновляется точечно) -->
          <div id="profileSheetHost">
            ${activeChar ? renderProfileSheetMarkup(activeChar) : ''}
          </div>

          <!-- Последние кампании -->
          <div class="grimoire-card p-6">
            <h4 class="font-display text-sm uppercase tracking-[0.18em] text-[#c88b3a] mb-4">${t('recentCampaigns')}</h4>
            ${
              campaignsCount > 0
                ? `<div class="grid sm:grid-cols-2 lg:grid-cols-3 gap-3">
                    ${state.campaigns
                      .slice(0, 6)
                      .map(
                        (c) => `
                      <div class="p-3.5 bg-[#0e1014]/90 border border-[#c88b3a]/20 flex items-center justify-between gap-3">
                        <div class="truncate">
                          <div class="font-display text-sm text-[#efe7d6] truncate">${escapeHtml(c.name)}</div>
                          <div class="text-xs text-[#8b8579]">${t(c.tone)} &bull; ${t(c.difficulty)}</div>
                        </div>
                        <button data-action="select-campaign" data-id="${c.id}" class="btn-iron !py-1.5 !px-3 !text-[11px] shrink-0">${t('continue')}</button>
                      </div>`
                      )
                      .join('')}
                  </div>`
                : `<p class="text-sm text-[#7f786d] font-lore italic">${t('noSavedCampaigns')}</p>`
            }
          </div>
        </div>
      </div>`;
  },

  'create-character'() {
    const draft = state.characterDraft;
    if (!draft) return '';
    const isEditing = Boolean(draft.id);

    return `
      <div class="min-h-screen relative bg-[#0b0d10] text-[#e2d9c8] py-8 px-4 sm:px-6 overflow-hidden page-enter">
        <img src="/assets/art/bg_prison_cell.jpg" alt="" class="fixed inset-0 w-full h-full object-cover pixel-art opacity-45 vivid-art pointer-events-none" />
        <div class="fixed inset-0 bg-gradient-to-b from-[#0b0d10]/70 via-[#0b0d10]/62 to-[#0b0d10]/94 pointer-events-none"></div>

        <div class="relative z-10 max-w-6xl mx-auto">
          <div class="flex flex-wrap items-center justify-between gap-3 mb-6">
            <button id="cancelCharacter" class="ds-nav-link inline-flex items-center gap-2">&larr; ${state.characterReturnPage === 'new-game' ? t('backToNewGame') : t('backToProfile')}</button>
            <h2 class="font-display text-lg sm:text-2xl uppercase tracking-[0.16em] text-[#f3ead8]">
              ${isEditing ? t('editHeroTitle') : t('prisonCellTitle')}
            </h2>
          </div>

          <div class="grid lg:grid-cols-12 gap-6">
            <!-- Левая колонка: портрет, генерация-заглушка и живые теги -->
            <div class="lg:col-span-4 space-y-6">
              <div class="grimoire-card p-6 text-center space-y-5">
                <div class="text-xs font-display uppercase tracking-[0.2em] text-[#c88b3a]">${t('heroAppearance')}</div>
                <div id="draftAvatarHost">${renderDraftAvatarMarkup(draft)}</div>

                <div class="space-y-3 text-left">
                  <div>
                    <label class="block text-[11px] uppercase tracking-[0.14em] text-[#9c9484] mb-1.5">${t('portraitUrl')}</label>
                    <input id="charAvatarUrl" type="text" value="${escapeHtml(draft.avatarUrl || '')}" placeholder="https://..." class="ds-input !text-xs" />
                  </div>

                  <div class="grid grid-cols-2 gap-2">
                    <label class="btn-iron !py-2 !px-2 !text-[11px] cursor-pointer text-center">
                      ${t('uploadFile')}
                      <input id="charAvatarFile" type="file" accept="image/*" class="hidden" />
                    </label>
                    <button type="button" id="stubGenerateAvatar" class="btn-ember !py-2 !px-2 !text-[11px]">
                      ${t('generateBtn')}
                    </button>
                  </div>
                  <p class="text-[11px] text-[#7f786d] leading-snug">
                    ${t('generateStubNote')}
                  </p>
                </div>
              </div>

              <!-- Живые теги -->
              <div id="draftTagsHost" class="grimoire-card p-6 space-y-4">
                ${renderDraftTagsMarkup(draft)}
              </div>

              <!-- Предпросмотр 4 карточек героя -->
              <div class="grimoire-card p-5 space-y-3">
                <div class="font-display text-xs uppercase tracking-[0.18em] text-[#c88b3a]">${t('heroCardsTitle')}</div>
                <div id="draftSlotsHost">${renderCharacterSlotsMarkup(draft)}</div>
              </div>
            </div>

            <!-- Правая колонка: форма создания -->
            <div class="lg:col-span-8 space-y-6">
              <div class="grimoire-card p-6 space-y-5">
                <h3 class="font-display text-base uppercase tracking-[0.18em] text-[#9cb3a6] border-b border-[#c88b3a]/20 pb-2">
                  ${t('heroBasics')}
                </h3>

                <div class="grid sm:grid-cols-2 gap-4">
                  <div class="sm:col-span-2">
                    <label class="block text-xs uppercase tracking-[0.14em] text-[#b4ab9c] mb-1.5">${t('heroNameLabel')}</label>
                    <input id="charName" type="text" value="${escapeHtml(draft.name || '')}" placeholder="${t('heroNamePlaceholder')}" class="ds-input" />
                  </div>

                  <div>
                    <label class="block text-xs uppercase tracking-[0.14em] text-[#b4ab9c] mb-1.5">${t('raceLabel')}</label>
                    <select id="charRace" class="ds-select">
                      ${RACES.map(
                        (r) =>
                          `<option value="${r.id}" ${draft.race === r.id ? 'selected' : ''}>${escapeHtml(getRaceName(r.id))} — ${escapeHtml(r.trait)}</option>`
                      ).join('')}
                    </select>
                  </div>

                  <div>
                    <label class="block text-xs uppercase tracking-[0.14em] text-[#b4ab9c] mb-1.5">${t('classDsLabel')}</label>
                    <select id="charClass" class="ds-select">
                      ${CLASSES.map(
                        (c) =>
                          `<option value="${c.id}" ${draft.classId === c.id ? 'selected' : ''}>${escapeHtml(getClassName(c.id))} (${t('lvlShort')} ${c.level})</option>`
                      ).join('')}
                    </select>
                  </div>
                </div>

                <div>
                  <label class="block text-xs uppercase tracking-[0.14em] text-[#b4ab9c] mb-1.5">${t('heroDescLabel')}</label>
                  <textarea id="charDescription" rows="4" placeholder="${t('heroDescPlaceholder')}" class="ds-input resize-y">${escapeHtml(draft.description || '')}</textarea>
                </div>
              </div>

              <!-- Распределение характеристик (обновляется точечно) -->
              <div id="draftStatsHost" class="grimoire-card p-6 space-y-4">
                ${renderDraftStatsMarkup(draft)}
              </div>

              <!-- Фиксированные инвентарь, черты и способности (обновляется точечно) -->
              <div id="draftListsHost" class="grimoire-card p-6 grid md:grid-cols-3 gap-6">
                ${renderDraftListsMarkup(draft)}
              </div>

              <div class="flex items-center justify-end gap-4 pt-2">
                <button type="button" id="cancelCharacterBottom" class="btn-iron">${t('cancel')}</button>
                <button type="button" id="saveCharacterBtn" class="btn-ember">
                  ${isEditing ? t('saveChanges') : t('createHeroBtn')}
                </button>
              </div>
            </div>
          </div>
        </div>
      </div>`;
  },

  tutorial() {
    const activeIdx = Math.min(TUTORIAL_NOTES.length - 1, Math.max(0, state.tutorialActiveIdx || 0));

    return `
      <div class="min-h-screen relative bg-[#0b0d10] text-[#e2d9c8] py-8 px-4 sm:px-6 overflow-hidden page-enter">
        <img src="/assets/art/menu_adventure.jpg" alt="" class="fixed inset-0 w-full h-full object-cover pixel-art opacity-35 vivid-art pointer-events-none" />
        <div class="fixed inset-0 bg-gradient-to-b from-[#0b0d10]/75 via-[#0b0d10]/70 to-[#0b0d10]/95 pointer-events-none"></div>

        <div class="relative z-10 max-w-4xl mx-auto">
          <div class="flex items-center justify-between mb-8">
            <button id="back" class="ds-nav-link inline-flex items-center gap-2">&larr; ${t('back')}</button>
            <button id="toggleAllNotes" class="btn-iron !py-2 !px-4 !text-xs">
              ${state.tutorialShowAll ? t('showOneNote') : t('showAllNotes')}
            </button>
          </div>

          <div class="text-center mb-10">
            <p class="font-display text-xs uppercase tracking-[0.28em] text-[#c88b3a] mb-2">${t('stoneSigns')}</p>
            <h2 class="font-display text-3xl sm:text-4xl text-[#f3ead8] uppercase tracking-[0.14em]">${t('howToPlay')}</h2>
            <div class="ornament-divider mt-4"><span class="ornament-diamond"></span></div>
            <p class="font-lore italic text-lg text-[#a9a091] mt-3">
              ${t('stoneSignsSub')}
            </p>
          </div>

          <!-- Тлеющие оранжевые знаки на камне -->
          <div class="grid grid-cols-2 sm:grid-cols-5 gap-3 mb-10">
            ${TUTORIAL_NOTES
              .map(
                (n, i) => `
              <button type="button" data-rune-select="${i}" class="soapstone-card ${!state.tutorialShowAll && i === activeIdx ? 'soapstone-card--active' : ''}">
                ${soapstoneSvg(i)}
                <span class="font-display text-[11px] uppercase tracking-[0.14em] text-[#e2d9c8]">${n.num}. ${t(n.shortKey)}</span>
              </button>`
              )
              .join('')}
          </div>

          <!-- Окно(а) записок Dark Souls (обновляется точечно) -->
          <div id="tutorialNotesHost" class="space-y-6">
            ${renderTutorialNotesMarkup()}
          </div>

          <div class="text-center mt-12">
            <button id="tutorialStart" class="btn-ember">${t('newGame')}</button>
          </div>
        </div>
      </div>`;
  },
};
