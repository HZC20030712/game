/**
 * 100% Web Audio API procedural sound synthesizer for GTA Miami Open World.
 * Zero external audio files, zero React imports.
 * Auto-unlocks cleanly on first user pointer/key gesture, supports mute and
 * suspend()/resume() when entering/exiting embedded D1 games.
 */

export interface AudioFrameState {
  dt: number;
  simTime: number;
  inVehicle: boolean;
  /** Engine RPM (800..7200) */
  rpm: number;
  /** Current transmission gear ('R' | 1..5) */
  gear: 'R' | 1 | 2 | 3 | 4 | 5 | number;
  /** Throttle input 0..1 */
  throttle: number;
  /** Vehicle or player speed */
  speed: number;
  /** Lateral tire slip / drift intensity 0..1 */
  driftIntensity: number;
  /** Wanted level 0..5 */
  wantedStars: number;
  /** World distance to nearest active police unit (optional, defaults to 14) */
  policeDistance?: number;
  /** Proximity to Miami beach / ocean 0..1 (optional, defaults to 0.45) */
  oceanProximity?: number;
  /** Optional automatic footstep pacing when on foot */
  isWalking?: boolean;
  isSprinting?: boolean;
}

// 80s Miami Synthwave bass progression (Am - F - C - G) in Hz
const SYNTH_BASS_NOTES = [
  110.0, 110.0, 110.0, 110.0, 110.0, 110.0, 130.81, 123.47,
  87.31, 87.31, 87.31, 87.31, 87.31, 87.31, 98.0, 87.31,
  130.81, 130.81, 130.81, 130.81, 130.81, 130.81, 146.83, 130.81,
  98.0, 98.0, 98.0, 98.0, 98.0, 98.0, 110.0, 123.47,
];

// Shimmering 80s arpeggio notes in Hz (octave up)
const SYNTH_ARP_NOTES = [
  440.0, 523.25, 659.25, 523.25, 440.0, 659.25, 587.33, 523.25,
  349.23, 440.0, 523.25, 440.0, 349.23, 523.25, 493.88, 440.0,
  523.25, 659.25, 783.99, 659.25, 523.25, 783.99, 659.25, 587.33,
  392.0, 493.88, 587.33, 493.88, 392.0, 587.33, 659.25, 493.88,
];

export class AudioSynth {
  private ctx: AudioContext | null = null;
  private master: GainNode | null = null;

  // Noise buffers
  private whiteNoise: AudioBuffer | null = null;
  private pinkNoise: AudioBuffer | null = null;

  // Engine continuous loop nodes
  private engineMain: OscillatorNode | null = null;
  private engineSub: OscillatorNode | null = null;
  private engineHarm: OscillatorNode | null = null;
  private engineFilter: BiquadFilterNode | null = null;
  private engineGain: GainNode | null = null;

  // Tire drift screech continuous loop nodes
  private driftSrc: AudioBufferSourceNode | null = null;
  private driftFilter1: BiquadFilterNode | null = null;
  private driftFilter2: BiquadFilterNode | null = null;
  private driftGain: GainNode | null = null;

  // Police siren continuous loop nodes
  private sirenOsc1: OscillatorNode | null = null;
  private sirenOsc2: OscillatorNode | null = null;
  private sirenLfo: OscillatorNode | null = null;
  private sirenGain: GainNode | null = null;

  // Ocean surf continuous loop nodes
  private surfSrc: AudioBufferSourceNode | null = null;
  private surfLfo: OscillatorNode | null = null;
  private surfGain: GainNode | null = null;

  // State
  private muted = false;
  private suspended = false;
  private musicEnabled = true;
  private disposed = false;
  private unlocked = false;

  // Gear shift & sequencer accumulators
  private lastGear: 'R' | 1 | 2 | 3 | 4 | 5 | number = 1;
  private shiftDipTimer = 0;
  private footstepTimer = 0;
  private synthStepAccum = 0;
  private synthStepIndex = 0;

  private readonly boundUnlock = () => {
    this.unlock();
  };
  private unlockTarget: EventTarget | null = null;

  constructor(autoAttachWindowUnlock = true) {
    if (autoAttachWindowUnlock && typeof window !== 'undefined') {
      this.attachAutoUnlock(window);
    }
  }

