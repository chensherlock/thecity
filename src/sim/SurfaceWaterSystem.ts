import type { TerrainData } from './TerrainData';
import type { RoadGraph } from './road/RoadGraph';
import { getGroundRoadDeckY } from './road/RoadElevation';

const NEIGHBOR_OFFSETS: ReadonlyArray<{
  dx: number;
  dz: number;
  weight: number;
  ux: number;
  uz: number;
}> = [
  { dx: 1, dz: 0, weight: 1, ux: 1, uz: 0 },
  { dx: -1, dz: 0, weight: 1, ux: -1, uz: 0 },
  { dx: 0, dz: 1, weight: 1, ux: 0, uz: 1 },
  { dx: 0, dz: -1, weight: 1, ux: 0, uz: -1 },
  { dx: 1, dz: 1, weight: Math.SQRT1_2, ux: Math.SQRT1_2, uz: Math.SQRT1_2 },
  { dx: -1, dz: 1, weight: Math.SQRT1_2, ux: -Math.SQRT1_2, uz: Math.SQRT1_2 },
  { dx: 1, dz: -1, weight: Math.SQRT1_2, ux: Math.SQRT1_2, uz: -Math.SQRT1_2 },
  { dx: -1, dz: -1, weight: Math.SQRT1_2, ux: -Math.SQRT1_2, uz: -Math.SQRT1_2 },
];

/**
 * Pure TypeScript cellular surface-water heightfield simulation.
 * Accumulates rainfall across the terrain, routes water downhill toward local basins
 * and sea drainage using mass-conserving 8-neighbor outflow, and evaporates when dry.
 */
export class SurfaceWaterSystem {
  public readonly cols = 65;
  public readonly terrainH: Float32Array;
  public readonly waterDepth: Float32Array;
  private readonly nextDepth: Float32Array;
  public readonly flowX: Float32Array;
  public readonly flowZ: Float32Array;

  public maxDepth = 0;
  public totalVolume = 0;
  public wetness = 0;
  public version = 0;
  public readonly tunnelWaterDepth = new Map<string, number>();

  private syncedTerrainVersion = -1;
  private syncedMapSize = -1;
  private readonly neighborWeights = new Float64Array(8);
  private readonly neighborIndices = new Int32Array(8);

  constructor() {
    const total = this.cols * this.cols;
    this.terrainH = new Float32Array(total);
    this.waterDepth = new Float32Array(total);
    this.nextDepth = new Float32Array(total);
    this.flowX = new Float32Array(total);
    this.flowZ = new Float32Array(total);
  }

  public saveState() {
    return {
      maxDepth: this.maxDepth,
      totalVolume: this.totalVolume,
      wetness: this.wetness,
      tunnelWaterDepth: Array.from(this.tunnelWaterDepth.entries()),
      waterDepth: Array.from(this.waterDepth),
      flowX: Array.from(this.flowX),
      flowZ: Array.from(this.flowZ),
    };
  }

  public loadState(saved: ReturnType<SurfaceWaterSystem['saveState']>): void {
    const data = saved;
    this.maxDepth = data.maxDepth;
    this.totalVolume = data.totalVolume;
    this.wetness = data.wetness;
    this.tunnelWaterDepth.clear();
    for (const [id, value] of data.tunnelWaterDepth) this.tunnelWaterDepth.set(id, value);
    this.waterDepth.set(data.waterDepth);
    this.flowX.set(data.flowX);
    this.flowZ.set(data.flowZ);
    this.version += 1;
  }

  public reset(terrain?: TerrainData): void {
    this.waterDepth.fill(0);
    this.nextDepth.fill(0);
    this.flowX.fill(0);
    this.flowZ.fill(0);
    this.tunnelWaterDepth.clear();
    this.maxDepth = 0;
    this.totalVolume = 0;
    this.wetness = 0;
    this.syncedTerrainVersion = -1;
    this.syncedMapSize = -1;
    if (terrain) {
      this.syncTerrain(terrain);
    }
    this.version += 1;
  }

