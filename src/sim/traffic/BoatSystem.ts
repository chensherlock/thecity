import type { TerrainData } from '../TerrainData';
import {
  closestPointOnQuadBezier,
  evalQuadBezier,
  evalQuadBezierTangent,
} from '../road/BezierMath';
import { getSegmentBridgeClearance } from '../road/RoadElevation';
import type { RoadGraph } from '../road/RoadGraph';
import { ROAD_SPECS, type Vec2 } from '../road/RoadTypes';
import type { ServiceSystem } from '../services/ServiceSystem';

export type BoatKind = 'sailboat' | 'ferry' | 'cargo_ship' | 'cruise_ship';
export type BoatState = 'cruising' | 'docking' | 'boarding';

export const BOAT_AIR_DRAFT: Record<BoatKind, number> = {
  ferry: 3.2,
  cargo_ship: 5.0,
  sailboat: 6.0,
  cruise_ship: 7.6,
};

interface BridgeClearanceSpan {
  p0: Vec2;
  p1: Vec2;
  p2: Vec2;
  halfW: number;
  clearance: number;
}

export interface PierStats {
  pierId: string;
  label: string;
  waiting: number;
  served: number;
}

export interface Boat {
  rescueId?: string;
  id: string;
  kind: BoatKind;
  colorIndex: number;
  x: number;
  y: number;
  z: number;
  angle: number;
  prevX: number;
  prevZ: number;
  prevAngle: number;
  speed: number;
  cruiseSpeed: number;
  targetX: number;
  targetZ: number;
  currentCellKey: string;
  prevCellKey: string | null;
  bobPhase: number;
  airDraft: number;
  blockedByBridge: boolean;
  passengers: number;
  capacity: number;
  state: BoatState;
  dockTimer: number;
  originPierId: string | null;
  originPierLabel: string | null;
  targetPierId: string | null;
  targetPierLabel: string | null;
  completedTrips: number;
  pathKeys: string[];
}

interface WaterCell {
  key: string;
  x: number;
  z: number;
  neighbors: string[];
  isOpenWater: boolean;
}

interface PierDockInfo {
  pierId: string;
  label: string;
  x: number;
  z: number;
  jettyX: number;
  jettyZ: number;
  dockCell: WaterCell;
}

function wrapAngleDiff(target: number, source: number): number {
  let diff = target - source;
  while (diff > Math.PI) diff -= Math.PI * 2;
  while (diff < -Math.PI) diff += Math.PI * 2;
  return diff;
}

const CELL_STEP = 8;

/**
 * Pure TypeScript waterway navigation & pier-to-pier passenger ferry simulation
 * (sailboats, scheduled passenger ferries, and cargo ships).
 */
export class BoatSystem {
  public readonly boats = new Map<string, Boat>();
  public readonly pierStats = new Map<string, PierStats>();
  public totalPassengersCarried = 0;
  public ferryTripsCompleted = 0;

  private readonly waterCells = new Map<string, WaterCell>();
  private openWaterKeys: string[] = [];
  private allCellKeys: string[] = [];

  private builtTerrainRef: TerrainData | null = null;
  private builtTerrainVersion = -1;
  private nextSeq = 1;
  private rng = 4099;

  public saveState() {
    return structuredClone({
      totalPassengersCarried: this.totalPassengersCarried,
      ferryTripsCompleted: this.ferryTripsCompleted,
      nextSeq: this.nextSeq,
      rng: this.rng,
      boats: Array.from(this.boats.entries()),
      pierStats: Array.from(this.pierStats.entries()),
    });
  }

  public loadState(saved: ReturnType<BoatSystem['saveState']>): void {
    const data = structuredClone(saved);
    this.totalPassengersCarried = data.totalPassengersCarried;
    this.ferryTripsCompleted = data.ferryTripsCompleted;
    this.nextSeq = data.nextSeq;
    this.rng = data.rng;
    this.boats.clear();
    for (const [id, value] of data.boats) this.boats.set(id, value);
    this.pierStats.clear();
    for (const [id, value] of data.pierStats) this.pierStats.set(id, value);
  }

  private rand(): number {
    this.rng = (this.rng * 1664525 + 1013904223) >>> 0;
    return this.rng / 4294967296;
  }

  public getActivePassengers(destinationServices?: ServiceSystem): number {
    let total = 0;
    for (const b of this.boats.values()) {
      // Passing ships without a local destination do not generate city revenue.
      if (destinationServices && (!b.targetPierId || !destinationServices.buildings.has(b.targetPierId))) continue;
      if (!b.rescueId) total += b.passengers;
    }
    return total;
  }

  public getPierStats(pierId: string): PierStats | null {
    return this.pierStats.get(pierId) ?? null;
  }

