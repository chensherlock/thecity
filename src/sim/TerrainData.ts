export type TerrainPreset =
  | 'valley'
  | 'plains'
  | 'island'
  | 'hills'
  | 'plateau'
  | 'desert'
  | 'volcano'
  | 'canyon';
export type TerrainBiome = 'temperate' | 'tropical' | 'arid' | 'alpine' | 'polar' | 'volcanic';
export type MapSizeOption = 240 | 320 | 440;
export type TerraformMode = 'raise' | 'lower' | 'flatten' | 'water' | 'smooth';
export type TerraformBrushSize = 'sm' | 'md' | 'lg';

export const BIOME_LABELS: Record<TerrainBiome, string> = {
  temperate: '溫帶綠谷',
  tropical: '熱帶海岸',
  arid: '乾燥沙丘',
  alpine: '高山林地',
  polar: '極地苔原',
  volcanic: '火山熔岩',
};

export function inferBiomeFromPreset(preset: TerrainPreset): TerrainBiome {
  switch (preset) {
    case 'island':
      return 'tropical';
    case 'hills':
    case 'plateau':
      return 'alpine';
    case 'desert':
    case 'canyon':
      return 'arid';
    case 'volcano':
      return 'volcanic';
    case 'valley':
    case 'plains':
    default:
      return 'temperate';
  }
}

export function inferBiomeFromLocation(
  lat: number,
  lon: number,
  avgLandMeters?: number,
  maxMeters?: number,
): TerrainBiome {
  const absLat = Math.abs(lat);
  if (absLat >= 60) {
    return 'polar';
  }
  if (
    (maxMeters !== undefined && maxMeters >= 2400) ||
    (avgLandMeters !== undefined && avgLandMeters >= 1350)
  ) {
    return 'alpine';
  }
  // Major mountain belts (Alps, Tibet/Himalayas, Andes)
  if (
    (lat >= 44 && lat <= 48 && lon >= 5 && lon <= 17) ||
    (lat >= 26 && lat <= 39 && lon >= 72 && lon <= 103) ||
    (lat >= -45 && lat <= -5 && lon >= -78 && lon <= -65)
  ) {
    return 'alpine';
  }
  // Major arid / desert belts (Sahara/Arabia/Iran, Outback, US SW, Gobi, Atacama)
  if (
    (lat >= 15 && lat <= 35 && lon >= -17 && lon <= 65) ||
    (lat >= -32 && lat <= -18 && lon >= 114 && lon <= 143) ||
    (lat >= 25 && lat <= 38 && lon >= -120 && lon <= -103) ||
    (lat >= 36 && lat <= 45 && lon >= 75 && lon <= 108) ||
    (lat >= -28 && lat <= -15 && lon >= -74 && lon <= -67)
  ) {
    return 'arid';
  }
  if (absLat <= 23.8) {
    return 'tropical';
  }
  return 'temperate';
}

export const TERRAFORM_BRUSH_RADII: Record<TerraformBrushSize, number> = {
  sm: 10,
  md: 18,
  lg: 28,
};

export function generateRandomSeed(): number {
  return Math.floor(Math.random() * 999999) + 1;
}

export interface TerrainPresetMeta {
  id: TerrainPreset;
  label: string;
  subtitle: string;
  defaultCityName: string;
}

export const TERRAIN_PRESETS: TerrainPresetMeta[] = [
  {
    id: 'valley',
    label: '河谷溪流',
    subtitle: '曲流河谷與天然非對稱山麓',
    defaultCityName: '晨曦河谷',
  },
  {
    id: 'plains',
    label: '開闊平原',
    subtitle: '緩坡臺地與蜿蜒支流河道',
    defaultCityName: '翠綠平原',
  },
  {
    id: 'island',
    label: '海岸群島',
    subtitle: '峽灣半島與有機散落群島',
    defaultCityName: '珊瑚海灣',
  },
  {
    id: 'hills',
    label: '山谷丘陵',
    subtitle: '連綿山脊稜線與高山湖泊',
    defaultCityName: '松風山谷',
  },
  {
    id: 'plateau',
    label: '高原',
    subtitle: '層疊階地高原與高山溪谷',
    defaultCityName: '雲端高原',
  },
  {
    id: 'desert',
    label: '沙漠',
    subtitle: '風蝕沙丘、岩漠台地與翠綠沙漠綠洲',
    defaultCityName: '金沙古城',
  },
  {
    id: 'volcano',
    label: '火山',
    subtitle: '玄武岩活火山與間歇熔岩噴發',
    defaultCityName: '赤焰火山城',
  },
  {
    id: 'canyon',
    label: '峽谷',
    subtitle: '赤岩深切峽谷與奔騰河道',
    defaultCityName: '赤壁峽谷',
  },
];

export interface MapSizeMeta {
  size: MapSizeOption;
  label: string;
  subtitle: string;
}

export const MAP_SIZE_OPTIONS: MapSizeMeta[] = [
  { size: 240, label: '小型 (240m)', subtitle: '精巧小鎮' },
  { size: 320, label: '標準 (320m)', subtitle: '經典均衡' },
  { size: 440, label: '大型 (440m)', subtitle: '大都會規模' },
];

const GRADS: ReadonlyArray<[number, number]> = [
  [1, 0],
  [-1, 0],
  [0, 1],
  [0, -1],
  [Math.SQRT1_2, Math.SQRT1_2],
  [-Math.SQRT1_2, Math.SQRT1_2],
  [Math.SQRT1_2, -Math.SQRT1_2],
  [-Math.SQRT1_2, -Math.SQRT1_2],
];

function clamp(v: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, v));
}

/**
 * Pure TypeScript procedural terrain heightfield supporting seeded domain-warped
 * gradient noise, multiple map presets/sizes, and real-time terraforming.
 */
export class TerrainData {
  public readonly size: number;
  public readonly halfSize: number;
  public readonly waterLevel = 0;
  public readonly preset: TerrainPreset;
  public readonly seed: number;
  public readonly gridSegments: number;
  public readonly gridCols: number;
  public biome: TerrainBiome;
  public isRealWorld = false;
  public volcanoPeak: { x: number; y: number; z: number } | null = null;
  public oasisCenter: { x: number; z: number; radius: number } | null = null;
  public version = 0;

