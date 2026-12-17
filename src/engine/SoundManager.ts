export type SoundEffectId =
  | 'ui_click'
  | 'ui_cancel'
  | 'road_build'
  | 'bridge_build'
  | 'zone_paint'
  | 'zone_clear'
  | 'service_place'
  | 'service_water'
  | 'service_power'
  | 'service_landmark'
  | 'bulldoze'
  | 'terraform_earth'
  | 'terraform_water'
  | 'building_pop'
  | 'select_entity'
  | 'select_vehicle'
  | 'select_boat'
  | 'select_aircraft'
  | 'error'
  | 'cash_chime'
  | 'thunder'
  | 'siren_police'
  | 'siren_fire'
  | 'siren_ambulance'
  | 'car_crash'
  | 'police_whistle'
  | 'stretcher_load'
  | 'hospital_arrival'
  | 'volcano_eruption';

export interface AmbienceState {
  dt: number;
  paused: boolean;
  cameraHeight: number;
  nightFactor: number;
  rainIntensity?: number;
  windStrength?: number;
  hailIntensity?: number;
  vehicleCount: number;
  boatCount: number;
  aircraftCount: number;
  population: number;
}

interface AudioPrefs {
  muted: boolean;
  volume: number;
}

const STORAGE_KEY = 'thecity_audio_v1';

const COOLDOWN_MS: Partial<Record<SoundEffectId, number>> = {
  ui_click: 45,
  zone_paint: 85,
  zone_clear: 85,
  terraform_earth: 110,
  terraform_water: 110,
  building_pop: 380,
  siren_police: 2400,
  siren_fire: 2600,
  siren_ambulance: 2400,
  car_crash: 1200,
  police_whistle: 3200,
  stretcher_load: 1800,
  hospital_arrival: 1800,
  volcano_eruption: 4000,
};

function clamp(v: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, v));
}

/**
 * Procedural Web Audio synthesizer & adaptive city soundscape manager.
 * Requires zero external audio files and degrades gracefully in headless/Node environments.
 */
export class SoundManager {
  private ctx: AudioContext | null = null;
  private masterGain: GainNode | null = null;
  private sfxGain: GainNode | null = null;
  private ambientGain: GainNode | null = null;
  private ambientFilter: BiquadFilterNode | null = null;
  private rainGain: GainNode | null = null;
  private rainFilter: BiquadFilterNode | null = null;
  private ambientSource: AudioBufferSourceNode | null = null;
  private noiseBuffer: AudioBuffer | null = null;

  private muted = false;
  private volume = 0.7;
  private unlocked = false;

  private readonly lastPlayTimes = new Map<SoundEffectId, number>();
  private zoneCombo = 0;
  private lastZonePaintAt = 0;
  private ambientCueTimer = 3.5;
  private cueStep = 0;

  constructor() {
    const saved = this.loadPrefs();
    this.muted = saved.muted;
    this.volume = saved.volume;
  }

  private loadPrefs(): AudioPrefs {
    try {
      if (typeof window === 'undefined' || !window.localStorage) {
        return { muted: false, volume: 0.7 };
      }
      const raw = window.localStorage.getItem(STORAGE_KEY);
      if (!raw) return { muted: false, volume: 0.7 };
      const parsed = JSON.parse(raw) as Partial<AudioPrefs>;
      return {
        muted: Boolean(parsed.muted),
        volume:
          typeof parsed.volume === 'number' && Number.isFinite(parsed.volume)
            ? clamp(parsed.volume, 0, 1)
            : 0.7,
      };
    } catch {
      return { muted: false, volume: 0.7 };
    }
  }

  private savePrefs(): void {
    try {
      if (typeof window === 'undefined' || !window.localStorage) return;
      window.localStorage.setItem(
        STORAGE_KEY,
        JSON.stringify({ muted: this.muted, volume: this.volume }),
      );
    } catch {
      // Ignore storage quota / privacy mode errors
    }
  }

  public isMuted(): boolean {
    return this.muted;
  }

  public getVolume(): number {
    return this.volume;
  }

  public setMuted(muted: boolean): void {
    this.muted = muted;
    this.syncMasterGain();
    this.savePrefs();
  }