  public rebuildWaterGrid(terrain: TerrainData): void {
    this.waterCells.clear();
    this.openWaterKeys = [];
    this.allCellKeys = [];
    this.builtTerrainRef = terrain;
    this.builtTerrainVersion = terrain.version;

    const bound = terrain.halfSize - 10;
    const minIdx = Math.ceil(-bound / CELL_STEP);
    const maxIdx = Math.floor(bound / CELL_STEP);

    for (let gz = minIdx; gz <= maxIdx; gz++) {
      const z = gz * CELL_STEP;
      for (let gx = minIdx; gx <= maxIdx; gx++) {
        const x = gx * CELL_STEP;
        if (terrain.getHeightAt(x, z) >= terrain.waterLevel - 0.35) continue;
        // Desert oases are small freshwater lagoons — never spawn or route boats inside them
        if (terrain.getOasisFactor(x, z) > 0) continue;

        // Gentle channel clearance check so rivers & shoreline coves stay connected
        if (
          terrain.getHeightAt(x + 3.0, z) >= terrain.waterLevel - 0.18 ||
          terrain.getHeightAt(x - 3.0, z) >= terrain.waterLevel - 0.18 ||
          terrain.getHeightAt(x, z + 3.0) >= terrain.waterLevel - 0.18 ||
          terrain.getHeightAt(x, z - 3.0) >= terrain.waterLevel - 0.18
        ) {
          continue;
        }

        const key = `${gx},${gz}`;
        this.waterCells.set(key, {
          key,
          x,
          z,
          neighbors: [],
          isOpenWater: false,
        });
      }
    }

    for (const cell of this.waterCells.values()) {
      const [gxStr, gzStr] = cell.key.split(',');
      const gx = Number(gxStr);
      const gz = Number(gzStr);

      for (let dz = -1; dz <= 1; dz++) {
        for (let dx = -1; dx <= 1; dx++) {
          if (dx === 0 && dz === 0) continue;
          const nbKey = `${gx + dx},${gz + dz}`;
          if (this.waterCells.has(nbKey)) {
            cell.neighbors.push(nbKey);
          }
        }
      }

      if (cell.neighbors.length === 8) {
        cell.isOpenWater = true;
        this.openWaterKeys.push(cell.key);
      }
      if (cell.neighbors.length > 0) {
        this.allCellKeys.push(cell.key);
      }
    }

    // Re-attach surviving boats after terraforming; only delete boats left completely high-and-dry
    for (const [id, b] of this.boats) {
      if (!this.waterCells.has(b.currentCellKey)) {
        const nearest = this.findNearestWaterCell(b.x, b.z, 28);
        if (nearest) {
          b.currentCellKey = nearest.key;
          b.prevCellKey = null;
          b.pathKeys = [];
          b.targetX = nearest.x;
          b.targetZ = nearest.z;
        } else {
          this.boats.delete(id);
        }
      }
    }
  }

  private findNearestWaterCell(x: number, z: number, maxDist = 44): WaterCell | null {
    let best: WaterCell | null = null;
    let bestD2 = maxDist * maxDist;
    for (const cell of this.waterCells.values()) {
      if (cell.neighbors.length === 0) continue;
      const dx = cell.x - x;
      const dz = cell.z - z;
      const d2 = dx * dx + dz * dz;
      if (d2 <= bestD2) {
        bestD2 = d2;
        best = cell;
      }
    }
    return best;
  }

  public isBoatBlockedAt(
    x: number,
    z: number,
    airDraft: number,
    roads: RoadGraph,
    terrain: TerrainData,
    tideOffset = 0,
  ): boolean {
    const spans = this.collectBridgeSpans(roads, terrain, tideOffset);
    return this.isBlockedByBridgeSpans(x, z, airDraft, spans);
  }

  private isBlockedByBridgeSpans(
    x: number,
    z: number,
    airDraft: number,
    bridgeSpans: ReadonlyArray<BridgeClearanceSpan>,
  ): boolean {
    for (let i = 0; i < bridgeSpans.length; i++) {
      const span = bridgeSpans[i];
      if (airDraft <= span.clearance) continue;
      const hit = closestPointOnQuadBezier(span.p0, span.p1, span.p2, { x, z }, 16);
      const r = span.halfW + 4.2;
      if (hit.distSq <= r * r) {
        return true;
      }
    }
    return false;
  }

  private collectBridgeSpans(
    roads: RoadGraph | undefined,
    terrain: TerrainData,
    tideOffset: number,
  ): BridgeClearanceSpan[] {
    const spans: BridgeClearanceSpan[] = [];
    if (!roads) return spans;
    for (const seg of roads.segments.values()) {
      const clearance = getSegmentBridgeClearance(seg, roads, terrain, tideOffset);
      if (clearance === null) continue;
      const curve = roads.getSegmentCurve(seg);
      spans.push({
        p0: curve.p0,
        p1: curve.p1,
        p2: curve.p2,
        halfW: ROAD_SPECS[seg.type].totalWidth * 0.5,
        clearance,
      });
    }
    return spans;
  }

  public rescuePath(pier: Vec2 & {angle:number}, goal: Vec2, terrain: TerrainData, roads: RoadGraph, tide: number) {
    if (this.builtTerrainRef !== terrain || this.builtTerrainVersion !== terrain.version) this.rebuildWaterGrid(terrain);
    const end = this.findNearestWaterCell(goal.x, goal.z, 12);
    const start = this.findNearestWaterCell(pier.x+Math.sin(pier.angle)*9.5, pier.z+Math.cos(pier.angle)*9.5, 22);
    if (!start || !end) return;
    const spans = this.collectBridgeSpans(roads,terrain,tide);
    const keys = this.findCellPath(start.key,end.key,BOAT_AIR_DRAFT.ferry,spans);
    if (!keys) return;
    const route = [start.key,...keys].map(key=>{
      const {x,z}=this.waterCells.get(key)!;
      return {x,z,key};
    });
    // Check between grid centres as well, including the final reach of the rescue line.
    for (let i=0;i<route.length;i++) {
      const a=route[i], b=route[i+1] ?? goal;
      const n=Math.max(1,Math.ceil(Math.hypot(b.x-a.x,b.z-a.z)));
      let shore=false;
      for (let j=0;j<=n;j++) {
        const x=a.x+(b.x-a.x)*j/n, z=a.z+(b.z-a.z)*j/n;
        if (!terrain.isWater(x,z)) shore=true;
        if (shore && (i+1<route.length || terrain.isWater(x,z))) return;
        if (this.isBlockedByBridgeSpans(x,z,BOAT_AIR_DRAFT.ferry,spans)) return;
      }
    }
    return route;
  }