  attachAutoUnlock(target: EventTarget) {
    this.detachAutoUnlock();
    this.unlockTarget = target;
    target.addEventListener('pointerdown', this.boundUnlock, { passive: true });
    target.addEventListener('keydown', this.boundUnlock, { passive: true });
    target.addEventListener('touchstart', this.boundUnlock, { passive: true });
  }

  private detachAutoUnlock() {
    if (!this.unlockTarget) return;
    this.unlockTarget.removeEventListener('pointerdown', this.boundUnlock);
    this.unlockTarget.removeEventListener('keydown', this.boundUnlock);
    this.unlockTarget.removeEventListener('touchstart', this.boundUnlock);
    this.unlockTarget = null;
  }

  private getAudioContextCtor(): typeof AudioContext | null {
    if (typeof window === 'undefined') return null;
    const w = window as unknown as {
      AudioContext?: typeof AudioContext;
      webkitAudioContext?: typeof AudioContext;
    };
    return w.AudioContext ?? w.webkitAudioContext ?? null;
  }

  /**
   * Initializes and resumes the AudioContext cleanly on a user gesture.
   */
  unlock() {
    if (this.disposed) return;

    if (!this.ctx) {
      const Ctor = this.getAudioContextCtor();
      if (!Ctor) return;
      try {
        this.ctx = new Ctor();
        this.setupGraph(this.ctx);
      } catch {
        this.ctx = null;
        return;
      }
    }

    if (this.ctx && !this.suspended && this.ctx.state === 'suspended') {
      void this.ctx
        .resume()
        .then(() => {
          this.unlocked = true;
          this.detachAutoUnlock();
        })
        .catch(() => {
          // Ignore autoplay restriction until next gesture
        });
    } else if (this.ctx && this.ctx.state === 'running') {
      this.unlocked = true;
      this.detachAutoUnlock();
    }
  }

