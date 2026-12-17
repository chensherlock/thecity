import { commandFacility } from './traffic/FacilityCommand';
import { dispatchSupport, advanceSupport, type Support } from './RescueSupport';
import { sendTeam, advanceTeam, type Team } from './FootRescue';
import type { RescueKind } from './RescueRoute';
import { dry } from './RescueRoute';
import { evalQuadBezier } from './road/BezierMath';
import { getSegmentSampleY, isGroundRoadType } from './road/RoadElevation';
import type { ServiceBuilding } from './services/ServiceTypes';
import type { WorldState } from './WorldState';

export type IncidentKind = 'fire' | 'accident' | 'crime';
export type IncidentStatus = 'reported' | 'dispatched' | 'on_scene' | 'resolved';
export type DisasterKind = 'earthquake' | 'typhoon' | 'wildfire' | 'tornado' | 'volcano_eruption';
export type EmergencySoundEvent =
  | 'fire'
  | 'police'
  | 'ambulance'
  | 'car_crash'
  | 'police_whistle'
  | 'stretcher_load'
  | 'hospital_arrival'
  | 'volcano_eruption';

export interface EmergencyIncident {
  teams?: Team[];
  support?: Support;
  waterRescue?: boolean;
  isAirCrash?: boolean;
  nextDispatch?: number;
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
  firstResponderId?: string | null;
  firstResponderStationId?: string | null;
  policeVehicleId?: string | null;
  policeStationId?: string | null;
  policeOnScene?: boolean;
  policeX?: number;
  policeZ?: number;
  ambulanceVehicleId?: string | null;
  ambulanceStationId?: string | null;
  ambulancePhase?: 'pending' | 'en_route' | 'loading' | 'transporting' | 'delivered';
  ambulanceLoadingProgress?: number;
  ambulanceX?: number;
  ambulanceZ?: number;
  hospitalLabel?: string;
  patientLoaded?: boolean;
  ageSeconds: number;
}

export interface LavaNode {
  x: number;
  y: number;
  z: number;
  radius: number;
}

export interface LavaFlowStream {
  id: string;
  nodes: LavaNode[];
  heading: number;
  active: boolean;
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
  destroyedBuildings?: number;
  destroyedServices?: number;
  destroyedRoads?: number;
  destroyedVehicles?: number;
  destroyedPeople?: number;
}

export interface EmergencySnapshot {
  autoEventsEnabled: boolean;
  activeIncidents: EmergencyIncident[];
  activeDisaster: ActiveDisaster | null;
  lavaFlows: LavaFlowStream[];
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
  volcano_eruption: '火山噴發',
};

/**
 * Pure TypeScript disasters, fires, car accidents, and crime simulation with
 * real unit dispatch from Fire Departments, Hospitals/Clinics, and Police Stations.
 */
export class EmergencySystem {
  public readonly incidents = new Map<string, EmergencyIncident>();
  public activeDisaster: ActiveDisaster | null = null;
  public lavaFlows: LavaFlowStream[] = [];
  public lavaCoolRemaining = 0;
  public autoEventsEnabled = true;
  public resolvedCount = 0;
  public shakeIntensity = 0;

  private nextSeq = 1;
  private rng = 6143;
  private naturalCooldown = 36;
  private volcanoCooldown = 48;
  private tornadoSpawnCooldown = 0;
  private lavaStepAccum = 0;
  private whistleCooldown = 0;
  private collisionCooldown = 18;
  private pendingSirenQueue: Array<'fire' | 'police' | 'ambulance'> = [];
  private pendingSoundEvents: EmergencySoundEvent[] = [];

  public saveState() {
    return structuredClone({
      activeDisaster: this.activeDisaster,
      lavaFlows: this.lavaFlows,
      lavaCoolRemaining: this.lavaCoolRemaining,
      autoEventsEnabled: this.autoEventsEnabled,
      resolvedCount: this.resolvedCount,
      shakeIntensity: this.shakeIntensity,
      nextSeq: this.nextSeq,
      rng: this.rng,
      naturalCooldown: this.naturalCooldown,
      volcanoCooldown: this.volcanoCooldown,
      tornadoSpawnCooldown: this.tornadoSpawnCooldown,
      lavaStepAccum: this.lavaStepAccum,
      whistleCooldown: this.whistleCooldown,
      incidents: Array.from(this.incidents.entries()),
    });
  }

  public loadState(saved: ReturnType<EmergencySystem['saveState']>): void {
    const data = structuredClone(saved);
    this.activeDisaster = data.activeDisaster;
    this.lavaFlows = data.lavaFlows;
    this.lavaCoolRemaining = data.lavaCoolRemaining;
    this.autoEventsEnabled = data.autoEventsEnabled;
    this.resolvedCount = data.resolvedCount;
    this.shakeIntensity = data.shakeIntensity;
    this.nextSeq = data.nextSeq;
    this.rng = data.rng;
    this.naturalCooldown = data.naturalCooldown;
    this.volcanoCooldown = data.volcanoCooldown;
    this.tornadoSpawnCooldown = data.tornadoSpawnCooldown;
    this.lavaStepAccum = data.lavaStepAccum;
    this.whistleCooldown = data.whistleCooldown;
    this.incidents.clear();
    let loadedAirCrashes = 0;
    for (const [id, value] of data.incidents) {
      if (value.isAirCrash) {
        if (loadedAirCrashes >= 2) continue;
        loadedAirCrashes += 1;
      }
      if (this.incidents.size >= 12) break;
      this.incidents.set(id, value);
    }
  }

  private rand(): number {
    this.rng = (this.rng * 1664525 + 1013904223) >>> 0;
    return this.rng / 4294967296;
  }

  public reset(): void {
    this.incidents.clear();
    this.activeDisaster = null;
    this.lavaFlows = [];
    this.lavaCoolRemaining = 0;
    this.resolvedCount = 0;
    this.shakeIntensity = 0;
    this.pendingSirenQueue = [];
    this.pendingSoundEvents = [];
    this.naturalCooldown = 36;
    this.volcanoCooldown = 48;
    this.tornadoSpawnCooldown = 0;
    this.lavaStepAccum = 0;
    this.whistleCooldown = 0;
    this.collisionCooldown = 18;
  }