  public syncTerrain(terrain: TerrainData): void {
    if (
      this.syncedTerrainVersion === terrain.version &&
      this.syncedMapSize === terrain.size
    ) {
      return;
    }
    this.syncedTerrainVersion = terrain.version;
    this.syncedMapSize = terrain.size;

    const cols = this.cols;
    const half = terrain.halfSize;
    const step = terrain.size / (cols - 1);
    for (let gz = 0; gz < cols; gz++) {
      const wz = -half + gz * step;
      for (let gx = 0; gx < cols; gx++) {
        const wx = -half + gx * step;
        this.terrainH[gz * cols + gx] = terrain.getHeightAt(wx, wz);
      }
    }
  }

  public tick(
    dt: number,
    rainIntensity: number,
    heatHaze: number,
    terrain: TerrainData,
    tideOffset = 0,
  ): void {
    const safeDt = Math.max(0, Math.min(dt, 0.5));
    this.syncTerrain(terrain);

    if (rainIntensity > 0.1) {
      this.wetness = Math.min(1, this.wetness + (0.04 + rainIntensity * 0.08) * safeDt);
    } else if (this.wetness > 0) {
      const dryRate = 0.015 + heatHaze * 0.055;
      this.wetness = Math.max(0, this.wetness - dryRate * safeDt);
    }

    if (rainIntensity <= 0.12 && this.maxDepth < 0.001) {
      return;
    }

    const cols = this.cols;
    const total = cols * cols;
    const seaLevel = terrain.waterLevel + tideOffset;

    // 1) Rainfall input onto dry land above sea level
    if (rainIntensity > 0.15) {
      const rainAdd = (rainIntensity - 0.15) * 0.036 * safeDt;
      for (let i = 0; i < total; i++) {
        if (this.terrainH[i] > seaLevel + 0.08) {
          this.waterDepth[i] = Math.min(2.2, this.waterDepth[i] + rainAdd);
        }
      }
    }

    // 2) Mass-conserving 8-neighbor downhill flow
    this.nextDepth.set(this.waterDepth);
    this.flowX.fill(0);
    this.flowZ.fill(0);

    const flowRate = Math.min(1, safeDt * 6.5);
    const nWeights = this.neighborWeights;
    const nIndices = this.neighborIndices;

    for (let gz = 1; gz < cols - 1; gz++) {
      const rowOffset = gz * cols;
      for (let gx = 1; gx < cols - 1; gx++) {
        const i = rowOffset + gx;
        const d = this.waterDepth[i];
        if (d <= 0.0005) continue;

        const surfI = this.terrainH[i] + d;
        let sumW = 0;
        let maxDiff = 0;

        for (let k = 0; k < 8; k++) {
          const nb = NEIGHBOR_OFFSETS[k];
          const j = (gz + nb.dz) * cols + (gx + nb.dx);
          const diff = surfI - (this.terrainH[j] + this.waterDepth[j]);
          if (diff > 0.001) {
            const w = nb.weight * diff;
            nWeights[k] = w;
            nIndices[k] = j;
            sumW += w;
            if (diff > maxDiff) maxDiff = diff;
          } else {
            nWeights[k] = 0;
          }
        }

        if (sumW > 0) {
          const transfer = Math.min(d * 0.65, maxDiff * 0.45) * flowRate;
          if (transfer > 1e-6) {
            for (let k = 0; k < 8; k++) {
              const w = nWeights[k];
              if (w <= 0) continue;
              const j = nIndices[k];
              const f = transfer * (w / sumW);
              const nb = NEIGHBOR_OFFSETS[k];
              this.nextDepth[i] -= f;
              this.nextDepth[j] += f;
              this.flowX[i] += nb.ux * f;
              this.flowZ[i] += nb.uz * f;
              this.flowX[j] += nb.ux * f * 0.5;
              this.flowZ[j] += nb.uz * f * 0.5;
            }
          }
        }
      }
    }

    // 3) Sea drainage, perimeter runoff, infiltration & evaporation
    const dryLoss =
      rainIntensity > 0.15
        ? 0.003 * safeDt
        : (0.012 + heatHaze * 0.045) * safeDt;
    const seaKeep = Math.max(0, 1 - safeDt * 3.0);
    const edgeKeep = Math.max(0, 1 - safeDt * 2.0);
    const cellStep = terrain.size / (cols - 1);
    const cellArea = cellStep * cellStep;

    let maxD = 0;
    let sumD = 0;

    for (let gz = 0; gz < cols; gz++) {
      const isEdgeZ = gz === 0 || gz === cols - 1;
      for (let gx = 0; gx < cols; gx++) {
        const i = gz * cols + gx;
        let d = this.nextDepth[i];
        if (d <= 0) {
          this.waterDepth[i] = 0;
          continue;
        }
        if (this.terrainH[i] <= seaLevel + 0.06) {
          d *= seaKeep;
        } else if (isEdgeZ || gx === 0 || gx === cols - 1) {
          d *= edgeKeep;
        } else {
          d -= dryLoss;
        }
        if (d < 0.0002) {
          d = 0;
        } else if (d > 2.2) {
          d = 2.2;
        }
        this.waterDepth[i] = d;
        if (d > maxD) maxD = d;
        sumD += d;
      }
    }

    this.maxDepth = maxD;
    this.totalVolume = sumD * cellArea;
    this.version += 1;
  }