  private setupGraph(ctx: AudioContext) {
    // Master chain: masterGain -> dynamics compressor -> destination
    const master = ctx.createGain();
    master.gain.value = this.muted ? 0 : 0.42;

    const compressor = ctx.createDynamicsCompressor();
    compressor.threshold.value = -14;
    compressor.knee.value = 18;
    compressor.ratio.value = 6;
    compressor.attack.value = 0.004;
    compressor.release.value = 0.12;

    master.connect(compressor);
    compressor.connect(ctx.destination);

    this.master = master;

    // Pre-generate 2s white & pink noise buffers
    const sr = ctx.sampleRate;
    const len = sr * 2;
    this.whiteNoise = ctx.createBuffer(1, len, sr);
    const wData = this.whiteNoise.getChannelData(0);
    for (let i = 0; i < len; i++) {
      wData[i] = Math.random() * 2 - 1;
    }

    this.pinkNoise = ctx.createBuffer(1, len, sr);
    const pData = this.pinkNoise.getChannelData(0);
    let b0 = 0, b1 = 0, b2 = 0, b3 = 0, b4 = 0, b5 = 0, b6 = 0;
    for (let i = 0; i < len; i++) {
      const white = Math.random() * 2 - 1;
      b0 = 0.99886 * b0 + white * 0.0555179;
      b1 = 0.99332 * b1 + white * 0.0750759;
      b2 = 0.96900 * b2 + white * 0.1538520;
      b3 = 0.86650 * b3 + white * 0.3104856;
      b4 = 0.55000 * b4 + white * 0.5329522;
      b5 = -0.7616 * b5 - white * 0.0168980;
      pData[i] = (b0 + b1 + b2 + b3 + b4 + b5 + b6 + white * 0.5362) * 0.08;
      b6 = white * 0.115926;
    }

    // ── 1. Vehicle Engine Synth (sawtooth + sub triangle + harmonic -> lowpass -> gain) ──
    const engineFilter = ctx.createBiquadFilter();
    engineFilter.type = 'lowpass';
    engineFilter.frequency.value = 260;
    engineFilter.Q.value = 2.4;

    const engineGain = ctx.createGain();
    engineGain.gain.value = 0;

    const engineMain = ctx.createOscillator();
    engineMain.type = 'sawtooth';
    engineMain.frequency.value = 48;

    const engineSub = ctx.createOscillator();
    engineSub.type = 'triangle';
    engineSub.frequency.value = 24;

    const engineHarm = ctx.createOscillator();
    engineHarm.type = 'sawtooth';
    engineHarm.frequency.value = 72;

    const subGain = ctx.createGain();
    subGain.gain.value = 0.65;
    const harmGain = ctx.createGain();
    harmGain.gain.value = 0.28;

    engineMain.connect(engineFilter);
    engineSub.connect(subGain).connect(engineFilter);
    engineHarm.connect(harmGain).connect(engineFilter);
    engineFilter.connect(engineGain).connect(master);

    engineMain.start();
    engineSub.start();
    engineHarm.start();

    this.engineMain = engineMain;
    this.engineSub = engineSub;
    this.engineHarm = engineHarm;
    this.engineFilter = engineFilter;
    this.engineGain = engineGain;

    // ── 2. Tire Drift Screech (dual resonant bandpass noise) ──
    const driftSrc = ctx.createBufferSource();
    driftSrc.buffer = this.whiteNoise;
    driftSrc.loop = true;

    const driftFilter1 = ctx.createBiquadFilter();
    driftFilter1.type = 'bandpass';
    driftFilter1.frequency.value = 1420;
    driftFilter1.Q.value = 5.5;

    const driftFilter2 = ctx.createBiquadFilter();
    driftFilter2.type = 'bandpass';
    driftFilter2.frequency.value = 2780;
    driftFilter2.Q.value = 6.2;

    const driftGain = ctx.createGain();
    driftGain.gain.value = 0;

    driftSrc.connect(driftFilter1).connect(driftGain);
    driftSrc.connect(driftFilter2).connect(driftGain);
    driftGain.connect(master);
    driftSrc.start();

    this.driftSrc = driftSrc;
    this.driftFilter1 = driftFilter1;
    this.driftFilter2 = driftFilter2;
    this.driftGain = driftGain;

    // ── 3. Police Siren Wail (dual-tone LFO modulated) ──
    const sirenOsc1 = ctx.createOscillator();
    sirenOsc1.type = 'triangle';
    sirenOsc1.frequency.value = 780;

    const sirenOsc2 = ctx.createOscillator();
    sirenOsc2.type = 'sawtooth';
    sirenOsc2.frequency.value = 786;

    const sirenFilter = ctx.createBiquadFilter();
    sirenFilter.type = 'bandpass';
    sirenFilter.frequency.value = 1050;
    sirenFilter.Q.value = 1.4;

    const sirenLfo = ctx.createOscillator();
    sirenLfo.type = 'sine';
    sirenLfo.frequency.value = 0.62;

    const sirenLfoGain = ctx.createGain();
    sirenLfoGain.gain.value = 260;

    const sirenGain = ctx.createGain();
    sirenGain.gain.value = 0;

    sirenLfo.connect(sirenLfoGain);
    sirenLfoGain.connect(sirenOsc1.frequency);
    sirenLfoGain.connect(sirenOsc2.frequency);

    sirenOsc1.connect(sirenFilter);
    sirenOsc2.connect(sirenFilter);
    sirenFilter.connect(sirenGain).connect(master);

    sirenOsc1.start();
    sirenOsc2.start();
    sirenLfo.start();

    this.sirenOsc1 = sirenOsc1;
    this.sirenOsc2 = sirenOsc2;
    this.sirenLfo = sirenLfo;
    this.sirenGain = sirenGain;

    // ── 4. Subtle Miami Ocean Surf (pink noise + slow wave swell LFO) ──
    const surfSrc = ctx.createBufferSource();
    surfSrc.buffer = this.pinkNoise;
    surfSrc.loop = true;

    const surfFilter = ctx.createBiquadFilter();
    surfFilter.type = 'lowpass';
    surfFilter.frequency.value = 380;
    surfFilter.Q.value = 0.8;

    const surfLfo = ctx.createOscillator();
    surfLfo.type = 'sine';
    surfLfo.frequency.value = 0.14;

    const surfLfoGain = ctx.createGain();
    surfLfoGain.gain.value = 210;

    const surfGain = ctx.createGain();
    surfGain.gain.value = 0.04;

    surfLfo.connect(surfLfoGain).connect(surfFilter.frequency);
    surfSrc.connect(surfFilter).connect(surfGain).connect(master);

    surfSrc.start();
    surfLfo.start();

    this.surfSrc = surfSrc;
    this.surfLfo = surfLfo;
    this.surfGain = surfGain;
  }