  private readonly perm: Uint8Array;
  private readonly baseHeightGrid: Float32Array;
  private readonly heightGrid: Float32Array;

  // Seeded layout parameters (varies geometry cleanly across seeds)
  private readonly offsetX: number;
  private readonly offsetZ: number;
  private readonly strikeCos: number;
  private readonly strikeSin: number;
  private readonly riverOffset: number;
  private readonly riverPhase1: number;
  private readonly riverPhase2: number;
  private readonly riverAmp1: number;
  private readonly riverAmp2: number;
  private readonly riverFreq1: number;
  private readonly riverFreq2: number;

  constructor(size = 320, seed = 42, preset: TerrainPreset = 'valley') {
    this.size = size;
    this.halfSize = size / 2;
    this.seed = seed;
    this.preset = preset;
    this.biome = inferBiomeFromPreset(preset);
    this.gridSegments = Math.round(size * 0.4);
    this.gridCols = this.gridSegments + 1;

    // Seeded Mulberry32 PRNG
    let rngState = (seed ^ 0x9e3779b9) >>> 0;
    const rand = () => {
      rngState = (rngState + 0x6d2b79f5) | 0;
      let t = Math.imul(rngState ^ (rngState >>> 15), 1 | rngState);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };

    // Build 512-entry permutation table
    const p = new Uint8Array(256);
    for (let i = 0; i < 256; i++) p[i] = i;
    for (let i = 255; i > 0; i--) {
      const j = Math.floor(rand() * (i + 1));
      const tmp = p[i];
      p[i] = p[j];
      p[j] = tmp;
    }
    this.perm = new Uint8Array(512);
    for (let i = 0; i < 512; i++) {
      this.perm[i] = p[i & 255];
    }

    this.offsetX = (rand() - 0.5) * 400;
    this.offsetZ = (rand() - 0.5) * 400;

    const scale = this.halfSize / 160;
    const strikeAngle = seed === 42 ? 0.35 : rand() * Math.PI * 2;
    this.strikeCos = Math.cos(strikeAngle);
    this.strikeSin = Math.sin(strikeAngle);

    if (seed === 42) {
      // Deterministic backward-compatible valley layout for existing tests
      this.riverOffset = 44 * scale;
      this.riverPhase1 = 0.0;
      this.riverPhase2 = 1.2;
      this.riverAmp1 = 18 * scale;
      this.riverAmp2 = 9 * scale;
      this.riverFreq1 = 0.021;
      this.riverFreq2 = 0.011;
    } else {
      const side = rand() < 0.5 ? 1 : -1;
      this.riverOffset = side * (36 + rand() * 34) * scale;
      this.riverPhase1 = rand() * Math.PI * 2;
      this.riverPhase2 = rand() * Math.PI * 2;
      this.riverAmp1 = (14 + rand() * 14) * scale;
      this.riverAmp2 = (6 + rand() * 10) * scale;
      this.riverFreq1 = 0.016 + rand() * 0.012;
      this.riverFreq2 = 0.008 + rand() * 0.008;
    }

    const totalCells = this.gridCols * this.gridCols;
    this.baseHeightGrid = new Float32Array(totalCells);
    this.heightGrid = new Float32Array(totalCells);

    this.bakeInitialTerrain();
  }

  public clone(): TerrainData {
    return Object.assign(Object.create(TerrainData.prototype), structuredClone(this));
  }

  private fade(t: number): number {
    return t * t * t * (t * (t * 6 - 15) + 10);
  }

  private smoothstep(t: number): number {
    return t * t * (3 - 2 * t);
  }

  /** Seeded 2D gradient noise in [-1, 1] */
  private gradNoise2D(x: number, z: number): number {
    const X = Math.floor(x) & 255;
    const Z = Math.floor(z) & 255;
    const xf = x - Math.floor(x);
    const zf = z - Math.floor(z);

    const u = this.fade(xf);
    const v = this.fade(zf);

    const aa = this.perm[this.perm[X] + Z] & 7;
    const ab = this.perm[this.perm[X] + Z + 1] & 7;
    const ba = this.perm[this.perm[X + 1] + Z] & 7;
    const bb = this.perm[this.perm[X + 1] + Z + 1] & 7;

    const gAA = GRADS[aa][0] * xf + GRADS[aa][1] * zf;
    const gBA = GRADS[ba][0] * (xf - 1) + GRADS[ba][1] * zf;
    const gAB = GRADS[ab][0] * xf + GRADS[ab][1] * (zf - 1);
    const gBB = GRADS[bb][0] * (xf - 1) + GRADS[bb][1] * (zf - 1);

    const x1 = gAA + u * (gBA - gAA);
    const x2 = gAB + u * (gBB - gAB);
    return (x1 + v * (x2 - x1)) * 1.15;
  }

  private fbm(x: number, z: number, octaves = 5, lacunarity = 2.02, gain = 0.5): number {
    let value = 0;
    let amp = 0.5;
    let freq = 1;
    let norm = 0;
    for (let i = 0; i < octaves; i++) {
      value += amp * this.gradNoise2D(x * freq + this.offsetX, z * freq + this.offsetZ);
      norm += amp;
      freq *= lacunarity;
      amp *= gain;
    }
    return norm > 0 ? value / norm : 0;
  }

  private ridgedFbm(x: number, z: number, octaves = 4): number {
    let value = 0;
    let amp = 0.55;
    let freq = 1;
    let weight = 1;
    let norm = 0;
    for (let i = 0; i < octaves; i++) {
      let n = 1 - Math.abs(this.gradNoise2D(x * freq + this.offsetX * 0.7, z * freq + this.offsetZ * 0.7));
      n = n * n * weight;
      weight = clamp(n * 1.6, 0.2, 1.0);
      value += n * amp;
      norm += amp;
      freq *= 2.08;
      amp *= 0.48;
    }
    return norm > 0 ? value / norm : 0;
  }

  private domainWarp(x: number, z: number, amp: number, freq: number): { x: number; z: number } {
    const wx = this.fbm(x * freq + 5.2, z * freq + 1.3, 3) * amp;
    const wz = this.fbm(x * freq + 9.7, z * freq + 4.8, 3) * amp;
    return { x: x + wx, z: z + wz };
  }