  public toggleMute(): boolean {
    this.setMuted(!this.muted);
    if (!this.muted) {
      this.unlock();
      this.play('ui_click');
    }
    return this.muted;
  }

  public setVolume(volume: number): void {
    if (!Number.isFinite(volume)) return;
    this.volume = clamp(volume, 0, 1);
    if (this.volume > 0 && this.muted) {
      this.muted = false;
    }
    this.syncMasterGain();
    this.savePrefs();
  }

  private syncMasterGain(): void {
    if (!this.ctx || !this.masterGain) return;
    const target = this.muted ? 0 : this.volume * 0.85;
    try {
      this.masterGain.gain.setTargetAtTime(target, this.ctx.currentTime, 0.04);
    } catch {
      this.masterGain.gain.value = target;
    }
  }

  public unlock(): boolean {
    if (typeof window === 'undefined') return false;

    const AudioCtx =
      (window as unknown as { AudioContext?: typeof AudioContext }).AudioContext ??
      (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!AudioCtx) return false;

    if (!this.ctx) {
      try {
        const ctx = new AudioCtx();
        this.ctx = ctx;

        const compressor = ctx.createDynamicsCompressor();
        compressor.threshold.value = -16;
        compressor.knee.value = 18;
        compressor.ratio.value = 4;
        compressor.attack.value = 0.005;
        compressor.release.value = 0.16;
        compressor.connect(ctx.destination);

        const master = ctx.createGain();
        master.gain.value = this.muted ? 0 : this.volume * 0.85;
        master.connect(compressor);
        this.masterGain = master;

        const sfx = ctx.createGain();
        sfx.gain.value = 1.0;
        sfx.connect(master);
        this.sfxGain = sfx;

        const ambGain = ctx.createGain();
        ambGain.gain.value = 0.0;
        const ambFilter = ctx.createBiquadFilter();
        ambFilter.type = 'lowpass';
        ambFilter.frequency.value = 520;
        ambFilter.Q.value = 0.5;
        ambFilter.connect(ambGain);
        ambGain.connect(master);
        this.ambientGain = ambGain;
        this.ambientFilter = ambFilter;

        const rainGain = ctx.createGain();
        rainGain.gain.value = 0.0;
        const rainFilter = ctx.createBiquadFilter();
        rainFilter.type = 'bandpass';
        rainFilter.frequency.value = 1850;
        rainFilter.Q.value = 0.7;
        rainFilter.connect(rainGain);
        rainGain.connect(master);
        this.rainGain = rainGain;
        this.rainFilter = rainFilter;

        this.noiseBuffer = this.createPinkNoiseBuffer(ctx, 2.0);
        const src = ctx.createBufferSource();
        src.buffer = this.noiseBuffer;
        src.loop = true;
        src.connect(ambFilter);
        src.connect(rainFilter);
        src.start();
        this.ambientSource = src;
      } catch {
        this.ctx = null;
        return false;
      }
    }

    if (this.ctx.state === 'suspended') {
      void this.ctx.resume().catch(() => {});
    }
    this.unlocked = true;
    return true;
  }

  private createPinkNoiseBuffer(ctx: AudioContext, seconds: number): AudioBuffer {
    const length = Math.max(1, Math.floor(ctx.sampleRate * seconds));
    const buffer = ctx.createBuffer(1, length, ctx.sampleRate);
    const data = buffer.getChannelData(0);

    // Voss-McCartney style smoothed pink noise
    let b0 = 0;
    let b1 = 0;
    let b2 = 0;
    let b3 = 0;
    let b4 = 0;
    let b5 = 0;
    let b6 = 0;
    for (let i = 0; i < length; i++) {
      const white = Math.random() * 2 - 1;
      b0 = 0.99886 * b0 + white * 0.0555179;
      b1 = 0.99332 * b1 + white * 0.0750759;
      b2 = 0.969 * b2 + white * 0.153852;
      b3 = 0.8665 * b3 + white * 0.3104856;
      b4 = 0.55 * b4 + white * 0.5329522;
      b5 = -0.7616 * b5 - white * 0.016898;
      data[i] = (b0 + b1 + b2 + b3 + b4 + b5 + b6 + white * 0.5362) * 0.11;
      b6 = white * 0.115926;
    }
    return buffer;
  }