  private isReady(): boolean {
    return !this.disposed && !this.muted && !this.suspended && !!this.ctx && this.ctx.state === 'running';
  }

  isMuted(): boolean {
    return this.muted;
  }

  setMuted(muted: boolean) {
    this.muted = muted;
    if (this.ctx && this.master) {
      this.master.gain.setTargetAtTime(muted ? 0 : 0.42, this.ctx.currentTime, 0.03);
    }
  }

  toggleMute(): boolean {
    this.setMuted(!this.muted);
    return this.muted;
  }

  isMusicEnabled(): boolean {
    return this.musicEnabled;
  }

  setMusicEnabled(enabled: boolean) {
    this.musicEnabled = enabled;
  }

  toggleMusic(): boolean {
    this.musicEnabled = !this.musicEnabled;
    return this.musicEnabled;
  }

  isUnlocked(): boolean {
    return this.unlocked;
  }

  suspend() {
    this.suspended = true;
    if (this.ctx && this.ctx.state === 'running') {
      void this.ctx.suspend().catch(() => {});
    }
  }

  resume() {
    this.suspended = false;
    if (this.ctx && this.ctx.state === 'suspended') {
      void this.ctx.resume().catch(() => {});
    }
  }

  /**
   * Per-frame modulation for engine, tire screech, police siren, ocean surf,
   * 80s synthwave pulse, and optional footsteps.
   */
  update(state: AudioFrameState) {
    const ctx = this.ctx;
    if (!ctx || !this.master || this.disposed || this.suspended) return;

    const now = ctx.currentTime;
    this.master.gain.setTargetAtTime(this.muted ? 0 : 0.42, now, 0.03);

    if (ctx.state !== 'running') return;

    const dt = Math.min(0.1, Math.max(0, state.dt));

    // ── 1. Engine Synth + Audible Gear-Shift Drop ──
    if (state.inVehicle) {
      if (state.gear !== this.lastGear) {
        // Trigger brief throttle-lift & exhaust burble on gear shift
        this.shiftDipTimer = 0.12;
        this.lastGear = state.gear;
        this.playShiftBurble();
      }
      this.shiftDipTimer = Math.max(0, this.shiftDipTimer - dt);

      const clampedRpm = Math.max(800, Math.min(7200, state.rpm || 900));
      const rpmNorm = (clampedRpm - 800) / (7200 - 800);
      const shiftFactor = this.shiftDipTimer > 0 ? 0.78 : 1.0;

      const baseFreq = (34 + rpmNorm * 138) * shiftFactor;
      const throttle = Math.max(0, Math.min(1, state.throttle));

      this.engineMain?.frequency.setTargetAtTime(baseFreq, now, 0.035);
      this.engineSub?.frequency.setTargetAtTime(baseFreq * 0.5, now, 0.035);
      this.engineHarm?.frequency.setTargetAtTime(baseFreq * 1.5, now, 0.035);

      const cutoff = 190 + rpmNorm * 1150 + throttle * 460;
      this.engineFilter?.frequency.setTargetAtTime(cutoff, now, 0.04);

      const targetEngineGain = (0.09 + throttle * 0.095 + rpmNorm * 0.055) * shiftFactor;
      this.engineGain?.gain.setTargetAtTime(targetEngineGain, now, 0.05);
    } else {
      this.engineGain?.gain.setTargetAtTime(0, now, 0.08);
    }

    // ── 2. Tire Drift Screech ──
    const drift = state.inVehicle ? Math.max(0, Math.min(1, state.driftIntensity)) : 0;
    if (drift > 0.14) {
      const intensity = (drift - 0.14) / 0.86;
      const pitchShift = 1 + Math.min(0.4, Math.abs(state.speed) * 0.015);
      this.driftFilter1?.frequency.setTargetAtTime(1320 * pitchShift, now, 0.04);
      this.driftFilter2?.frequency.setTargetAtTime(2560 * pitchShift, now, 0.04);
      this.driftGain?.gain.setTargetAtTime(intensity * 0.14, now, 0.04);
    } else {
      this.driftGain?.gain.setTargetAtTime(0, now, 0.06);
    }

    // ── 3. Police Siren Wail (modulated by wantedStars & distance) ──
    if (state.wantedStars > 0) {
      const dist = Math.max(2, state.policeDistance ?? 14);
      const distAtten = Math.max(0.08, Math.min(1, 1 - (dist - 6) / 48));
      const starBoost = 0.55 + Math.min(5, state.wantedStars) * 0.09;
      // Faster frantic yelp at 3+ stars
      const lfoRate = state.wantedStars >= 3 ? 1.55 : 0.68;
      this.sirenLfo?.frequency.setTargetAtTime(lfoRate, now, 0.1);
      this.sirenGain?.gain.setTargetAtTime(0.085 * distAtten * starBoost, now, 0.12);
    } else {
      this.sirenGain?.gain.setTargetAtTime(0, now, 0.15);
    }

    // ── 4. Subtle Miami Ocean Surf ──
    const oceanProx = Math.max(0.15, Math.min(1, state.oceanProximity ?? 0.45));
    this.surfGain?.gain.setTargetAtTime(0.055 * oceanProx, now, 0.25);

    // ── 5. Toggleable 80s Synthwave Bass & Arpeggio Pulse (112 BPM = 0.134s per 16th) ──
    if (this.musicEnabled && !this.muted) {
      const stepDur = 60 / 112 / 4; // 16th note at 112 BPM
      this.synthStepAccum += dt;
      if (this.synthStepAccum >= stepDur) {
        this.synthStepAccum %= stepDur;
        this.triggerSynthwaveStep(this.synthStepIndex, state.inVehicle ? 1.15 : 0.85);
        this.synthStepIndex = (this.synthStepIndex + 1) % SYNTH_BASS_NOTES.length;
      }
    }

    // ── 6. Optional Auto Footsteps ──
    if (!state.inVehicle && state.isWalking) {
      this.footstepTimer -= dt;
      if (this.footstepTimer <= 0) {
        this.playFootstep(Boolean(state.isSprinting));
        this.footstepTimer = state.isSprinting ? 0.24 : 0.36;
      }
    } else {
      this.footstepTimer = Math.min(this.footstepTimer, 0.06);
    }
  }