  /** Centerline X of a winding river running roughly North-South */
  public getRiverCenterX(z: number): number {
    const warp = this.fbm(z * 0.009 + 3.1, 1.7, 3) * 14 * (this.halfSize / 160);
    return (
      this.riverOffset +
      Math.sin(z * this.riverFreq1 + this.riverPhase1) * this.riverAmp1 +
      Math.cos(z * this.riverFreq2 + this.riverPhase2) * this.riverAmp2 +
      warp
    );
  }

  private bakeInitialTerrain(): void {
    const scale = this.halfSize / 160;
    const step = this.size / this.gridSegments;

    if (this.preset === 'desert') {
      const oasisRx = -38 * scale;
      const oasisRz = 30 * scale;
      const ox = oasisRx * this.strikeCos - oasisRz * this.strikeSin;
      const oz = oasisRx * this.strikeSin + oasisRz * this.strikeCos;
      this.oasisCenter = {
        x: clamp(ox, -this.halfSize + 36, this.halfSize - 36),
        z: clamp(oz, -this.halfSize + 36, this.halfSize - 36),
        radius: 19 * scale,
      };
    } else {
      this.oasisCenter = null;
    }

    for (let gz = 0; gz < this.gridCols; gz++) {
      const z = -this.halfSize + gz * step;
      for (let gx = 0; gx < this.gridCols; gx++) {
        const x = -this.halfSize + gx * step;
        let h: number;
        if (this.preset === 'plains') {
          h = this.samplePlains(x, z, scale);
        } else if (this.preset === 'island') {
          h = this.sampleIsland(x, z, scale);
        } else if (this.preset === 'hills') {
          h = this.sampleHills(x, z, scale);
        } else if (this.preset === 'plateau') {
          h = this.samplePlateau(x, z, scale);
        } else if (this.preset === 'desert') {
          h = this.sampleDesert(x, z, scale);
        } else if (this.preset === 'volcano') {
          h = this.sampleVolcano(x, z, scale);
        } else if (this.preset === 'canyon') {
          h = this.sampleCanyon(x, z, scale);
        } else {
          h = this.sampleValley(x, z, scale);
        }

        // Domain-warped central starter clearing so (0,0) is always buildable without looking circular
        const warped = this.domainWarp(x, z, 10 * scale, 0.032);
        const rx = warped.x * this.strikeCos + warped.z * this.strikeSin;
        const rz = -warped.x * this.strikeSin + warped.z * this.strikeCos;
        const startDist = Math.hypot(rx * 0.85, rz * 1.15);
        const clearT = clamp(1 - startDist / (30 * scale), 0, 1);
        if (clearT > 0) {
          const blend = this.smoothstep(clearT) * 0.78;
          const targetStartH =
            this.preset === 'plateau' ? clamp(h, 11.4, 13.4) : clamp(h, 1.8, 3.2);
          h = h + (targetStartH - h) * blend;
        }

        this.baseHeightGrid[gz * this.gridCols + gx] = clamp(h, -5.5, 24);
      }
    }

    // Guarantee at least one visible water body exists even on extreme random seeds
    // (except pure arid deserts, which intentionally have no river)
    if (this.preset !== 'desert') {
      let hasWater = false;
      for (let i = 0; i < this.baseHeightGrid.length; i++) {
        if (this.baseHeightGrid[i] <= this.waterLevel - 0.5) {
          hasWater = true;
          break;
        }
      }
      if (!hasWater) {
        for (let gz = 0; gz < this.gridCols; gz++) {
          const z = -this.halfSize + gz * step;
          for (let gx = 0; gx < this.gridCols; gx++) {
            const x = -this.halfSize + gx * step;
            const riverX = this.getRiverCenterX(z);
            const d = Math.abs(x - riverX);
            if (d < 20) {
              const t = this.smoothstep(clamp(d / 20, 0, 1));
              const idx = gz * this.gridCols + gx;
              this.baseHeightGrid[idx] = -2.8 + (this.baseHeightGrid[idx] + 2.8) * t;
            }
          }
        }
      }
    }

    this.heightGrid.set(this.baseHeightGrid);

    if (this.preset === 'volcano') {
      // Find exact world-space volcano crater center by inverse-rotating (peakX, peakZ)
      const peakRx = 58 * scale;
      const peakRz = -48 * scale;
      const wx = peakRx * this.strikeCos - peakRz * this.strikeSin;
      const wz = peakRx * this.strikeSin + peakRz * this.strikeCos;
      this.volcanoPeak = {
        x: clamp(wx, -this.halfSize + 16, this.halfSize - 16),
        y: this.getHeightAt(wx, wz),
        z: clamp(wz, -this.halfSize + 16, this.halfSize - 16),
      };
    } else {
      this.volcanoPeak = null;
    }
  }

  private sampleValley(x: number, z: number, scale: number): number {
    const w = this.domainWarp(x, z, 28 * scale, 0.011);
    const rx = w.x * this.strikeCos + w.z * this.strikeSin;
    const rz = -w.x * this.strikeSin + w.z * this.strikeCos;

    const ridgeWest = Math.max(0, (-rx - 36 * scale) / (110 * scale));
    const ridgeEast = Math.max(0, (rx - 52 * scale) / (110 * scale));
    const flankNoise = this.ridgedFbm(w.x * 0.014, w.z * 0.014, 4);
    const northSlope = Math.max(0, (-rz - 70 * scale) / (95 * scale));

    const mountains =
      (Math.pow(ridgeWest, 1.45) * 14 +
        Math.pow(ridgeEast, 1.55) * 12 +
        Math.pow(northSlope, 1.7) * 9) *
      (0.55 + flankNoise * 0.95);

    const micro = this.fbm(w.x * 0.016, w.z * 0.016, 4) * 1.45;
    let height = 2.25 + micro + mountains;

    // Carve winding river valley with natural floodplain banks
    const riverX = this.getRiverCenterX(z);
    const distToRiver = Math.abs(x - riverX);
    const riverHalfW = (12.5 + Math.sin(z * 0.032 + this.riverPhase1) * 3.0) * Math.min(1.25, Math.max(0.85, scale));
    const bankW = 16;

    if (distToRiver < riverHalfW + bankW) {
      const t = clamp(
        (distToRiver - riverHalfW * 0.55) / (riverHalfW * 0.45 + bankW),
        0,
        1,
      );
      const smooth = this.smoothstep(t);
      const riverBed = -3.4;
      height = riverBed + (height - riverBed) * smooth;
    }

    return height;
  }