  public getDepthAt(x: number, z: number, terrain: TerrainData): number {
    const cols = this.cols;
    const u = Math.max(0, Math.min(1, (x + terrain.halfSize) / terrain.size)) * (cols - 1);
    const v = Math.max(0, Math.min(1, (z + terrain.halfSize) / terrain.size)) * (cols - 1);
    const x0 = Math.floor(u);
    const z0 = Math.floor(v);
    const x1 = Math.min(cols - 1, x0 + 1);
    const z1 = Math.min(cols - 1, z0 + 1);
    const tx = u - x0;
    const tz = v - z0;

    const d00 = this.waterDepth[z0 * cols + x0];
    const d10 = this.waterDepth[z0 * cols + x1];
    const d01 = this.waterDepth[z1 * cols + x0];
    const d11 = this.waterDepth[z1 * cols + x1];

    const top = d00 + (d10 - d00) * tx;
    const bot = d01 + (d11 - d01) * tx;
    return top + (bot - top) * tz;
  }

  public getFlowAt(x: number, z: number, terrain: TerrainData): { vx: number; vz: number } {
    const cols = this.cols;
    const u = Math.max(0, Math.min(1, (x + terrain.halfSize) / terrain.size)) * (cols - 1);
    const v = Math.max(0, Math.min(1, (z + terrain.halfSize) / terrain.size)) * (cols - 1);
    const x0 = Math.floor(u);
    const z0 = Math.floor(v);
    const x1 = Math.min(cols - 1, x0 + 1);
    const z1 = Math.min(cols - 1, z0 + 1);
    const tx = u - x0;
    const tz = v - z0;

    const i00 = z0 * cols + x0;
    const i10 = z0 * cols + x1;
    const i01 = z1 * cols + x0;
    const i11 = z1 * cols + x1;

    const vxTop = this.flowX[i00] + (this.flowX[i10] - this.flowX[i00]) * tx;
    const vxBot = this.flowX[i01] + (this.flowX[i11] - this.flowX[i01]) * tx;
    const vzTop = this.flowZ[i00] + (this.flowZ[i10] - this.flowZ[i00]) * tx;
    const vzBot = this.flowZ[i01] + (this.flowZ[i11] - this.flowZ[i01]) * tx;

    return {
      vx: vxTop + (vxBot - vxTop) * tz,
      vz: vzTop + (vzBot - vzTop) * tz,
    };
  }

  public addWaterAt(x: number, z: number, amount: number, terrain: TerrainData): void {
    this.syncTerrain(terrain);
    const cols = this.cols;
    const u = Math.max(0, Math.min(1, (x + terrain.halfSize) / terrain.size)) * (cols - 1);
    const v = Math.max(0, Math.min(1, (z + terrain.halfSize) / terrain.size)) * (cols - 1);
    const gx = Math.max(0, Math.min(cols - 1, Math.round(u)));
    const gz = Math.max(0, Math.min(cols - 1, Math.round(v)));
    const idx = gz * cols + gx;
    const prev = this.waterDepth[idx];
    const next = Math.max(0, Math.min(2.2, prev + amount));
    this.waterDepth[idx] = next;
    this.maxDepth = Math.max(this.maxDepth, next);
    this.totalVolume = Math.max(0, this.totalVolume + (next - prev));
    this.version += 1;
  }

