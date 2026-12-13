import { state, getActiveScenePalette } from '../state.js';
import { t, HERO_SCENES } from '../i18n.js';
import { soapstoneSvg, tornEdge, bonfireEffects, crestIcon } from './shared.js';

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


export function landingPage() {
  const activeScene = HERO_SCENES.find((s) => s.id === state.heroScene) || HERO_SCENES[0];
  const pal = getActiveScenePalette();
  const soundBtn = `<button id="navBonfireSound" class="ds-nav-link !text-base" title="${state.ambienceEnabled ? t('bonfireOn') : t('bonfireOff')}">${state.ambienceEnabled ? '🔊' : '🔇'}</button>`;
  const langBtn = `<button type="button" id="toggleLangBtn" class="ds-nav-link font-mono !text-xs px-2 py-0.5 border border-[#c88b3a]/40 hover:border-[#c88b3a]" title="${t('languageSettings')}">${state.language === 'en' ? 'EN' : 'RU'}</button>`;
  const authNav = !state.user
    ? `${soundBtn}
       ${langBtn}
       <button id="toSettings" class="ds-nav-link">${t('settings')}</button>
       <button id="toLogin" class="ds-nav-link">${t('login')}</button>
       <button id="toRegister" class="btn-ember !py-2 !px-4 !text-xs">${t('register')}</button>`
    : `${soundBtn}
       ${langBtn}
       <button id="toProfile" class="ds-nav-link">${t('profile')}</button>
       <button id="toSettings" class="ds-nav-link">${t('settings')}</button>
       <button id="doLogout" class="ds-nav-link !text-[#c96a6a] hover:!text-[#e88585]">${t('logout')}</button>`;

  const chapters = [
    {
      num: 'I',
      tag: t('ch1Tag'),
      title: t('newGame'),
      desc: t('ch1Desc'),
      img: '/assets/art/menu_adventure.webp',
      action: 'new-game',
      btn: t('createRoom'),
    },
    {
      num: 'II',
      tag: t('ch2Tag'),
      title: t('joinRoom'),
      desc: t('ch2Desc'),
      img: '/assets/art/menu_campfire.webp',
      action: 'join-room',
      btn: t('joinByCode'),
    },
    {
      num: 'III',
      tag: t('ch3Tag'),
      title: t('continue'),
      desc: t('ch3Desc'),
      img: '/assets/art/menu_chronicles.webp',
      action: 'continue',
      btn: t('continue'),
    },
    {
      num: 'IV',
      tag: t('ch4Tag'),
      title: t('profile'),
      desc: t('ch4Desc'),
      img: '/assets/art/menu_profile.webp',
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
        ${
          activeScene.aspectLockedStage
            ? `<div class="hero-scene-stage" aria-hidden="true">
                <img
                  src="${activeScene.img}"
                  alt="${t(activeScene.nameKey)}"
                  class="w-full h-full object-cover pixel-art opacity-95 vivid-art"
                />
                ${bonfireEffects('hero')}
              </div>
              <div class="absolute inset-0 bg-gradient-to-b from-[#0b0d10]/55 via-[#0b0d10]/15 to-[#0b0d10]/88 pointer-events-none z-[7]"></div>`
            : `<img
                src="${activeScene.img}"
                alt="${t(activeScene.nameKey)}"
                class="absolute inset-0 w-full h-full object-cover ${activeScene.imgClass || 'object-center'} pixel-art opacity-95 vivid-art"
              />
              <div class="absolute inset-0 bg-gradient-to-b from-[#0b0d10]/55 via-[#0b0d10]/15 to-[#0b0d10]/88"></div>
              ${bonfireEffects('hero')}`
        }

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
          ${tornEdge(pal.papyrus, 'top')}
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

      <!-- Рваный переход обратно в фон сцены -->
      <div style="background-color:${pal.papyrus}">
        ${tornEdge(pal.background, 'bottom')}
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
                        <img src="${ch.img}" alt="${ch.title}" loading="lazy" decoding="async" class="w-full h-full object-cover pixel-art" />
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
}

export function settingsPage() {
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

        <!-- Выбор фона костра (4 сцены) -->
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

        <!-- Режим автогенерации иллюстраций сцен -->
        <div class="grimoire-card p-6 sm:p-7 space-y-4">
          <div class="border-b border-[#c88b3a]/20 pb-3">
            <h3 class="font-display text-lg uppercase tracking-[0.16em] text-[#c88b3a]">${t('sceneAutoGenTitle')}</h3>
            <p class="font-lore text-base text-[#a9a091] mt-1">${t('sceneAutoGenDesc')}</p>
          </div>
          <div class="grid md:grid-cols-3 gap-3">
            ${[
              { id: 'location', titleKey: 'sceneAutoGenLocation', descKey: 'sceneAutoGenLocationDesc' },
              { id: 'every_turn', titleKey: 'sceneAutoGenEveryTurn', descKey: 'sceneAutoGenEveryTurnDesc' },
              { id: 'manual', titleKey: 'sceneAutoGenManual', descKey: 'sceneAutoGenManualDesc' },
            ]
              .map((opt) => {
                const isSel = (state.sceneAutoGenMode || 'location') === opt.id;
                return `
                  <label data-autogen-card="${opt.id}" class="flex flex-col justify-between gap-2 p-4 bg-[#0e1014]/90 border ${isSel ? 'border-[#c88b3a]' : 'border-[#c88b3a]/15'} cursor-pointer transition-colors">
                    <div class="flex items-start justify-between gap-2">
                      <span class="font-display text-xs uppercase tracking-[0.12em] text-[#f3ead8]">${t(opt.titleKey)}</span>
                      <input type="radio" name="sceneAutoGenMode" value="${opt.id}" class="accent-[#c88b3a] w-4 h-4 shrink-0 mt-0.5" ${isSel ? 'checked' : ''} />
                    </div>
                    <p class="font-lore text-sm text-[#9c9484] leading-snug">${t(opt.descKey)}</p>
                  </label>`;
              })
              .join('')}
          </div>
        </div>
      </div>
    </div>`;
}

export function tutorialPage() {
  const activeIdx = Math.min(TUTORIAL_NOTES.length - 1, Math.max(0, state.tutorialActiveIdx || 0));

  return `
    <div class="min-h-screen relative bg-[#0b0d10] text-[#e2d9c8] py-8 px-4 sm:px-6 overflow-hidden page-enter">
      <img src="/assets/art/menu_adventure.webp" alt="" class="fixed inset-0 w-full h-full object-cover pixel-art opacity-35 vivid-art pointer-events-none" />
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
}