  public play(id: SoundEffectId): void {
    if (this.muted || this.volume <= 0.001) return;
    if (!this.unlocked && !this.unlock()) return;
    const ctx = this.ctx;
    const out = this.sfxGain;
    if (!ctx || !out || ctx.state === 'closed') return;

    const nowMs = typeof performance !== 'undefined' ? performance.now() : Date.now();
    const cooldown = COOLDOWN_MS[id] ?? 30;
    const prevMs = this.lastPlayTimes.get(id) ?? -Infinity;
    if (nowMs - prevMs < cooldown) return;
    this.lastPlayTimes.set(id, nowMs);

    const t = ctx.currentTime;

    switch (id) {
      case 'ui_click':
        this.playTone(t, 680, 520, 0.045, 'triangle', 0.11);
        break;

      case 'ui_cancel':
        this.playTone(t, 520, 440, 0.06, 'sine', 0.11);
        this.playTone(t + 0.045, 390, 320, 0.08, 'sine', 0.1);
        break;

      case 'road_build':
        this.playTone(t, 145, 58, 0.16, 'sine', 0.24);
        this.playNoise(t, 0.12, 950, 'bandpass', 0.12, 1.2);
        this.playTone(t + 0.06, 440, 587, 0.075, 'triangle', 0.11);
        break;

      case 'bridge_build':
        this.playTone(t, 110, 48, 0.22, 'sine', 0.28);
        this.playNoise(t, 0.16, 700, 'bandpass', 0.14, 1.0);
        this.playTone(t + 0.05, 392, 392, 0.2, 'triangle', 0.13);
        this.playTone(t + 0.11, 587.3, 587.3, 0.24, 'triangle', 0.13);
        break;

      case 'zone_paint': {
        if (nowMs - this.lastZonePaintAt > 650) {
          this.zoneCombo = 0;
        } else {
          this.zoneCombo = Math.min(7, this.zoneCombo + 1);
        }
        this.lastZonePaintAt = nowMs;
        const scaleMult = Math.pow(2, this.zoneCombo / 12);
        const baseHz = 440 * scaleMult;
        this.playTone(t, baseHz, baseHz * 1.15, 0.085, 'sine', 0.14);
        break;
      }

      case 'zone_clear':
        this.playTone(t, 410, 235, 0.095, 'triangle', 0.13);
        break;

      case 'service_place':
        this.playTone(t, 130, 62, 0.16, 'sine', 0.22);
        this.playTone(t + 0.02, 523.25, 523.25, 0.12, 'triangle', 0.13);
        this.playTone(t + 0.08, 659.25, 659.25, 0.12, 'triangle', 0.13);
        this.playTone(t + 0.14, 783.99, 783.99, 0.18, 'triangle', 0.15);
        break;

      case 'service_water':
        this.playNoise(t, 0.18, 1800, 'bandpass', 0.11, 1.8);
        this.playTone(t, 587.33, 587.33, 0.11, 'sine', 0.13);
        this.playTone(t + 0.06, 739.99, 739.99, 0.11, 'sine', 0.13);
        this.playTone(t + 0.12, 880.0, 880.0, 0.12, 'sine', 0.14);
        this.playTone(t + 0.18, 1174.66, 1174.66, 0.2, 'sine', 0.15);
        break;

      case 'service_power':
        this.playTone(t, 115, 230, 0.18, 'sawtooth', 0.075);
        this.playTone(t + 0.05, 587.33, 880, 0.18, 'triangle', 0.14);
        this.playTone(t + 0.12, 1046.5, 1046.5, 0.18, 'sine', 0.12);
        break;

      case 'service_landmark':
        this.playTone(t, 98, 52, 0.24, 'sine', 0.26);
        this.playTone(t + 0.02, 523.25, 523.25, 0.16, 'triangle', 0.13);
        this.playTone(t + 0.09, 659.25, 659.25, 0.16, 'triangle', 0.13);
        this.playTone(t + 0.16, 783.99, 783.99, 0.18, 'triangle', 0.14);
        this.playTone(t + 0.23, 987.77, 987.77, 0.2, 'triangle', 0.14);
        this.playTone(t + 0.3, 1046.5, 1046.5, 0.34, 'sine', 0.17);
        break;

      case 'bulldoze':
        this.playNoise(t, 0.26, 460, 'lowpass', 0.28, 0.8);
        this.playTone(t, 120, 36, 0.25, 'sawtooth', 0.14);
        this.playNoise(t + 0.09, 0.14, 1400, 'bandpass', 0.12, 1.4);
        break;

      case 'terraform_earth':
        this.playNoise(t, 0.14, 340, 'lowpass', 0.18, 0.9);
        this.playTone(t, 105, 62, 0.12, 'sine', 0.16);
        break;

      case 'terraform_water':
        this.playNoise(t, 0.18, 1300, 'bandpass', 0.15, 2.0);
        this.playTone(t + 0.02, 340, 620, 0.13, 'sine', 0.12);
        break;

      case 'building_pop':
        this.playTone(t, 540, 740, 0.09, 'sine', 0.07);
        this.playTone(t + 0.05, 810, 810, 0.08, 'triangle', 0.06);
        break;

      case 'select_entity':
        this.playTone(t, 720, 880, 0.075, 'sine', 0.12);
        break;

      case 'select_vehicle':
        this.playTone(t, 440, 440, 0.06, 'triangle', 0.09);
        this.playTone(t + 0.07, 554.37, 554.37, 0.08, 'triangle', 0.09);
        break;

      case 'select_boat':
        // Warm low ship horn fifth
        this.playTone(t, 164.81, 164.81, 0.34, 'sawtooth', 0.065);
        this.playTone(t, 246.94, 246.94, 0.34, 'triangle', 0.09);
        break;

      case 'select_aircraft':
        // Crisp aviation radio squelch + dual chime
        this.playNoise(t, 0.04, 2400, 'bandpass', 0.06, 2.5);
        this.playTone(t + 0.03, 987.77, 1318.51, 0.1, 'sine', 0.11);
        break;

      case 'error':
        this.playTone(t, 175, 145, 0.085, 'sawtooth', 0.09);
        this.playTone(t + 0.1, 150, 120, 0.11, 'sawtooth', 0.09);
        break;

      case 'cash_chime':
        this.playTone(t, 1046.5, 1046.5, 0.09, 'sine', 0.14);
        this.playTone(t + 0.07, 1567.98, 1567.98, 0.24, 'sine', 0.16);
        break;

      case 'thunder':
        this.playTone(t, 82, 34, 0.85, 'sine', 0.24);
        this.playNoise(t + 0.04, 1.35, 280, 'lowpass', 0.34, 0.7);
        this.playNoise(t + 0.22, 0.9, 520, 'bandpass', 0.18, 0.8);
        break;

      case 'siren_police':
        // Classic police wail/yelp rising & falling sweep
        this.playTone(t, 680, 1340, 0.32, 'sawtooth', 0.075);
        this.playTone(t + 0.32, 1340, 680, 0.32, 'sawtooth', 0.07);
        this.playTone(t + 0.66, 720, 1420, 0.26, 'sawtooth', 0.065);
        this.playTone(t + 0.92, 1420, 680, 0.28, 'sawtooth', 0.06);
        break;

      case 'siren_fire':
        // Deep fire engine air-horn + resonant wail
        this.playTone(t, 220, 220, 0.35, 'sawtooth', 0.09);
        this.playTone(t, 277.18, 277.18, 0.35, 'sawtooth', 0.07);
        this.playTone(t + 0.36, 440, 860, 0.45, 'triangle', 0.11);
        this.playTone(t + 0.81, 860, 440, 0.48, 'triangle', 0.1);
        break;

      case 'siren_ambulance':
        // Iconic two-tone hi-lo ambulance siren (E5 <-> G5 / B4)
        this.playTone(t, 880, 880, 0.28, 'triangle', 0.1);
        this.playTone(t + 0.3, 659.25, 659.25, 0.28, 'triangle', 0.095);
        this.playTone(t + 0.6, 880, 880, 0.28, 'triangle', 0.095);
        this.playTone(t + 0.9, 659.25, 659.25, 0.3, 'triangle', 0.09);
        break;

      case 'car_crash':
        // Tire screech followed by metallic collision crunch
        this.playTone(t, 1280, 740, 0.24, 'sawtooth', 0.065);
        this.playNoise(t + 0.16, 0.34, 980, 'bandpass', 0.22, 0.9);
        this.playTone(t + 0.18, 145, 52, 0.28, 'triangle', 0.18);
        break;

      case 'police_whistle':
        // Crisp traffic police pea-whistle double trill (short-long)
        for (let i = 0; i < 4; i++) {
          this.playTone(t + i * 0.045, 2850, 3120, 0.04, 'sine', 0.085);
        }
        for (let i = 0; i < 6; i++) {
          this.playTone(t + 0.26 + i * 0.048, 2920, 3220, 0.044, 'sine', 0.09);
        }
        break;

      case 'stretcher_load':
        // Metallic stretcher lock latch + brief medical monitor beep
        this.playNoise(t, 0.09, 1650, 'bandpass', 0.11, 2.2);
        this.playTone(t + 0.06, 520, 380, 0.08, 'triangle', 0.09);
        this.playTone(t + 0.18, 1046.5, 1046.5, 0.11, 'sine', 0.1);
        this.playTone(t + 0.33, 1318.5, 1318.5, 0.13, 'sine', 0.1);
        break;

      case 'hospital_arrival':
        // Warm reassuring three-note hospital admission chime
        this.playTone(t, 523.25, 523.25, 0.12, 'sine', 0.11);
        this.playTone(t + 0.11, 659.25, 659.25, 0.12, 'sine', 0.12);
        this.playTone(t + 0.22, 783.99, 783.99, 0.26, 'sine', 0.13);
        break;

      case 'volcano_eruption':
        // Deep volcanic sub-bass boom + sustained lava/ash roar
        this.playTone(t, 76, 28, 1.45, 'sawtooth', 0.2);
        this.playNoise(t, 1.85, 210, 'lowpass', 0.34, 0.65);
        this.playNoise(t + 0.25, 1.35, 680, 'bandpass', 0.16, 0.9);
        break;
    }
  }

