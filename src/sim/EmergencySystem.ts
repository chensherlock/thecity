import { evalQuadBezier } from './road/BezierMath';
import { getGroundRoadDeckY, isGroundRoadType } from './road/RoadElevation';
import type { ServiceBuilding } from './services/ServiceTypes';
import type { WorldState } from './WorldState';

export type IncidentKind = 'fire' | 'accident' | 'crime';
export type IncidentStatus = 'reported' | 'dispatched' | 'on_scene' | 'resolved';
export type DisasterKind = 'earthquake' | 'typhoon' | 'wildfire' | 'tornado';

export interface EmergencyIncident {
  id: string;
  kind: IncidentKind;
  label: string;
  x: number;
  y: number;
  z: number;
  segmentId: string | null;
  targetBuildingId?: string;
  status: IncidentStatus;
  progress: number;
  assignedVehicleId: string | null;
  assignedStationId: string | null;
  ageSeconds: number;
}

export interface ActiveDisaster {
  id: string;
  kind: DisasterKind;
  label: string;
  remainingSeconds: number;
  durationSeconds: number;
  intensity: number;
  x: number;
  z: number;
  vx: number;
  vz: number;
}

export interface EmergencySnapshot {
  autoEventsEnabled: boolean;
  activeIncidents: EmergencyIncident[];
  activeDisaster: ActiveDisaster | null;
  resolvedCount: number;
  shakeIntensity: number;
}

const INCIDENT_LABELS: Record<IncidentKind, string> = {
  fire: '建築火災',
  accident: '重大車禍',
  crime: '治安犯罪案件',
};

const DISASTER_LABELS: Record<DisasterKind, string> = {
  earthquake: '強震警報',
  typhoon: '強颱豪雨暴潮',
  wildfire: '熱浪野火延燒',
  tornado: '強烈龍捲風',
};

/**
 * Pure TypeScript disasters, fires, car accidents, and crime simulation with
 * real unit dispatch from Fire Departments, Hospitals/Clinics, and Police Stations.
 */
export class EmergencySystem {
  public readonly incidents = new Map<string, EmergencyIncident>();
  public activeDisaster: ActiveDisaster | null = null;
  public autoEventsEnabled = true;
  public resolvedCount = 0;
  public shakeIntensity = 0;

  private nextSeq = 1;
  private rng = 6143;
  private naturalCooldown = 36;
  private tornadoSpawnCooldown = 0;

  private rand(): number {
    this.rng = (this.rng * 1664525 + 1013904223) >>> 0;
    return this.rng / 4294967296;
  }

  public reset(): void {
    this.incidents.clear();
    this.activeDisaster = null;
    this.resolvedCount = 0;
    this.shakeIntensity = 0;
    this.naturalCooldown = 36;
    this.tornadoSpawnCooldown = 0;
  }

  public getAccidentSegmentIds(): Set<string> {
    const out = new Set<string>();
    for (const inc of this.incidents.values()) {
      if (inc.kind === 'accident' && inc.segmentId) {
        out.add(inc.segmentId);
      }
    }
    return out;
  }

  public getHappinessPenalty(): number {
    const incPen = this.incidents.size * 4.5;
    const disPen = this.activeDisaster ? 6 : 0;
    return Math.min(20, incPen + disPen);
  }

  public triggerIncident(kind: IncidentKind, world: WorldState): EmergencyIncident | null {
    let x = 0;
    let z = 0;
    let y = world.terrain.getHeightAt(0, 0);
    let segmentId: string | null = null;
    let targetBuildingId: string | undefined;

    if (kind === 'accident') {
      const vehicles = Array.from(world.traffic.vehicles.values()).filter(
        (v) => !v.emergencyIncidentId,
      );
      if (vehicles.length > 0) {
        const pick = vehicles[Math.floor(this.rand() * vehicles.length)];
        const lane = world.traffic.laneGraph.lanes.get(pick.route[pick.routeIndex]);
        x = pick.x;
        y = pick.y;
        z = pick.z;
        segmentId = lane?.segmentId ?? null;
      } else {
        const groundSegs = Array.from(world.roads.segments.values()).filter(
          (s) => isGroundRoadType(s.type) && !world.floodedSegments.has(s.id),
        );
        if (groundSegs.length > 0) {
          const seg = groundSegs[Math.floor(this.rand() * groundSegs.length)];
          const curve = world.roads.getSegmentCurve(seg);
          const t = 0.25 + this.rand() * 0.5;
          const pt = evalQuadBezier(curve.p0, curve.p1, curve.p2, t);
          x = pt.x;
          z = pt.z;
          y = getGroundRoadDeckY(pt.x, pt.z, world.terrain);
          segmentId = seg.id;
        }
      }
    } else {
      const buildings = Array.from(world.zones.buildings.values());
      if (buildings.length > 0) {
        const b = buildings[Math.floor(this.rand() * buildings.length)];
        const lot = world.zones.lots.get(b.lotId);
        x = b.x;
        y = b.y + 1.5;
        z = b.z;
        targetBuildingId = b.id;
        segmentId = lot?.segmentId ?? world.roads.findSegmentNear({ x, z }, 26)?.id ?? null;
      } else {
        const groundSegs = Array.from(world.roads.segments.values()).filter((s) =>
          isGroundRoadType(s.type),
        );
        if (groundSegs.length > 0) {
          const seg = groundSegs[Math.floor(this.rand() * groundSegs.length)];
          const curve = world.roads.getSegmentCurve(seg);
          const pt = evalQuadBezier(curve.p0, curve.p1, curve.p2, 0.5);
          x = pt.x + 6;
          z = pt.z + 6;
          y = world.terrain.getHeightAt(x, z);
          segmentId = seg.id;
        }
      }
    }

    if (segmentId === null) {
      const nearSeg = world.roads.findSegmentNear({ x, z }, 48);
      if (nearSeg) segmentId = nearSeg.id;
    }

    const id = `inc_${this.nextSeq++}`;
    const inc: EmergencyIncident = {
      id,
      kind,
      label: INCIDENT_LABELS[kind],
      x,
      y,
      z,
      segmentId,
      targetBuildingId,
      status: 'reported',
      progress: 0,
      assignedVehicleId: null,
      assignedStationId: null,
      ageSeconds: 0,
    };
    this.incidents.set(id, inc);
    this.tryDispatchIncident(inc, world);
    return inc;
  }

