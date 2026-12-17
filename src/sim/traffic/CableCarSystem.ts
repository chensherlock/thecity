import type { TerrainData } from '../TerrainData';
import type { Vec2 } from '../road/RoadTypes';
import type { ServiceSystem } from '../services/ServiceSystem';
import type { ServiceBuilding } from '../services/ServiceTypes';

export interface CableCarPylon {
  x: number;
  groundY: number;
  topY: number;
  z: number;
  angle: number;
}

export interface CableCarLine {
  id: string;
  stationAId: string;
  stationBId: string;
  stationALabel: string;
  stationBLabel: string;
  ax: number;
  ay: number;
  az: number;
  bx: number;
  by: number;
  bz: number;
  angle: number;
  length: number;
  pylons: CableCarPylon[];
  nodes: Array<{ x: number; topY: number; z: number }>;
  cumLengths: number[];
}

export interface CableCarCabin {
  id: string;
  lineId: string;
  colorIndex: number;
  t: number; // 0..1 along line
  direction: 1 | -1;
  lateralOffset: number;
  speed: number;
  x: number;
  y: number;
  z: number;
  angle: number;
  prevX: number;
  prevY: number;
  prevZ: number;
  prevAngle: number;
  passengers: number;
  capacity: number;
  tripsCompleted: number;
  routeLabel: string;
  swayPhase: number;
}

export interface CableCarStationStats {
  stationId: string;
  label: string;
  connectedLines: number;
  served: number;
}

const CABIN_CAPACITY = 12;
const LATERAL_OFFSET = 1.25;
const MAX_LINE_SPAN = 280;

export function sampleCableLinePoint(
  line: CableCarLine,
  t: number,
  lateralOffset = 0,
): { x: number; y: number; z: number; angle: number } {
  const clampedT = Math.max(0, Math.min(1, t));
  const targetDist = clampedT * line.length;
  const nodes = line.nodes;
  const cum = line.cumLengths;

  let segIdx = 0;
  for (let i = 0; i < cum.length - 1; i++) {
    if (targetDist >= cum[i]) {
      segIdx = i;
    }
  }
  const n0 = nodes[segIdx];
  const n1 = nodes[Math.min(nodes.length - 1, segIdx + 1)];
  const segStart = cum[segIdx];
  const segEnd = cum[Math.min(cum.length - 1, segIdx + 1)];
  const segLen = Math.max(0.001, segEnd - segStart);
  const u = Math.max(0, Math.min(1, (targetDist - segStart) / segLen));

  const sag = Math.min(2.4, segLen * 0.042);
  const catenaryY = -sag * 4 * u * (1 - u);

  const dirX = Math.sin(line.angle);
  const dirZ = Math.cos(line.angle);
  const rightX = -dirZ;
  const rightZ = dirX;

  const x = n0.x + (n1.x - n0.x) * u + rightX * lateralOffset;
  const z = n0.z + (n1.z - n0.z) * u + rightZ * lateralOffset;
  const y = n0.topY + (n1.topY - n0.topY) * u + catenaryY;

  return { x, y, z, angle: line.angle };
}

/**
 * Pure TypeScript aerial cable car / gondola transit simulation linking placed
 * cable_car_station facilities across mountains, valleys, and waterways.
 */
export class CableCarSystem {
  public readonly lines = new Map<string, CableCarLine>();
  public readonly cabins = new Map<string, CableCarCabin>();
  public readonly stationStats = new Map<string, CableCarStationStats>();
  public totalPassengersCarried = 0;
  public tripsCompleted = 0;
  public structureVersion = 0;

  private lastSignature = '';
  private nextCabinSeq = 1;
  private rng = 7331;

  public saveState() {
    return structuredClone({
      totalPassengersCarried: this.totalPassengersCarried,
      tripsCompleted: this.tripsCompleted,
      nextCabinSeq: this.nextCabinSeq,
      rng: this.rng,
      cabins: Array.from(this.cabins.entries()),
      stationStats: Array.from(this.stationStats.entries()),
    });
  }

  public loadState(saved: ReturnType<CableCarSystem['saveState']>): void {
    const data = structuredClone(saved);
    this.totalPassengersCarried = data.totalPassengersCarried;
    this.tripsCompleted = data.tripsCompleted;
    this.nextCabinSeq = data.nextCabinSeq;
    this.rng = data.rng;
    this.cabins.clear();
    for (const [id, value] of data.cabins) this.cabins.set(id, value);
    this.stationStats.clear();
    for (const [id, value] of data.stationStats) this.stationStats.set(id, value);
  }