  private playShiftBurble() {
    if (!this.isReady() || !this.ctx || !this.master || !this.pinkNoise) return;
    const ctx = this.ctx;
    const now = ctx.currentTime;
    const src = ctx.createBufferSource();
    src.buffer = this.pinkNoise;

    const filter = ctx.createBiquadFilter();
    filter.type = 'lowpass';
    filter.frequency.setValueAtTime(340, now);
    filter.frequency.exponentialRampToValueAtTime(95, now + 0.11);

    const env = ctx.createGain();
    env.gain.setValueAtTime(0.09, now);
    env.gain.exponentialRampToValueAtTime(0.001, now + 0.11);

    src.connect(filter).connect(env).connect(this.master);
    src.onended = () => {
      src.disconnect();
      filter.disconnect();
      env.disconnect();
    };
    src.start(now);
    src.stop(now + 0.12);
  }

  private triggerSynthwaveStep(step: number, energy: number) {
    if (!this.ctx || !this.master) return;
    const ctx = this.ctx;
    const now = ctx.currentTime;

    // 16th-note pulsing analog bass
    const bassFreq = SYNTH_BASS_NOTES[step];
    const osc = ctx.createOscillator();
    osc.type = 'sawtooth';
    osc.frequency.setValueAtTime(bassFreq, now);

    const filter = ctx.createBiquadFilter();
    filter.type = 'lowpass';
    filter.frequency.setValueAtTime(620 * energy, now);
    filter.frequency.exponentialRampToValueAtTime(160, now + 0.11);
    filter.Q.value = 3.2;

    const env = ctx.createGain();
    const accent = step % 4 === 0 ? 1.2 : 0.85;
    env.gain.setValueAtTime(0.048 * accent * energy, now);
    env.gain.exponentialRampToValueAtTime(0.0008, now + 0.125);

    osc.connect(filter).connect(env).connect(this.master);
    osc.onended = () => {
      osc.disconnect();
      filter.disconnect();
      env.disconnect();
    };
    osc.start(now);
    osc.stop(now + 0.13);

    // Shimmering 80s arpeggio on every even 16th (8th note pulse)
    if (step % 2 === 0) {
      const arpFreq = SYNTH_ARP_NOTES[step];
      const aOsc = ctx.createOscillator();
      aOsc.type = 'triangle';
      aOsc.frequency.setValueAtTime(arpFreq, now);

      const aEnv = ctx.createGain();
      aEnv.gain.setValueAtTime(0.022 * energy, now);
      aEnv.gain.exponentialRampToValueAtTime(0.0006, now + 0.2);

      aOsc.connect(aEnv).connect(this.master);
      aOsc.onended = () => {
        aOsc.disconnect();
        aEnv.disconnect();
      };
      aOsc.start(now);
      aOsc.stop(now + 0.21);
    }
  }