  private findCellPath(
    startKey: string,
    endKey: string,
    airDraft = 0,
    bridgeSpans: ReadonlyArray<BridgeClearanceSpan> = [],
    lighthouseZones: ReadonlyArray<{ x: number; z: number; r: number }> = [],
  ): string[] | null {
    if (startKey === endKey) return [];
    const startCell = this.waterCells.get(startKey);
    const endCell = this.waterCells.get(endKey);
    if (!startCell || !endCell) return null;

    const visited = new Set<string>([startKey]);
    const parent = new Map<string, string>();
    const queue: string[] = [startKey];
    let head = 0;
    const maxVisits = 1800;

    while (head < queue.length && visited.size < maxVisits) {
      const currKey = queue[head++];
      if (currKey === endKey) {
        const path: string[] = [];
        let k: string | undefined = endKey;
        while (k && k !== startKey) {
          path.push(k);
          k = parent.get(k);
        }
        path.reverse();
        return path;
      }
      const cell = this.waterCells.get(currKey);
      if (!cell) continue;

      const neighbors = [...cell.neighbors];
      neighbors.sort((ka, kb) => {
        const ca = this.waterCells.get(ka);
        const cb = this.waterCells.get(kb);
        if (!ca || !cb) return 0;
        const da = (ca.x - endCell.x) * (ca.x - endCell.x) + (ca.z - endCell.z) * (ca.z - endCell.z);
        const db = (cb.x - endCell.x) * (cb.x - endCell.x) + (cb.z - endCell.z) * (cb.z - endCell.z);
        return da - db;
      });

      for (const nb of neighbors) {
        if (!visited.has(nb)) {
          const nbCell = this.waterCells.get(nb);
          if (
            nbCell &&
            bridgeSpans.length > 0 &&
            this.isBlockedByBridgeSpans(nbCell.x, nbCell.z, airDraft, bridgeSpans)
          ) {
            continue;
          }
          if (nbCell && this.isInsideLighthouseZone(nbCell.x, nbCell.z, lighthouseZones)) {
            continue;
          }
          visited.add(nb);
          parent.set(nb, currKey);
          queue.push(nb);
        }
      }
    }
    return null;
  }

  private collectDockInfos(services?: ServiceSystem): PierDockInfo[] {
    if (!services) {
      if (this.pierStats.size > 0) this.pierStats.clear();
      return [];
    }

    const activeIds = new Set<string>();
    const docks: PierDockInfo[] = [];
    let index = 1;

    for (const s of services.buildings.values()) {
      if (s.type !== 'ferry_pier') continue;
      activeIds.add(s.id);
      const label = `${index++} 號碼頭`;

      let stats = this.pierStats.get(s.id);
      if (!stats) {
        stats = { pierId: s.id, label, waiting: 12, served: 0 };
        this.pierStats.set(s.id, stats);
      } else {
        stats.label = label;
      }

      const jettyX = s.x + Math.sin(s.angle) * 9.5;
      const jettyZ = s.z + Math.cos(s.angle) * 9.5;
      const cell =
        this.findNearestWaterCell(jettyX, jettyZ, 44) ?? this.findNearestWaterCell(s.x, s.z, 48);
      if (!cell) continue;

      docks.push({
        pierId: s.id,
        label,
        x: s.x,
        z: s.z,
        jettyX,
        jettyZ,
        dockCell: cell,
      });
    }

    for (const id of this.pierStats.keys()) {
      if (!activeIds.has(id)) {
        this.pierStats.delete(id);
      }
    }

    return docks;
  }

  private cachedBoatEnvKey = '';
  private cachedBridgeSpansKey = '';
  private cachedBridgeSpans: BridgeClearanceSpan[] = [];
  private cachedLighthouseZones: Array<{ x: number; z: number; r: number }> = [];
  private cachedBridgeObstacles: Array<{ x: number; z: number; r: number }> = [];
  private cachedDockInfos: PierDockInfo[] = [];
  private readonly stuckTimers = new Map<string, number>();