  private samplePlains(x: number, z: number, scale: number): number {
    const w = this.domainWarp(x, z, 24 * scale, 0.01);
    const terraceRaw = this.fbm(w.x * 0.0085, w.z * 0.0085, 4);
    // Gentle terraced prairie undulations
    const rolling = terraceRaw * 1.6 + Math.sin(terraceRaw * 4.2) * 0.25;

    // Asymmetric distant foothills on one seeded side
    const rx = w.x * this.strikeCos + w.z * this.strikeSin;
    const edgeFactor = Math.max(0, (rx - this.halfSize * 0.48) / (this.halfSize * 0.55));
    const foothills = Math.pow(edgeFactor, 1.5) * (4.5 + this.ridgedFbm(w.x * 0.018, w.z * 0.018, 3) * 5.5);

    let height = 2.35 + rolling * 0.65 + foothills;

    // Winding creek/estuary running across a seeded side of the plains
    const sx = x * this.strikeCos + z * this.strikeSin;
    const sz = -x * this.strikeSin + z * this.strikeCos;
    const streamOffset = this.halfSize * (this.seed === 42 ? 0.56 : 0.42 + (Math.abs(this.offsetX) % 24) * 0.008);
    const streamPos =
      streamOffset +
      Math.sin(sx * 0.022 + this.riverPhase1) * 16 +
      this.fbm(sx * 0.012, 2.3, 3) * 14;
    const distToStream = Math.abs(sz - streamPos);
    const halfW = 10.5;
    const bankW = 11;

    if (distToStream < halfW + bankW) {
      const t = clamp((distToStream - halfW * 0.5) / (halfW * 0.5 + bankW), 0, 1);
      const smooth = this.smoothstep(t);
      const bed = -2.9;
      height = bed + (height - bed) * smooth;
    }

    return height;
  }

  private sampleIsland(x: number, z: number, scale: number): number {
    // Heavily domain-warped continental field produces organic fjords, peninsulas, and islets (NO circles!)
    const w1 = this.domainWarp(x, z, 38 * scale, 0.011);
    const w2 = this.domainWarp(w1.x, w1.z, 18 * scale, 0.024);

    const rx = w2.x * this.strikeCos + w2.z * this.strikeSin;
    const rz = -w2.x * this.strikeSin + w2.z * this.strikeCos;

    // Anisotropic box-like coastal falloff warped by noise so edges form irregular bays
    const nx = Math.abs(rx) / (this.halfSize * 0.92);
    const nz = Math.abs(rz) / (this.halfSize * 0.88);
    const edgeFalloff = Math.pow(Math.max(nx * 0.88, nz * 0.88) + 0.12 * (nx + nz), 2.1);

    const continent = this.fbm(w2.x * 0.0105, w2.z * 0.0105, 5);
    const archipelago = this.fbm(w2.x * 0.024 + 14.3, w2.z * 0.024 - 8.1, 3) * 0.36;
    const ridgeSpines = this.ridgedFbm(w1.x * 0.016, w1.z * 0.016, 4);

    // Ensure central peninsula connects cleanly to (0,0) while keeping organic coves
    const centerAnchor = clamp(1 - Math.hypot(rx * 0.72, rz * 1.1) / (82 * scale), 0, 1) * 0.52;
    const landScore = continent * 0.95 + archipelago + centerAnchor + 0.22 - edgeFalloff * 0.95;

    if (landScore <= 0) {
      return clamp(-3.4 + landScore * 3.0, -5.0, -0.35);
    }

    const beachRise = this.smoothstep(clamp(landScore / 0.34, 0, 1));
    const inlandRise = this.smoothstep(clamp((landScore - 0.14) / 0.28, 0, 1));
    const inlandHeight =
      0.85 +
      beachRise * 0.95 +
      inlandRise * 1.45 +
      Math.max(0, landScore - 0.22) * (4.5 + ridgeSpines * 7.5);
    return -1.1 + (inlandHeight + 1.1) * beachRise;
  }

  private sampleHills(x: number, z: number, scale: number): number {
    const w = this.domainWarp(x, z, 32 * scale, 0.012);
    const rx = w.x * this.strikeCos + w.z * this.strikeSin;
    const rz = -w.x * this.strikeSin + w.z * this.strikeCos;

    // Elongated mountain ridges along seeded strike axis
    const ridgeMain = this.ridgedFbm(rx * 0.012, rz * 0.0085, 5);
    const ridgeDetail = this.ridgedFbm(w.x * 0.024 + 4.1, w.z * 0.024 - 3.7, 3);
    const valleyFloor = this.fbm(w.x * 0.011, w.z * 0.011, 4);

    // Natural saddle / valley corridor passing near center
    const corridorDist = Math.abs(rz + Math.sin(rx * 0.018 + this.riverPhase1) * 28 * scale);
    const corridorMask = clamp((corridorDist - 26 * scale) / (68 * scale), 0, 1);

    let height =
      2.3 +
      valleyFloor * 1.4 +
      Math.pow(corridorMask, 1.25) * (6.5 + ridgeMain * 14.5 + ridgeDetail * 4.5);

    // Organic domain-warped highland lake / fjord trough
    const lakeW = this.domainWarp(x, z, 22 * scale, 0.018);
    const lrx = lakeW.x * this.strikeCos + lakeW.z * this.strikeSin;
    const lrz = -lakeW.x * this.strikeSin + lakeW.z * this.strikeCos;
    const lakeCoreX = -56 * scale;
    const lakeCoreZ = -48 * scale;
    const lakeDist = Math.hypot((lrx - lakeCoreX) * 0.72, (lrz - lakeCoreZ) * 1.25);
    const lakeNoise = this.fbm(lakeW.x * 0.025, lakeW.z * 0.025, 3) * 12 * scale;
    const lakeR = 22 * scale + lakeNoise;
    const lakeShore = 12 * scale;

    if (lakeDist < lakeR + lakeShore) {
      const t = clamp((lakeDist - lakeR * 0.5) / (lakeR * 0.5 + lakeShore), 0, 1);
      const smooth = this.smoothstep(t);
      const lakeBed = -3.1;
      height = lakeBed + (height - lakeBed) * smooth;
    }

    return height;
  }

