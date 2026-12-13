import { state } from '../state.js';
import { t } from '../i18n.js';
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
} from '../characters.js';
import { escapeHtml, crestIcon } from './shared.js';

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
          <img src="${escapeHtml(slot.image)}" alt="${escapeHtml(slot.title)}" loading="lazy" decoding="async" class="w-full h-full object-cover pixel-art group-hover:scale-105 transition-transform duration-300" />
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


export function profilePage() {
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
      <img src="/assets/art/menu_profile.webp" alt="" class="fixed inset-0 w-full h-full object-cover pixel-art opacity-20 pointer-events-none" />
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
}

export function createCharacterPage() {
  const draft = state.characterDraft;
  if (!draft) return '';
  const isEditing = Boolean(draft.id);

  return `
    <div class="min-h-screen relative bg-[#0b0d10] text-[#e2d9c8] py-8 px-4 sm:px-6 overflow-hidden page-enter">
      <img src="/assets/art/bg_prison_cell.webp" alt="" class="fixed inset-0 w-full h-full object-cover pixel-art opacity-45 vivid-art pointer-events-none" />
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
                  <label class="block text-[11px] uppercase tracking-[0.14em] text-[#c88b3a] mb-1.5">${t('appearancePromptLabel')}</label>
                  <textarea id="charAppearancePrompt" rows="3" maxlength="1000" placeholder="${t('appearancePromptPlaceholder')}" class="ds-input !text-xs resize-y">${escapeHtml(draft.appearance || '')}</textarea>
                </div>

                <div>
                  <label class="block text-[11px] uppercase tracking-[0.14em] text-[#9c9484] mb-1.5">${t('portraitUrl')}</label>
                  <input id="charAvatarUrl" type="text" value="${escapeHtml(draft.avatarUrl || '')}" placeholder="https://..." class="ds-input !text-xs" />
                </div>

                <div class="grid grid-cols-2 gap-2">
                  <label class="btn-iron !py-2 !px-2 !text-[11px] cursor-pointer text-center">
                    ${t('uploadFile')}
                    <input id="charAvatarFile" type="file" accept="image/*" class="hidden" />
                  </label>
                  <button type="button" id="generateAvatarBtn" class="btn-ember !py-2 !px-2 !text-[11px]">
                    ${t('generateBtn')}
                  </button>
                </div>
                <p class="text-[11px] text-[#7f786d] leading-snug">
                  ${t('generatePortraitHint')}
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
                  <input id="charName" type="text" maxlength="100" value="${escapeHtml(draft.name || '')}" placeholder="${t('heroNamePlaceholder')}" class="ds-input" />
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
                <textarea id="charDescription" rows="4" maxlength="4000" placeholder="${t('heroDescPlaceholder')}" class="ds-input resize-y">${escapeHtml(draft.description || '')}</textarea>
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
}
