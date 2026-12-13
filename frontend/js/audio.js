// Музыкальная тема и мягкие фортепианные звуки интерфейса в тональности C# minor

const TRACK_URL = '/assets/audio/theme.mp3';

// Ноты до-диез минора (C# minor), совпадающие с настроением фонового трека
const HOVER_NOTES = [659.25, 739.99, 830.61, 554.37, 493.88]; // E5, F#5, G#5, C#5, B4
const CLICK_NOTES = [277.18, 329.63, 415.3]; // C#4, E4, G#4

class SoundEngine {
  constructor() {
    this.ctx = null;
    this.masterGain = null;
    this.sfxGain = null;
    this.reverbNode = null;
    this.reverbGain = null;

    this.track = null;
    this.fadeTimer = null;
    this.isPlayingAmbience = false;

    this.ambienceVolume = 0.45;
    this.sfxVolume = 0.6;

    this.hoverIdx = 0;
    this.clickIdx = 0;
    this.lastHoverAt = 0;
    this.lastSfxAt = 0;
    this.unlocked = false;
  }

  ensureContext(allowCreate = true) {
    if (!this.ctx) {
      if (!allowCreate) return null;
      const AudioCtx = window.AudioContext || window.webkitAudioContext;
      if (!AudioCtx) return null;

      this.ctx = new AudioCtx();
      this.masterGain = this.ctx.createGain();
      this.sfxGain = this.ctx.createGain();
      this.sfxGain.gain.value = this.sfxVolume;

      // Лёгкий тёмный зальный ревербератор для фортепианного послезвучия
      this.reverbNode = this.ctx.createConvolver();
      this.reverbNode.buffer = this.createHallImpulse(this.ctx, 1.35, 2.6);
      this.reverbGain = this.ctx.createGain();
      this.reverbGain.gain.value = 0.3;

      this.sfxGain.connect(this.masterGain);
      this.sfxGain.connect(this.reverbNode);
      this.reverbNode.connect(this.reverbGain);
      this.reverbGain.connect(this.masterGain);
      this.masterGain.connect(this.ctx.destination);
    }

    if (this.ctx.state === 'suspended') {
      this.ctx.resume().then(() => {
        this.unlocked = true;
      }).catch(() => {});
    } else if (this.ctx.state === 'running') {
      this.unlocked = true;
    }

    return this.ctx;
  }

  unlock() {
    const ctx = this.ensureContext(true);
    if (ctx && ctx.state === 'running') {
      this.unlocked = true;
    }
  }

  createHallImpulse(ctx, seconds, decay) {
    const length = Math.floor(ctx.sampleRate * seconds);
    const impulse = ctx.createBuffer(2, length, ctx.sampleRate);
    for (let ch = 0; ch < 2; ch++) {
      const data = impulse.getChannelData(ch);
      let lp = 0;
      for (let i = 0; i < length; i++) {
        const env = Math.pow(1 - i / length, decay);
        const white = Math.random() * 2 - 1;
        // Тёплый lowpass-хвост без резкого шипения
        lp = lp * 0.78 + white * 0.22;
        data[i] = lp * env;
      }
    }
    return impulse;
  }

  ensureTrack() {
    if (!this.track) {
      this.track = new Audio(TRACK_URL);
      this.track.loop = true;
      this.track.preload = 'metadata';
      this.track.volume = 0;
    }
    return this.track;
  }

  clearFade() {
    if (this.fadeTimer) {
      clearInterval(this.fadeTimer);
      this.fadeTimer = null;
    }
  }

  fadeTrackTo(targetVol, durationMs, onDone) {
    const audio = this.ensureTrack();
    this.clearFade();
    const clampedTarget = Math.max(0, Math.min(1, targetVol));
    const startVol = audio.volume;
    const steps = Math.max(1, Math.round(durationMs / 25));
    let step = 0;

    this.fadeTimer = setInterval(() => {
      step += 1;
      const ratio = Math.min(1, step / steps);
      // Плавная кривая затухания/нарастания
      const eased = ratio * (2 - ratio);
      audio.volume = Math.max(0, Math.min(1, startVol + (clampedTarget - startVol) * eased));
      if (step >= steps) {
        this.clearFade();
        audio.volume = clampedTarget;
        if (onDone) onDone();
      }
    }, 25);
  }