  // ── One-Shot SFX ──────────────────────────────────────────────────────────

  /**
   * Metallic crunch + deep sub thud for vehicle collisions.
   * @param intensity 0..1 collision force
   */
  playCollision(intensity = 0.7) {
    if (!this.isReady() || !this.ctx || !this.master || !this.whiteNoise) return;
    const ctx = this.ctx;
    const now = ctx.currentTime;
    const k = Math.max(0.15, Math.min(1, intensity));

    // Sub impact thud
    const sub = ctx.createOscillator();
    sub.type = 'sine';
    sub.frequency.setValueAtTime(115 + k * 40, now);
    sub.frequency.exponentialRampToValueAtTime(32, now + 0.18 + k * 0.1);

    const subEnv = ctx.createGain();
    subEnv.gain.setValueAtTime(0.36 * k, now);
    subEnv.gain.exponentialRampToValueAtTime(0.001, now + 0.22 + k * 0.1);

    sub.connect(subEnv).connect(this.master);
    sub.onended = () => {
      sub.disconnect();
      subEnv.disconnect();
    };
    sub.start(now);
    sub.stop(now + 0.34);

    // Metallic crunch burst
    const noise = ctx.createBufferSource();
    noise.buffer = this.whiteNoise;

    const band = ctx.createBiquadFilter();
    band.type = 'bandpass';
    band.frequency.setValueAtTime(1250 + k * 900, now);
    band.frequency.exponentialRampToValueAtTime(320, now + 0.24);
    band.Q.value = 1.8;

    const nEnv = ctx.createGain();
    nEnv.gain.setValueAtTime(0.28 * k, now);
    nEnv.gain.exponentialRampToValueAtTime(0.001, now + 0.18 + k * 0.12);

    noise.connect(band).connect(nEnv).connect(this.master);
    noise.onended = () => {
      noise.disconnect();
      band.disconnect();
      nEnv.disconnect();
    };
    noise.start(now);
    noise.stop(now + 0.32);
  }

  /**
   * Melee punch whoosh + optional meaty impact thump when hitting a target.
   */
  playPunch(hit = false) {
    if (!this.isReady() || !this.ctx || !this.master || !this.whiteNoise) return;
    const ctx = this.ctx;
    const now = ctx.currentTime;

    // Air whoosh
    const whoosh = ctx.createBufferSource();
    whoosh.buffer = this.whiteNoise;

    const wFilter = ctx.createBiquadFilter();
    wFilter.type = 'bandpass';
    wFilter.frequency.setValueAtTime(920, now);
    wFilter.frequency.exponentialRampToValueAtTime(280, now + 0.12);
    wFilter.Q.value = 1.5;

    const wEnv = ctx.createGain();
    wEnv.gain.setValueAtTime(0.16, now);
    wEnv.gain.exponentialRampToValueAtTime(0.001, now + 0.13);

    whoosh.connect(wFilter).connect(wEnv).connect(this.master);
    whoosh.onended = () => {
      whoosh.disconnect();
      wFilter.disconnect();
      wEnv.disconnect();
    };
    whoosh.start(now);
    whoosh.stop(now + 0.14);

    if (!hit) return;

    // Meaty impact thump
    const thump = ctx.createOscillator();
    thump.type = 'triangle';
    thump.frequency.setValueAtTime(175, now + 0.02);
    thump.frequency.exponentialRampToValueAtTime(48, now + 0.14);

    const tEnv = ctx.createGain();
    tEnv.gain.setValueAtTime(0.38, now + 0.02);
    tEnv.gain.exponentialRampToValueAtTime(0.001, now + 0.15);

    thump.connect(tEnv).connect(this.master);
    thump.onended = () => {
      thump.disconnect();
      tEnv.disconnect();
    };
    thump.start(now + 0.02);
    thump.stop(now + 0.16);

    // Crisp slap transient
    const slap = ctx.createBufferSource();
    slap.buffer = this.whiteNoise;

    const sFilter = ctx.createBiquadFilter();
    sFilter.type = 'highpass';
    sFilter.frequency.value = 1100;

    const sEnv = ctx.createGain();
    sEnv.gain.setValueAtTime(0.22, now + 0.02);
    sEnv.gain.exponentialRampToValueAtTime(0.001, now + 0.075);

    slap.connect(sFilter).connect(sEnv).connect(this.master);
    slap.onended = () => {
      slap.disconnect();
      sFilter.disconnect();
      sEnv.disconnect();
    };
    slap.start(now + 0.02);
    slap.stop(now + 0.085);
  }