  public updateAmbience(state: AmbienceState): void {
    if (!this.ctx || !this.ambientGain || !this.ambientFilter || this.ctx.state === 'closed') {
      return;
    }

    const active = !this.muted && !state.paused && this.unlocked && this.volume > 0.01;
    const proximity = clamp(1 - (state.cameraHeight - 25) / 150, 0.18, 1);
    const cityFactor = clamp(state.population / 180 + state.vehicleCount / 40, 0, 1);

    const targetGain = active ? (0.045 + cityFactor * 0.065) * proximity : 0;
    const targetCutoff = 320 + proximity * 520 + cityFactor * 360;
    const rainLevel = state.rainIntensity ?? 0;
    const windLevel = state.windStrength ?? 0;
    const hailLevel = state.hailIntensity ?? 0;
    const weatherNoise = Math.max(rainLevel, windLevel * 0.48, hailLevel * 0.85);
    const targetRainGain = active && weatherNoise > 0.04 ? weatherNoise * 0.22 * (0.45 + 0.55 * proximity) : 0;
    const targetRainHz = rainLevel > 0.1 ? 1200 + rainLevel * 1200 : 480 + windLevel * 620;

    try {
      this.ambientGain.gain.setTargetAtTime(targetGain, this.ctx.currentTime, 0.25);
      this.ambientFilter.frequency.setTargetAtTime(targetCutoff, this.ctx.currentTime, 0.25);
      if (this.rainGain && this.rainFilter) {
        this.rainGain.gain.setTargetAtTime(targetRainGain, this.ctx.currentTime, 0.25);
        this.rainFilter.frequency.setTargetAtTime(targetRainHz, this.ctx.currentTime, 0.25);
      }
    } catch {
      this.ambientGain.gain.value = targetGain;
      this.ambientFilter.frequency.value = targetCutoff;
      if (this.rainGain && this.rainFilter) {
        this.rainGain.gain.value = targetRainGain;
        this.rainFilter.frequency.value = targetRainHz;
      }
    }

    if (!active) return;

    this.ambientCueTimer -= Math.max(0, state.dt);
    if (this.ambientCueTimer <= 0) {
      this.ambientCueTimer = 4.6 + Math.random() * 4.4;
      this.triggerAmbientCue(state, proximity);
    }
  }