  public triggerDisaster(kind: DisasterKind, world: WorldState): ActiveDisaster {
    const half = world.terrain.halfSize * 0.55;
    const startX = (this.rand() * 2 - 1) * half;
    const startZ = (this.rand() * 2 - 1) * half;
    const ang = this.rand() * Math.PI * 2;
    const speed = kind === 'tornado' ? 11.5 : 0;
    const duration =
      kind === 'earthquake' ? 10 : kind === 'typhoon' ? 22 : kind === 'wildfire' ? 16 : 18;

    const disaster: ActiveDisaster = {
      id: `dis_${this.nextSeq++}`,
      kind,
      label: DISASTER_LABELS[kind],
      remainingSeconds: duration,
      durationSeconds: duration,
      intensity: 1,
      x: startX,
      z: startZ,
      vx: Math.cos(ang) * speed,
      vz: Math.sin(ang) * speed,
    };
    this.activeDisaster = disaster;

    if (kind === 'earthquake') {
      this.shakeIntensity = 1.0;
      this.triggerIncident('fire', world);
      this.triggerIncident('fire', world);
      this.triggerIncident('accident', world);
    } else if (kind === 'typhoon') {
      world.weather.setMode('storm');
      world.weather.setStormSurgeTarget(0.68);
      // Surge rainwater onto terrain and tunnels immediately so typhoon effects are tangible
      for (let i = 0; i < world.surfaceWater.waterDepth.length; i++) {
        if (world.surfaceWater.terrainH[i] > world.terrain.waterLevel + 0.08) {
          world.surfaceWater.waterDepth[i] = Math.min(
            2.2,
            world.surfaceWater.waterDepth[i] + 0.14,
          );
        }
      }
      for (const seg of world.roads.segments.values()) {
        if (seg.type === 'road_tunnel') {
          world.surfaceWater.setTunnelDepth(
            seg.id,
            world.surfaceWater.getTunnelDepth(seg.id) + 0.36,
          );
        }
      }
      this.triggerIncident('accident', world);
    } else if (kind === 'wildfire') {
      world.weather.setMode('heatwave');
      this.triggerIncident('fire', world);
      this.triggerIncident('fire', world);
      this.triggerIncident('fire', world);
    } else if (kind === 'tornado') {
      world.weather.setMode('storm');
      this.tornadoSpawnCooldown = 1.8;
      this.triggerIncident('accident', world);
    }

    return disaster;
  }

  private findNearestStation(
    kind: IncidentKind,
    x: number,
    z: number,
    world: WorldState,
  ): ServiceBuilding | null {
    const validTypes =
      kind === 'fire'
        ? (['fire'] as const)
        : kind === 'accident'
          ? (['hospital', 'clinic'] as const)
          : (['police'] as const);

    let best: ServiceBuilding | null = null;
    let bestDistSq = Infinity;
    for (const s of world.services.buildings.values()) {
      if (!(validTypes as readonly string[]).includes(s.type)) continue;
      if (!s.nearestSegmentId) {
        const near = world.roads.findSegmentNear({ x: s.x, z: s.z }, 32);
        if (near) s.nearestSegmentId = near.id;
      }
      if (!s.nearestSegmentId) continue;
      const d2 = (s.x - x) * (s.x - x) + (s.z - z) * (s.z - z);
      if (d2 < bestDistSq) {
        bestDistSq = d2;
        best = s;
      }
    }
    return best;
  }