  /**
   * Crisp pavement tap for walking or sprinting.
   */
  playFootstep(sprint = false) {
    if (!this.isReady() || !this.ctx || !this.master || !this.whiteNoise) return;
    const ctx = this.ctx;
    const now = ctx.currentTime;

    const src = ctx.createBufferSource();
    src.buffer = this.whiteNoise;

    const filter = ctx.createBiquadFilter();
    filter.type = 'bandpass';
    filter.frequency.value = (sprint ? 560 : 420) + Math.random() * 140;
    filter.Q.value = 1.6;

    const env = ctx.createGain();
    env.gain.setValueAtTime(sprint ? 0.12 : 0.075, now);
    env.gain.exponentialRampToValueAtTime(0.001, now + (sprint ? 0.055 : 0.045));

    src.connect(filter).connect(env).connect(this.master);
    src.onended = () => {
      src.disconnect();
      filter.disconnect();
      env.disconnect();
    };
    src.start(now);
    src.stop(now + 0.065);
  }

  /**
   * Heavy metallic car door latch & thud.
   */
  playCarDoor() {
    if (!this.isReady() || !this.ctx || !this.master || !this.whiteNoise) return;
    const ctx = this.ctx;
    const now = ctx.currentTime;

    // Metallic latch click
    const click = ctx.createOscillator();
    click.type = 'square';
    click.frequency.setValueAtTime(620, now);
    click.frequency.exponentialRampToValueAtTime(180, now + 0.035);

    const cEnv = ctx.createGain();
    cEnv.gain.setValueAtTime(0.14, now);
    cEnv.gain.exponentialRampToValueAtTime(0.001, now + 0.04);

    click.connect(cEnv).connect(this.master);
    click.onended = () => {
      click.disconnect();
      cEnv.disconnect();
    };
    click.start(now);
    click.stop(now + 0.045);

    // Heavy door slam thud
    const thud = ctx.createOscillator();
    thud.type = 'sine';
    thud.frequency.setValueAtTime(105, now + 0.045);
    thud.frequency.exponentialRampToValueAtTime(38, now + 0.16);

    const tEnv = ctx.createGain();
    tEnv.gain.setValueAtTime(0.32, now + 0.045);
    tEnv.gain.exponentialRampToValueAtTime(0.001, now + 0.17);

    thud.connect(tEnv).connect(this.master);
    thud.onended = () => {
      thud.disconnect();
      tEnv.disconnect();
    };
    thud.start(now + 0.045);
    thud.stop(now + 0.18);
  }

  /**
   * Bright dual-tone cash register chime.
   */
  playCash() {
    if (!this.isReady() || !this.ctx || !this.master) return;
    const ctx = this.ctx;
    const now = ctx.currentTime;
    const notes = [1046.5, 1567.98]; // C6 -> G6 bright register bell

    notes.forEach((freq, idx) => {
      const start = now + idx * 0.075;
      const osc = ctx.createOscillator();
      osc.type = 'triangle';
      osc.frequency.setValueAtTime(freq, start);

      const env = ctx.createGain();
      env.gain.setValueAtTime(0.2, start);
      env.gain.exponentialRampToValueAtTime(0.001, start + 0.22);

      osc.connect(env).connect(this.master!);
      osc.onended = () => {
        osc.disconnect();
        env.disconnect();
      };
      osc.start(start);
      osc.stop(start + 0.24);
    });
  }