  public tick(
    dt: number,
    tickCount: number,
    terrain: TerrainData,
    services?: ServiceSystem,
    population = 0,
    roads?: RoadGraph,
    tideOffset = 0,
  ): void {
    if (this.builtTerrainRef !== terrain || this.builtTerrainVersion !== terrain.version) {
      this.rebuildWaterGrid(terrain);
    }

    if (this.allCellKeys.length < 3) {
      if (this.boats.size > 0) this.boats.clear();
      return;
    }

    const tideBucket = Math.round(tideOffset * 20);
    const spanKey = `${roads?.version ?? -1}_${terrain.version}_${tideBucket}`;
    if (spanKey !== this.cachedBridgeSpansKey) {
      this.cachedBridgeSpansKey = spanKey;
      this.cachedBridgeSpans = this.collectBridgeSpans(roads, terrain, tideOffset);
      // Clear stale detour paths on boats that were previously blocked by a low bridge
      for (const boat of this.boats.values()) {
        if (boat.blockedByBridge) {
          boat.pathKeys = [];
          boat.blockedByBridge = false;
        }
      }
    }
    const bridgeSpans = this.cachedBridgeSpans;

    const envKey = `${roads?.version ?? -1}_${services?.version ?? -1}_${terrain.version}`;
    if (envKey !== this.cachedBoatEnvKey) {
      this.cachedBoatEnvKey = envKey;
      const lhZones: Array<{ x: number; z: number; r: number }> = [];
      if (services) {
        for (const s of services.buildings.values()) {
          if (s.type === 'lighthouse') {
            lhZones.push({ x: s.x, z: s.z, r: 19.0 });
          }
        }
      }
      this.cachedLighthouseZones = lhZones;

      const bObs: Array<{ x: number; z: number; r: number }> = [...lhZones];
      if (roads) {
        for (const seg of roads.segments.values()) {
          if (seg.type === 'road_tunnel' || seg.type === 'road_mountain_tunnel') continue;
          const curve = roads.getSegmentCurve(seg);
          let waterHits = 0;
          for (let s = 1; s <= 5; s++) {
            const sp = evalQuadBezier(curve.p0, curve.p1, curve.p2, s / 6);
            if (terrain.getHeightAt(sp.x, sp.z) < terrain.waterLevel + 0.25) waterHits += 1;
          }
          if (waterHits < 1 && seg.type !== 'road_bridge') continue;

          const segStyle = seg.bridgeStyle ?? 'cable_stayed';
          const noMidWaterPier =
            segStyle === 'arch' || segStyle === 'tied_arch' || segStyle === 'bascule';
          const clearMainSpan =
            segStyle === 'suspension' ||
            segStyle === 'cable_stayed' ||
            segStyle === 'extradosed' ||
            segStyle === 'cantilever';
          if (!noMidWaterPier) {
            const pierCount = Math.max(1, Math.floor(seg.length / 24));
            for (let i = 1; i < pierCount; i++) {
              const tt = i / pierCount;
              if (clearMainSpan && tt >= 0.2 && tt <= 0.8) continue;
              const pt = evalQuadBezier(curve.p0, curve.p1, curve.p2, tt);
              if (terrain.getHeightAt(pt.x, pt.z) < terrain.waterLevel + 0.15) {
                bObs.push({ x: pt.x, z: pt.z, r: 1.1 });
              }
            }
          }

          const isTowerBridge =
            seg.type === 'road_bridge' ||
            ((seg.type === 'road_2lane' || seg.type === 'road_4lane') && seg.length >= 34);
          if (!isTowerBridge) continue;

          const style = seg.bridgeStyle ?? 'cable_stayed';
          const towerTs =
            style === 'suspension'
              ? [0.26, 0.74]
              : style === 'cantilever' || style === 'extradosed' || style === 'bascule'
                ? [0.28, 0.72]
                : seg.length >= 65
                  ? [0.32, 0.68]
                  : seg.length >= 24
                    ? [0.5]
                    : [];
          const halfW = ROAD_SPECS[seg.type].totalWidth * 0.5 - 0.1;
          for (const tt of towerTs) {
            const pt = evalQuadBezier(curve.p0, curve.p1, curve.p2, tt);
            const tan = evalQuadBezierTangent(curve.p0, curve.p1, curve.p2, tt);
            const rx = -tan.z;
            const rz = tan.x;
            bObs.push({ x: pt.x - rx * halfW, z: pt.z - rz * halfW, r: 2.2 });
            bObs.push({ x: pt.x + rx * halfW, z: pt.z + rz * halfW, r: 2.2 });
          }
        }
      }
      this.cachedBridgeObstacles = bObs;
      this.cachedDockInfos = this.collectDockInfos(services);
    }
    const lighthouseZones = this.cachedLighthouseZones;
    const bridgeObstacles = this.cachedBridgeObstacles;
    const dockInfos = this.cachedDockInfos;

    // Accumulate waiting commuters at each active pier
    if (dockInfos.length > 0 && tickCount % 8 === 0) {
      const inflow = Math.max(2, Math.round(population * 0.04 + 2));
      for (const d of dockInfos) {
        const stats = this.pierStats.get(d.pierId);
        if (stats) {
          stats.waiting = Math.min(60, stats.waiting + inflow);
        }
      }
    }

    const targetFerries =
      dockInfos.length >= 2
        ? Math.min(10, Math.max(3, dockInfos.length * 2))
        : dockInfos.length === 1
          ? 2
          : 0;
    const targetCruises =
      this.openWaterKeys.length >= 28 ? 2 : this.openWaterKeys.length >= 10 ? 1 : 0;
    const targetBoats = Math.min(
      32,
      Math.max(3, targetFerries + targetCruises + Math.floor(this.allCellKeys.length / 18)),
    );

    let activePierFerries = 0;
    let activeCruises = 0;
    for (const b of this.boats.values()) {
      if (b.kind === 'ferry' && b.targetPierId !== null) {
        activePierFerries += 1;
      } else if (b.kind === 'cruise_ship') {
        activeCruises += 1;
      }
    }

        if (tickCount % 5 === 0) {
      if (dockInfos.length > 0 && activePierFerries < targetFerries && this.boats.size < targetBoats + 2) {
        this.spawnPierFerry(dockInfos, population, terrain);
      } else if (activeCruises < targetCruises && this.boats.size < targetBoats + 1) {
        this.spawnCruiseShip(terrain, lighthouseZones);
      } else if (this.boats.size < targetBoats) {
        this.spawnBoat(terrain, population, dockInfos.length === 0, lighthouseZones);
      }
    }

    if (this.boats.size > targetBoats + 4) {
      let drop = this.boats.size - (targetBoats + 4);
      for (const [id, b] of this.boats) {
        if (drop <= 0) break;
        if (b.rescueId) continue;
        if (b.kind === 'ferry' && b.targetPierId !== null && dockInfos.length > 0) continue;
        this.boats.delete(id);
        drop -= 1;
      }
    }

    const dockByPierId = new Map<string, PierDockInfo>();
    for (const d of dockInfos) dockByPierId.set(d.pierId, d);

    for (const [id, b] of this.boats) {
      if (b.rescueId) continue;
      b.prevX = b.x;
      b.prevZ = b.z;
      b.prevAngle = b.angle;
      b.y = terrain.waterLevel + 0.06;

      if (b.state === 'boarding') {
        b.speed = Math.max(0, b.speed - 6.0 * dt);
        b.dockTimer -= dt;
        if (b.dockTimer <= 0) {
          b.state = 'cruising';
          b.speed = b.cruiseSpeed;
          this.assignNextPierTarget(
            b,
            dockInfos,
            dockByPierId.get(b.targetPierId ?? ''),
            bridgeSpans,
            lighthouseZones,
          );
        }
        continue;
      }

      if (b.kind === 'ferry' && dockInfos.length > 0) {
        if (!b.targetPierId || !dockByPierId.has(b.targetPierId)) {
          this.assignNextPierTarget(b, dockInfos, undefined, bridgeSpans, lighthouseZones);
        }
      } else if (b.targetPierId !== null && dockInfos.length === 0) {
        b.originPierId = null;
        b.originPierLabel = null;
        b.targetPierId = null;
        b.targetPierLabel = null;
        b.pathKeys = [];
      }

      const dx = b.targetX - b.x;
      const dz = b.targetZ - b.z;
      const dist = Math.hypot(dx, dz);

      if (dist < 4.8) {
        const targetDock = b.targetPierId ? dockByPierId.get(b.targetPierId) : undefined;
        if (
          targetDock &&
          (b.currentCellKey === targetDock.dockCell.key || Math.hypot(b.x - targetDock.dockCell.x, b.z - targetDock.dockCell.z) < 9.5) &&
          b.pathKeys.length === 0
        ) {
          // Arrived at target pier: disembark passengers & board commuters waiting at this pier
          const arrivingPassengers = b.passengers;
          this.totalPassengersCarried += arrivingPassengers;
          this.ferryTripsCompleted += 1;
          b.completedTrips += 1;

          const pStats = this.pierStats.get(targetDock.pierId);
          if (pStats) {
            pStats.served += arrivingPassengers;
            const baselineDemand = Math.max(6, Math.round(population * 0.1 + 6 + this.rand() * 10));
            const boarded = Math.min(b.capacity, Math.max(baselineDemand, pStats.waiting));
            pStats.waiting = Math.max(0, pStats.waiting - Math.min(pStats.waiting, boarded));
            b.passengers = boarded;
          } else {
            b.passengers = Math.min(
              b.capacity,
              Math.max(6, Math.round(population * 0.12 + 6 + this.rand() * 12)),
            );
          }

          b.state = 'boarding';
          b.dockTimer = 3.2;
          continue;
        }

        let nextCell: WaterCell | null = null;
        if (b.pathKeys.length > 0) {
          const nextKey = b.pathKeys.shift()!;
          const cand = this.waterCells.get(nextKey) ?? null;
          if (
            cand &&
            !this.isBlockedByBridgeSpans(cand.x, cand.z, b.airDraft, bridgeSpans) &&
            !this.isInsideLighthouseZone(cand.x, cand.z, lighthouseZones)
          ) {
            nextCell = cand;
          } else {
            b.pathKeys = [];
          }
        }
        if (!nextCell) {
          nextCell =
            this.pickNextCell(b, bridgeSpans, lighthouseZones) ??
            this.findNearestWaterCell(b.x, b.z, 28);
        }
        if (!nextCell) {
          this.boats.delete(id);
          continue;
        }

        b.prevCellKey = b.currentCellKey;
        b.currentCellKey = nextCell.key;
        const isFinalDockStep =
          targetDock && nextCell.key === targetDock.dockCell.key && b.pathKeys.length === 0;
        b.targetX = isFinalDockStep ? nextCell.x : nextCell.x + (this.rand() - 0.5) * 2.0;
        b.targetZ = isFinalDockStep ? nextCell.z : nextCell.z + (this.rand() - 0.5) * 2.0;
        if (targetDock && b.pathKeys.length <= 2) {
          b.state = 'docking';
        }
      }

      const desiredAngle = Math.atan2(b.targetX - b.x, b.targetZ - b.z);
      let avoidTurn = 0;
      let speedScale = 1.0;
      let sepX = 0;
      let sepZ = 0;

      // Boat-to-boat collision avoidance (sized to beam + safe passing clearance so boats can pass in narrow channels)
      const getBoatRadius = (kind: Boat['kind']): number =>
        kind === 'cruise_ship' ? 4.5 : kind === 'cargo_ship' ? 3.6 : kind === 'ferry' ? 2.7 : 2.0;
      const selfRadius = getBoatRadius(b.kind);
      const fwdX = Math.sin(b.angle);
      const fwdZ = Math.cos(b.angle);
      const rightX = -fwdZ;
      const rightZ = fwdX;
      for (const other of this.boats.values()) {
        if (other.id === b.id) continue;
        const otherRadius = getBoatRadius(other.kind);
        const minSep = selfRadius + otherRadius + 0.9;
        const ox = other.x - b.x;
        const oz = other.z - b.z;
        const dist = Math.hypot(ox, oz);
        if (dist > minSep + 7.0) continue;

        // Gentle quadratic separation push ONLY when hulls are actually encroaching (smooth zero-derivative boundary = no bouncing!)
        if (dist < minSep * 0.92) {
          const u = (minSep * 0.92 - dist) / (minSep * 0.92);
          const pushMag = u * u * 1.8;
          if (dist > 1e-3) {
            sepX -= (ox / dist) * pushMag;
            sepZ -= (oz / dist) * pushMag;
          } else {
            const tieAng = b.id > other.id ? 0.7 : -2.4;
            sepX += Math.sin(tieAng) * 1.2;
            sepZ += Math.cos(tieAng) * 1.2;
          }
        }

        if (dist < 1e-3) continue;
        const fwdDot = ox * fwdX + oz * fwdZ;
        if (fwdDot > -0.5 || dist < minSep) {
          const latDot = ox * rightX + oz * rightZ;
          const urgency = Math.max(0, 1 - dist / (minSep + 6.5));
          // Hysteresis-free maritime starboard steering: always steer right (-1) unless clearly on port side (latDot < -1.4)
          const steerDir = latDot < -1.4 ? 1.0 : -1.15;
          avoidTurn += steerDir * urgency * 1.25;
          // Smooth one-sided yield to crossing vessel ahead
          const otherAhead = fwdDot > 0.8 && Math.abs(latDot) < minSep * 0.8;
          if (otherAhead && dist < minSep * 1.2 && (other.state === 'boarding' || b.id > other.id)) {
            speedScale = Math.min(speedScale, 0.15);
          } else if (dist < minSep && fwdDot > 0) {
            speedScale = Math.min(speedScale, 0.5);
          } else {
            speedScale = Math.min(speedScale, 0.82);
          }
        }
      }

      // Bridge pylon leg, centerline pier & lighthouse safety-zone avoidance
      for (let i = 0; i < bridgeObstacles.length; i++) {
        const obs = bridgeObstacles[i];
        const ox = obs.x - b.x;
        const oz = obs.z - b.z;
        const dist = Math.hypot(ox, oz);
        const safeR = Math.min(2.2, selfRadius * 0.5) + obs.r;
        const detectR = safeR + 6.0;
        if (dist < detectR && dist > 1e-3) {
          const fwdDot = ox * fwdX + oz * fwdZ;
          if (fwdDot > -1.0 || dist < safeR) {
            const latDot = ox * rightX + oz * rightZ;
            const urgency = Math.max(0, 1 - dist / detectR);
            // Smooth starboard bias avoids left-right chatter when head-on to a pier
            const steerDir = latDot < -0.9 ? 1.0 : -1.0;
            avoidTurn += steerDir * (dist < safeR ? 1.5 : 0.95) * urgency;
          }
        }
      }

      // Clamp total avoidance turn & apply realistic smooth marine rudder inertia (eliminates heading jitter!)
      const clampedAvoid = Math.max(-1.35, Math.min(1.35, avoidTurn));
      const diff = wrapAngleDiff(desiredAngle, b.angle) + clampedAvoid * 0.7;
      const maxTurn = 1.45 * dt;
      b.angle += Math.max(-maxTurn, Math.min(maxTurn, diff));

      // Smooth acceleration / deceleration instead of instant speed snaps
      const baseSpd = b.state === 'docking' ? Math.max(2.4, b.cruiseSpeed * 0.72) : b.cruiseSpeed;
      const targetSpeed = baseSpd * speedScale;
      const speedDelta = targetSpeed - b.speed;
      b.speed += Math.max(-3.2 * dt, Math.min(2.2 * dt, speedDelta));

      let nextX = b.x + (Math.sin(b.angle) * b.speed + sepX) * dt;
      let nextZ = b.z + (Math.cos(b.angle) * b.speed + sepZ) * dt;
      const lowBridgeBlocked = this.isBlockedByBridgeSpans(
        nextX,
        nextZ,
        b.airDraft + 0.25,
        bridgeSpans,
      );
      const lighthouseBlocked = this.isInsideLighthouseZone(nextX, nextZ, lighthouseZones, selfRadius * 0.6);

      // Softly nudge tangentially around bridge piers (blended 35% per tick so hulls never bounce/jitter)
      for (let i = 0; i < bridgeObstacles.length; i++) {
        const obs = bridgeObstacles[i];
        if (obs.r > 10) continue; // Lighthouses handled by lighthouseBlocked
        const minR = Math.min(1.6, selfRadius * 0.38) + obs.r;
        const dx = nextX - obs.x;
        const dz = nextZ - obs.z;
        const nxtD = Math.hypot(dx, dz);
        if (nxtD < minR && nxtD > 1e-3) {
          const push = (minR - nxtD) * 0.35;
          nextX += (dx / nxtD) * push;
          nextZ += (dz / nxtD) * push;
        }
      }

      const liveSeaY = terrain.waterLevel + tideOffset;
      const hullDraft =
        b.state === 'docking'
          ? 0.1
          : b.kind === 'cruise_ship'
            ? 0.28
            : b.kind === 'cargo_ship'
              ? 0.22
              : 0.12;
      const curGroundY = terrain.getHeightAt(b.x, b.z);
      const nextGroundY = terrain.getHeightAt(nextX, nextZ);
      const waterDeepEnough =
        nextGroundY < liveSeaY - hullDraft ||
        (curGroundY >= liveSeaY - hullDraft && nextGroundY < curGroundY - 0.005);

      b.blockedByBridge = lowBridgeBlocked;
      let movedDist = 0;
      // Keep hull strictly in water (accounting for live tide), clear of low bridges and lighthouses
      if (lowBridgeBlocked || lighthouseBlocked) {
        b.speed = Math.max(0.4, b.speed * 0.82);
        b.pathKeys = [];
        const alt = this.pickNextCell(b, bridgeSpans, lighthouseZones);
        if (alt) {
          b.targetX = alt.x;
          b.targetZ = alt.z;
        }
      } else if (waterDeepEnough) {
        movedDist = Math.hypot(nextX - b.x, nextZ - b.z);
        b.x = nextX;
        b.z = nextZ;
      } else {
        // Smoothly steer toward deeper water without sudden snaps
        const deepCell = this.findNearestWaterCell(b.x, b.z, 26);
        if (deepCell && Math.hypot(deepCell.x - b.x, deepCell.z - b.z) > 2.5) {
          b.targetX = deepCell.x;
          b.targetZ = deepCell.z;
        }
      }

      // Anti-stuck recovery: if a boat makes almost no progress for > 2.2s, smoothly re-target open deep water
      if (movedDist < 0.3 * dt) {
        const stuck = (this.stuckTimers.get(id) ?? 0) + dt;
        this.stuckTimers.set(id, stuck);
        if (stuck >= 2.2) {
          this.stuckTimers.set(id, 0);
          b.pathKeys = [];
          let escapeCell: WaterCell | null = null;
          let bestDist = Infinity;
          const searchPool = this.openWaterKeys.length > 0 ? this.openWaterKeys : this.allCellKeys;
          for (let k = 0; k < searchPool.length; k++) {
            const c = this.waterCells.get(searchPool[k]);
            if (!c) continue;
            const d = Math.hypot(c.x - b.x, c.z - b.z);
            if (d < 10 || d >= bestDist) continue;
            if (terrain.getHeightAt(c.x, c.z) >= liveSeaY - 0.4) continue;
            if (this.isBlockedByBridgeSpans(c.x, c.z, b.airDraft + 0.25, bridgeSpans)) continue;
            if (this.isInsideLighthouseZone(c.x, c.z, lighthouseZones, selfRadius)) continue;
            bestDist = d;
            escapeCell = c;
          }
          if (escapeCell) {
            b.targetX = escapeCell.x;
            b.targetZ = escapeCell.z;
          }
        }
      } else {
        this.stuckTimers.delete(id);
      }
    }
  }