  /**
   * Detects real physical collisions between two active non-emergency road vehicles.
   */
  private detectVehicleCollision(
    world: WorldState,
    maxGapExtra = 0.55,
    minSpeed = 2.0,
  ): {
    v1Id: string;
    v2Id: string;
    x: number;
    y: number;
    z: number;
    segmentId: string | null;
  } | null {
    const candidates = Array.from(world.traffic.vehicles.values()).filter(
      (v) =>
        !v.emergencyIncidentId &&
        !v.parkingManeuver &&
        v.kind !== 'metro_train' &&
        v.kind !== 'bicycle',
    );
    if (candidates.length < 2) return null;

    let best: {
      v1Id: string;
      v2Id: string;
      x: number;
      y: number;
      z: number;
      segmentId: string | null;
      dist: number;
    } | null = null;

    for (let i = 0; i < candidates.length; i++) {
      const a = candidates[i];
      const fwdAX = Math.sin(a.angle);
      const fwdAZ = Math.cos(a.angle);
      const rightAX = -fwdAZ;
      const rightAZ = fwdAX;
      const aHalfL = a.length * 0.5;
      const aHalfW =
        a.kind === 'bus' || a.kind === 'truck' || a.kind === 'fire_truck' || a.kind === 'garbage_truck'
          ? 1.05
          : 0.9;

      for (let j = i + 1; j < candidates.length; j++) {
        const b = candidates[j];
        if (Math.abs(a.y - b.y) > 1.8) continue;
        if (Math.max(a.speed, b.speed) < minSpeed) continue;
        const dx = b.x - a.x;
        const dz = b.z - a.z;
        const d = Math.hypot(dx, dz);
        const maxBound = (a.length + b.length) * 0.55 + maxGapExtra;
        if (d > maxBound) continue;

        // 2D Oriented Bounding Box (SAT) overlap test so cars passing peacefully
        // in opposite or adjacent lanes never false-positive collide.
        const fwdBX = Math.sin(b.angle);
        const fwdBZ = Math.cos(b.angle);
        const rightBX = -fwdBZ;
        const rightBZ = fwdBX;
        const bHalfL = b.length * 0.5;
        const bHalfW =
          b.kind === 'bus' || b.kind === 'truck' || b.kind === 'fire_truck' || b.kind === 'garbage_truck'
            ? 1.05
            : 0.9;

        const padL = maxGapExtra * 0.5;
        const padW = maxGapExtra * 0.2;

        // Test A's forward & right axes
        const bProjAFwd =
          Math.abs(fwdBX * fwdAX + fwdBZ * fwdAZ) * bHalfL +
          Math.abs(rightBX * fwdAX + rightBZ * fwdAZ) * bHalfW;
        if (Math.abs(dx * fwdAX + dz * fwdAZ) > aHalfL + bProjAFwd + padL) continue;

        const bProjARight =
          Math.abs(fwdBX * rightAX + fwdBZ * rightAZ) * bHalfL +
          Math.abs(rightBX * rightAX + rightBZ * rightAZ) * bHalfW;
        if (Math.abs(dx * rightAX + dz * rightAZ) > aHalfW + bProjARight + padW) continue;

        // Test B's forward & right axes
        const aProjBFwd =
          Math.abs(fwdAX * fwdBX + fwdAZ * fwdBZ) * aHalfL +
          Math.abs(rightAX * fwdBX + rightAZ * fwdBZ) * aHalfW;
        if (Math.abs(dx * fwdBX + dz * fwdBZ) > bHalfL + aProjBFwd + padL) continue;

        const aProjBRight =
          Math.abs(fwdAX * rightBX + fwdAZ * rightBZ) * aHalfL +
          Math.abs(rightAX * rightBX + rightAZ * rightBZ) * aHalfW;
        if (Math.abs(dx * rightBX + dz * rightBZ) > bHalfW + aProjBRight + padW) continue;

        if (!best || d < best.dist) {
          const laneA = world.traffic.laneGraph.lanes.get(a.route[a.routeIndex]);
          const laneB = world.traffic.laneGraph.lanes.get(b.route[b.routeIndex]);
          const mx = (a.x + b.x) * 0.5;
          const my = (a.y + b.y) * 0.5;
          const mz = (a.z + b.z) * 0.5;
          const segId =
            laneA?.segmentId ??
            laneB?.segmentId ??
            world.roads.findSegmentNear({ x: mx, z: mz }, 24)?.id ??
            null;
          best = { v1Id: a.id, v2Id: b.id, x: mx, y: my, z: mz, segmentId: segId, dist: d };
        }
      }
    }
    return best;
  }