  /**
   * Dramatic 80s synth brass sting when Wanted level increases.
   */
  playWantedUp() {
    if (!this.isReady() || !this.ctx || !this.master) return;
    const ctx = this.ctx;
    const now = ctx.currentTime;
    const freqs = [220, 329.63, 440]; // A3, E4, A4 minor-tension fifth power chord

    for (const f of freqs) {
      const osc = ctx.createOscillator();
      osc.type = 'sawtooth';
      osc.frequency.setValueAtTime(f * 0.96, now);
      osc.frequency.exponentialRampToValueAtTime(f, now + 0.06);

      const filter = ctx.createBiquadFilter();
      filter.type = 'lowpass';
      filter.frequency.setValueAtTime(1800, now);
      filter.frequency.exponentialRampToValueAtTime(420, now + 0.42);

      const env = ctx.createGain();
      env.gain.setValueAtTime(0.11, now);
      env.gain.exponentialRampToValueAtTime(0.001, now + 0.45);

      osc.connect(filter).connect(env).connect(this.master);
      osc.onended = () => {
        osc.disconnect();
        filter.disconnect();
        env.disconnect();
      };
      osc.start(now);
      osc.stop(now + 0.46);
    }
  }

  /**
   * Pay'n'Spray aerosol paint hiss + sparkling repair chime.
   */
  playRespray() {
    if (!this.isReady() || !this.ctx || !this.master || !this.whiteNoise) return;
    const ctx = this.ctx;
    const now = ctx.currentTime;

    // Aerosol spray hiss
    const hiss = ctx.createBufferSource();
    hiss.buffer = this.whiteNoise;

    const filter = ctx.createBiquadFilter();
    filter.type = 'bandpass';
    filter.frequency.setValueAtTime(3400, now);
    filter.Q.value = 1.4;

    const env = ctx.createGain();
    env.gain.setValueAtTime(0.001, now);
    env.gain.linearRampToValueAtTime(0.16, now + 0.05);
    env.gain.setValueAtTime(0.15, now + 0.32);
    env.gain.exponentialRampToValueAtTime(0.001, now + 0.52);

    hiss.connect(filter).connect(env).connect(this.master);
    hiss.onended = () => {
      hiss.disconnect();
      filter.disconnect();
      env.disconnect();
    };
    hiss.start(now);
    hiss.stop(now + 0.54);

    // Sparkling 3-note repair chime
    const chimeNotes = [587.33, 880.0, 1174.66]; // D5 -> A5 -> D6
    chimeNotes.forEach((freq, idx) => {
      const start = now + 0.24 + idx * 0.085;
      const osc = ctx.createOscillator();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(freq, start);

      const cEnv = ctx.createGain();
      cEnv.gain.setValueAtTime(0.16, start);
      cEnv.gain.exponentialRampToValueAtTime(0.001, start + 0.28);

      osc.connect(cEnv).connect(this.master!);
      osc.onended = () => {
        osc.disconnect();
        cEnv.disconnect();
      };
      osc.start(start);
      osc.stop(start + 0.3);
    });
  }

  dispose() {
    if (this.disposed) return;
    this.disposed = true;
    this.detachAutoUnlock();

    const stopNode = (node: AudioScheduledSourceNode | null) => {
      if (!node) return;
      try {
        node.stop();
        node.disconnect();
      } catch {
        // Ignore already stopped
      }
    };

    stopNode(this.engineMain);
    stopNode(this.engineSub);
    stopNode(this.engineHarm);
    stopNode(this.driftSrc);
    stopNode(this.sirenOsc1);
    stopNode(this.sirenOsc2);
    stopNode(this.sirenLfo);
    stopNode(this.surfSrc);
    stopNode(this.surfLfo);

    this.engineMain = null;
    this.engineSub = null;
    this.engineHarm = null;
    this.driftSrc = null;
    this.sirenOsc1 = null;
    this.sirenOsc2 = null;
    this.sirenLfo = null;
    this.surfSrc = null;
    this.surfLfo = null;

    if (this.ctx) {
      void this.ctx.close().catch(() => {});
      this.ctx = null;
    }
    this.master = null;
    this.whiteNoise = null;
    this.pinkNoise = null;
  }
}