  private assignNextPierTarget(
    b: Boat,
    dockInfos: PierDockInfo[],
    departedDock?: PierDockInfo,
    bridgeSpans: ReadonlyArray<BridgeClearanceSpan> = [],
    lighthouseZones: ReadonlyArray<{ x: number; z: number; r: number }> = [],
  ): void {
    b.pathKeys = [];
    if (dockInfos.length === 0) {
      b.originPierId = null;
      b.originPierLabel = null;
      b.targetPierId = null;
      b.targetPierLabel = null;
      return;
    }

    if (departedDock) {
      b.originPierId = departedDock.pierId;
      b.originPierLabel = departedDock.label;
    }

    const others = dockInfos.filter((d) => d.pierId !== (departedDock?.pierId ?? b.targetPierId));
    // Prefer a reachable pier if multiple exist
    let chosen: PierDockInfo | null = null;
    let bestPath: string[] | null = null;

    if (others.length > 0) {
      const startIdx = Math.floor(this.rand() * others.length);
      for (let i = 0; i < others.length; i++) {
        const cand = others[(startIdx + i) % others.length];
        const path = this.findCellPath(b.currentCellKey, cand.dockCell.key, b.airDraft, bridgeSpans);
        if (path && path.length > 0) {
          chosen = cand;
          bestPath = path;
          break;
        }
      }
      if (!chosen) {
        chosen = others[0];
      }
    } else {
      chosen = dockInfos[0];
    }

    b.targetPierId = chosen.pierId;
    b.targetPierLabel = chosen.label;

    if (
      dockInfos.length === 1 &&
      b.currentCellKey === chosen.dockCell.key &&
      this.allCellKeys.length > 4
    ) {
      const midKey = this.allCellKeys[Math.floor(this.rand() * this.allCellKeys.length)];
      const leg1 = this.findCellPath(b.currentCellKey, midKey) ?? [];
      const leg2 = this.findCellPath(midKey, chosen.dockCell.key) ?? [];
      b.pathKeys = [...leg1, ...leg2];
      return;
    }

    if (bestPath) {
      b.pathKeys = bestPath;
    } else {
      const path = this.findCellPath(
        b.currentCellKey,
        chosen.dockCell.key,
        b.airDraft,
        bridgeSpans,
        lighthouseZones,
      );
      if (path && path.length > 0) {
        b.pathKeys = path;
      }
    }
  }