  private triggerAmbientCue(state: AmbienceState, proximity: number): void {
    if (!this.ctx || !this.sfxGain) return;
    const t = this.ctx.currentTime;
    const scale = 0.032 * proximity;
    if (scale < 0.008) return;

    const slot = this.cueStep++ % 5;

    if (slot === 0 && state.vehicleCount >= 6) {
      // Distant soft city car horn blip
      this.playTone(t, 466, 466, 0.07, 'triangle', scale * 0.9);
      this.playTone(t + 0.1, 466, 466, 0.11, 'triangle', scale * 0.9);
    } else if (slot === 1 && state.boatCount >= 1) {
      // Distant harbor ferry horn
      this.playTone(t, 146.8, 146.8, 0.42, 'triangle', scale * 1.15);
    } else if (slot === 2 && state.aircraftCount >= 1) {
      // Soft high-altitude jet / rotor breeze sweep
      this.playNoise(t, 0.75, 620, 'bandpass', scale * 1.4, 1.3);
    } else if (state.nightFactor < 0.4) {
      // Daytime nature bird chirp
      const f = 1850 + Math.random() * 550;
      this.playTone(t, f, f * 1.28, 0.06, 'sine', scale * 0.85);
      this.playTone(t + 0.09, f * 1.12, f * 1.38, 0.055, 'sine', scale * 0.75);
    } else if (state.nightFactor > 0.6) {
      // Night cricket pulse
      for (let i = 0; i < 3; i++) {
        this.playTone(t + i * 0.055, 3150, 3250, 0.028, 'sine', scale * 0.55);
      }
    }
  }