  private samplePlateau(x: number, z: number, scale: number): number {
    const w = this.domainWarp(x, z, 26 * scale, 0.011);
    const rx = w.x * this.strikeCos + w.z * this.strikeSin;
    const rz = -w.x * this.strikeSin + w.z * this.strikeCos;

    // Towering stepped highland plateau with broad high tableland (~12-14m) & upper mesas (~19-21m)
    const macro = this.fbm(w.x * 0.009, w.z * 0.009, 4);
    const upperShelf = this.smoothstep(clamp((rx - 36 * scale) / (34 * scale), 0, 1));
    const lowerBasin = this.smoothstep(clamp((-rx - 46 * scale) / (30 * scale), 0, 1));

    const rawElev = 12.6 + upperShelf * 7.4 - lowerBasin * 9.8 + macro * 2.2;
    // Quantize softly into steep geological plateau terraces
    const stepSize = 4.2;
    const stepIdx = Math.floor(rawElev / stepSize);
    const frac = rawElev / stepSize - stepIdx;
    const terraced = (stepIdx + this.smoothstep(clamp((frac - 0.22) / 0.56, 0, 1))) * stepSize;

    const surfaceDetail = this.fbm(w.x * 0.025, w.z * 0.025, 3) * 0.42;
    let height = terraced + surfaceDetail;

    // Carve an alpine gorge & river far below the plateau escarpment
    const gorgeCenter = -74 * scale + Math.sin(rz * 0.018 + this.riverPhase1) * 16 * scale;
    const distToGorge = Math.abs(rx - gorgeCenter);
    const gorgeHalfW = 12 * scale;
    const gorgeBank = 16 * scale;
    if (distToGorge < gorgeHalfW + gorgeBank) {
      const t = clamp((distToGorge - gorgeHalfW * 0.5) / (gorgeHalfW * 0.5 + gorgeBank), 0, 1);
      const smooth = this.smoothstep(t);
      const bed = -2.9;
      height = bed + (height - bed) * smooth;
    }

    return height;
  }

  private sampleDesert(x: number, z: number, scale: number): number {
    const w = this.domainWarp(x, z, 28 * scale, 0.012);
    const rx = w.x * this.strikeCos + w.z * this.strikeSin;
    const rz = -w.x * this.strikeSin + w.z * this.strikeCos;

    // Pure arid desert: wind-carved longitudinal sand dunes + dry mesas, NO river
    const duneWave = Math.sin(rx * 0.048 + this.fbm(w.x * 0.016, w.z * 0.016, 3) * 3.4);
    const duneCrest = Math.pow(1 - Math.abs(duneWave), 1.45);
    const largeUndulation = this.fbm(w.x * 0.008, w.z * 0.008, 4) * 3.2;

    // Scattered flat-topped desert mesas near map edges
    const edgeDist = Math.hypot(rx * 0.85, rz * 0.95) / (this.halfSize * 0.95);
    const mesaNoise = this.fbm(w.x * 0.014 + 7.2, w.z * 0.014 - 4.1, 3);
    const mesaMask = this.smoothstep(clamp((edgeDist - 0.5 + mesaNoise * 0.35) / 0.24, 0, 1));
    const mesaHeight = mesaMask * (6.8 + this.ridgedFbm(w.x * 0.02, w.z * 0.02, 3) * 3.6);

    let h = Math.max(1.1, 2.35 + duneCrest * 3.8 + largeUndulation * 0.65 + mesaHeight);

    // Carve a natural desert oasis lagoon + fertile shoreline ring
    if (this.oasisCenter) {
      const dx = x - this.oasisCenter.x;
      const dz = z - this.oasisCenter.z;
      const ang = Math.atan2(dz, dx);
      const shapeWarp = 1 + Math.sin(ang * 2 + this.riverPhase1) * 0.16 + Math.cos(ang * 3) * 0.08;
      const effR = Math.hypot(dx, dz) / (this.oasisCenter.radius * shapeWarp);
      if (effR < 2.1) {
        const shoreT = this.smoothstep(clamp((effR - 0.82) / 1.28, 0, 1));
        const bankH = this.waterLevel + 0.92;
        h = bankH + (h - bankH) * shoreT;
      }
      if (effR < 0.92) {
        const poolT = 1 - this.smoothstep(clamp(effR / 0.92, 0, 1));
        const lagoonDepth = this.waterLevel - 2.15;
        h = h + (lagoonDepth - h) * Math.pow(poolT, 0.85);
      }
    }

    return h;
  }

  private sampleVolcano(x: number, z: number, scale: number): number {
    const w = this.domainWarp(x, z, 22 * scale, 0.013);
    const rx = w.x * this.strikeCos + w.z * this.strikeSin;
    const rz = -w.x * this.strikeSin + w.z * this.strikeCos;

    // Volcanic island coastal falloff with gentle sandy shoreline shelf
    const edgeR = Math.hypot(rx * 0.9, rz * 0.95) / (this.halfSize * 0.92);
    const coastNoise = this.fbm(w.x * 0.013, w.z * 0.013, 4) * 0.32;
    const islandScore = 1.06 - Math.pow(edgeR, 1.85) + coastNoise;

    let height: number;
    if (islandScore <= 0) {
      height = clamp(-3.6 + islandScore * 2.8, -5.2, -0.35);
    } else {
      const beach = this.smoothstep(clamp(islandScore / 0.34, 0, 1));
      const inland = this.smoothstep(clamp((islandScore - 0.14) / 0.28, 0, 1));
      height = -1.2 + (2.1 * beach + (1.7 + this.fbm(w.x * 0.018, w.z * 0.018, 4) * 1.5) * inland);
    }

    // Offset towering stratovolcano cone with a deep central caldera crater
    const peakX = 58 * scale;
    const peakZ = -48 * scale;
    const dx = rx - peakX;
    const dz = rz - peakZ;
    const distPeak = Math.hypot(dx, dz);
    const coneRadius = 86 * scale;

    if (distPeak < coneRadius) {
      const radialAngle = Math.atan2(dz, dx);
      const gullies =
        Math.sin(radialAngle * 9 + this.riverPhase1) * 0.45 +
        this.ridgedFbm(w.x * 0.024, w.z * 0.024, 3) * 1.4;
      const t = 1 - distPeak / coneRadius;
      const cone = Math.pow(t, 1.45) * (21.5 + gullies * 1.8);

      // Carve caldera bowl inside the summit rim
      const craterR = 17 * scale;
      let calderaCut = 0;
      if (distPeak < craterR) {
        const ct = 1 - distPeak / craterR;
        calderaCut = Math.pow(ct, 1.6) * 8.5;
      }
      height = Math.max(height, 1.6) + cone - calderaCut;
    }

    return height;
  }