  public getTunnelDepth(segmentId: string): number {
    return this.tunnelWaterDepth.get(segmentId) ?? 0;
  }

  public setTunnelDepth(segmentId: string, depth: number): void {
    const clamped = Math.max(0, Math.min(1.8, depth));
    if (clamped <= 0.001) {
      this.tunnelWaterDepth.delete(segmentId);
    } else {
      this.tunnelWaterDepth.set(segmentId, clamped);
    }
    this.version += 1;
  }

  /**
   * Simulates stormwater and coastal tide inflow inside depressed underground tunnels
   * (`road_tunnel`), draining slowly via sump pumps when surface portals dry out.
   */
  public tickTunnels(
    dt: number,
    rainIntensity: number,
    heatHaze: number,
    roads: RoadGraph,
    terrain: TerrainData,
    tideOffset = 0,
  ): void {
    const safeDt = Math.max(0, Math.min(dt, 0.5));
    const liveSeaY = terrain.waterLevel + tideOffset;

    for (const segId of this.tunnelWaterDepth.keys()) {
      const seg = roads.segments.get(segId);
      if (!seg || seg.type !== 'road_tunnel') {
        this.tunnelWaterDepth.delete(segId);
      }
    }

    for (const seg of roads.segments.values()) {
      if (seg.type !== 'road_tunnel') continue;
      const curve = roads.getSegmentCurve(seg);
      const p0Depth = this.getDepthAt(curve.p0.x, curve.p0.z, terrain);
      const p2Depth = this.getDepthAt(curve.p2.x, curve.p2.z, terrain);
      const y0 = getGroundRoadDeckY(curve.p0.x, curve.p0.z, terrain);
      const y2 = getGroundRoadDeckY(curve.p2.x, curve.p2.z, terrain);
      const portalTideSubmerged = liveSeaY >= y0 - 0.12 || liveSeaY >= y2 - 0.12;
      const maxPortalPond = Math.max(p0Depth, p2Depth);

      let cur = this.tunnelWaterDepth.get(seg.id) ?? 0;
      if (portalTideSubmerged) {
        cur = Math.min(1.8, cur + 0.16 * safeDt);
      } else if (maxPortalPond > 0.14 || rainIntensity > 0.38) {
        const portalInflow = Math.max(0, maxPortalPond - 0.12) * 0.24;
        const rainInflow = rainIntensity > 0.38 ? (rainIntensity - 0.38) * 0.055 : 0;
        cur = Math.min(1.8, cur + (portalInflow + rainInflow) * safeDt);
      } else if (cur > 0) {
        const pumpRate = 0.032 + heatHaze * 0.03;
        cur = Math.max(0, cur - pumpRate * safeDt);
      }

      if (cur <= 0.002) {
        this.tunnelWaterDepth.delete(seg.id);
      } else {
        this.tunnelWaterDepth.set(seg.id, cur);
      }
    }
  }

  /**
   * Emergency mobile pumping clears standing surface puddles & flooded depressed tunnels.
   */
  public emergencyPumpDrain(): boolean {
    let drained = false;
    let nextMax = 0;
    let nextVol = 0;

    for (let i = 0; i < this.waterDepth.length; i++) {
      const prev = this.waterDepth[i];
      if (prev > 0.02) {
        const next = prev * 0.25 < 0.04 ? 0 : prev * 0.25;
        this.waterDepth[i] = next;
        drained = true;
      }
      const cur = this.waterDepth[i];
      if (cur > nextMax) nextMax = cur;
      nextVol += cur;
    }

    for (const [segId, depth] of this.tunnelWaterDepth) {
      if (depth > 0.02) {
        const next = depth * 0.2 < 0.04 ? 0 : depth * 0.2;
        if (next === 0) {
          this.tunnelWaterDepth.delete(segId);
        } else {
          this.tunnelWaterDepth.set(segId, next);
        }
        drained = true;
      }
    }

    this.maxDepth = nextMax;
    this.totalVolume = nextVol;
    if (drained) {
      this.version += 1;
    }
    return drained;
  }
}