  private spawnPierFerry(dockInfos: PierDockInfo[], population: number, terrain: TerrainData): void {
    const startDock = dockInfos[Math.floor(this.rand() * dockInfos.length)];
    const startCell = startDock.dockCell;

    for (const existing of this.boats.values()) {
      if (Math.hypot(existing.x - startCell.x, existing.z - startCell.z) < 8) {
        return;
      }
    }

    const nbKey = startCell.neighbors[Math.floor(this.rand() * startCell.neighbors.length)];
    const nb = this.waterCells.get(nbKey);
    if (!nb) return;

    const cruiseSpeed = 5.2 + this.rand() * 1.4;
    const capacity = 45;
    const stats = this.pierStats.get(startDock.pierId);
    const baseline = Math.max(6, Math.round(population * 0.1 + 6 + this.rand() * 10));
    const passengers = stats
      ? Math.min(capacity, Math.max(baseline, stats.waiting))
      : baseline;
    if (stats) {
      stats.waiting = Math.max(0, stats.waiting - Math.min(stats.waiting, passengers));
    }

    const angle = Math.atan2(nb.x - startCell.x, nb.z - startCell.z);
    const id = `boat_${this.nextSeq++}`;
    const boat: Boat = {
      id,
      kind: 'ferry',
      colorIndex: 1,
      x: startCell.x,
      y: terrain.waterLevel + 0.06,
      z: startCell.z,
      angle,
      prevX: startCell.x,
      prevZ: startCell.z,
      prevAngle: angle,
      speed: cruiseSpeed,
      cruiseSpeed,
      targetX: nb.x,
      targetZ: nb.z,
      currentCellKey: startCell.key,
      prevCellKey: null,
      bobPhase: this.rand() * Math.PI * 2,
      airDraft: BOAT_AIR_DRAFT.ferry,
      blockedByBridge: false,
      passengers,
      capacity,
      state: 'cruising',
      dockTimer: 0,
      originPierId: startDock.pierId,
      originPierLabel: startDock.label,
      targetPierId: startDock.pierId,
      targetPierLabel: startDock.label,
      completedTrips: 0,
      pathKeys: [],
    };
    this.assignNextPierTarget(boat, dockInfos, startDock);
    this.boats.set(id, boat);
  }

