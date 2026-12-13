import { state } from '../state.js';
import { HERO_SCENES } from '../i18n.js';

export function escapeHtml(str) {
  return String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

export function soapstoneSvg(variant = 0) {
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

export function tornEdge(fillColor, idSuffix, flip = false) {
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

export function bonfireEffects(mode = 'hero') {
  if (mode === 'hero') {
    const scene = HERO_SCENES.find((s) => s.id === state.heroScene) || HERO_SCENES[0];

    // Особая композиция для Багрового Портала: компактные язычки огня на пламени + вихрь + луна и гроза
    if (scene.portalFx || Array.isArray(scene.sideFires)) {
      const sideFiresHtml = (scene.sideFires || [])
        .map(
          (f) => `
            <span class="flame-wisp" style="--fire-x:${f.x};--fire-y:${f.y};--fire-scale:${f.scale || 0.8};--fire-dur:${f.dur || '1.3s'};--fire-delay:${f.delay || '0s'};" aria-hidden="true"></span>
            <span class="flame-wisp flame-wisp--core" style="--fire-x:${f.x};--fire-y:${f.y};--fire-scale:${f.scale || 0.8};--fire-dur:${f.dur || '1.3s'};--fire-delay:${f.delay || '0s'};" aria-hidden="true"></span>`
        )
        .join('');

      const moonHtml = scene.moonFx
        ? `
          <div class="portal-moon-glow" style="--moon-x:${scene.moonFx.x};--moon-y:${scene.moonFx.y};" aria-hidden="true"></div>`
        : '';

      const stormHtml = scene.stormFx
        ? `
          <div class="portal-storm-sky" aria-hidden="true"></div>
          <div class="portal-storm-flash portal-storm-flash--right" aria-hidden="true"></div>
          <div class="portal-storm-flash portal-storm-flash--left" aria-hidden="true"></div>
          <svg class="portal-storm-bolt" viewBox="0 0 120 180" fill="none" aria-hidden="true">
            <path d="M68 2 L54 44 L72 48 L48 98 L62 102 L36 168" stroke="#e4f2ff" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" />
            <path d="M54 44 L36 68 M48 98 L28 118" stroke="#a8ceff" stroke-width="1.3" stroke-linecap="round" />
          </svg>`
        : '';

      const portalHtml = scene.portalFx
        ? `
          <div class="portal-vortex-fx" style="--portal-x:${scene.portalFx.x};--portal-y:${scene.portalFx.y};" aria-hidden="true">
            <div class="portal-rift-aura"></div>
            <div class="portal-rift-swirl"></div>
            <div class="portal-rift-swirl portal-rift-swirl--inner"></div>
            <div class="portal-rift-ripple"></div>
            <div class="portal-rift-ripple portal-rift-ripple--delayed"></div>
            <div class="portal-rift-core"></div>
          </div>`
        : '';

      const sideEmbers = [
        // Угольки из левых язычков пламени
        { left: 8.4, startY: 24, size: 2.8, dur: 3.8, delay: 0.1, sway: 16, drift: 22, alt: false, soft: false },
        { left: 10.4, startY: 26, size: 3.6, dur: 4.9, delay: 1.1, sway: 22, drift: 28, alt: true, soft: true },
        { left: 13.4, startY: 24, size: 2.6, dur: 3.5, delay: 0.6, sway: 14, drift: 18, alt: false, soft: false },
        { left: 15.2, startY: 21, size: 2.4, dur: 3.2, delay: 1.9, sway: 12, drift: -12, alt: true, soft: false },
        { left: 21.3, startY: 36, size: 3.2, dur: 4.4, delay: 1.4, sway: 18, drift: 22, alt: false, soft: false },
        { left: 29.8, startY: 38, size: 3.0, dur: 4.1, delay: 2.5, sway: 18, drift: 16, alt: true, soft: true },
        { left: 35.8, startY: 42, size: 2.6, dur: 3.7, delay: 0.4, sway: 14, drift: 16, alt: false, soft: false },
        { left: 11.2, startY: 27, size: 2.5, dur: 4.0, delay: 2.8, sway: 16, drift: 24, alt: true, soft: false },
        // Угольки из правых язычков пламени
        { left: 64.3, startY: 41, size: 2.6, dur: 3.8, delay: 0.5, sway: -14, drift: -16, alt: true, soft: false },
        { left: 70.5, startY: 38, size: 3.2, dur: 4.5, delay: 1.6, sway: -18, drift: -20, alt: false, soft: true },
        { left: 78.7, startY: 36, size: 3.0, dur: 4.2, delay: 0.8, sway: -18, drift: -22, alt: true, soft: false },
        { left: 85.4, startY: 22, size: 2.4, dur: 3.3, delay: 2.1, sway: -12, drift: 12, alt: false, soft: false },
        { left: 88.8, startY: 26, size: 3.6, dur: 4.8, delay: 1.3, sway: -22, drift: -28, alt: true, soft: true },
        { left: 91.2, startY: 25, size: 2.8, dur: 3.9, delay: 0.2, sway: -16, drift: -22, alt: false, soft: false },
        { left: 87.6, startY: 27, size: 2.5, dur: 4.1, delay: 2.9, sway: -16, drift: -20, alt: true, soft: false },
        { left: 72.0, startY: 37, size: 2.8, dur: 4.3, delay: 2.3, sway: -14, drift: -18, alt: false, soft: false },
        // Багровые искры из самого портала
        { left: 47.4, startY: 46, size: 2.8, dur: 4.2, delay: 0.2, sway: -16, drift: -22, alt: false, soft: false, portal: true },
        { left: 49.0, startY: 50, size: 3.6, dur: 4.9, delay: 1.6, sway: 20, drift: 16, alt: true, soft: true, portal: true },
        { left: 50.2, startY: 44, size: 2.6, dur: 3.7, delay: 0.9, sway: -12, drift: 18, alt: false, soft: false, portal: true },
        { left: 51.5, startY: 48, size: 3.4, dur: 4.6, delay: 2.4, sway: 18, drift: -16, alt: true, soft: false, portal: true },
        { left: 52.6, startY: 45, size: 3.0, dur: 4.0, delay: 3.2, sway: 14, drift: 22, alt: false, soft: true, portal: true },
        { left: 48.5, startY: 53, size: 2.4, dur: 3.4, delay: 2.8, sway: -18, drift: -12, alt: true, soft: false, portal: true },
      ];

      return `
        ${moonHtml}
        ${stormHtml}
        ${sideFiresHtml}
        ${portalHtml}
        <div class="ember-field" aria-hidden="true">
          ${sideEmbers
            .map(
              (e) =>
                `<span class="ember ${e.alt ? 'ember--alt' : ''} ${e.soft ? 'ember--soft' : ''} ${e.portal ? 'ember--portal' : ''}" style="left:${e.left}%;--start-y:${e.startY}%;width:${e.size}px;height:${e.size}px;--dur:${e.dur}s;--delay:${e.delay}s;--sway:${e.sway}px;--drift:${e.drift}px;"></span>`
            )
            .join('')}
        </div>`;
    }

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

export function crestIcon(sizeClass = 'w-6 h-6') {
  return `
    <svg class="${sizeClass}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round">
      <path d="M12 2L14.5 9.5L12 12L9.5 9.5L12 2Z" />
      <path d="M12 12V22" />
      <path d="M7 15H17" />
      <path d="M9 19L12 22L15 19" />
    </svg>`;
}

