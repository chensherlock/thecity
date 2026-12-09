import type { TerrainData } from '../TerrainData';
import type { RCIDemand } from '../WorldState';
import type { RoadGraph } from '../road/RoadGraph';
import type { Vec2 } from '../road/RoadTypes';
import type { ServiceSystem } from '../services/ServiceSystem';
import { generateCandidateLots } from './LotGenerator';
import {
  BUILDING_VARIANTS_PER_LEVEL,
  LOT_SIZE,
  getBuildingStats,
  type ActiveZoneType,
  type Building,
  type BuildingLevel,
  type Lot,
  type ZoneType,
} from './ZoneTypes';

function clamp(v: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, v));
}

export interface SerializedLot {
  x: number;
  z: number;
  zone: ZoneType;
}

export interface SerializedBuilding {
  x: number;
  z: number;
  zone: ActiveZoneType;
  level: BuildingLevel;
  variant: number;
  ageTicks: number;
}

export class ZoneSystem {
  public readonly lots = new Map<string, Lot>();
  public readonly buildings = new Map<string, Building>();
  public lotVersion = 0;
  public buildingVersion = 0;

  private nextLotSeq = 1;
  private nextBuildingSeq = 1;

  public syncWithRoads(roads: RoadGraph, terrain: TerrainData, services?: ServiceSystem): void {
    const candidates = generateCandidateLots(roads, terrain, services);
    const oldLots = Array.from(this.lots.values());
    const matchedOldIds = new Set<string>();
    const newLots = new Map<string, Lot>();
    let buildingsDirty = false;

    const matchMaxSq = 2.2 * 2.2;

    for (const cand of candidates) {
      let bestOld: Lot | null = null;
      let bestDistSq = matchMaxSq;

      for (const old of oldLots) {
        if (matchedOldIds.has(old.id)) continue;
        const dx = old.x - cand.x;
        const dz = old.z - cand.z;
        const d2 = dx * dx + dz * dz;
        if (d2 <= bestDistSq) {
          bestDistSq = d2;
          bestOld = old;
        }
      }

      if (bestOld) {
        matchedOldIds.add(bestOld.id);
        const reconciled: Lot = {
          id: bestOld.id,
          segmentId: cand.segmentId,
          side: cand.side,
          x: cand.x,
          y: cand.y,
          z: cand.z,
          angle: cand.angle,
          width: cand.width,
          depth: cand.depth,
          zone: bestOld.zone,
          buildingId: bestOld.buildingId,
        };
        newLots.set(reconciled.id, reconciled);

        if (reconciled.buildingId) {
          const b = this.buildings.get(reconciled.buildingId);
          if (b) {
            b.lotId = reconciled.id;
            b.x = reconciled.x;
            b.y = reconciled.y;
            b.z = reconciled.z;
            b.angle = reconciled.angle;
          } else {
            reconciled.buildingId = null;
          }
        }
      } else {
        const id = `lot_${this.nextLotSeq++}`;
        newLots.set(id, {
          id,
          ...cand,
          zone: 'none',
          buildingId: null,
        });
      }
    }

    this.lots.clear();
    for (const [id, lot] of newLots) {
      this.lots.set(id, lot);
    }

    // Remove orphaned buildings whose lots disappeared
    for (const [bId, b] of this.buildings) {
      if (!this.lots.has(b.lotId)) {
        this.buildings.delete(bId);
        buildingsDirty = true;
      }
    }

    this.lotVersion += 1;
    if (buildingsDirty) {
      this.buildingVersion += 1;
    }
  }

  public paintZoneAt(
    pos: Vec2,
    radius: number,
    zone: ZoneType,
  ): { changed: number; clearedPoints: Vec2[] } {
    const effectiveRadius = radius + LOT_SIZE * 0.35;
    const rSq = effectiveRadius * effectiveRadius;
    let changed = 0;
    let buildingsDirty = false;
    const clearedPoints: Vec2[] = [];

    for (const lot of this.lots.values()) {
      const dx = lot.x - pos.x;
      const dz = lot.z - pos.z;
      if (dx * dx + dz * dz > rSq) continue;
      if (lot.zone === zone) continue;

      lot.zone = zone;
      changed += 1;

      if (lot.buildingId) {
        const b = this.buildings.get(lot.buildingId);
        if (b && b.zone !== zone) {
          this.buildings.delete(b.id);
          lot.buildingId = null;
          buildingsDirty = true;
        }
      }

      if (zone !== 'none') {
        clearedPoints.push({ x: lot.x, z: lot.z });
      }
    }

    if (changed > 0) {
      this.lotVersion += 1;
    }
    if (buildingsDirty) {
      this.buildingVersion += 1;
    }
    return { changed, clearedPoints };
  }

