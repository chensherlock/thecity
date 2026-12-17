export type WeatherType =
  | 'clear'
  | 'cloudy'
  | 'drizzle'
  | 'rain'
  | 'storm'
  | 'fog'
  | 'snow'
  | 'blizzard'
  | 'hail'
  | 'windy'
  | 'sunshower'
  | 'heatwave';
export type WeatherMode = 'auto' | WeatherType;

export interface WeatherSnapshot {
  mode: WeatherMode;
  current: WeatherType;
  next: WeatherType;
  transition: number;
  rainIntensity: number; // 0..1
  cloudCover: number; // 0..1
  fogFactor: number; // 0..1
  windStrength: number; // 0..1
  lightningFlash: number; // 0..1
  snowIntensity: number; // 0..1
  hailIntensity: number; // 0..1
  rainbowFactor: number; // 0..1
  windParticles: number; // 0..1
  heatHaze: number; // 0..1
  snowAccumulation: number; // 0..1
  tideOffset: number; // meters relative to mean sea level
  tideLevel: number; // -1..1 normalized
  tideLabel: string;
  label: string;
}

export const WEATHER_LABELS: Record<WeatherType, string> = {
  clear: '晴朗',
  cloudy: '多雲',
  drizzle: '毛毛雨',
  rain: '細雨',
  storm: '雷雨',
  fog: '濃霧',
  snow: '下雪',
  blizzard: '暴風雪',
  hail: '冰雹',
  windy: '強風',
  sunshower: '太陽雨',
  heatwave: '熾熱晴空',
};

interface WeatherPresetParams {
  rain: number;
  cloud: number;
  fog: number;
  wind: number;
  snow: number;
  hail: number;
  rainbow: number;
  windParticles: number;
  heatHaze: number;
}

const WEATHER_PARAMS: Record<WeatherType, WeatherPresetParams> = {
  clear: { rain: 0, cloud: 0.14, fog: 0.18, wind: 0.2, snow: 0, hail: 0, rainbow: 0, windParticles: 0, heatHaze: 0 },
  cloudy: { rain: 0, cloud: 0.72, fog: 0.34, wind: 0.42, snow: 0, hail: 0, rainbow: 0, windParticles: 0, heatHaze: 0 },
  drizzle: { rain: 0.28, cloud: 0.65, fog: 0.28, wind: 0.25, snow: 0, hail: 0, rainbow: 0, windParticles: 0, heatHaze: 0 },
  rain: { rain: 0.68, cloud: 0.9, fog: 0.56, wind: 0.65, snow: 0, hail: 0, rainbow: 0, windParticles: 0, heatHaze: 0 },
  storm: { rain: 1.0, cloud: 1.0, fog: 0.66, wind: 0.96, snow: 0, hail: 0, rainbow: 0, windParticles: 0, heatHaze: 0 },
  fog: { rain: 0.05, cloud: 0.52, fog: 1.0, wind: 0.14, snow: 0, hail: 0, rainbow: 0, windParticles: 0, heatHaze: 0 },
  snow: { rain: 0, cloud: 0.72, fog: 0.36, wind: 0.32, snow: 0.72, hail: 0, rainbow: 0, windParticles: 0, heatHaze: 0 },
  blizzard: { rain: 0, cloud: 0.96, fog: 0.74, wind: 0.95, snow: 1.0, hail: 0, rainbow: 0, windParticles: 0, heatHaze: 0 },
  hail: { rain: 0.35, cloud: 0.92, fog: 0.44, wind: 0.78, snow: 0, hail: 0.92, rainbow: 0, windParticles: 0, heatHaze: 0 },
  windy: { rain: 0, cloud: 0.38, fog: 0.16, wind: 0.92, snow: 0, hail: 0, rainbow: 0, windParticles: 0.92, heatHaze: 0 },
  sunshower: { rain: 0.38, cloud: 0.34, fog: 0.15, wind: 0.28, snow: 0, hail: 0, rainbow: 1.0, windParticles: 0, heatHaze: 0 },
  heatwave: { rain: 0, cloud: 0.06, fog: 0.22, wind: 0.18, snow: 0, hail: 0, rainbow: 0, windParticles: 0, heatHaze: 0.95 },
};

const AUTO_SEQUENCE: WeatherType[] = [
  'clear',
  'cloudy',
  'drizzle',
  'sunshower',
  'clear',
  'windy',
  'rain',
  'storm',
  'fog',
  'snow',
  'blizzard',
  'hail',
  'heatwave',
];

function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

/**
 * Pure TypeScript dynamic weather cycle (clear, cloudy, rain, thunderstorm, fog).
 */
export class WeatherSystem {
  public mode: WeatherMode = 'auto';
  public current: WeatherType = 'clear';
  public next: WeatherType = 'cloudy';
  public transition = 1;