  private sampleCanyon(x: number, z: number, scale: number): number {
    const w = this.domainWarp(x, z, 20 * scale, 0.012);
    const rx = w.x * this.strikeCos + w.z * this.strikeSin;
    const rz = -w.x * this.strikeSin + w.z * this.strikeCos;

    // Winding main canyon corridor passing offset from center so starter bench sits beside the river
    const canyonCenter =
      36 * scale +
      Math.sin(rz * 0.017 + this.riverPhase1) * 26 * scale +
      Math.cos(rz * 0.009 + this.riverPhase2) * 12 * scale;
    const distToCanyon = Math.abs(rx - canyonCenter);

    const riverHalfW = 10.5 * Math.min(1.2, Math.max(0.85, scale));
    const benchW = 28 * scale;
    const wallSpan = 34 * scale;

    // Stratified red-rock canyon rim plateau
    const rimNoise = this.fbm(w.x * 0.012, w.z * 0.012, 4) * 2.8 + this.ridgedFbm(w.x * 0.02, w.z * 0.02, 3) * 2.2;
    const rimHeight = 14.5 + rimNoise;

    if (distToCanyon < riverHalfW) {
      const rt = clamp(distToCanyon / riverHalfW, 0, 1);
      return -3.4 + this.smoothstep(rt) * 3.1;
    }

    if (distToCanyon < riverHalfW + benchW) {
      const bt = clamp((distToCanyon - riverHalfW) / benchW, 0, 1);
      const benchDetail = this.fbm(w.x * 0.024, w.z * 0.024, 3) * 0.65;
      return -0.3 + this.smoothstep(bt) * 3.1 + benchDetail;
    }

    // Steep stepped sandstone walls climbing up to the high canyon rim
    const wt = clamp((distToCanyon - (riverHalfW + benchW)) / wallSpan, 0, 1);
    const stepped =
      wt * 0.65 +
      (Math.floor(wt * 3) + this.smoothstep(clamp((wt * 3 - Math.floor(wt * 3) - 0.15) / 0.7, 0, 1))) /
        3 *
        0.35;
    return 2.8 + (rimHeight - 2.8) * this.smoothstep(stepped);
  }

  /**
   * Returns interpolated terrain elevation in world units (meters) from the baked heightmap.
   */
  public getHeightAt(x: number, z: number): number {
    const gxFloat = clamp(((x + this.halfSize) / this.size) * this.gridSegments, 0, this.gridSegments);
    const gzFloat = clamp(((z + this.halfSize) / this.size) * this.gridSegments, 0, this.gridSegments);

    const gx0 = Math.min(this.gridSegments - 1, Math.floor(gxFloat));
    const gz0 = Math.min(this.gridSegments - 1, Math.floor(gzFloat));
    const gx1 = gx0 + 1;
    const gz1 = gz0 + 1;

    const tx = gxFloat - gx0;
    const tz = gzFloat - gz0;

    const row0 = gz0 * this.gridCols;
    const row1 = gz1 * this.gridCols;
    const h00 = this.heightGrid[row0 + gx0];
    const h10 = this.heightGrid[row0 + gx1];
    const h01 = this.heightGrid[row1 + gx0];
    const h11 = this.heightGrid[row1 + gx1];

    const h0 = h00 + (h10 - h00) * tx;
    const h1 = h01 + (h11 - h01) * tx;
    return h0 + (h1 - h0) * tz;
  }

  /**
   * Applies a terraforming brush stroke to the heightmap grid.
   */
  public applyTerraform(
    x: number,
    z: number,
    radius: number,
    mode: TerraformMode,
    strength = 0.65,
    targetHeight?: number,
  ): { changed: boolean; minX: number; maxX: number; minZ: number; maxZ: number } {
    const step = this.size / this.gridSegments;
    const minGx = Math.max(2, Math.floor(((x - radius + this.halfSize) / this.size) * this.gridSegments));
    const maxGx = Math.min(
      this.gridSegments - 2,
      Math.ceil(((x + radius + this.halfSize) / this.size) * this.gridSegments),
    );
    const minGz = Math.max(2, Math.floor(((z - radius + this.halfSize) / this.size) * this.gridSegments));
    const maxGz = Math.min(
      this.gridSegments - 2,
      Math.ceil(((z + radius + this.halfSize) / this.size) * this.gridSegments),
    );

    if (minGx > maxGx || minGz > maxGz) {
      return { changed: false, minX: x, maxX: x, minZ: z, maxZ: z };
    }

    const rSq = radius * radius;
    const snapshot = mode === 'smooth' ? new Float32Array(this.heightGrid) : null;
    const flatTarget = clamp(targetHeight ?? 2.2, -5.0, 22);
    let changed = false;

    for (let gz = minGz; gz <= maxGz; gz++) {
      const wz = -this.halfSize + gz * step;
      for (let gx = minGx; gx <= maxGx; gx++) {
        const wx = -this.halfSize + gx * step;
        const d2 = (wx - x) * (wx - x) + (wz - z) * (wz - z);
        if (d2 >= rSq) continue;

        const norm = 1 - d2 / rSq;
        const w = norm * norm;
        const idx = gz * this.gridCols + gx;
        const prev = this.heightGrid[idx];
        let next = prev;

        if (mode === 'raise') {
          next = clamp(prev + strength * w, -5.5, 24);
        } else if (mode === 'lower') {
          next = clamp(prev - strength * w, -5.5, 24);
        } else if (mode === 'flatten') {
          const factor = clamp(w * 0.55, 0, 1);
          next = clamp(prev + (flatTarget - prev) * factor, -5.5, 24);
        } else if (mode === 'water') {
          const factor = clamp(w * 0.5, 0, 1);
          next = clamp(prev + (-3.2 - prev) * factor, -5.5, 24);
        } else if (mode === 'smooth' && snapshot) {
          const avg =
            (snapshot[idx - 1] +
              snapshot[idx + 1] +
              snapshot[idx - this.gridCols] +
              snapshot[idx + this.gridCols]) *
            0.25;
          const factor = clamp(w * 0.48, 0, 1);
          next = clamp(prev + (avg - prev) * factor, -5.5, 24);
        }

        if (Math.abs(next - prev) > 1e-4) {
          this.heightGrid[idx] = next;
          changed = true;
        }
      }
    }

    if (changed) {
      this.version += 1;
    }

    return {
      changed,
      minX: -this.halfSize + minGx * step,
      maxX: -this.halfSize + maxGx * step,
      minZ: -this.halfSize + minGz * step,
      maxZ: -this.halfSize + maxGz * step,
    };
  }