  public findBuildingNear(pos: Vec2, maxDist = 4.6): Building | null {
    let best: Building | null = null;
    let bestDistSq = maxDist * maxDist;
    for (const b of this.buildings.values()) {
      const dx = b.x - pos.x;
      const dz = b.z - pos.z;
      const d2 = dx * dx + dz * dz;
      if (d2 <= bestDistSq) {
        bestDistSq = d2;
        best = b;
      }
    }
    return best;
  }

  public removeBuilding(buildingId: string): boolean {
    const b = this.buildings.get(buildingId);
    if (!b) return false;
    const lot = this.lots.get(b.lotId);
    if (lot) {
      lot.buildingId = null;
    }
    this.buildings.delete(buildingId);
    this.buildingVersion += 1;
    this.lotVersion += 1;
    return true;
  }

  public cycleBuildingVariant(buildingId: string): boolean {
    const b = this.buildings.get(buildingId);
    if (!b) return false;
    b.variant = (b.variant + 1) % BUILDING_VARIANTS_PER_LEVEL;
    b.progress = 0.45;
    this.buildingVersion += 1;
    return true;
  }

  public getTotals(): { population: number; commercialJobs: number; industrialJobs: number } {
    let population = 0;
    let commercialJobs = 0;
    let industrialJobs = 0;

    for (const b of this.buildings.values()) {
      if (b.zone === 'residential') {
        population += b.residents;
      } else if (b.zone === 'commercial') {
        commercialJobs += b.jobs;
      } else {
        industrialJobs += b.jobs;
      }
    }
    return { population, commercialJobs, industrialJobs };
  }

  public computeDemand(): RCIDemand {
    const { population, commercialJobs, industrialJobs } = this.getTotals();
    const targetPop = Math.max(24, (commercialJobs + industrialJobs) * 1.45 + 18);
    const residential = clamp((targetPop - population) / Math.max(24, targetPop) + 0.16, -0.4, 1);

    const targetC = Math.max(8, population * 0.38);
    const commercial = clamp((targetC - commercialJobs) / Math.max(12, targetC) + 0.12, -0.4, 1);

    const targetI = Math.max(10, population * 0.42);
    const industrial = clamp((targetI - industrialJobs) / Math.max(14, targetI) + 0.14, -0.4, 1);

    return { residential, commercial, industrial };
  }

