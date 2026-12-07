class SoundEngine {
  constructor() {
    this.ctx = null;
    this.masterGain = null;
    this.ambienceGain = null;
    this.sfxGain = null;
    this.isPlayingAmbience = false;
    this.crackleTimer = null;
    this.noiseNode = null;
    this.ambienceVolume = 0.45;
    this.sfxVolume = 0.6;
  }

  ensureContext() {
    if (!this.ctx) {
      const AudioCtx = window.AudioContext || window.webkitAudioContext;
      if (!AudioCtx) return null;
      this.ctx = new AudioCtx();
      this.masterGain = this.ctx.createGain();
      this.ambienceGain = this.ctx.createGain();
      this.sfxGain = this.ctx.createGain();

      this.ambienceGain.gain.value = this.ambienceVolume;
      this.sfxGain.gain.value = this.sfxVolume;

      this.ambienceGain.connect(this.masterGain);
      this.sfxGain.connect(this.masterGain);
      this.masterGain.connect(this.ctx.destination);
    }
    if (this.ctx.state === 'suspended') {
      this.ctx.resume().catch(() => {});
    }
    return this.ctx;
  }

  setVolumes(ambiencePct, sfxPct) {
    this.ambienceVolume = Math.max(0, Math.min(1, ambiencePct / 100));
    this.sfxVolume = Math.max(0, Math.min(1, sfxPct / 100));
    if (this.ambienceGain && this.ctx) {
      this.ambienceGain.gain.setTargetAtTime(this.ambienceVolume, this.ctx.currentTime, 0.08);
    }
    if (this.sfxGain && this.ctx) {
      this.sfxGain.gain.setTargetAtTime(this.sfxVolume, this.ctx.currentTime, 0.05);
    }
  }

  startBonfire() {
    const ctx = this.ensureContext();
    if (!ctx || this.isPlayingAmbience) return;
    this.isPlayingAmbience = true;

    // Мягкий низкий гул пламени (фильтрованный шум)
    const bufferSize = ctx.sampleRate * 2;
    const buffer = ctx.createBuffer(1, bufferSize, ctx.sampleRate);
    const data = buffer.getChannelData(0);
    let lastOut = 0;
    for (let i = 0; i < bufferSize; i++) {
      const white = Math.random() * 2 - 1;
      data[i] = (lastOut + 0.03 * white) / 1.03;
      lastOut = data[i];
      data[i] *= 2.8;
    }

    const noise = ctx.createBufferSource();
    noise.buffer = buffer;
    noise.loop = true;

    const filter = ctx.createBiquadFilter();
    filter.type = 'lowpass';
    filter.frequency.value = 260;

    const rumbleGain = ctx.createGain();
    rumbleGain.gain.value = 0.35;

    noise.connect(filter);
    filter.connect(rumbleGain);
    rumbleGain.connect(this.ambienceGain);
    noise.start();
    this.noiseNode = noise;

    // Случайные потрескивания углей
    const scheduleCrackle = () => {
      if (!this.isPlayingAmbience) return;
      this.playCrackle();
      const nextMs = 140 + Math.random() * 520;
      this.crackleTimer = setTimeout(scheduleCrackle, nextMs);
    };
    scheduleCrackle();
  }

  stopBonfire() {
    this.isPlayingAmbience = false;
    if (this.crackleTimer) {
      clearTimeout(this.crackleTimer);
      this.crackleTimer = null;
    }
    if (this.noiseNode) {
      try {
        this.noiseNode.stop();
      } catch {
        // already stopped
      }
      this.noiseNode.disconnect();
      this.noiseNode = null;
    }
  }

  toggleBonfire() {
    if (this.isPlayingAmbience) {
      this.stopBonfire();
    } else {
      this.startBonfire();
    }
    return this.isPlayingAmbience;
  }

  playCrackle() {
    if (!this.ctx || !this.ambienceGain || this.ambienceVolume <= 0.01) return;
    const now = this.ctx.currentTime;
    const dur = 0.015 + Math.random() * 0.025;
    const buf = this.ctx.createBuffer(1, Math.floor(this.ctx.sampleRate * dur), this.ctx.sampleRate);
    const ch = buf.getChannelData(0);
    for (let i = 0; i < ch.length; i++) {
      ch[i] = (Math.random() * 2 - 1) * Math.exp(-i / (ch.length * 0.35));
    }

    const src = this.ctx.createBufferSource();
    src.buffer = buf;

    const bp = this.ctx.createBiquadFilter();
    bp.type = 'bandpass';
    bp.frequency.value = 1200 + Math.random() * 2400;
    bp.Q.value = 1.8;

    const g = this.ctx.createGain();
    g.gain.value = 0.08 + Math.random() * 0.14;

    src.connect(bp);
    bp.connect(g);
    g.connect(this.ambienceGain);
    src.start(now);
  }

  playClick() {
    if (this.sfxVolume <= 0.01) return;
    const ctx = this.ensureContext();
    if (!ctx) return;

    const now = ctx.currentTime;
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = 'triangle';
    osc.frequency.setValueAtTime(190, now);
    osc.frequency.exponentialRampToValueAtTime(75, now + 0.07);

    gain.gain.setValueAtTime(0.18, now);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.08);

    osc.connect(gain);
    gain.connect(this.sfxGain);
    osc.start(now);
    osc.stop(now + 0.09);
  }

  playChime() {
    if (this.sfxVolume <= 0.01) return;
    const ctx = this.ensureContext();
    if (!ctx) return;

    const now = ctx.currentTime;
    [330, 495].forEach((freq, i) => {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(freq, now + i * 0.05);

      gain.gain.setValueAtTime(0.11, now + i * 0.05);
      gain.gain.exponentialRampToValueAtTime(0.001, now + 0.38 + i * 0.05);

      osc.connect(gain);
      gain.connect(this.sfxGain);
      osc.start(now + i * 0.05);
      osc.stop(now + 0.45 + i * 0.05);
    });
  }
}

export const sound = new SoundEngine();