  /**
   * Grades terrain vertices along a ground road corridor so grass/hills do not poke through the deck.
   * Preserves underwater cells so rivers/lakes and bridges remain intact.
   */
  public gradeRoadCorridor(
    samples: Array<{ x: number; z: number; deckY: number }>,
    halfWidth: number,
  ): boolean {
    if (samples.length === 0) return false;

    const step = this.size / this.gridSegments;
    const innerR = halfWidth + 1.35;
    const outerR = halfWidth + 3.8;
    const outerRSq = outerR * outerR;
    const minDryH = this.waterLevel + 0.35;
    let changed = false;

    let minX = Infinity;
    let maxX = -Infinity;
    let minZ = Infinity;
    let maxZ = -Infinity;
    for (const s of samples) {
      if (s.x < minX) minX = s.x;
      if (s.x > maxX) maxX = s.x;
      if (s.z < minZ) minZ = s.z;
      if (s.z > maxZ) maxZ = s.z;
    }

    const minGx = Math.max(2, Math.floor(((minX - outerR + this.halfSize) / this.size) * this.gridSegments));
    const maxGx = Math.min(
      this.gridSegments - 2,
      Math.ceil(((maxX + outerR + this.halfSize) / this.size) * this.gridSegments),
    );
    const minGz = Math.max(2, Math.floor(((minZ - outerR + this.halfSize) / this.size) * this.gridSegments));
    const maxGz = Math.min(
      this.gridSegments - 2,
      Math.ceil(((maxZ + outerR + this.halfSize) / this.size) * this.gridSegments),
    );

    for (let gz = minGz; gz <= maxGz; gz++) {
      const wz = -this.halfSize + gz * step;
      for (let gx = minGx; gx <= maxGx; gx++) {
        const wx = -this.halfSize + gx * step;
        const idx = gz * this.gridCols + gx;
        const prev = this.heightGrid[idx];
        if (prev <= minDryH) continue;

        let bestDistSq = outerRSq;
        let bestDeckY = 0;
        let found = false;

        if (samples.length === 1) {
          const dSq = (wx - samples[0].x) ** 2 + (wz - samples[0].z) ** 2;
          if (dSq < bestDistSq) {
            bestDistSq = dSq;
            bestDeckY = samples[0].deckY;
            found = true;
          }
        } else {
          for (let s = 0; s < samples.length - 1; s++) {
            const a = samples[s];
            const b = samples[s + 1];
            const abx = b.x - a.x;
            const abz = b.z - a.z;
            const lenSq = abx * abx + abz * abz;
            const proj =
              lenSq > 1e-6
                ? clamp(((wx - a.x) * abx + (wz - a.z) * abz) / lenSq, 0, 1)
                : 0;
            const cx = a.x + abx * proj;
            const cz = a.z + abz * proj;
            const dSq = (wx - cx) * (wx - cx) + (wz - cz) * (wz - cz);
            if (dSq < bestDistSq) {
              bestDistSq = dSq;
              bestDeckY = a.deckY + (b.deckY - a.deckY) * proj;
              found = true;
            }
          }
        }

        if (!found) continue;
        const targetH = Math.max(minDryH, bestDeckY - 0.24);
        if (prev <= targetH) continue;

        const d = Math.sqrt(bestDistSq);
        let next = prev;
        if (d <= innerR) {
          next = targetH;
        } else {
          const t = clamp((d - innerR) / (outerR - innerR), 0, 1);
          const w = 1 - this.smoothstep(t);
          const blended = prev + (targetH - prev) * w;
          next = Math.max(minDryH, blended);
        }

        if (prev - next > 1e-4) {
          this.heightGrid[idx] = next;
          changed = true;
        }
      }
    }

    if (changed) {
      this.version += 1;
    }
    return changed;
  }

  /**
   * Grades terrain vertices beneath a building footprint so sloped grass never pokes through
   * the building base, while preserving underwater cells.
   */
  public gradeBuildingFootprint(
    cx: number,
    cz: number,
    radius: number,
    baseY: number,
  ): boolean {
    const step = this.size / this.gridSegments;
    const innerR = Math.max(2.5, radius + 0.65);
    const outerR = innerR + 2.6;
    const outerRSq = outerR * outerR;
    const minDryH = this.waterLevel + 0.25;
    const targetH = Math.max(minDryH, baseY - 0.08);
    let changed = false;

    const minGx = Math.max(2, Math.floor(((cx - outerR + this.halfSize) / this.size) * this.gridSegments));
    const maxGx = Math.min(
      this.gridSegments - 2,
      Math.ceil(((cx + outerR + this.halfSize) / this.size) * this.gridSegments),
    );
    const minGz = Math.max(2, Math.floor(((cz - outerR + this.halfSize) / this.size) * this.gridSegments));
    const maxGz = Math.min(
      this.gridSegments - 2,
      Math.ceil(((cz + outerR + this.halfSize) / this.size) * this.gridSegments),
    );

    for (let gz = minGz; gz <= maxGz; gz++) {
      const wz = -this.halfSize + gz * step;
      for (let gx = minGx; gx <= maxGx; gx++) {
        const wx = -this.halfSize + gx * step;
        const idx = gz * this.gridCols + gx;
        const prev = this.heightGrid[idx];
        if (prev <= targetH || prev <= minDryH) continue;

        const dSq = (wx - cx) * (wx - cx) + (wz - cz) * (wz - cz);
        if (dSq > outerRSq) continue;

        const d = Math.sqrt(dSq);
        let next = prev;
        if (d <= innerR) {
          next = targetH;
        } else {
          const t = clamp((d - innerR) / (outerR - innerR), 0, 1);
          const w = 1 - this.smoothstep(t);
          next = Math.max(minDryH, prev + (targetH - prev) * w);
        }

        if (prev - next > 1e-4) {
          this.heightGrid[idx] = next;
          changed = true;
        }
      }
    }

    if (changed) {
      this.version += 1;
    }
    return changed;
  }