  public rainIntensity = WEATHER_PARAMS.clear.rain;
  public cloudCover = WEATHER_PARAMS.clear.cloud;
  public fogFactor = WEATHER_PARAMS.clear.fog;
  public windStrength = WEATHER_PARAMS.clear.wind;
  public lightningFlash = 0;
  public snowIntensity = WEATHER_PARAMS.clear.snow;
  public hailIntensity = WEATHER_PARAMS.clear.hail;
  public rainbowFactor = WEATHER_PARAMS.clear.rainbow;
  public windParticles = WEATHER_PARAMS.clear.windParticles;
  public heatHaze = WEATHER_PARAMS.clear.heatHaze;
  public snowAccumulation = 0;
  public tideOffset = 0;
  public tideLevel = 0;
  public tideLabel = '漲潮';
  public stormSurge = 0;
  private stormSurgeTarget = 0;

  private seqIdx = 0;
  private cycleTimer = 68;
  private lightningCooldown = 7;
  private pendingThunder = false;
  private tidalTime = 0;
  private rng = 8191;

  public saveState() {
    return {
      mode: this.mode,
      current: this.current,
      next: this.next,
      transition: this.transition,
      rainIntensity: this.rainIntensity,
      cloudCover: this.cloudCover,
      fogFactor: this.fogFactor,
      windStrength: this.windStrength,
      lightningFlash: this.lightningFlash,
      snowIntensity: this.snowIntensity,
      hailIntensity: this.hailIntensity,
      rainbowFactor: this.rainbowFactor,
      windParticles: this.windParticles,
      heatHaze: this.heatHaze,
      snowAccumulation: this.snowAccumulation,
      tideOffset: this.tideOffset,
      tideLevel: this.tideLevel,
      tideLabel: this.tideLabel,
      stormSurge: this.stormSurge,
      stormSurgeTarget: this.stormSurgeTarget,
      seqIdx: this.seqIdx,
      cycleTimer: this.cycleTimer,
      lightningCooldown: this.lightningCooldown,
      pendingThunder: this.pendingThunder,
      tidalTime: this.tidalTime,
      rng: this.rng,
    };
  }

  public loadState(saved: ReturnType<WeatherSystem['saveState']>): void {
    const data = saved;
    this.mode = data.mode;
    this.current = data.current;
    this.next = data.next;
    this.transition = data.transition;
    this.rainIntensity = data.rainIntensity;
    this.cloudCover = data.cloudCover;
    this.fogFactor = data.fogFactor;
    this.windStrength = data.windStrength;
    this.lightningFlash = data.lightningFlash;
    this.snowIntensity = data.snowIntensity;
    this.hailIntensity = data.hailIntensity;
    this.rainbowFactor = data.rainbowFactor;
    this.windParticles = data.windParticles;
    this.heatHaze = data.heatHaze;
    this.snowAccumulation = data.snowAccumulation;
    this.tideOffset = data.tideOffset;
    this.tideLevel = data.tideLevel;
    this.tideLabel = data.tideLabel;
    this.stormSurge = data.stormSurge;
    this.stormSurgeTarget = data.stormSurgeTarget;
    this.seqIdx = data.seqIdx;
    this.cycleTimer = data.cycleTimer;
    this.lightningCooldown = data.lightningCooldown;
    this.pendingThunder = data.pendingThunder;
    this.tidalTime = data.tidalTime;
    this.rng = data.rng;
  }

  private rand(): number {
    this.rng = (this.rng * 1664525 + 1013904223) >>> 0;
    return this.rng / 4294967296;
  }

  public setMode(mode: WeatherMode): void {
    this.mode = mode;
    if (mode !== 'auto') {
      this.next = mode;
      if (this.current !== mode) {
        this.transition = 0;
      }
      if (mode === 'storm') {
        this.lightningCooldown = 1.6;
      }
    }
  }

  public setStormSurgeTarget(target: number): void {
    this.stormSurgeTarget = Math.max(0, Math.min(1.5, target));
  }

  public consumeThunderTrigger(): boolean {
    if (!this.pendingThunder) return false;
    this.pendingThunder = false;
    return true;
  }