  setVolumes(ambiencePct, sfxPct) {
    this.ambienceVolume = Math.max(0, Math.min(1, ambiencePct / 100));
    this.sfxVolume = Math.max(0, Math.min(1, sfxPct / 100));

    if (this.track && this.isPlayingAmbience) {
      this.clearFade();
      this.track.volume = this.ambienceVolume;
    }
    if (this.sfxGain && this.ctx) {
      this.sfxGain.gain.setTargetAtTime(this.sfxVolume, this.ctx.currentTime, 0.04);
    }
  }

  startBonfire() {
    const audio = this.ensureTrack();
    this.isPlayingAmbience = true;
    audio.volume = Math.min(audio.volume, this.ambienceVolume);
    const playPromise = audio.play();
    if (playPromise && typeof playPromise.then === 'function') {
      playPromise
        .then(() => {
          if (this.isPlayingAmbience) {
            this.fadeTrackTo(this.ambienceVolume, 850);
          }
        })
        .catch(() => {
          this.isPlayingAmbience = false;
        });
    } else {
      this.fadeTrackTo(this.ambienceVolume, 850);
    }
  }

  stopBonfire() {
    this.isPlayingAmbience = false;
    if (!this.track) return;
    this.fadeTrackTo(0, 420, () => {
      if (!this.isPlayingAmbience && this.track) {
        this.track.pause();
      }
    });
  }

  toggleBonfire() {
    if (this.isPlayingAmbience) {
      this.stopBonfire();
    } else {
      this.startBonfire();
    }
    return this.isPlayingAmbience;
  }

  startMusic() {
    this.startBonfire();
  }

  stopMusic() {
    this.stopBonfire();
  }

  toggleMusic() {
    return this.toggleBonfire();
  }

  // Мягкая нота войлочного пианино (felt piano) с затуханием обертонов
  playPianoNote(freq, { delay = 0, velocity = 0.1, duration = 0.4, brightness = 1500, requireRunning = false } = {}) {
    if (this.sfxVolume <= 0.01) return;
    const ctx = this.ensureContext(!requireRunning);
    if (!ctx) return;
    if (requireRunning && ctx.state !== 'running') return;

    const start = ctx.currentTime + delay;
    const stop = start + duration + 0.06;

    const filter = ctx.createBiquadFilter();
    filter.type = 'lowpass';
    filter.frequency.setValueAtTime(brightness, start);
    filter.frequency.exponentialRampToValueAtTime(Math.max(260, brightness * 0.28), start + duration);
    filter.Q.value = 0.7;

    const env = ctx.createGain();
    env.gain.setValueAtTime(0.0001, start);
    env.gain.linearRampToValueAtTime(velocity, start + 0.009);
    env.gain.exponentialRampToValueAtTime(velocity * 0.35, start + duration * 0.32);
    env.gain.exponentialRampToValueAtTime(0.0001, start + duration);

    const partials = [
      { mult: 1, gain: 0.72, type: 'sine' },
      { mult: 1.0018, gain: 0.16, type: 'sine' },
      { mult: 2, gain: 0.2, type: 'triangle' },
      { mult: 3, gain: 0.055, type: 'sine' },
    ];

    partials.forEach((p) => {
      const osc = ctx.createOscillator();
      const g = ctx.createGain();
      osc.type = p.type;
      osc.frequency.setValueAtTime(freq * p.mult, start);
      g.gain.value = p.gain;
      osc.connect(g);
      g.connect(filter);
      osc.start(start);
      osc.stop(stop);
    });

    filter.connect(env);
    env.connect(this.sfxGain);
  }