  public tick(
    dt: number,
    tickCount: number,
    demand: RCIDemand,
    fastGrowth = false,
  ): { spawnedPositions: Vec2[]; taxDelta: number; weeklyIncome: number } {
    const spawnedPositions: Vec2[] = [];
    let buildingsDirty = false;
    let lotsDirty = false;

    const progressRate = fastGrowth ? 2.6 : 0.65;
    for (const b of this.buildings.values()) {
      if (b.progress < 1) {
        b.progress = Math.min(1, b.progress + dt * progressRate);
      }
      b.ageTicks += fastGrowth ? 4 : 1;
    }

    // Spawn 1 building every 8 ticks (or up to 2 every 2 ticks in fastGrowth mode)
    const spawnInterval = fastGrowth ? 2 : 8;
    const maxSpawns = fastGrowth ? 2 : 1;
    if (tickCount % spawnInterval === 0) {
      const candidates: Array<{ lot: Lot; score: number }> = [];
      for (const lot of this.lots.values()) {
        if (lot.zone === 'none' || lot.buildingId !== null) continue;
        const d = demand[lot.zone];
        if (d <= 0.05) continue;
        // Deterministic slight tie-break jitter so growth feels organic along a block
        const jitter = Math.abs(Math.sin(lot.x * 12.9898 + lot.z * 78.233)) * 0.18;
        candidates.push({ lot, score: d + jitter });
      }

      if (candidates.length > 0) {
        candidates.sort((a, b) => b.score - a.score);
        for (let s = 0; s < Math.min(maxSpawns, candidates.length); s++) {
          const chosen = candidates[s].lot;
          const zone = chosen.zone as ActiveZoneType;
          const variant =
            Math.abs(Math.round(chosen.x * 17.3 + chosen.z * 31.7 + this.nextBuildingSeq * 5)) %
            BUILDING_VARIANTS_PER_LEVEL;
          const stats = getBuildingStats(zone, 1);
          const bId = `b_${this.nextBuildingSeq++}`;

          this.buildings.set(bId, {
            id: bId,
            lotId: chosen.id,
            zone,
            level: 1,
            variant,
            x: chosen.x,
            y: chosen.y,
            z: chosen.z,
            angle: chosen.angle,
            width: chosen.width,
            depth: chosen.depth,
            progress: 0.05,
            ageTicks: 0,
            residents: stats.residents,
            jobs: stats.jobs,
          });
          chosen.buildingId = bId;
          spawnedPositions.push({ x: chosen.x, z: chosen.z });
          buildingsDirty = true;
          lotsDirty = true;
        }
      }
    }

    // Check mature buildings for level-up (1 -> 2 -> 3 -> 4 Skyscraper)
    const upgradeInterval = fastGrowth ? 5 : 25;
    const ageLv2 = fastGrowth ? 24 : 160;
    const ageLv3 = fastGrowth ? 60 : 380;
    const ageLv4 = fastGrowth ? 110 : 620;
    if (tickCount % upgradeInterval === 0 && this.buildings.size > 0) {
      const allBuildings = Array.from(this.buildings.values());
      for (const b of allBuildings) {
        if (b.level >= 4) continue;
        if (demand[b.zone] <= 0.1) continue;

        if (b.level === 1 && b.ageTicks >= ageLv2) {
          const nearby = this.countNearbyBuildings(b, 26);
          if (nearby >= (fastGrowth ? 0 : 2)) {
            const stats = getBuildingStats(b.zone, 2);
            b.level = 2;
            b.residents = stats.residents;
            b.jobs = stats.jobs;
            b.progress = 0.28;
            buildingsDirty = true;
            if (!fastGrowth) break;
          }
        } else if (b.level === 2 && b.ageTicks >= ageLv3) {
          const nearby = this.countNearbyBuildings(b, 28);
          if (nearby >= (fastGrowth ? 1 : 4)) {
            const stats = getBuildingStats(b.zone, 3);
            b.level = 3;
            b.residents = stats.residents;
            b.jobs = stats.jobs;
            b.progress = 0.28;
            buildingsDirty = true;
            if (!fastGrowth) break;
          }
        } else if (b.level === 3 && b.ageTicks >= ageLv4 && demand[b.zone] > 0.2) {
          const nearby = this.countNearbyBuildings(b, 32);
          if (nearby >= (fastGrowth ? 2 : 5)) {
            const stats = getBuildingStats(b.zone, 4);
            b.level = 4;
            b.residents = stats.residents;
            b.jobs = stats.jobs;
            b.progress = 0.28;
            buildingsDirty = true;
            if (!fastGrowth) break;
          }
        }
      }
    }

    if (buildingsDirty) this.buildingVersion += 1;
    if (lotsDirty) this.lotVersion += 1;

    const totals = this.getTotals();
    const weeklyIncome = Math.round(
      totals.population * 4 + (totals.commercialJobs + totals.industrialJobs) * 5,
    );
    const taxDelta = tickCount % 50 === 0 && weeklyIncome > 0 ? Math.round(weeklyIncome * 0.1) : 0;

    return { spawnedPositions, taxDelta, weeklyIncome };
  }

  public spawnAllEmptyZonedLots(maxCount = 60): Vec2[] {
    const spawnedPositions: Vec2[] = [];
    for (const lot of this.lots.values()) {
      if (spawnedPositions.length >= maxCount) break;
      if (lot.zone === 'none' || lot.buildingId !== null) continue;
      const zone = lot.zone as ActiveZoneType;
      const variant =
        Math.abs(Math.round(lot.x * 17.3 + lot.z * 31.7 + this.nextBuildingSeq * 5)) %
        BUILDING_VARIANTS_PER_LEVEL;
      const stats = getBuildingStats(zone, 1);
      const bId = `b_${this.nextBuildingSeq++}`;

      this.buildings.set(bId, {
        id: bId,
        lotId: lot.id,
        zone,
        level: 1,
        variant,
        x: lot.x,
        y: lot.y,
        z: lot.z,
        angle: lot.angle,
        width: lot.width,
        depth: lot.depth,
        progress: 0.2,
        ageTicks: 0,
        residents: stats.residents,
        jobs: stats.jobs,
      });
      lot.buildingId = bId;
      spawnedPositions.push({ x: lot.x, z: lot.z });
    }
    if (spawnedPositions.length > 0) {
      this.buildingVersion += 1;
      this.lotVersion += 1;
    }
    return spawnedPositions;
  }

  public upgradeAllBuildings(): number {
    let upgraded = 0;
    for (const b of this.buildings.values()) {
      if (b.level >= 4) continue;
      const nextLevel = (b.level + 1) as BuildingLevel;
      const stats = getBuildingStats(b.zone, nextLevel);
      b.level = nextLevel;
      b.residents = stats.residents;
      b.jobs = stats.jobs;
      b.progress = 0.35;
      upgraded += 1;
    }
    if (upgraded > 0) {
      this.buildingVersion += 1;
    }
    return upgraded;
  }