  private tryDispatchIncident(inc: EmergencyIncident, world: WorldState): boolean {
    if (!inc.segmentId) {
      const near = world.roads.findSegmentNear({ x: inc.x, z: inc.z }, 48);
      if (near) inc.segmentId = near.id;
    }
    if (!inc.segmentId) return false;

    const station = this.findNearestStation(inc.kind, inc.x, inc.z, world);
    if (!station) return false;

    const vehicleKind =
      inc.kind === 'fire'
        ? 'fire_truck'
        : inc.kind === 'accident'
          ? 'ambulance'
          : 'police_car';

    const v = world.traffic.dispatchEmergencyVehicle(
      vehicleKind,
      station,
      inc.segmentId,
      inc.id,
      { x: inc.x, z: inc.z },
      world.roads,
    );
    if (!v) return false;

    inc.status = 'dispatched';
    inc.assignedVehicleId = v.id;
    inc.assignedStationId = station.id;
    return true;
  }

  public dispatchPending(world: WorldState): number {
    let dispatched = 0;
    for (const inc of this.incidents.values()) {
      if (inc.status === 'reported' && this.tryDispatchIncident(inc, world)) {
        dispatched += 1;
      }
    }
    return dispatched;
  }

  public tick(dt: number, world: WorldState): void {
    const safeDt = Math.max(0, Math.min(dt, 0.5));

    // 1) Update active disaster
    if (this.activeDisaster) {
      const dis = this.activeDisaster;
      dis.remainingSeconds -= safeDt;
      dis.intensity = Math.max(0.15, dis.remainingSeconds / dis.durationSeconds);

      if (dis.kind === 'earthquake') {
        this.shakeIntensity = Math.max(0, dis.intensity * 0.9);
      } else if (dis.kind === 'tornado') {
        const bound = world.terrain.halfSize - 18;
        dis.x += dis.vx * safeDt;
        dis.z += dis.vz * safeDt;
        if (dis.x < -bound || dis.x > bound) dis.vx *= -1;
        if (dis.z < -bound || dis.z > bound) dis.vz *= -1;
        this.tornadoSpawnCooldown -= safeDt;
        if (this.tornadoSpawnCooldown <= 0 && this.incidents.size < 5) {
          this.tornadoSpawnCooldown = 4.5;
          this.triggerIncident(this.rand() < 0.6 ? 'fire' : 'accident', world);
        }
      }

      if (dis.remainingSeconds <= 0) {
        if (dis.kind === 'typhoon') {
          world.weather.setStormSurgeTarget(0);
          world.weather.setMode('auto');
        } else if (dis.kind === 'wildfire' || dis.kind === 'tornado') {
          world.weather.setMode('auto');
        }
        this.shakeIntensity = 0;
        this.activeDisaster = null;
      }
    } else if (this.shakeIntensity > 0) {
      this.shakeIntensity = Math.max(0, this.shakeIntensity - safeDt * 0.8);
    }

    // 2) Occasional automatic urban incidents once city has buildings/roads
    if (
      this.autoEventsEnabled &&
      world.zones.buildings.size >= 4 &&
      world.roads.segments.size >= 2 &&
      this.incidents.size < 3
    ) {
      this.naturalCooldown -= safeDt;
      if (this.naturalCooldown <= 0) {
        this.naturalCooldown = 44 + this.rand() * 34;
        const r = this.rand();
        const kind: IncidentKind = r < 0.36 ? 'fire' : r < 0.7 ? 'accident' : 'crime';
        this.triggerIncident(kind, world);
      }
    }

    // 3) Dispatch & resolve active incidents
    for (const [id, inc] of this.incidents) {
      inc.ageSeconds += safeDt;

      const assignedVeh = inc.assignedVehicleId
        ? world.traffic.vehicles.get(inc.assignedVehicleId)
        : undefined;

      if (!assignedVeh) {
        inc.status = 'reported';
        inc.assignedVehicleId = null;
        this.tryDispatchIncident(inc, world);
      } else {
        const dist = Math.hypot(assignedVeh.x - inc.x, assignedVeh.z - inc.z);
        if (dist <= 16 || assignedVeh.state === 'on_scene') {
          assignedVeh.state = 'on_scene';
          assignedVeh.speed = 0;
          inc.status = 'on_scene';
          inc.progress = Math.min(1, inc.progress + safeDt / 4.2);
        }
      }

      if (inc.progress >= 1) {
        this.resolvedCount += 1;
        if (assignedVeh) {
          world.traffic.vehicles.delete(assignedVeh.id);
        }
        this.incidents.delete(id);
        continue;
      }

      // Auto-expire unserviced incidents after 80s with minor cleanup cost so city doesn't softlock
      if (inc.ageSeconds >= 80 && inc.status === 'reported') {
        if (!world.isUnlimitedMoney()) {
          world.treasury = Math.max(0, world.treasury - 250);
        }
        this.incidents.delete(id);
      }
    }
  }

  public getSnapshot(): EmergencySnapshot {
    return {
      autoEventsEnabled: this.autoEventsEnabled,
      activeIncidents: Array.from(this.incidents.values()).map((inc) => ({ ...inc })),
      activeDisaster: this.activeDisaster ? { ...this.activeDisaster } : null,
      resolvedCount: this.resolvedCount,
      shakeIntensity: this.shakeIntensity,
    };
  }
}