  public tick(dt: number): void {
    const safeDt = Math.max(0, Math.min(dt, 1.0));

    if (this.mode === 'auto') {
      this.cycleTimer -= safeDt;
      if (this.cycleTimer <= 0) {
        this.seqIdx = (this.seqIdx + 1) % AUTO_SEQUENCE.length;
        const target = AUTO_SEQUENCE[this.seqIdx];
        if (target !== this.current) {
          this.next = target;
          this.transition = 0;
        }
        this.cycleTimer = 62 + this.rand() * 34;
      }
    } else if (this.current !== this.mode) {
      this.next = this.mode;
    }

    if (this.transition < 1) {
      this.transition = Math.min(1, this.transition + safeDt * 0.25);
      if (this.transition >= 1) {
        this.current = this.next;
      }
    }

    const targetPreset = WEATHER_PARAMS[this.mode === 'auto' ? this.next : this.mode];
    const blendRate = Math.min(1, safeDt * 0.65);
    this.rainIntensity = lerp(this.rainIntensity, targetPreset.rain, blendRate);
    this.cloudCover = lerp(this.cloudCover, targetPreset.cloud, blendRate);
    this.fogFactor = lerp(this.fogFactor, targetPreset.fog, blendRate);
    this.windStrength = lerp(this.windStrength, targetPreset.wind, blendRate);
    this.snowIntensity = lerp(this.snowIntensity, targetPreset.snow, blendRate);
    this.hailIntensity = lerp(this.hailIntensity, targetPreset.hail, blendRate);
    this.rainbowFactor = lerp(this.rainbowFactor, targetPreset.rainbow, blendRate);
    this.windParticles = lerp(this.windParticles, targetPreset.windParticles, blendRate);
    this.heatHaze = lerp(this.heatHaze, targetPreset.heatHaze, blendRate);

    // Gradual snow accumulation & natural thaw
    if (this.snowIntensity > 0.1) {
      const rate = 0.015 + this.snowIntensity * 0.022;
      this.snowAccumulation = Math.min(1, this.snowAccumulation + rate * safeDt);
    } else if (this.snowAccumulation > 0) {
      const meltRate = 0.008 + this.heatHaze * 0.045 + this.rainIntensity * 0.025;
      this.snowAccumulation = Math.max(0, this.snowAccumulation - meltRate * safeDt);
    }

    // Semi-diurnal tidal cycle (120 sim seconds per full high/low cycle) + storm surge
    this.tidalTime += safeDt;
    const tidePhase = this.tidalTime * ((Math.PI * 2) / 120);
    this.tideLevel = Math.sin(tidePhase);
    const autoSurge = this.rainIntensity > 0.62 ? (this.rainIntensity - 0.62) * 1.1 : 0;
    const targetSurge = Math.max(this.stormSurgeTarget, autoSurge);
    this.stormSurge = lerp(this.stormSurge, targetSurge, Math.min(1, safeDt * 0.35));
    this.tideOffset = this.tideLevel * 0.54 + this.stormSurge;
    if (this.tideOffset >= 0.85) {
      this.tideLabel = '暴潮漲潮';
    } else if (this.tideLevel >= 0.72) {
      this.tideLabel = '滿潮';
    } else if (this.tideLevel <= -0.72) {
      this.tideLabel = '乾潮';
    } else {
      this.tideLabel = Math.cos(tidePhase) >= 0 ? '漲潮' : '退潮';
    }

    // Storm & hail lightning flashes & thunder cues
    if (this.lightningFlash > 0) {
      this.lightningFlash = Math.max(0, this.lightningFlash - safeDt * 2.8);
    }

    const activeKind = this.mode === 'auto' ? (this.transition >= 0.5 ? this.next : this.current) : this.mode;
    if (
      (activeKind === 'storm' && this.rainIntensity > 0.58) ||
      (activeKind === 'hail' && this.hailIntensity > 0.65)
    ) {
      this.lightningCooldown -= safeDt;
      if (this.lightningCooldown <= 0) {
        this.lightningFlash = activeKind === 'storm' ? 1.0 : 0.65;
        this.pendingThunder = true;
        this.lightningCooldown = activeKind === 'storm' ? 5.5 + this.rand() * 7.5 : 9 + this.rand() * 10;
      }
    }
  }

  public getSnapshot(): WeatherSnapshot {
    const active = this.mode === 'auto' ? (this.transition >= 0.5 ? this.next : this.current) : this.mode;
    return {
      mode: this.mode,
      current: this.current,
      next: this.next,
      transition: this.transition,
      rainIntensity: this.rainIntensity,
      cloudCover: this.cloudCover,
      fogFactor: this.fogFactor,
      windStrength: this.windStrength,
      lightningFlash: this.lightningFlash,
      snowIntensity: this.snowIntensity,
      hailIntensity: this.hailIntensity,
      rainbowFactor: this.rainbowFactor,
      windParticles: this.windParticles,
      heatHaze: this.heatHaze,
      snowAccumulation: this.snowAccumulation,
      tideOffset: this.tideOffset,
      tideLevel: this.tideLevel,
      tideLabel: this.tideLabel,
      label: WEATHER_LABELS[active],
    };
  }

  public reset(): void {
    this.mode = 'auto';
    this.current = 'clear';
    this.next = 'cloudy';
    this.transition = 1;
    this.rainIntensity = WEATHER_PARAMS.clear.rain;
    this.cloudCover = WEATHER_PARAMS.clear.cloud;
    this.fogFactor = WEATHER_PARAMS.clear.fog;
    this.windStrength = WEATHER_PARAMS.clear.wind;
    this.lightningFlash = 0;
    this.snowIntensity = WEATHER_PARAMS.clear.snow;
    this.hailIntensity = WEATHER_PARAMS.clear.hail;
    this.rainbowFactor = WEATHER_PARAMS.clear.rainbow;
    this.windParticles = WEATHER_PARAMS.clear.windParticles;
    this.heatHaze = WEATHER_PARAMS.clear.heatHaze;
    this.snowAccumulation = 0;
    this.tideOffset = 0;
    this.tideLevel = 0;
    this.tideLabel = '漲潮';
    this.stormSurge = 0;
    this.stormSurgeTarget = 0;
    this.tidalTime = 0;
    this.seqIdx = 0;
    this.cycleTimer = 68;
    this.lightningCooldown = 7;
    this.pendingThunder = false;
  }
}