  private isInsideLighthouseZone(
    x: number,
    z: number,
    lighthouseZones: ReadonlyArray<{ x: number; z: number; r: number }>,
    extraPad = 0,
  ): boolean {
    for (let i = 0; i < lighthouseZones.length; i++) {
      const lh = lighthouseZones[i];
      const r = lh.r + extraPad;
      const dx = x - lh.x;
      const dz = z - lh.z;
      if (dx * dx + dz * dz < r * r) {
        return true;
      }
    }
    return false;
  }

  private spawnCruiseShip(
    terrain: TerrainData,
    lighthouseZones: ReadonlyArray<{ x: number; z: number; r: number }> = [],
  ): void {
    const pool = this.openWaterKeys.length > 0 ? this.openWaterKeys : this.allCellKeys;
    if (pool.length === 0) return;

    const startKey = pool[Math.floor(this.rand() * pool.length)];
    const startCell = this.waterCells.get(startKey);
    if (!startCell || startCell.neighbors.length === 0) return;
    if (this.isInsideLighthouseZone(startCell.x, startCell.z, lighthouseZones, 4)) return;

    for (const existing of this.boats.values()) {
      if (Math.hypot(existing.x - startCell.x, existing.z - startCell.z) < 22) {
        return;
      }
    }

    const nbKey = startCell.neighbors[Math.floor(this.rand() * startCell.neighbors.length)];
    const nb = this.waterCells.get(nbKey);
    if (!nb) return;

    const angle = Math.atan2(nb.x - startCell.x, nb.z - startCell.z);
    const cruiseSpeed = 2.6 + this.rand() * 0.7;
    const capacity = 320;
    const passengers = 150 + Math.floor(this.rand() * 161);
    const id = `boat_${this.nextSeq++}`;

    this.boats.set(id, {
      id,
      kind: 'cruise_ship',
      colorIndex: Math.floor(this.rand() * 6),
      x: startCell.x,
      y: terrain.waterLevel + 0.06,
      z: startCell.z,
      angle,
      prevX: startCell.x,
      prevZ: startCell.z,
      prevAngle: angle,
      speed: cruiseSpeed,
      cruiseSpeed,
      targetX: nb.x,
      targetZ: nb.z,
      currentCellKey: nb.key,
      prevCellKey: startCell.key,
      bobPhase: this.rand() * Math.PI * 2,
      airDraft: BOAT_AIR_DRAFT.cruise_ship,
      blockedByBridge: false,
      passengers,
      capacity,
      state: 'cruising',
      dockTimer: 0,
      originPierId: null,
      originPierLabel: null,
      targetPierId: null,
      targetPierLabel: null,
      completedTrips: 0,
      pathKeys: [],
    });
  }