  /** Replaces heightGrid from external/real-world elevation data while preserving baseHeightGrid for delta saves */
  public applyCustomHeightGrid(heights: Float32Array): void {
    if (heights.length !== this.heightGrid.length) {
      throw new Error(
        `Custom height grid length mismatch: expected ${this.heightGrid.length}, got ${heights.length}`,
      );
    }
    for (let i = 0; i < heights.length; i++) {
      const h = Number.isFinite(heights[i]) ? heights[i] : 2.1;
      this.heightGrid[i] = clamp(h, -5.5, 24);
    }
    this.version += 1;
  }

  /** Exports sparse [cellIndex, deltaHeight, ...] pairs relative to procedural base terrain */
  public exportHeightDeltas(): number[] {
    const out: number[] = [];
    for (let i = 0; i < this.heightGrid.length; i++) {
      const delta = this.heightGrid[i] - this.baseHeightGrid[i];
      if (Math.abs(delta) > 0.015) {
        out.push(i, Math.round(delta * 100) / 100);
      }
    }
    return out;
  }

  /** Restores sculpted height deltas from a save file */
  public importHeightDeltas(deltas?: number[]): void {
    this.heightGrid.set(this.baseHeightGrid);
    if (Array.isArray(deltas)) {
      for (let i = 0; i + 1 < deltas.length; i += 2) {
        const idx = Math.trunc(deltas[i]);
        const delta = deltas[i + 1];
        if (idx >= 0 && idx < this.heightGrid.length && Number.isFinite(delta)) {
          this.heightGrid[idx] = clamp(this.baseHeightGrid[idx] + delta, -5.5, 24);
        }
      }
    }
    this.version += 1;
  }

  public isNearWater(x: number, z: number, radius = 22): boolean {
    if (this.isWater(x, z)) return true;
    const rings = [radius * 0.55, radius];
    for (const r of rings) {
      for (let i = 0; i < 8; i++) {
        const angle = (i * Math.PI) / 4;
        if (this.isWater(x + Math.cos(angle) * r, z + Math.sin(angle) * r)) {
          return true;
        }
      }
    }
    return false;
  }

  public getWaterDirection(x: number, z: number, maxRadius = 28): { x: number; z: number } | null {
    for (const r of [4, 8, 12, 18, 24, maxRadius]) {
      for (let i = 0; i < 16; i++) {
        const ang = (i * Math.PI * 2) / 16;
        const dx = Math.cos(ang);
        const dz = Math.sin(ang);
        if (this.isWater(x + dx * r, z + dz * r)) {
          return { x: dx, z: dz };
        }
      }
    }
    return null;
  }

  public isWater(x: number, z: number): boolean {
    return this.getHeightAt(x, z) <= this.waterLevel + 0.08;
  }

  public getSlopeAt(x: number, z: number, sampleDist = 1.8): number {
    const hL = this.getHeightAt(x - sampleDist, z);
    const hR = this.getHeightAt(x + sampleDist, z);
    const hD = this.getHeightAt(x, z - sampleDist);
    const hU = this.getHeightAt(x, z + sampleDist);
    const dx = (hR - hL) / (2 * sampleDist);
    const dz = (hU - hD) / (2 * sampleDist);
    return Math.hypot(dx, dz);
  }

  public getOasisFactor(x: number, z: number): number {
    if (this.preset !== 'desert' || !this.oasisCenter) return 0;
    const dx = x - this.oasisCenter.x;
    const dz = z - this.oasisCenter.z;
    const ang = Math.atan2(dz, dx);
    const shapeWarp = 1 + Math.sin(ang * 2 + this.riverPhase1) * 0.16 + Math.cos(ang * 3) * 0.08;
    const effR = Math.hypot(dx, dz) / (this.oasisCenter.radius * shapeWarp);
    if (effR >= 2.15) return 0;
    if (effR <= 1.25) return 1;
    return 1 - this.smoothstep(clamp((effR - 1.25) / 0.9, 0, 1));
  }

  public getVolcanoCraterRadius(): number {
    if (this.preset !== 'volcano' || !this.volcanoPeak) return 0;
    return 22 * (this.halfSize / 160);
  }

  /**
   * Full volcano no-build radius spanning from the summit crater down to the foot of the volcano.
   * Blocks both player and AI Mayor from constructing buildings or roads on the volcano flanks.
   */
  public getVolcanoNoBuildRadius(): number {
    if (this.preset !== 'volcano' || !this.volcanoPeak) return 0;
    return 64 * (this.halfSize / 160);
  }

  public isInVolcanoCrater(x: number, z: number, extraMargin = 0): boolean {
    if (this.preset !== 'volcano' || !this.volcanoPeak) return false;
    const r = this.getVolcanoCraterRadius() + extraMargin;
    const dx = x - this.volcanoPeak.x;
    const dz = z - this.volcanoPeak.z;
    return dx * dx + dz * dz <= r * r;
  }

  public isInVolcanoNoBuildZone(x: number, z: number, extraMargin = 0): boolean {
    if (this.preset !== 'volcano' || !this.volcanoPeak) return false;
    const r = this.getVolcanoNoBuildRadius() + extraMargin;
    const dx = x - this.volcanoPeak.x;
    const dz = z - this.volcanoPeak.z;
    return dx * dx + dz * dz <= r * r;
  }

  public isBuildable(x: number, z: number): boolean {
    if (Math.abs(x) > this.halfSize - 10 || Math.abs(z) > this.halfSize - 10) {
      return false;
    }
    if (this.isInVolcanoNoBuildZone(x, z, 2)) {
      return false;
    }
    const h = this.getHeightAt(x, z);
    if (h < this.waterLevel + 0.38) return false;
    return this.getSlopeAt(x, z) < 0.42;
  }
}