  // Лёгкое касание высокой клавиши при наведении
  playHover() {
    if (this.sfxVolume <= 0.01) return;
    const now = performance.now();
    if (now - this.lastHoverAt < 75) return;
    this.lastHoverAt = now;

    // До первого клика браузер не разблокирует AudioContext — не спамим предупреждения
    if (!this.ctx || this.ctx.state !== 'running') return;

    const note = HOVER_NOTES[this.hoverIdx % HOVER_NOTES.length];
    this.hoverIdx += 1;
    this.playPianoNote(note, {
      velocity: 0.036,
      duration: 0.22,
      brightness: 1200,
      requireRunning: true,
    });
  }

  // Обычное нажатие на кнопку/ссылку
  playClick() {
    if (this.sfxVolume <= 0.01) return;
    const now = performance.now();
    if (now - this.lastSfxAt < 55) return;
    this.lastSfxAt = now;

    this.unlock();
    const note = CLICK_NOTES[this.clickIdx % CLICK_NOTES.length];
    this.clickIdx += 1;
    this.playPianoNote(note, {
      velocity: 0.1,
      duration: 0.36,
      brightness: 1450,
    });
  }

  // Выбор карточки, опции, героя или руны
  playSelect() {
    if (this.sfxVolume <= 0.01) return;
    const now = performance.now();
    if (now - this.lastSfxAt < 55) return;
    this.lastSfxAt = now;

    this.unlock();
    this.playPianoNote(329.63, { delay: 0, velocity: 0.085, duration: 0.34, brightness: 1350 }); // E4
    this.playPianoNote(415.3, { delay: 0.038, velocity: 0.095, duration: 0.48, brightness: 1600 }); // G#4
  }

  // Подтверждение / важное действие (начать игру, сохранить героя, чекпоинт)
  playConfirm() {
    if (this.sfxVolume <= 0.01) return;
    this.lastSfxAt = performance.now();
    this.unlock();
    const chord = [277.18, 415.3, 659.25]; // C#4 - G#4 - E5
    chord.forEach((freq, i) => {
      this.playPianoNote(freq, {
        delay: i * 0.055,
        velocity: 0.11 - i * 0.012,
        duration: 1.05,
        brightness: 1750,
      });
    });
  }

  playChime() {
    this.playConfirm();
  }

  // Назад / отмена / закрытие / удаление
  playBack() {
    if (this.sfxVolume <= 0.01) return;
    const now = performance.now();
    if (now - this.lastSfxAt < 55) return;
    this.lastSfxAt = now;

    this.unlock();
    this.playPianoNote(329.63, { delay: 0, velocity: 0.08, duration: 0.24, brightness: 1050 }); // E4
    this.playPianoNote(277.18, { delay: 0.045, velocity: 0.09, duration: 0.34, brightness: 900 }); // C#4
  }

  // Приглушённый тёмный аккорд для ошибок
  playError() {
    if (this.sfxVolume <= 0.01) return;
    this.lastSfxAt = performance.now();
    this.unlock();
    this.playPianoNote(138.59, { delay: 0, velocity: 0.12, duration: 0.42, brightness: 520 }); // C#3
    this.playPianoNote(146.83, { delay: 0.025, velocity: 0.1, duration: 0.4, brightness: 460 }); // D3
  }

  // Глубокий траурный аккорд для экрана «ВЫ ПОГИБЛИ» (C# minor low dirge)
  playDeath() {
    if (this.sfxVolume <= 0.01) return;
    this.lastSfxAt = performance.now();
    this.unlock();
    this.playPianoNote(69.3, { delay: 0, velocity: 0.22, duration: 2.6, brightness: 360 }); // C#2
    this.playPianoNote(103.83, { delay: 0.08, velocity: 0.16, duration: 2.4, brightness: 420 }); // G#2
    this.playPianoNote(138.59, { delay: 0.16, velocity: 0.13, duration: 2.2, brightness: 480 }); // C#3
    this.playPianoNote(146.83, { delay: 0.28, velocity: 0.08, duration: 1.9, brightness: 380 }); // D3 tension
  }