  public findIncidentNear(pos: { x: number; z: number }, maxDist = 7.5): EmergencyIncident | null {
    let best: EmergencyIncident | null = null;
    let bestDistSq = maxDist * maxDist;
    for (const inc of this.incidents.values()) {
      const dx = inc.x - pos.x;
      const dz = inc.z - pos.z;
      const d2 = dx * dx + dz * dz;
      if (d2 <= bestDistSq) {
        bestDistSq = d2;
        best = inc;
      }
    }
    return best;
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

  public getPoliceDirectedSegmentIds(): Set<string> {
    const out = new Set<string>();
    for (const inc of this.incidents.values()) {
      if (inc.kind === 'accident' && inc.policeOnScene && inc.segmentId) {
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

  public triggerAirCrash(
    crash: {
      x: number;
      y: number;
      z: number;
      kind: 'helicopter' | 'airplane';
      cause: 'building' | 'aircraft' | 'terrain';
      targetBuildingId?: string;
    },
    world: WorldState,
  ): EmergencyIncident | null {
    // Prevent runaway air-crash spam if an airport approach is temporarily crowded
    let activeAirCrashes = 0;
    for (const existing of this.incidents.values()) {
      if (existing.isAirCrash) activeAirCrashes += 1;
    }
    if (activeAirCrashes >= 2) return null;

    const bound = world.terrain.halfSize - 6;
    const x = Math.max(-bound, Math.min(bound, crash.x));
    const z = Math.max(-bound, Math.min(bound, crash.z));
    const isWater = world.terrain.isWater(x, z);
    const y = isWater ? world.terrain.waterLevel + world.weather.tideOffset : world.terrain.getHeightAt(x, z);
    const nearSeg = world.roads.findSegmentNear({ x, z }, 48, (s) => isGroundRoadType(s.type));
    const segmentId = isWater ? null : (nearSeg?.id ?? null);

    const id = `inc_${this.nextSeq++}`;
    const causeLabel =
      crash.cause === 'building'
        ? '撞擊建築空難'
        : crash.cause === 'aircraft'
          ? '空中相撞空難'
          : '墜機空難';
    const inc: EmergencyIncident = {
      id,
      kind: 'accident',
      label: `${crash.kind === 'airplane' ? '飛機' : '直升機'}${causeLabel}`,
      isAirCrash: true,
      x,
      y,
      z,
      segmentId,
      targetBuildingId: crash.targetBuildingId,
      status: 'reported',
      progress: 0,
      assignedVehicleId: null,
      assignedStationId: null,
      firstResponderId: null,
      firstResponderStationId: null,
      policeVehicleId: null,
      policeStationId: null,
      policeOnScene: false,
      ambulanceVehicleId: null,
      ambulanceStationId: null,
      ambulancePhase: 'pending',
      ambulanceLoadingProgress: 0,
      patientLoaded: false,
      ageSeconds: 0,
    };

    if (isWater || !segmentId) {
      inc.teams = [];
      inc.segmentId = null;
      if (isWater) inc.waterRescue = true;
    }

    this.incidents.set(id, inc);
    this.shakeIntensity = Math.max(this.shakeIntensity, 0.55);
    this.pendingSoundEvents.push('car_crash', 'fire');
    this.tryDispatchIncident(inc, world);
    return inc;
  }

  public triggerIncident(kind: IncidentKind, world: WorldState, point?: { x:number; z:number }): EmergencyIncident | null {
    let x = 0;
    let z = 0;
    let y = world.terrain.getHeightAt(0, 0);
    let segmentId: string | null = null;
    let targetBuildingId: string | undefined;

    if (point) {
      const water=world.terrain.isWater(point.x,point.z);
      if (!(Math.max(Math.abs(point.x),Math.abs(point.z))<world.terrain.halfSize)) return null;
      if (!dry(world,point) && !(water && kind==='accident')) return null;
      x=point.x;
      z=point.z;
      y=water?world.terrain.waterLevel+world.weather.tideOffset:world.terrain.getHeightAt(x,z);
      segmentId=world.roads.findSegmentNear(point,5,s=>isGroundRoadType(s.type))?.id ?? null;
    } else if (kind === 'accident') {
      // Prefer an actual vehicle-to-vehicle collision on the road (or closest pair of moving cars)
      const collision =
        this.detectVehicleCollision(world, 0.8, 0.5) ??
        this.detectVehicleCollision(world, 22.0, 0.0);
      if (collision) {
        x = collision.x;
        y = collision.y;
        z = collision.z;
        segmentId = collision.segmentId;
        world.traffic.vehicles.delete(collision.v1Id);
        world.traffic.vehicles.delete(collision.v2Id);
      } else {
        const vehicles = Array.from(world.traffic.vehicles.values()).filter(
          (v) => !v.emergencyIncidentId && v.kind !== 'metro_train',
        );
        if (vehicles.length > 0) {
          const pick = vehicles[Math.floor(this.rand() * vehicles.length)];
          const lane = world.traffic.laneGraph.lanes.get(pick.route[pick.routeIndex]);
          x = pick.x;
          y = pick.y;
          z = pick.z;
          segmentId = lane?.segmentId ?? null;
          world.traffic.vehicles.delete(pick.id);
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
            y = getSegmentSampleY(seg, t, pt, world.roads, world.terrain);
            segmentId = seg.id;
          }
        }
      }
    } else {
      const buildings = Array.from(world.zones.buildings.values()).filter(b => b.progress >= 1 && !b.abandoned);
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

    if (segmentId === null && !point) {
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
      ...(kind === 'accident'
        ? {
            policeVehicleId: null,
            policeStationId: null,
            policeOnScene: false,
            ambulanceVehicleId: null,
            ambulanceStationId: null,
            ambulancePhase: 'pending' as const,
            ambulanceLoadingProgress: 0,
            patientLoaded: false,
          }
        : {}),
      ageSeconds: 0,
    };
    if (kind==='fire' || (point && world.terrain.isWater(x,z)) || !segmentId || (!world.roads.findSegmentNear(inc,6,s=>s.type!=='metro_track') && dry(world,inc))) {
      inc.teams = [];
      inc.segmentId = null;
    }
    if (point && kind==='accident' && world.terrain.isWater(x,z)) {
      inc.label='水上救援';
      inc.waterRescue=true;
    }
    this.incidents.set(id, inc);
    if (kind === 'accident' && !inc.waterRescue) {
      this.pendingSoundEvents.push('car_crash');
    }
    this.tryDispatchIncident(inc, world);
    return inc;
  }

  public triggerDisaster(kind: DisasterKind, world: WorldState): ActiveDisaster {
    const half = world.terrain.halfSize * 0.55;
    const peak = kind === 'volcano_eruption' ? world.terrain.volcanoPeak : null;
    const startX = peak ? peak.x : (this.rand() * 2 - 1) * half;
    const startZ = peak ? peak.z : (this.rand() * 2 - 1) * half;
    const ang = this.rand() * Math.PI * 2;
    const speed = kind === 'tornado' ? 11.5 : 0;
    const duration =
      kind === 'earthquake'
        ? 10
        : kind === 'typhoon'
          ? 22
          : kind === 'wildfire'
            ? 16
            : kind === 'volcano_eruption'
              ? 28
              : 18;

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
    } else if (kind === 'volcano_eruption') {
      this.shakeIntensity = 0.72;
      this.pendingSoundEvents.push('volcano_eruption');
      disaster.destroyedBuildings = 0;
      disaster.destroyedServices = 0;
      disaster.destroyedRoads = 0;
      disaster.destroyedVehicles = 0;
      disaster.destroyedPeople = 0;
      this.spawnLavaFlows(startX, startZ, world);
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

  public drainDispatchedSirens(): Array<'fire' | 'police' | 'ambulance'> {
    if (this.pendingSirenQueue.length === 0) return [];
    const out = this.pendingSirenQueue;
    this.pendingSirenQueue = [];
    return out;
  }

  public drainEmergencySounds(): EmergencySoundEvent[] {
    if (this.pendingSoundEvents.length === 0) return [];
    const out = this.pendingSoundEvents;
    this.pendingSoundEvents = [];
    return out;
  }

  private findNearestStationByTypes(
    types: readonly string[],
    x: number,
    z: number,
    world: WorldState,
  ): ServiceBuilding | null {
    let best: ServiceBuilding | null = null;
    let bestDistSq = Infinity;
    for (const s of world.services.buildings.values()) {
      if (!types.includes(s.type)) continue;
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

  private findNearestStation(
    kind: IncidentKind,
    x: number,
    z: number,
    world: WorldState,
  ): ServiceBuilding | null {
    const primaryTypes =
      kind === 'fire'
        ? (['fire'] as const)
        : kind === 'accident'
          ? (['hospital', 'clinic'] as const)
          : (['police'] as const);

    return this.findNearestStationByTypes(primaryTypes, x, z, world);
  }

  private tryDispatchAccidentUnits(inc: EmergencyIncident, world: WorldState): boolean {
    if (!inc.segmentId) return false;
    let dispatchedAny = false;

    // 1) Police unit for on-scene traffic control
    if (!inc.policeVehicleId && !inc.policeOnScene) {
      const policeStation = this.findNearestStationByTypes(['police'], inc.x, inc.z, world);
      if (policeStation) {
        const policeVeh = world.traffic.dispatchEmergencyVehicle(
          'police_car',
          policeStation,
          inc.segmentId,
          inc.id,
          { x: inc.x, z: inc.z },
          world.roads,
        );
        if (policeVeh) {
          inc.policeVehicleId = policeVeh.id;
          inc.policeStationId = policeStation.id;
          this.pendingSirenQueue.push('police');
          dispatchedAny = true;
        }
      }
    }

    // 2) Ambulance unit to treat & transport injured to hospital/clinic (hospital preferred)
    if (!inc.ambulanceVehicleId && inc.ambulancePhase !== 'delivered') {
      const medStation =
        this.findNearestStationByTypes(['hospital'], inc.x, inc.z, world) ??
        this.findNearestStationByTypes(['clinic'], inc.x, inc.z, world);
      if (medStation) {
        const ambVeh = world.traffic.dispatchEmergencyVehicle(
          'ambulance',
          medStation,
          inc.segmentId,
          inc.id,
          { x: inc.x, z: inc.z },
          world.roads,
        );
        if (ambVeh) {
          inc.ambulanceVehicleId = ambVeh.id;
          inc.ambulanceStationId = medStation.id;
          inc.ambulancePhase = 'en_route';
          this.pendingSirenQueue.push('ambulance');
          dispatchedAny = true;
        }
      }
    }

    // Air crashes ALWAYS dispatch fire trucks alongside police & ambulance;
    // regular car accidents dispatch fire crew as first aid when no medical unit is available.
    const needsFireTruck =
      (inc.isAirCrash && !inc.firstResponderId) ||
      (!inc.ambulanceVehicleId && inc.ambulancePhase !== 'delivered' && !inc.firstResponderId);
    if (needsFireTruck) {
      const station = this.findNearestStationByTypes(['fire'], inc.x, inc.z, world);
      const crew = station && world.traffic.dispatchEmergencyVehicle(
        'fire_truck', station, inc.segmentId, inc.id, { x: inc.x, z: inc.z }, world.roads,
      );
      if (crew && station) {
        inc.firstResponderId = crew.id;
        inc.firstResponderStationId = station.id;
        this.pendingSirenQueue.push('fire');
        dispatchedAny = true;
      }
    }

    inc.assignedVehicleId = inc.ambulanceVehicleId ?? inc.policeVehicleId ?? inc.firstResponderId ?? null;
    inc.assignedStationId = inc.ambulanceStationId ?? inc.policeStationId ?? inc.firstResponderStationId ?? null;
    if (
      inc.policeOnScene ||
      inc.ambulancePhase === 'loading' ||
      inc.ambulancePhase === 'transporting'
    ) {
      inc.status = 'on_scene';
    } else if (inc.assignedVehicleId) {
      inc.status = 'dispatched';
    } else {
      inc.status = 'reported';
    }

    return dispatchedAny;
  }

  private dispatchWalkers(inc: EmergencyIncident, world: WorldState) {
    if (inc.support) return false;
    const teams=inc.teams!;
    const before=teams.length;
    const send=(kind: RescueKind) => {
      if (sendTeam(world,inc,kind)) this.pendingSirenQueue.push(
        kind==='police_car'?'police':kind==='fire_truck'?'fire':'ambulance');
    };
    if (inc.kind==='fire') send('fire_truck');
    else if (inc.kind==='crime') send('police_car');
    else if (inc.isAirCrash) {
      if (!inc.policeVehicleId && !teams.some((t) => t.kind === 'police_car')) send('police_car');
      if (!teams.some((t) => t.kind === 'ambulance')) send('ambulance');
      if (!teams.some((t) => t.kind === 'fire_truck')) send('fire_truck');
    } else {
      if (!inc.policeVehicleId) send('police_car');
      if (!teams.some(t=>t.kind==='fire_truck')) send('ambulance');
      if (!teams.some(t=>t.kind==='ambulance')) send('fire_truck');
    }
    inc.nextDispatch=inc.ageSeconds+5;
    const needsHelp=!teams.some(t=>(t.work===1 || (!t.blocked && t.phase!=='done')) && (inc.kind!=='accident' || t.kind!=='police_car'));
    if (needsHelp && dispatchSupport(world,inc)) return true;
    return teams.length>before;
  }

  private tryDispatchIncident(inc: EmergencyIncident, world: WorldState): boolean {
    if (inc.teams) return this.dispatchWalkers(inc,world);
    if (!inc.segmentId) {
      const near = world.roads.findSegmentNear({ x: inc.x, z: inc.z }, 48);
      if (near) inc.segmentId = near.id;
    }
    if (!inc.segmentId) return false;

    if (inc.kind === 'accident') {
      return this.tryDispatchAccidentUnits(inc, world);
    }

    const station = this.findNearestStation(inc.kind, inc.x, inc.z, world);
    if (!station) return false;

    const vehicleKind =
      station.type === 'fire'
        ? 'fire_truck'
        : station.type === 'police'
          ? 'police_car'
          : 'ambulance';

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
    this.pendingSirenQueue.push(
      vehicleKind === 'fire_truck'
        ? 'fire'
        : vehicleKind === 'police_car'
          ? 'police'
          : 'ambulance',
    );
    return true;
  }

  public dispatchPending(world: WorldState): number {
    let dispatched = 0;
    for (const inc of this.incidents.values()) {
      if (inc.kind === 'accident') {
        const missingPolice = !inc.policeVehicleId && !inc.policeOnScene;
        const missingAmb = !inc.ambulanceVehicleId && inc.ambulancePhase !== 'delivered';
        if ((missingPolice || missingAmb) && this.tryDispatchIncident(inc, world)) {
          dispatched += 1;
        }
      } else if (inc.status === 'reported' && this.tryDispatchIncident(inc, world)) {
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
      } else if (dis.kind === 'volcano_eruption') {
        this.shakeIntensity = Math.max(0, dis.intensity * 0.45);
        this.tickLavaFlows(safeDt, dis, world);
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
        } else if (dis.kind === 'volcano_eruption') {
          this.lavaCoolRemaining = 6.0;
        }
        this.shakeIntensity = 0;
        this.activeDisaster = null;
      }
    } else {
      if (this.shakeIntensity > 0) {
        this.shakeIntensity = Math.max(0, this.shakeIntensity - safeDt * 0.8);
      }
      if (this.lavaFlows.length > 0) {
        this.lavaCoolRemaining -= safeDt;
        if (this.lavaCoolRemaining <= 0) {
          this.lavaFlows = [];
        }
      }
    }

    // 1b) Occasional volcanic eruption on volcano terrain
    if (
      this.autoEventsEnabled &&
      !this.activeDisaster &&
      world.terrain.preset === 'volcano' &&
      world.terrain.volcanoPeak
    ) {
      this.volcanoCooldown -= safeDt;
      if (this.volcanoCooldown <= 0) {
        this.volcanoCooldown = 68 + this.rand() * 44;
        this.triggerDisaster('volcano_eruption', world);
      }
    }

    if (this.whistleCooldown > 0) {
      this.whistleCooldown = Math.max(0, this.whistleCooldown - safeDt);
    }
    if (this.collisionCooldown > 0) {
      this.collisionCooldown = Math.max(0, this.collisionCooldown - safeDt);
    }

    // 1c) Real collision-based car accidents when two road vehicles physically collide
    if (
      this.autoEventsEnabled &&
      this.incidents.size < 3 &&
      this.collisionCooldown <= 0
    ) {
      const hit = this.detectVehicleCollision(world, 0.45, 2.2);
      if (hit) {
        this.collisionCooldown = 42 + this.rand() * 24;
        world.traffic.vehicles.delete(hit.v1Id);
        world.traffic.vehicles.delete(hit.v2Id);
        const id = `inc_${this.nextSeq++}`;
        const inc: EmergencyIncident = {
          id,
          kind: 'accident',
          label: INCIDENT_LABELS.accident,
          x: hit.x,
          y: hit.y,
          z: hit.z,
          segmentId: hit.segmentId,
          status: 'reported',
          progress: 0,
          assignedVehicleId: null,
          assignedStationId: null,
          policeVehicleId: null,
          policeStationId: null,
          policeOnScene: false,
          ambulanceVehicleId: null,
          ambulanceStationId: null,
          ambulancePhase: 'pending',
          ambulanceLoadingProgress: 0,
          patientLoaded: false,
          ageSeconds: 0,
        };
        this.incidents.set(id, inc);
        this.pendingSoundEvents.push('car_crash');
        this.tryDispatchIncident(inc, world);
      }
    }

    // 2) Occasional automatic urban incidents (fires & crimes only; accidents come from real vehicle collisions)
    if (
      this.autoEventsEnabled &&
      world.zones.buildings.size >= 4 &&
      world.roads.segments.size >= 2 &&
      this.incidents.size < 3
    ) {
      this.naturalCooldown -= safeDt;
      if (this.naturalCooldown <= 0) {
        this.naturalCooldown = 44 + this.rand() * 34;
        const kind: IncidentKind = this.rand() < 0.52 ? 'fire' : 'crime';
        this.triggerIncident(kind, world);
      }
    }

    // 3) Dispatch & resolve active incidents
    for (const [id, inc] of this.incidents) {
      inc.ageSeconds += safeDt;
      // Traffic control alone cannot treat a patient. Try a walking crew before calling air or water rescue.
      if (!inc.teams && inc.kind==='accident' && inc.policeOnScene && inc.policeVehicleId &&
          !inc.ambulanceVehicleId && !inc.firstResponderId && !inc.patientLoaded &&
          inc.ambulancePhase!=='delivered' && inc.ageSeconds>=(inc.nextDispatch ?? 5)) {
        const police=inc.policeVehicleId;
        inc.teams=[];
        if (this.dispatchWalkers(inc,world)) {
          if (!inc.policeStationId || !commandFacility(world,police,inc.policeStationId,true).ok) {
            world.traffic.vehicles.delete(police);
          }
          inc.policeVehicleId=null;
          inc.policeOnScene=false;
          inc.assignedVehicleId=inc.ambulanceVehicleId ?? inc.firstResponderId ?? null;
        } else delete inc.teams;
      }
      if (!inc.teams && inc.ageSeconds>=5 && !inc.assignedVehicleId && !inc.policeVehicleId &&
          !inc.ambulanceVehicleId && !inc.firstResponderId && inc.status==='reported') {
        inc.teams=[];
      }
      if (inc.teams) {
        // Replace lost vehicles after a road or service was demolished.
        inc.teams=inc.teams.filter(t=>{
          if (t.entered || t.phase==='done' || world.traffic.vehicles.has(t.id)) return true;
          if (t.kind==='police_car') { inc.policeVehicleId=null; inc.policeOnScene=false; }
          if (t.kind==='ambulance') { inc.ambulanceVehicleId=null; inc.patientLoaded=false; inc.ambulancePhase='pending'; }
          if (t.kind==='fire_truck') inc.firstResponderId=null;
          inc.nextDispatch=0;
          return false;
        });
        const teams=inc.teams;
        if (inc.ageSeconds >= (inc.nextDispatch ?? 0)) this.dispatchWalkers(inc,world);
        for (const team of teams) {
          const sound=advanceTeam(world,inc,team,safeDt);
          if (sound) this.pendingSoundEvents.push(sound);
        }
        if (inc.support) {
          advanceSupport(world,inc,inc.support,safeDt);
          if (inc.support) {
            inc.progress=inc.support.work*0.9;
            if (inc.support.phase==='done' && teams.every(t=>t.phase==='done')) {
              this.resolvedCount++;
              this.incidents.delete(id);
            }
          }
          continue;
        }
        const finished=teams.length>0 && teams.every(t=>t.phase==='done');
        const treated=teams.some(t=>t.work===1 && (inc.kind!=='accident' || t.kind!=='police_car'));
        inc.progress=teams.reduce((n,t)=>n+(t.phase==='done'?1:t.work*0.8),0)/Math.max(1,teams.length);
        if (teams.some(t=>t.phase!=='driving' && t.phase!=='parking')) inc.status='on_scene';
        if (finished && treated) {
          this.resolvedCount++;
          this.incidents.delete(id);
        } else if ((!teams.length || finished) && inc.ageSeconds>=80) {
          this.incidents.delete(id);
        }
        continue;
      }

      if (inc.kind === 'accident') {
        this.tickAccidentIncident(id, inc, safeDt, world);
        continue;
      }

      const assignedVeh = inc.assignedVehicleId
        ? world.traffic.vehicles.get(inc.assignedVehicleId)
        : undefined;

      if (!assignedVeh) {
        inc.status = 'reported';
        inc.assignedVehicleId = null;
        this.tryDispatchIncident(inc, world);
      } else {
        const dist = Math.hypot(assignedVeh.x - inc.x, assignedVeh.z - inc.z);
        if (dist <= 16 || (assignedVeh.state === 'on_scene' && dist <= 22)) {
          assignedVeh.state = 'on_scene';
          assignedVeh.speed = 0;
          inc.status = 'on_scene';
          inc.progress = Math.min(1, inc.progress + safeDt / 4.2);
        } else if (assignedVeh.state === 'queued' && assignedVeh.stuckSeconds >= 1.5) {
          const targetSeg =
            (inc.segmentId && world.roads.segments.has(inc.segmentId) ? inc.segmentId : null) ??
            world.roads.findSegmentNear({ x: inc.x, z: inc.z }, 48)?.id ??
            null;
          if (targetSeg) {
            inc.segmentId = targetSeg;
            world.traffic.rerouteEmergencyVehicle(
              assignedVeh,
              targetSeg,
              { x: inc.x, z: inc.z },
              world.roads,
              'respond',
            );
          }
          assignedVeh.stuckSeconds = 0;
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

  private tickAccidentIncident(
    id: string,
    inc: EmergencyIncident,
    safeDt: number,
    world: WorldState,
  ): void {
    // 1) Police car dispatch & on-scene traffic control
    let policeVeh = inc.policeVehicleId
      ? world.traffic.vehicles.get(inc.policeVehicleId)
      : undefined;
    if (!policeVeh) {
      inc.policeVehicleId = null;
      if (!inc.policeOnScene) {
        this.tryDispatchAccidentUnits(inc, world);
        policeVeh = inc.policeVehicleId
          ? world.traffic.vehicles.get(inc.policeVehicleId)
          : undefined;
      }
    }
    if (policeVeh) {
      inc.policeX = policeVeh.x;
      inc.policeZ = policeVeh.z;
    }
    if (policeVeh && !inc.policeOnScene) {
      const dist = Math.hypot(policeVeh.x - inc.x, policeVeh.z - inc.z);
      if (dist <= 16 || (policeVeh.state === 'on_scene' && dist <= 22)) {
        policeVeh.state = 'on_scene';
        policeVeh.speed = 0;
        policeVeh.emergencyRole = 'traffic_control';
        inc.policeOnScene = true;
        inc.status = 'on_scene';
        this.pendingSoundEvents.push('police_whistle');
        this.whistleCooldown = 5.5;
      } else if (policeVeh.state === 'queued' && policeVeh.stuckSeconds >= 1.5) {
        const targetSeg =
          (inc.segmentId && world.roads.segments.has(inc.segmentId) ? inc.segmentId : null) ??
          world.roads.findSegmentNear({ x: inc.x, z: inc.z }, 48)?.id ??
          null;
        if (targetSeg) {
          inc.segmentId = targetSeg;
          world.traffic.rerouteEmergencyVehicle(
            policeVeh,
            targetSeg,
            { x: inc.x, z: inc.z },
            world.roads,
            'respond',
          );
        }
        policeVeh.stuckSeconds = 0;
      }
    } else if (inc.policeOnScene && this.whistleCooldown <= 0) {
      this.pendingSoundEvents.push('police_whistle');
      this.whistleCooldown = 6.5;
    }

    // 2) Ambulance dispatch, loading injured, and transporting patient to hospital
    if (inc.ambulancePhase !== 'delivered') {
      let ambVeh = inc.ambulanceVehicleId
        ? world.traffic.vehicles.get(inc.ambulanceVehicleId)
        : undefined;
      if (!ambVeh) {
        inc.ambulanceVehicleId = null;
        if (inc.ambulancePhase === 'transporting') {
          inc.ambulancePhase = 'delivered';
        } else {
          inc.ambulancePhase = 'pending';
          this.tryDispatchAccidentUnits(inc, world);
          ambVeh = inc.ambulanceVehicleId
            ? world.traffic.vehicles.get(inc.ambulanceVehicleId)
            : undefined;
        }
      }

      if (ambVeh) {
        inc.ambulanceX = ambVeh.x;
        inc.ambulanceZ = ambVeh.z;
        if (inc.ambulancePhase === 'en_route' || inc.ambulancePhase === 'pending') {
          const dist = Math.hypot(ambVeh.x - inc.x, ambVeh.z - inc.z);
          if (dist <= 16 || (ambVeh.state === 'on_scene' && dist <= 22)) {
            ambVeh.state = 'on_scene';
            ambVeh.speed = 0;
            inc.ambulancePhase = 'loading';
            inc.ambulanceLoadingProgress = 0;
            inc.status = 'on_scene';
          } else if (ambVeh.state === 'queued' && ambVeh.stuckSeconds >= 1.5) {
            const targetSeg =
              (inc.segmentId && world.roads.segments.has(inc.segmentId) ? inc.segmentId : null) ??
              world.roads.findSegmentNear({ x: inc.x, z: inc.z }, 48)?.id ??
              null;
            if (targetSeg) {
              inc.segmentId = targetSeg;
              world.traffic.rerouteEmergencyVehicle(
                ambVeh,
                targetSeg,
                { x: inc.x, z: inc.z },
                world.roads,
                'respond',
              );
            }
            ambVeh.stuckSeconds = 0;
          }
        } else if (inc.ambulancePhase === 'loading') {
          ambVeh.state = 'on_scene';
          ambVeh.speed = 0;
          inc.status = 'on_scene';
          const prevLoad = inc.ambulanceLoadingProgress ?? 0;
          const nextLoad = Math.min(1, prevLoad + safeDt / 4.2);
          inc.ambulanceLoadingProgress = nextLoad;
          inc.progress = Math.max(inc.progress, nextLoad * 0.5);

          if (prevLoad < 0.35 && nextLoad >= 0.35) {
            this.pendingSoundEvents.push('stretcher_load');
          }

          if (nextLoad >= 1) {
            inc.patientLoaded = true;
            ambVeh.passengers = 1;
            const targetHospital =
              this.findNearestStationByTypes(['hospital'], inc.x, inc.z, world) ??
              (inc.ambulanceStationId
                ? world.services.buildings.get(inc.ambulanceStationId) ?? null
                : null) ??
              this.findNearestStationByTypes(['clinic'], inc.x, inc.z, world);
            inc.hospitalLabel =
              targetHospital?.type === 'hospital'
                ? '綜合醫院'
                : targetHospital?.type === 'clinic'
                  ? '社區診所'
                  : '急救醫院';

            const targetSegId =
              targetHospital?.nearestSegmentId ??
              (targetHospital
                ? world.roads.findSegmentNear({ x: targetHospital.x, z: targetHospital.z }, 32)
                    ?.id ?? null
                : null);

            if (
              targetHospital &&
              targetSegId &&
              world.traffic.rerouteEmergencyVehicle(
                ambVeh,
                targetSegId,
                { x: targetHospital.x, z: targetHospital.z },
                world.roads,
                'transport_hospital',
              )
            ) {
              inc.ambulanceStationId = targetHospital.id;
              inc.ambulancePhase = 'transporting';
              this.pendingSirenQueue.push('ambulance');
            } else {
              // Fallback if hospital is immediately adjacent or unreachable on a one-way stub
              inc.ambulancePhase = 'delivered';
              this.pendingSoundEvents.push('hospital_arrival');
              world.traffic.completedTrips += 1;
              world.traffic.totalPassengersCarried += 1;
              world.traffic.vehicles.delete(ambVeh.id);
              inc.ambulanceVehicleId = null;
            }
          }
        } else if (inc.ambulancePhase === 'transporting') {
          inc.status = 'on_scene';
          inc.progress = Math.min(0.95, inc.progress + safeDt / 12.0);
          const tx = ambVeh.emergencyTargetX ?? inc.x;
          const tz = ambVeh.emergencyTargetZ ?? inc.z;
          const distToHospital = Math.hypot(ambVeh.x - tx, ambVeh.z - tz);
          if (distToHospital <= 18 || (ambVeh.state === 'on_scene' && distToHospital <= 24)) {
            inc.ambulancePhase = 'delivered';
            this.pendingSoundEvents.push('hospital_arrival');
            world.traffic.completedTrips += 1;
            world.traffic.totalPassengersCarried += 1;
            world.traffic.vehicles.delete(ambVeh.id);
            inc.ambulanceVehicleId = null;
          }
        }
      }
    }

    let treatingOnSite = false;
    if (inc.firstResponderId) {
      const crew = world.traffic.vehicles.get(inc.firstResponderId);
      const handedOver = inc.ambulancePhase === 'loading' ||
        inc.ambulancePhase === 'transporting' || inc.ambulancePhase === 'delivered';
      if (!crew || crew.emergencyIncidentId !== inc.id || handedOver) {
        if (crew?.emergencyIncidentId === inc.id) world.traffic.vehicles.delete(crew.id);
        inc.firstResponderId = null;
        inc.firstResponderStationId = null;
      } else {
        const distance = Math.hypot(crew.x - inc.x, crew.z - inc.z);
        if (distance <= 16 || (crew.state === 'on_scene' && distance <= 22)) {
          treatingOnSite = true;
          crew.state = 'on_scene';
          crew.speed = 0;
          inc.status = 'on_scene';
          // Continue first aid until the ambulance actually reaches the patient.
          inc.progress = Math.min(1, inc.progress + safeDt / 30);
        } else if (crew.state === 'queued' && crew.stuckSeconds >= 1.5) {
          const target = inc.segmentId && world.roads.segments.has(inc.segmentId)
            ? inc.segmentId : world.roads.findSegmentNear(inc, 48)?.id;
          if (target) {
            inc.segmentId = target;
            world.traffic.rerouteEmergencyVehicle(crew, target, inc, world.roads, 'respond');
          }
          crew.stuckSeconds = 0;
        }
      }
    }
    inc.assignedVehicleId = inc.ambulanceVehicleId ?? inc.policeVehicleId ?? inc.firstResponderId ?? null;
    inc.assignedStationId = inc.ambulanceVehicleId ? inc.ambulanceStationId ?? null
      : inc.policeVehicleId ? inc.policeStationId ?? null : inc.firstResponderStationId ?? null;

    // 3) Final scene clearance once patient is delivered to hospital AND police finished traffic control
    if (inc.ambulancePhase === 'delivered') {
      const hasPoliceStation = Array.from(world.services.buildings.values()).some(
        (s) => s.type === 'police',
      );
      if (inc.policeOnScene || (!hasPoliceStation && inc.ageSeconds >= 24)) {
        inc.progress = Math.min(1, Math.max(0.95, inc.progress) + safeDt / 1.2);
      }
    }

    if (inc.progress >= 1) {
      this.resolvedCount += 1;
      if (inc.firstResponderId) world.traffic.vehicles.delete(inc.firstResponderId);
      if (inc.policeVehicleId) {
        world.traffic.vehicles.delete(inc.policeVehicleId);
      }
      if (inc.ambulanceVehicleId) {
        world.traffic.vehicles.delete(inc.ambulanceVehicleId);
      }
      this.incidents.delete(id);
      return;
    }

    // Auto-expire unserviced accidents after 80s with minor cleanup cost
    if (
      inc.ageSeconds >= 80 &&
      !treatingOnSite &&
      !inc.ambulanceVehicleId &&
      !inc.patientLoaded
    ) {
      if (!world.isUnlimitedMoney()) {
        world.treasury = Math.max(0, world.treasury - 250);
      }
      if (inc.firstResponderId) world.traffic.vehicles.delete(inc.firstResponderId);
      if (inc.policeVehicleId) world.traffic.vehicles.delete(inc.policeVehicleId);
      this.incidents.delete(id);
    }
  }

  private spawnLavaFlows(peakX: number, peakZ: number, world: WorldState): void {
    this.lavaFlows = [];
    this.lavaStepAccum = 0;
    this.lavaCoolRemaining = 6.0;
    const towardCityAngle = Math.atan2(-peakZ, -peakX);
    const streamAngles = [
      towardCityAngle,
      towardCityAngle + 0.65,
      towardCityAngle - 0.65,
      towardCityAngle + Math.PI * 0.95,
    ];
    const craterR = world.terrain.getVolcanoCraterRadius();
    const minRimR = craterR > 0 ? craterR * 0.5 : 5;
    const maxRimR = craterR > 0 ? craterR * 1.25 : 14;

    for (let i = 0; i < streamAngles.length; i++) {
      const ang = streamAngles[i] + (this.rand() - 0.5) * 0.25;
      // Locate the volcano rim crest along this ray so lava starts at the top and flows strictly downhill
      let bestR = minRimR;
      let bestH = -Infinity;
      const samples = 10;
      for (let s = 0; s <= samples; s++) {
        const r = minRimR + ((maxRimR - minRimR) * s) / samples;
        const tx = peakX + Math.cos(ang) * r;
        const tz = peakZ + Math.sin(ang) * r;
        const th = world.terrain.getHeightAt(tx, tz);
        if (th > bestH) {
          bestH = th;
          bestR = r;
        }
      }
      const sx = peakX + Math.cos(ang) * bestR;
      const sz = peakZ + Math.sin(ang) * bestR;
      const sy = world.terrain.getHeightAt(sx, sz);
      this.lavaFlows.push({
        id: `lava_${this.nextSeq++}`,
        heading: ang,
        active: true,
        nodes: [{ x: sx, y: sy, z: sz, radius: 4.0 }],
      });
    }
  }

  private tickLavaFlows(safeDt: number, dis: ActiveDisaster, world: WorldState): void {
    this.lavaStepAccum += safeDt;
    const stepInterval = 0.85;
    const bound = world.terrain.halfSize - 8;
    const candidateOffsets = [
      0, -0.22, 0.22, -0.45, 0.45, -0.7, 0.7, -1.0, 1.0, -1.35, 1.35, -1.75, 1.75, -2.2, 2.2,
    ];

    while (this.lavaStepAccum >= stepInterval) {
      this.lavaStepAccum -= stepInterval;
      for (const stream of this.lavaFlows) {
        if (!stream.active || stream.nodes.length >= 34) continue;
        const tip = stream.nodes[stream.nodes.length - 1];
        const stepLen = 2.6;

        // Strictly steer lava downhill; never climb uphill terrain
        let bestAng: number | null = null;
        let bestNx = tip.x;
        let bestNz = tip.z;
        let bestNy = tip.y;
        let bestScore = Infinity;

        for (const offset of candidateOffsets) {
          const candAng = stream.heading + offset;
          const cx = tip.x + Math.cos(candAng) * stepLen;
          const cz = tip.z + Math.sin(candAng) * stepLen;
          if (Math.abs(cx) > bound || Math.abs(cz) > bound) continue;

          // Avoid curling back onto our own previous lava trail
          let overlapsTrail = false;
          for (let ni = 0; ni < stream.nodes.length - 1; ni++) {
            const prev = stream.nodes[ni];
            if (Math.hypot(cx - prev.x, cz - prev.z) < stepLen * 0.82) {
              overlapsTrail = true;
              break;
            }
          }
          if (overlapsTrail) continue;

          const ch = world.terrain.getHeightAt(cx, cz);
          const midH = world.terrain.getHeightAt((tip.x + cx) * 0.5, (tip.z + cz) * 0.5);

          // Lava must flow downhill (or across flat ground), never uphill over ridges
          if (ch > tip.y + 0.01 || midH > tip.y + 0.04) continue;

          const drop = ch - tip.y; // negative when downhill
          const score = drop + Math.abs(offset) * 0.035;
          if (score < bestScore) {
            bestScore = score;
            bestAng = candAng;
            bestNx = cx;
            bestNz = cz;
            bestNy = ch;
          }
        }

        // If trapped in a basin/flat surrounded by higher terrain, pool and stop rather than flowing uphill
        if (bestAng === null) {
          tip.radius = Math.min(5.6, tip.radius + 0.45);
          stream.active = false;
          continue;
        }

        stream.heading = bestAng;
        const radius = Math.min(5.2, 3.5 + stream.nodes.length * 0.055);
        stream.nodes.push({ x: bestNx, y: bestNy, z: bestNz, radius });
        if (bestNy < world.terrain.waterLevel - 0.75) {
          stream.active = false;
        }
      }
    }

    // Lava destroys anything in its path: buildings, civic services, roads, vehicles, and people!
    let buildingsDestroyed = false;
    let servicesDestroyed = false;
    let roadsDestroyed = false;

    for (const stream of this.lavaFlows) {
      for (const node of stream.nodes) {
        // 1) Destroy zoned buildings
        for (const b of Array.from(world.zones.buildings.values())) {
          const d = Math.hypot(b.x - node.x, b.z - node.z);
          if (d <= node.radius + 3.2) {
            if (world.zones.removeBuilding(b.id)) {
              buildingsDestroyed = true;
              dis.destroyedBuildings = (dis.destroyedBuildings ?? 0) + 1;
            }
          }
        }

        // 2) Destroy civic/service buildings
        for (const s of Array.from(world.services.buildings.values())) {
          const d = Math.hypot(s.x - node.x, s.z - node.z);
          if (d <= node.radius + s.size * 0.45) {
            world.services.buildings.delete(s.id);
            world.services.version += 1;
            servicesDestroyed = true;
            dis.destroyedServices = (dis.destroyedServices ?? 0) + 1;
          }
        }

        // 3) Destroy road segments
        for (const seg of Array.from(world.roads.segments.values())) {
          const curve = world.roads.getSegmentCurve(seg);
          let hitRoad = false;
          for (const t of [0.2, 0.5, 0.8]) {
            const pt = evalQuadBezier(curve.p0, curve.p1, curve.p2, t);
            if (Math.hypot(pt.x - node.x, pt.z - node.z) <= node.radius + 2.4) {
              hitRoad = true;
              break;
            }
          }
          if (hitRoad) {
            world.roads.removeSegment(seg.id);
            roadsDestroyed = true;
            dis.destroyedRoads = (dis.destroyedRoads ?? 0) + 1;
          }
        }

        // 4) Destroy vehicles
        for (const v of Array.from(world.traffic.vehicles.values())) {
          if (Math.hypot(v.x - node.x, v.z - node.z) <= node.radius + 2.4) {
            world.traffic.vehicles.delete(v.id);
            dis.destroyedVehicles = (dis.destroyedVehicles ?? 0) + 1;
          }
        }

        // 5) Destroy pedestrians (people)
        for (const p of Array.from(world.pedestrians.pedestrians.values())) {
          if (Math.hypot(p.x - node.x, p.z - node.z) <= node.radius + 2.2) {
            world.pedestrians.pedestrians.delete(p.id);
            dis.destroyedPeople = (dis.destroyedPeople ?? 0) + 1;
          }
        }
      }
    }

    if (roadsDestroyed || servicesDestroyed || buildingsDestroyed) {
      if (roadsDestroyed || servicesDestroyed) {
        world.zones.syncWithRoads(world.roads, world.terrain, world.services);
      }
      if (roadsDestroyed) {
        world.traffic.syncWithRoads(world.roads, world.terrain);
        world.pedestrians.syncWithRoads(world.roads);
      }
      if (servicesDestroyed) {
        world.cableCars.syncWithServices(world.services, world.terrain);
      }
      world.services.recomputeCoverage(world.roads, world.terrain, world.zones, {
        infiniteUtilities: world.isInfiniteUtilities(),
      });
    }
  }

  /**
   * Manually commands a police car, ambulance, or fire truck to respond to an active incident.
   * Re-routes an existing assigned/patrolling unit or dispatches from the nearest station.
   * If roads are disconnected, allows manual emergency reroute onto the incident's nearest road.
   */
  public manualCommandUnitToIncident(
    incidentId: string,
    unitKind: 'police_car' | 'ambulance' | 'fire_truck',
    world: WorldState,
  ): { ok: boolean; vehicleId?: string; message: string } {
    const inc = this.incidents.get(incidentId);
    if (!inc) return { ok: false, message: '找不到指定事故現場' };
    if (inc.support) return {ok:false,message:'已有水上或空中救援單位出勤'};

    if (inc.teams) {
      this.dispatchWalkers(inc,world);
      const unit=inc.teams.find(t=>t.kind===unitKind);
      return unit ? {ok:true,vehicleId:unit.id,message:'已指派路邊停靠與步行救援'} :
        {ok:false,message:'無可用據點或可達的路邊停靠點'};
    }
    const targetSegId =
      (inc.segmentId && world.roads.segments.has(inc.segmentId) ? inc.segmentId : null) ??
      world.roads.findSegmentNear({ x: inc.x, z: inc.z }, 52)?.id ??
      null;
    if (!targetSegId) {
      return { ok: false, message: '事故周邊沒有可通行的道路' };
    }
    inc.segmentId = targetSegId;

    const unitLabel =
      unitKind === 'police_car' ? '警車' : unitKind === 'ambulance' ? '救護車' : '消防車';
    const sirenKind =
      unitKind === 'police_car' ? 'police' : unitKind === 'ambulance' ? 'ambulance' : 'fire';

    // 1) Try existing assigned vehicle first
    const assignedId =
      inc.kind === 'accident'
        ? unitKind === 'police_car'
          ? inc.policeVehicleId
          : unitKind === 'ambulance'
            ? inc.ambulanceVehicleId
            : inc.firstResponderId
        : inc.assignedVehicleId;

    const existingVeh = assignedId ? world.traffic.vehicles.get(assignedId) : undefined;
    if (existingVeh) {
      if (
        world.traffic.rerouteEmergencyVehicle(
          existingVeh,
          targetSegId,
          { x: inc.x, z: inc.z },
          world.roads,
          'respond',
        )
      ) {
        this.pendingSirenQueue.push(sirenKind);
        return {
          ok: true,
          vehicleId: existingVeh.id,
          message: `已手動指揮${unitLabel}重新規劃路線前往現場`,
        };
      }
      if (
        world.traffic.relocateEmergencyVehicleToSegment(
          existingVeh,
          targetSegId,
          { x: inc.x, z: inc.z },
          world.roads,
          'respond',
        )
      ) {
        this.pendingSirenQueue.push(sirenKind);
        return {
          ok: true,
          vehicleId: existingVeh.id,
          message: `前方道路未連通，已手動指揮${unitLabel}切入現場道路支援`,
        };
      }
    }

    // 2) Try redirecting nearest available vehicle of this kind already on the road
    let nearestIdle: { id: string; d2: number } | null = null;
    for (const v of world.traffic.vehicles.values()) {
      if (v.kind !== unitKind || v.returnStationId) continue;
      if (v.emergencyIncidentId && v.emergencyIncidentId !== inc.id) continue;
      const d2 = (v.x - inc.x) ** 2 + (v.z - inc.z) ** 2;
      if (!nearestIdle || d2 < nearestIdle.d2) {
        nearestIdle = { id: v.id, d2 };
      }
    }
    if (nearestIdle) {
      const res = this.manualCommandVehicleToIncident(nearestIdle.id, inc.id, world);
      if (res.ok) return { ok: true, vehicleId: nearestIdle.id, message: res.message };
    }

    // 3) Dispatch a new unit from the nearest station
    const stationTypes =
      unitKind === 'police_car'
        ? (['police'] as const)
        : unitKind === 'ambulance'
          ? (['hospital', 'clinic'] as const)
          : (['fire'] as const);
    const station = this.findNearestStationByTypes(stationTypes, inc.x, inc.z, world);
    if (!station) {
      return {
        ok: false,
        message:
          unitKind === 'police_car'
            ? '請先興建警察局才能派遣警車'
            : unitKind === 'ambulance'
              ? '請先興建醫院或診所才能派遣救護車'
              : '請先興建消防局才能派遣消防車',
      };
    }

    const dispatched = world.traffic.dispatchEmergencyVehicle(
      unitKind,
      station,
      targetSegId,
      inc.id,
      { x: inc.x, z: inc.z },
      world.roads,
    );
    if (dispatched) {
      this.attachVehicleToIncident(dispatched.id, unitKind, station.id, inc);
      this.pendingSirenQueue.push(sirenKind);
      return {
        ok: true,
        vehicleId: dispatched.id,
        message: `已手動派遣${unitLabel}出動前往現場`,
      };
    }

    // Fallback when station road is disconnected from incident road: spawn on incident's road segment
    const pseudoStation: ServiceBuilding = { ...station, nearestSegmentId: targetSegId };
    const fallbackVeh = world.traffic.dispatchEmergencyVehicle(
      unitKind,
      pseudoStation,
      targetSegId,
      inc.id,
      { x: inc.x, z: inc.z },
      world.roads,
    );
    if (fallbackVeh) {
      this.attachVehicleToIncident(fallbackVeh.id, unitKind, station.id, inc);
      this.pendingSirenQueue.push(sirenKind);
      return {
        ok: true,
        vehicleId: fallbackVeh.id,
        message: `路網未連通，已手動調派${unitLabel}進入現場周邊道路`,
      };
    }

    return { ok: false, message: `無法指派${unitLabel}前往現場` };
  }

  /**
   * Manually commands a specific selected police car / ambulance / fire truck to an active incident.
   */
  public manualCommandVehicleToIncident(
    vehicleId: string,
    incidentId: string,
    world: WorldState,
  ): { ok: boolean; message: string } {
    const veh = world.traffic.vehicles.get(vehicleId);
    if (!veh) return { ok: false, message: '找不到指定車輛' };
    if (veh.kind !== 'police_car' && veh.kind !== 'ambulance' && veh.kind !== 'fire_truck') {
      return { ok: false, message: '僅能手動指揮警車、救護車或消防車' };
    }
    const inc = this.incidents.get(incidentId);
    if (!inc) return { ok: false, message: '找不到指定事故現場' };
    if (inc.support) return {ok:false,message:'已有水上或空中救援單位出勤'};
    if (this.isOnFootMission(vehicleId)) return {ok:false,message:'車組正在執行步行救援'};
    if (inc.teams) {
      const compatible=inc.kind==='fire'?veh.kind==='fire_truck':inc.kind==='crime'?veh.kind==='police_car':true;
      return compatible && sendTeam(world,inc,veh.kind,veh) ? {ok:true,message:'已指派步行救援'} :
        {ok:false,message:'已有出勤車組或無可達路線'};
    }

    const targetSegId =
      (inc.segmentId && world.roads.segments.has(inc.segmentId) ? inc.segmentId : null) ??
      world.roads.findSegmentNear({ x: inc.x, z: inc.z }, 52)?.id ??
      null;
    if (!targetSegId) return { ok: false, message: '事故周邊沒有可通行的道路' };
    inc.segmentId = targetSegId;

    veh.purpose = 'emergency';
    veh.maxSpeed = Math.max(veh.maxSpeed, 21.5);
    veh.emergencyIncidentId = inc.id;

    let routed = world.traffic.rerouteEmergencyVehicle(
      veh,
      targetSegId,
      { x: inc.x, z: inc.z },
      world.roads,
      'respond',
    );
    let bypassedGap = false;
    if (!routed) {
      routed = world.traffic.relocateEmergencyVehicleToSegment(
        veh,
        targetSegId,
        { x: inc.x, z: inc.z },
        world.roads,
        'respond',
      );
      bypassedGap = routed;
    }
    if (!routed) return { ok: false, message: '無法規劃前往現場的路線' };

    this.attachVehicleToIncident(veh.id, veh.kind, veh.originBuildingId, inc);
    const sirenKind =
      veh.kind === 'police_car' ? 'police' : veh.kind === 'ambulance' ? 'ambulance' : 'fire';
    this.pendingSirenQueue.push(sirenKind);
    const label = veh.kind === 'police_car' ? '警車' : veh.kind === 'ambulance' ? '救護車' : '消防車';
    return {
      ok: true,
      message: bypassedGap
        ? `道路未連通，已手動指揮${label}直接切入${inc.label}現場道路`
        : `已手動指揮${label}鳴笛前往${inc.label}現場`,
    };
  }

  /**
   * Manually commands a specific selected police car / ambulance / fire truck to any road/point on the map.
   * If the clicked point is near an active incident, attaches the unit to that incident automatically.
   */
  public isOnFootMission(id: string) {
    return [...this.incidents.values()].some(inc=>inc.teams?.some(t=>t.id===id));
  }

  public manualCommandVehicleToPoint(
    vehicleId: string,
    targetPos: { x: number; z: number },
    world: WorldState,
  ): { ok: boolean; message: string } {
    if (this.isOnFootMission(vehicleId)) return {ok:false,message:'車組正在執行步行救援'};
    const nearInc = this.findIncidentNear(targetPos, 15);
    if (nearInc) {
      return this.manualCommandVehicleToIncident(vehicleId, nearInc.id, world);
    }

    const veh = world.traffic.vehicles.get(vehicleId);
    if (!veh) return { ok: false, message: '找不到指定車輛' };
    if (veh.kind !== 'police_car' && veh.kind !== 'ambulance' && veh.kind !== 'fire_truck') {
      return { ok: false, message: '僅能手動指揮警車、救護車或消防車' };
    }

    const targetSeg = world.roads.findSegmentNear(targetPos, 42);
    if (!targetSeg) {
      return { ok: false, message: '請點選道路或事故現場附近位置' };
    }

    veh.purpose = 'emergency';
    veh.maxSpeed = Math.max(veh.maxSpeed, 21.5);
    if (!veh.emergencyIncidentId) {
      veh.emergencyIncidentId = `manual_${veh.id}`;
    }

    let routed = world.traffic.rerouteEmergencyVehicle(
      veh,
      targetSeg.id,
      targetPos,
      world.roads,
      'respond',
    );
    let bypassedGap = false;
    if (!routed) {
      routed = world.traffic.relocateEmergencyVehicleToSegment(
        veh,
        targetSeg.id,
        targetPos,
        world.roads,
        'respond',
      );
      bypassedGap = routed;
    }
    if (!routed) return { ok: false, message: '無法規劃前往指定位置的路線' };

    const sirenKind =
      veh.kind === 'police_car' ? 'police' : veh.kind === 'ambulance' ? 'ambulance' : 'fire';
    this.pendingSirenQueue.push(sirenKind);
    const label = veh.kind === 'police_car' ? '警車' : veh.kind === 'ambulance' ? '救護車' : '消防車';
    return {
      ok: true,
      message: bypassedGap
        ? `道路未連通，已手動指揮${label}切入指定路段`
        : `已手動指揮${label}前往指定地點`,
    };
  }

  private attachVehicleToIncident(
    vehicleId: string,
    unitKind: 'police_car' | 'ambulance' | 'fire_truck',
    stationId: string | null,
    inc: EmergencyIncident,
  ): void {
    if (inc.kind === 'accident') {
      if (unitKind === 'police_car') {
        inc.policeVehicleId = vehicleId;
        inc.policeStationId = stationId;
        inc.policeOnScene = false;
      } else if (unitKind === 'ambulance') {
        inc.ambulanceVehicleId = vehicleId;
        inc.ambulanceStationId = stationId;
        if (inc.ambulancePhase !== 'delivered') {
          inc.ambulancePhase = 'en_route';
        }
      } else {
        inc.firstResponderId = vehicleId;
        inc.firstResponderStationId = stationId;
      }
      inc.assignedVehicleId = inc.ambulanceVehicleId ?? inc.policeVehicleId ?? vehicleId;
      inc.assignedStationId = inc.ambulanceStationId ?? inc.policeStationId ?? stationId;
    } else {
      inc.assignedVehicleId = vehicleId;
      inc.assignedStationId = stationId;
    }
    if (inc.status === 'reported') {
      inc.status = 'dispatched';
    }
  }

  public getSnapshot(): EmergencySnapshot {
    return {
      autoEventsEnabled: this.autoEventsEnabled,
      activeIncidents: Array.from(this.incidents.values()).map((inc) => ({ ...inc })),
      activeDisaster: this.activeDisaster ? { ...this.activeDisaster } : null,
      lavaFlows: this.lavaFlows.map((f) => ({
        ...f,
        nodes: f.nodes.map((n) => ({ ...n })),
      })),
      resolvedCount: this.resolvedCount,
      shakeIntensity: this.shakeIntensity,
    };
  }
}