  private spawnBoat(
    terrain: TerrainData,
    population = 0,
    allowRandomFerry = true,
    lighthouseZones: ReadonlyArray<{ x: number; z: number; r: number }> = [],
  ): void {
    const startKey = this.allCellKeys[Math.floor(this.rand() * this.allCellKeys.length)];
    const startCell = this.waterCells.get(startKey);
    if (startCell && this.isInsideLighthouseZone(startCell.x, startCell.z, lighthouseZones, 2)) {
      return;
    }
    if (!startCell || startCell.neighbors.length === 0) return;

    for (const existing of this.boats.values()) {
      if (Math.hypot(existing.x - startCell.x, existing.z - startCell.z) < 14) {
        return;
      }
    }

    const roll = this.rand();
    let kind: BoatKind = 'sailboat';
    if (startCell.isOpenWater && roll < 0.28) {
      kind = 'cargo_ship';
    } else if (allowRandomFerry && roll < 0.62) {
      kind = 'ferry';
    }

    const nbKey = startCell.neighbors[Math.floor(this.rand() * startCell.neighbors.length)];
    const nb = this.waterCells.get(nbKey);
    if (!nb) return;

    const angle = Math.atan2(nb.x - startCell.x, nb.z - startCell.z);
    const cruiseSpeed =
      kind === 'cargo_ship'
        ? 3.2 + this.rand() * 1.1
        : kind === 'ferry'
          ? 4.6 + this.rand() * 1.4
          : 3.6 + this.rand() * 1.5;

    const capacity = kind === 'ferry' ? 45 : kind === 'sailboat' ? 4 : 0;
    const passengers =
      kind === 'cargo_ship'
        ? 0
        : kind === 'sailboat'
          ? 1 + Math.floor(this.rand() * 4)
          : Math.min(capacity, Math.max(4, Math.round(population * 0.08 + 4 + this.rand() * 8)));

    const id = `boat_${this.nextSeq++}`;
    this.boats.set(id, {
      id,
      kind,
      colorIndex: Math.floor(this.rand() * 6),
      x: startCell.x,
      y: terrain.waterLevel + 0.06,
      z: startCell.z,
      angle,
      prevX: startCell.x,
      prevZ: startCell.z,
      prevAngle: angle,
      speed: cruiseSpeed,
      cruiseSpeed,
      targetX: nb.x,
      targetZ: nb.z,
      currentCellKey: nb.key,
      prevCellKey: startCell.key,
      bobPhase: this.rand() * Math.PI * 2,
      airDraft: BOAT_AIR_DRAFT[kind],
      blockedByBridge: false,
      passengers,
      capacity,
      state: 'cruising',
      dockTimer: 0,
      originPierId: null,
      originPierLabel: null,
      targetPierId: null,
      targetPierLabel: null,
      completedTrips: 0,
      pathKeys: [],
    });
  }

  private pickNextCell(
    boat: Boat,
    bridgeSpans: ReadonlyArray<BridgeClearanceSpan> = [],
    lighthouseZones: ReadonlyArray<{ x: number; z: number; r: number }> = [],
  ): WaterCell | null {
    const curr = this.waterCells.get(boat.currentCellKey);
    if (!curr || curr.neighbors.length === 0) return null;

    const fwdX = Math.sin(boat.angle);
    const fwdZ = Math.cos(boat.angle);

    let best: WaterCell | null = null;
    let bestScore = -Infinity;

    for (const key of curr.neighbors) {
      const cand = this.waterCells.get(key);
      if (!cand) continue;
      if (
        bridgeSpans.length > 0 &&
        this.isBlockedByBridgeSpans(cand.x, cand.z, boat.airDraft, bridgeSpans)
      ) {
        continue;
      }
      if (this.isInsideLighthouseZone(cand.x, cand.z, lighthouseZones)) {
        continue;
      }
      if (
        (boat.kind === 'cargo_ship' || boat.kind === 'cruise_ship') &&
        cand.neighbors.length < 4 &&
        curr.neighbors.length >= 4
      ) {
        continue;
      }
      if (boat.kind === 'cruise_ship' && curr.isOpenWater && !cand.isOpenWater && curr.neighbors.length === 8) {
        // Gently prefer open water channels for large cruise liners
        const openBias = -0.7;
        const dx = cand.x - curr.x;
        const dz = cand.z - curr.z;
        const len = Math.hypot(dx, dz) || 1;
        const align = (dx / len) * fwdX + (dz / len) * fwdZ;
        const backtrackPenalty = key === boat.prevCellKey ? -2.4 : 0;
        const score = align * 1.8 + backtrackPenalty + openBias + (this.rand() - 0.5) * 0.35;
        if (score > bestScore) {
          bestScore = score;
          best = cand;
        }
        continue;
      }
      const dx = cand.x - curr.x;
      const dz = cand.z - curr.z;
      const len = Math.hypot(dx, dz) || 1;
      const align = (dx / len) * fwdX + (dz / len) * fwdZ;
      const backtrackPenalty = key === boat.prevCellKey ? -2.2 : 0;
      const score = align * 1.8 + backtrackPenalty + (this.rand() - 0.5) * 0.45;
      if (score > bestScore) {
        bestScore = score;
        best = cand;
      }
    }

    if (!best) {
      const fallbackKey = curr.neighbors[Math.floor(this.rand() * curr.neighbors.length)];
      return this.waterCells.get(fallbackKey) ?? null;
    }
    return best;
  }

  public findBoatNear(pos: Vec2, maxDist = 5.5): Boat | null {
    let best: Boat | null = null;
    let bestD2 = maxDist * maxDist;
    for (const b of this.boats.values()) {
      const dx = b.x - pos.x;
      const dz = b.z - pos.z;
      const d2 = dx * dx + dz * dz;
      if (d2 <= bestD2) {
        bestD2 = d2;
        best = b;
      }
    }
    return best;
  }

  public clear(): void {
    this.boats.clear();
    this.pierStats.clear();
    this.totalPassengersCarried = 0;
    this.ferryTripsCompleted = 0;
    this.nextSeq = 1;
  }
}