  private rand(): number {
    this.rng = (this.rng * 1664525 + 1013904223) >>> 0;
    return this.rng / 4294967296;
  }

  public getActivePassengers(): number {
    let total = 0;
    for (const c of this.cabins.values()) {
      total += c.passengers;
    }
    return total;
  }

  public getStationStats(stationId: string): CableCarStationStats | null {
    return this.stationStats.get(stationId) ?? null;
  }

  public syncWithServices(services: ServiceSystem, terrain: TerrainData): void {
    const stations: ServiceBuilding[] = [];
    for (const s of services.buildings.values()) {
      if (s.type === 'cable_car_station') {
        stations.push(s);
      }
    }
    stations.sort((a, b) => a.id.localeCompare(b.id));

    const sig = stations
      .map((s) => `${s.id}:${Math.round(s.x)}:${Math.round(s.z)}`)
      .join('|');
    if (sig === this.lastSignature) return;
    this.lastSignature = sig;

    this.lines.clear();
    this.cabins.clear();
    this.stationStats.clear();
    this.structureVersion += 1;

    for (let i = 0; i < stations.length; i++) {
      const s = stations[i];
      this.stationStats.set(s.id, {
        stationId: s.id,
        label: `${i + 1} 號纜車站`,
        connectedLines: 0,
        served: 0,
      });
    }

    if (stations.length < 2) return;

    // Build minimum spanning tree connecting nearby stations (Prim's algorithm)
    const connected = new Set<string>([stations[0].id]);
    const edges: Array<[ServiceBuilding, ServiceBuilding]> = [];

    while (connected.size < stations.length) {
      let bestPair: [ServiceBuilding, ServiceBuilding] | null = null;
      let bestDist = Infinity;

      for (const a of stations) {
        if (!connected.has(a.id)) continue;
        for (const b of stations) {
          if (connected.has(b.id)) continue;
          const d = Math.hypot(b.x - a.x, b.z - a.z);
          if (d < bestDist && d <= MAX_LINE_SPAN) {
            bestDist = d;
            bestPair = [a, b];
          }
        }
      }

      if (!bestPair) {
        // Connect nearest disconnected component even if slightly farther than standard span
        for (const a of stations) {
          if (!connected.has(a.id)) continue;
          for (const b of stations) {
            if (connected.has(b.id)) continue;
            const d = Math.hypot(b.x - a.x, b.z - a.z);
            if (d < bestDist) {
              bestDist = d;
              bestPair = [a, b];
            }
          }
        }
        if (!bestPair) break;
      }

      edges.push(bestPair);
      connected.add(bestPair[1].id);
    }

    for (let idx = 0; idx < edges.length; idx++) {
      const [a, b] = edges[idx];
      const lineId = `cable_line_${idx + 1}`;
      const dx = b.x - a.x;
      const dz = b.z - a.z;
      const totalLen = Math.max(1, Math.hypot(dx, dz));
      const angle = Math.atan2(dx, dz);

      const ay = a.y + 7.4;
      const by = b.y + 7.4;

      const pylonCount = Math.max(0, Math.floor(totalLen / 44) - 1);
      const pylons: CableCarPylon[] = [];
      const nodes: Array<{ x: number; topY: number; z: number }> = [{ x: a.x, topY: ay, z: a.z }];

      for (let p = 1; p <= pylonCount; p++) {
        const frac = p / (pylonCount + 1);
        const px = a.x + dx * frac;
        const pz = a.z + dz * frac;
        const groundY = Math.max(terrain.getHeightAt(px, pz), terrain.waterLevel);
        const chordY = ay + (by - ay) * frac;
        const topY = Math.max(groundY + 11.4, chordY + 1.5);
        pylons.push({ x: px, groundY, topY, z: pz, angle });
        nodes.push({ x: px, topY, z: pz });
      }
      nodes.push({ x: b.x, topY: by, z: b.z });

      const cumLengths: number[] = [0];
      let acc = 0;
      for (let i = 1; i < nodes.length; i++) {
        acc += Math.hypot(nodes[i].x - nodes[i - 1].x, nodes[i].z - nodes[i - 1].z);
        cumLengths.push(acc);
      }

      const stA = this.stationStats.get(a.id);
      const stB = this.stationStats.get(b.id);
      if (stA) stA.connectedLines += 1;
      if (stB) stB.connectedLines += 1;

      const labelA = stA?.label ?? '纜車站';
      const labelB = stB?.label ?? '纜車站';

      const line: CableCarLine = {
        id: lineId,
        stationAId: a.id,
        stationBId: b.id,
        stationALabel: labelA,
        stationBLabel: labelB,
        ax: a.x,
        ay,
        az: a.z,
        bx: b.x,
        by,
        bz: b.z,
        angle,
        length: acc,
        pylons,
        nodes,
        cumLengths,
      };
      this.lines.set(lineId, line);

      // Spawn paired cabins gliding both ways on parallel haul cables
      const pairs = Math.max(1, Math.min(3, Math.round(totalLen / 60)));
      for (let k = 0; k < pairs; k++) {
        const phase = k / pairs;
        this.spawnCabin(line, phase * 0.9 + 0.05, 1, k * 2);
        this.spawnCabin(line, 1 - (phase * 0.9 + 0.05), -1, k * 2 + 1);
      }
    }
  }