  // Глубокий атмосферный звон открытия новой локации / раскрытия гримуара
  playLocationChime() {
    if (this.sfxVolume <= 0.01) return;
    this.lastSfxAt = performance.now();
    this.unlock();
    this.playPianoNote(138.59, { delay: 0, velocity: 0.14, duration: 1.8, brightness: 760 }); // C#3
    this.playPianoNote(207.65, { delay: 0.09, velocity: 0.11, duration: 1.7, brightness: 980 }); // G#3
    this.playPianoNote(329.63, { delay: 0.2, velocity: 0.09, duration: 1.9, brightness: 1350 }); // E4
  }

  // Тёплый аккорд «КОСТЁР ЗАЖЖЁН» (вспышка пламени + светлый мажорный отзвук)
  playBonfireLit() {
    if (this.sfxVolume <= 0.01) return;
    this.lastSfxAt = performance.now();
    const ctx = this.ensureContext(true);
    if (ctx) {
      const now = ctx.currentTime;
      const dur = 0.55;
      const buf = ctx.createBuffer(1, Math.floor(ctx.sampleRate * dur), ctx.sampleRate);
      const ch = buf.getChannelData(0);
      for (let i = 0; i < ch.length; i++) {
        const env = Math.sin((i / ch.length) * Math.PI) * Math.exp(-i / (ch.length * 0.65));
        ch[i] = (Math.random() * 2 - 1) * env;
      }
      const src = ctx.createBufferSource();
      src.buffer = buf;
      const lp = ctx.createBiquadFilter();
      lp.type = 'lowpass';
      lp.frequency.setValueAtTime(340, now);
      lp.frequency.exponentialRampToValueAtTime(1150, now + 0.14);
      lp.frequency.exponentialRampToValueAtTime(220, now + dur);
      const g = ctx.createGain();
      g.gain.value = 0.2;
      src.connect(lp);
      lp.connect(g);
      g.connect(this.sfxGain);
      src.start(now);
    }
    this.playPianoNote(138.59, { delay: 0.04, velocity: 0.15, duration: 2.1, brightness: 920 }); // C#3
    this.playPianoNote(207.65, { delay: 0.11, velocity: 0.12, duration: 2.0, brightness: 1200 }); // G#3
    this.playPianoNote(277.18, { delay: 0.18, velocity: 0.11, duration: 1.9, brightness: 1550 }); // C#4
    this.playPianoNote(349.23, { delay: 0.26, velocity: 0.095, duration: 2.2, brightness: 1850 }); // F4 (Picardy glow)
  }

  // Короткий звонкий отзвук получения предмета / способности
  playLootPopup() {
    if (this.sfxVolume <= 0.01) return;
    this.lastSfxAt = performance.now();
    this.unlock();
    this.playPianoNote(415.3, { delay: 0, velocity: 0.095, duration: 0.45, brightness: 1650 }); // G#4
    this.playPianoNote(554.37, { delay: 0.075, velocity: 0.11, duration: 0.85, brightness: 2050 }); // C#5
  }

  // Мягкий перекат кости + минорный обертон
  playDice() {
    if (this.sfxVolume <= 0.01) return;
    this.lastSfxAt = performance.now();
    const ctx = this.ensureContext(true);
    if (!ctx) return;

    const now = ctx.currentTime;
    [0, 0.055, 0.115].forEach((offset, idx) => {
      const dur = 0.028;
      const buf = ctx.createBuffer(1, Math.floor(ctx.sampleRate * dur), ctx.sampleRate);
      const ch = buf.getChannelData(0);
      for (let i = 0; i < ch.length; i++) {
        ch[i] = (Math.random() * 2 - 1) * Math.exp(-i / (ch.length * 0.28));
      }
      const src = ctx.createBufferSource();
      src.buffer = buf;

      const bp = ctx.createBiquadFilter();
      bp.type = 'bandpass';
      bp.frequency.value = 520 + idx * 180;
      bp.Q.value = 2.1;

      const g = ctx.createGain();
      g.gain.value = 0.14 - idx * 0.02;

      src.connect(bp);
      bp.connect(g);
      g.connect(this.sfxGain);
      src.start(now + offset);
    });

    this.playPianoNote(415.3, { delay: 0.15, velocity: 0.085, duration: 0.55, brightness: 1300 });
  }
}

export const sound = new SoundEngine();