  private playTone(
    startTime: number,
    freqStart: number,
    freqEnd: number,
    duration: number,
    type: OscillatorType,
    peakGain: number,
  ): void {
    const ctx = this.ctx;
    const out = this.sfxGain;
    if (!ctx || !out) return;

    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = type;
    osc.frequency.setValueAtTime(Math.max(20, freqStart), startTime);
    if (Math.abs(freqEnd - freqStart) > 0.5) {
      osc.frequency.exponentialRampToValueAtTime(Math.max(20, freqEnd), startTime + duration);
    }

    gain.gain.setValueAtTime(0.0001, startTime);
    gain.gain.linearRampToValueAtTime(peakGain, startTime + Math.min(0.012, duration * 0.25));
    gain.gain.exponentialRampToValueAtTime(0.0001, startTime + duration);

    osc.connect(gain);
    gain.connect(out);
    osc.start(startTime);
    osc.stop(startTime + duration + 0.02);
  }

  private playNoise(
    startTime: number,
    duration: number,
    filterHz: number,
    filterType: BiquadFilterType,
    peakGain: number,
    q = 1.0,
  ): void {
    const ctx = this.ctx;
    const out = this.sfxGain;
    if (!ctx || !out || !this.noiseBuffer) return;

    const src = ctx.createBufferSource();
    src.buffer = this.noiseBuffer;

    const filter = ctx.createBiquadFilter();
    filter.type = filterType;
    filter.frequency.setValueAtTime(filterHz, startTime);
    filter.Q.setValueAtTime(q, startTime);

    const gain = ctx.createGain();
    gain.gain.setValueAtTime(0.0001, startTime);
    gain.gain.linearRampToValueAtTime(peakGain, startTime + Math.min(0.015, duration * 0.25));
    gain.gain.exponentialRampToValueAtTime(0.0001, startTime + duration);

    src.connect(filter);
    filter.connect(gain);
    gain.connect(out);
    src.start(startTime);
    src.stop(startTime + duration + 0.02);
  }

  public dispose(): void {
    if (this.ambientSource) {
      try {
        this.ambientSource.stop();
      } catch {
        // Ignore already stopped
      }
      this.ambientSource = null;
    }
    if (this.ctx) {
      void this.ctx.close().catch(() => {});
      this.ctx = null;
    }
    this.masterGain = null;
    this.sfxGain = null;
    this.ambientGain = null;
    this.ambientFilter = null;
    this.rainGain = null;
    this.rainFilter = null;
    this.noiseBuffer = null;
    this.unlocked = false;
  }
}