  private spawnCabin(
    line: CableCarLine,
    t: number,
    direction: 1 | -1,
    colorOffset: number,
  ): void {
    const lateralOffset = direction === 1 ? LATERAL_OFFSET : -LATERAL_OFFSET;
    const pose = sampleCableLinePoint(line, t, lateralOffset);
    const id = `cable_${this.nextCabinSeq++}`;
    this.cabins.set(id, {
      id,
      lineId: line.id,
      colorIndex: (colorOffset + Math.floor(this.rand() * 5)) % 6,
      t,
      direction,
      lateralOffset,
      speed: 6.4 + this.rand() * 0.9,
      x: pose.x,
      y: pose.y,
      z: pose.z,
      angle: pose.angle,
      prevX: pose.x,
      prevY: pose.y,
      prevZ: pose.z,
      prevAngle: pose.angle,
      passengers: 4 + Math.floor(this.rand() * 8),
      capacity: CABIN_CAPACITY,
      tripsCompleted: 0,
      routeLabel: `${line.stationALabel} ↔ ${line.stationBLabel}`,
      swayPhase: this.rand() * Math.PI * 2,
    });
  }

  public tick(
    dt: number,
    services: ServiceSystem,
    terrain: TerrainData,
    population = 0,
  ): void {
    this.syncWithServices(services, terrain);
    if (this.cabins.size === 0) return;

    for (const c of this.cabins.values()) {
      const line = this.lines.get(c.lineId);
      if (!line || line.length < 1) continue;

      c.prevX = c.x;
      c.prevY = c.y;
      c.prevZ = c.z;
      c.prevAngle = c.angle;

      // Smooth deceleration near terminal bullwheels
      const endMargin = Math.min(c.t, 1 - c.t);
      const stationSlow = endMargin < 0.08 ? 0.52 + (endMargin / 0.08) * 0.48 : 1.0;
      const stepT = ((c.speed * stationSlow) / line.length) * dt * c.direction;
      c.t += stepT;

      if (c.t >= 0.985 || c.t <= 0.015) {
        const arrivedAtB = c.t >= 0.985;
        c.t = arrivedAtB ? 0.985 : 0.015;
        c.direction = arrivedAtB ? -1 : 1;
        c.lateralOffset = c.direction === 1 ? LATERAL_OFFSET : -LATERAL_OFFSET;

        this.totalPassengersCarried += c.passengers;
        this.tripsCompleted += 1;
        c.tripsCompleted += 1;

        const arrivedStationId = arrivedAtB ? line.stationBId : line.stationAId;
        const stStats = this.stationStats.get(arrivedStationId);
        if (stStats) {
          stStats.served += c.passengers;
        }
        const demandBase = Math.max(3, Math.round(population * 0.03 + 3 + this.rand() * 6));
        c.passengers = Math.min(c.capacity, demandBase);
      }

      const pose = sampleCableLinePoint(line, c.t, c.lateralOffset);
      c.x = pose.x;
      c.y = pose.y;
      c.z = pose.z;
      c.angle = c.direction === 1 ? pose.angle : pose.angle + Math.PI;
    }
  }

  public findCableCarNear(pos: Vec2, maxDist = 5.5): CableCarCabin | null {
    let best: CableCarCabin | null = null;
    let bestD2 = maxDist * maxDist;
    for (const c of this.cabins.values()) {
      const dx = c.x - pos.x;
      const dz = c.z - pos.z;
      const d2 = dx * dx + dz * dz;
      if (d2 <= bestD2) {
        bestD2 = d2;
        best = c;
      }
    }
    return best;
  }

  public clear(): void {
    this.lines.clear();
    this.cabins.clear();
    this.stationStats.clear();
    this.totalPassengersCarried = 0;
    this.tripsCompleted = 0;
    this.lastSignature = '';
    this.structureVersion += 1;
    this.nextCabinSeq = 1;
  }
}