  private countNearbyBuildings(target: Building, radius: number): number {
    const rSq = radius * radius;
    let count = 0;
    for (const other of this.buildings.values()) {
      if (other.id === target.id) continue;
      const dx = other.x - target.x;
      const dz = other.z - target.z;
      if (dx * dx + dz * dz <= rSq) {
        count += 1;
      }
    }
    return count;
  }

  public refreshElevations(terrain: TerrainData): void {
    if (this.lots.size === 0 && this.buildings.size === 0) return;
    for (const lot of this.lots.values()) {
      lot.y = terrain.getHeightAt(lot.x, lot.z);
    }
    for (const b of this.buildings.values()) {
      b.y = terrain.getHeightAt(b.x, b.z);
    }
    this.lotVersion += 1;
    this.buildingVersion += 1;
  }

  /** Places a pre-developed building on a specific empty lot during real-world city import */
  public placeImportedBuilding(
    lotId: string,
    zone: ActiveZoneType,
    level: BuildingLevel,
    variant: number,
  ): Building | null {
    const lot = this.lots.get(lotId);
    if (!lot || lot.buildingId !== null) return null;

    lot.zone = zone;
    const stats = getBuildingStats(zone, level);
    const id = `b_${this.nextBuildingSeq++}`;
    const safeVariant = ((Math.trunc(variant) % BUILDING_VARIANTS_PER_LEVEL) + BUILDING_VARIANTS_PER_LEVEL) % BUILDING_VARIANTS_PER_LEVEL;

    const building: Building = {
      id,
      lotId: lot.id,
      zone,
      level,
      variant: safeVariant,
      x: lot.x,
      y: lot.y,
      z: lot.z,
      angle: lot.angle,
      width: lot.width,
      depth: lot.depth,
      progress: 1,
      ageTicks: level * 40,
      residents: stats.residents,
      jobs: stats.jobs,
    };

    this.buildings.set(id, building);
    lot.buildingId = id;
    this.lotVersion += 1;
    this.buildingVersion += 1;
    return building;
  }

  public clear(): void {
    this.lots.clear();
    this.buildings.clear();
    this.nextLotSeq = 1;
    this.nextBuildingSeq = 1;
    this.lotVersion += 1;
    this.buildingVersion += 1;
  }

  public serialize(): { lots: SerializedLot[]; buildings: SerializedBuilding[] } {
    const lots: SerializedLot[] = [];
    for (const l of this.lots.values()) {
      if (l.zone !== 'none') {
        lots.push({ x: l.x, z: l.z, zone: l.zone });
      }
    }
    const buildings: SerializedBuilding[] = [];
    for (const b of this.buildings.values()) {
      buildings.push({
        x: b.x,
        z: b.z,
        zone: b.zone,
        level: b.level,
        variant: b.variant,
        ageTicks: b.ageTicks,
      });
    }
    return { lots, buildings };
  }

  public loadSnapshot(
    data: { lots: SerializedLot[]; buildings: SerializedBuilding[] },
    roads: RoadGraph,
    terrain: TerrainData,
    services?: ServiceSystem,
  ): void {
    this.lots.clear();
    this.buildings.clear();
    this.nextLotSeq = 1;
    this.nextBuildingSeq = 1;
    this.syncWithRoads(roads, terrain, services);

    const findNearestLot = (x: number, z: number): Lot | null => {
      let best: Lot | null = null;
      let bestDistSq = 2.5 * 2.5;
      for (const lot of this.lots.values()) {
        const dx = lot.x - x;
        const dz = lot.z - z;
        const d2 = dx * dx + dz * dz;
        if (d2 <= bestDistSq) {
          bestDistSq = d2;
          best = lot;
        }
      }
      return best;
    };

    for (const sl of data.lots) {
      const lot = findNearestLot(sl.x, sl.z);
      if (lot) {
        lot.zone = sl.zone;
      }
    }

    for (const sb of data.buildings) {
      const lot = findNearestLot(sb.x, sb.z);
      if (!lot || lot.buildingId !== null) continue;
      lot.zone = sb.zone;
      const stats = getBuildingStats(sb.zone, sb.level);
      const id = `b_${this.nextBuildingSeq++}`;
      this.buildings.set(id, {
        id,
        lotId: lot.id,
        zone: sb.zone,
        level: sb.level,
        variant: sb.variant,
        x: lot.x,
        y: lot.y,
        z: lot.z,
        angle: lot.angle,
        width: lot.width,
        depth: lot.depth,
        progress: 1,
        ageTicks: sb.ageTicks,
        residents: stats.residents,
        jobs: stats.jobs,
      });
      lot.buildingId = id;
    }

    this.lotVersion += 1;
    this.buildingVersion += 1;
  }
}
