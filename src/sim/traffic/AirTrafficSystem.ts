import type { TerrainData } from '../TerrainData';
import type { Vec2 } from '../road/RoadTypes';
import type { RoadGraph } from '../road/RoadGraph';
import { evalQuadBezier } from '../road/BezierMath';
import type { ServiceSystem } from '../services/ServiceSystem';
import { SERVICE_SPECS, type ServiceBuilding, type ServiceType } from '../services/ServiceTypes';
import type { ZoneSystem } from '../zoning/ZoneSystem';

export type AircraftKind = 'helicopter' | 'airplane';
export type AircraftMission = 'patrol' | 'medical' | 'news' | 'charter' | 'commercial_flight';
export type AircraftPhase = 'takeoff' | 'cruise' | 'landing' | 'parked';

export interface PendingAirCrash {
  x: number;
  y: number;
  z: number;
  kind: AircraftKind;
  cause: 'building' | 'aircraft' | 'terrain';
  targetBuildingId?: string;
}

interface AirObstacle {
  id: string;
  x: number;
  z: number;
  baseY: number;
  topY: number;
  radius: number;
}

function estimateServiceHeight(type: ServiceType): number {
  switch (type) {
    case 'skyscraper_twin':
      return 52;
    case 'skyscraper':
      return 46;
    case 'airport_tower':
      return 20;
    case 'power':
    case 'lighthouse':
      return 17;
    case 'power_coal':
    case 'power_nuclear':
    case 'incinerator':
      return 14;
    case 'hospital':
    case 'city_hall':
    case 'university':
    case 'stadium':
      return 10.5;
    case 'airport_runway':
    case 'helipad':
    case 'park':
    case 'power_solar':
    case 'ferry_pier':
      return 1.2;
    default:
      return 7.5;
  }
}

export interface Aircraft {
  rescueId?: string;
  id: string;
  kind: AircraftKind;
  mission: AircraftMission;
  colorIndex: number;
  homeServiceId: string;
  x: number;
  y: number;
  z: number;
  angle: number;
  pitch: number;
  bank: number;
  prevX: number;
  prevY: number;
  prevZ: number;
  prevAngle: number;
  prevPitch: number;
  prevBank: number;
  speed: number;
  cruiseSpeed: number;
  cruiseAltitude: number;
  targetX: number;
  targetZ: number;
  waypoints: Vec2[];
  waypointIndex: number;
  phase: AircraftPhase;
  phaseTimer: number;
  passengers: number;
  capacity: number;
  groundY: number;
}

function wrapAngleDiff(target: number, source: number): number {
  let diff = target - source;
  while (diff > Math.PI) diff -= Math.PI * 2;
  while (diff < -Math.PI) diff += Math.PI * 2;
  return diff;
}

function clamp(v: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, v));
}

/**
 * Pure TypeScript aerial transit simulation (helicopters & commercial airplanes).
 */
export class AirTrafficSystem {
  public readonly aircraft = new Map<string, Aircraft>();
  public totalPassengersCarried = 0;

  private pendingCrashes: PendingAirCrash[] = [];
  private crashCooldown = 0;
  private nextSeq = 1;
  private rng = 7331;

  public drainPendingCrashes(): PendingAirCrash[] {
    if (this.pendingCrashes.length === 0) return [];
    const out = this.pendingCrashes;
    this.pendingCrashes = [];
    return out;
  }

  private cachedObsKey = '';
  private cachedObstacles: AirObstacle[] = [];

  private collectObstacles(
    services: ServiceSystem,
    zones?: ZoneSystem,
    roads?: RoadGraph,
    terrain?: TerrainData,
  ): AirObstacle[] {
    const key = `${services.version}_${zones?.buildingVersion ?? -1}_${roads?.version ?? -1}_${terrain?.version ?? -1}`;
    if (key === this.cachedObsKey) return this.cachedObstacles;
    this.cachedObsKey = key;
    const out: AirObstacle[] = [];
    for (const s of services.buildings.values()) {
      const h = estimateServiceHeight(s.type);
      if (h < 2.2) continue;
      const spec = SERVICE_SPECS[s.type];
      const radius = Math.max(3.6, spec ? spec.size * 0.6 : 4.8);
      out.push({
        id: s.id,
        x: s.x,
        z: s.z,
        baseY: s.y,
        topY: s.y + h,
        radius,
      });
    }
    if (zones) {
      for (const b of zones.buildings.values()) {
        if (b.progress < 0.35) continue;
        const estHeight =
          b.level >= 5 ? 48 : b.level === 4 ? 32 : Math.max(5.0, b.level * 5.2 + 3.0);
        out.push({
          id: b.id,
          x: b.x,
          z: b.z,
          baseY: b.y,
          topY: b.y + Math.max(3.5, estHeight * b.progress),
          radius: 4.2,
        });
      }
    }
    if (roads && terrain) {
      for (const seg of roads.segments.values()) {
        const isTowerBridge =
          seg.type === 'road_bridge' ||
          ((seg.type === 'road_2lane' || seg.type === 'road_4lane') && seg.length >= 34);
        if (!isTowerBridge) continue;
        const curve = roads.getSegmentCurve(seg);
        const mid = evalQuadBezier(curve.p0, curve.p1, curve.p2, 0.5);
        if (seg.type !== 'road_bridge' && terrain.getHeightAt(mid.x, mid.z) >= terrain.waterLevel + 0.25) {
          continue;
        }
        const towerTs = seg.length >= 45 ? [0.28, 0.72] : [0.5];
        for (const tt of towerTs) {
          const pt = evalQuadBezier(curve.p0, curve.p1, curve.p2, tt);
          const baseY = Math.max(terrain.waterLevel, terrain.getHeightAt(pt.x, pt.z));
          out.push({
            id: `bridge_${seg.id}_${tt}`,
            x: pt.x,
            z: pt.z,
            baseY,
            topY: baseY + 26 + (seg.bridgeHeightOffset ?? 0),
            radius: 6.0,
          });
        }
      }
    }
    this.cachedObstacles = out;
    return out;
  }

  private getSafeClearanceY(
    x: number,
    z: number,
    fwdX: number,
    fwdZ: number,
    lookAhead: number,
    acRadius: number,
    obstacles: AirObstacle[],
    excludeId: string | null,
    terrain: TerrainData,
    minAboveTerrain: number,
  ): number {
    let safeY = terrain.getHeightAt(x, z) + minAboveTerrain;
    const probePts: Array<{ x: number; z: number }> = [];
    for (let s = 1; s <= 4; s++) {
      const d = (lookAhead * s) / 4;
      const px = x + fwdX * d;
      const pz = z + fwdZ * d;
      probePts.push({ x: px, z: pz });
      safeY = Math.max(safeY, terrain.getHeightAt(px, pz) + minAboveTerrain);
    }
    const margin = acRadius + 7.5;
    for (const obs of obstacles) {
      if (excludeId && obs.id === excludeId) continue;
      const r = obs.radius + margin;
      const rSq = r * r;
      let hit = (obs.x - x) ** 2 + (obs.z - z) ** 2 < rSq;
      if (!hit) {
        for (let i = 0; i < probePts.length; i++) {
          const p = probePts[i];
          if ((obs.x - p.x) ** 2 + (obs.z - p.z) ** 2 < rSq) {
            hit = true;
            break;
          }
        }
      }
      if (hit) {
        safeY = Math.max(safeY, obs.topY + 8.5);
      }
    }
    return safeY;
  }

  public saveState() {
    return structuredClone({
      nextSeq: this.nextSeq,
      rng: this.rng,
      totalPassengersCarried: this.totalPassengersCarried,
      aircraft: Array.from(this.aircraft.entries()),
    });
  }

  public loadState(saved: ReturnType<AirTrafficSystem['saveState']>): void {
    const data = structuredClone(saved);
    this.nextSeq = data.nextSeq;
    this.rng = data.rng;
    this.totalPassengersCarried = data.totalPassengersCarried;
    this.aircraft.clear();
    let loadedPlanes = 0;
    let loadedHelis = 0;
    for (const [id, value] of data.aircraft) {
      if ('trip' in value) continue;
      if (!value.rescueId) {
        if (value.kind === 'airplane' && loadedPlanes >= 3) continue;
        if (value.kind === 'helicopter' && loadedHelis >= 5) continue;
        if (value.kind === 'airplane') loadedPlanes += 1;
        else loadedHelis += 1;
      }
      this.aircraft.set(id, value);
    }
  }

  private rand(): number {
    this.rng = (this.rng * 1664525 + 1013904223) >>> 0;
    return this.rng / 4294967296;
  }

  public getActivePassengers(): number {
    let total = 0;
    for (const ac of this.aircraft.values()) {
      if (!ac.rescueId) total += ac.passengers;
    }
    return total;
  }

  public tick(
    dt: number,
    tickCount: number,
    terrain: TerrainData,
    services?: ServiceSystem,
    zones?: ZoneSystem,
    population = 0,
    roads?: RoadGraph,
  ): void {
    if (!services) return;

    const helipads: ServiceBuilding[] = [];
    const airports: ServiceBuilding[] = [];
    const hospitals: ServiceBuilding[] = [];
    const padLookup = new Map<string, ServiceBuilding>();
    let hasControlTower = false;
    let hasTerminal = false;

    for (const s of services.buildings.values()) {
      if (s.type === 'helipad') {
        helipads.push(s);
        padLookup.set(s.id, s);
      } else if (s.type === 'airport' || s.type === 'airport_runway') {
        airports.push(s);
        padLookup.set(s.id, s);
      } else if (s.type === 'airport_tower') {
        hasControlTower = true;
      } else if (s.type === 'airport_terminal') {
        hasTerminal = true;
      } else if (s.type === 'hospital') {
        hospitals.push(s);
        padLookup.set(s.id, s);
      } else if (s.type === 'skyscraper') {
        padLookup.set(s.id, s);
      }
    }

    // Remove aircraft whose home pad/airport was demolished
    for (const [id, ac] of this.aircraft) {
      if (!padLookup.has(ac.homeServiceId)) {
        this.aircraft.delete(id);
      }
    }

    // Spawn helicopters & airplanes when airports / helipads / hospitals exist
    if (tickCount % 6 === 0) {
      const heliSources = [...helipads, ...airports, ...hospitals];
      let heliCount = 0;
      let planeCount = 0;
      const perHomeHeli = new Map<string, number>();
      const perHomePlane = new Map<string, number>();

      for (const ac of this.aircraft.values()) {
        if (ac.kind === 'helicopter') {
          heliCount += 1;
          perHomeHeli.set(ac.homeServiceId, (perHomeHeli.get(ac.homeServiceId) ?? 0) + 1);
        } else {
          planeCount += 1;
          perHomePlane.set(ac.homeServiceId, (perHomePlane.get(ac.homeServiceId) ?? 0) + 1);
        }
      }

      if (heliCount < 5) {
        for (const src of heliSources) {
          if (heliCount >= 5) break;
          const capForHome = 1;
          if ((perHomeHeli.get(src.id) ?? 0) < capForHome) {
            this.spawnHelicopter(src, heliSources, services, zones, terrain);
            heliCount += 1;
            perHomeHeli.set(src.id, (perHomeHeli.get(src.id) ?? 0) + 1);
          }
        }
      }

      const maxPlanes = hasControlTower ? 3 : 2;
      const perRunwayCap = hasControlTower ? 2 : 1;
      if (planeCount < maxPlanes) {
        for (const ap of airports) {
          if (planeCount >= maxPlanes) break;
          if ((perHomePlane.get(ap.id) ?? 0) < perRunwayCap) {
            this.spawnAirplane(ap, terrain, hasTerminal ? population + 180 : population);
            planeCount += 1;
            perHomePlane.set(ap.id, (perHomePlane.get(ap.id) ?? 0) + 1);
          }
        }
      }
    }

    const obstacles = this.collectObstacles(services, zones, roads, terrain);

    for (const ac of this.aircraft.values()) {
      if (ac.rescueId) continue;
      ac.prevX = ac.x;
      ac.prevY = ac.y;
      ac.prevZ = ac.z;
      ac.prevAngle = ac.angle;
      ac.prevPitch = ac.pitch;
      ac.prevBank = ac.bank;

      const home = padLookup.get(ac.homeServiceId);
      if (!home) continue;

      if (ac.kind === 'helicopter') {
        this.stepHelicopter(ac, home, dt, terrain, padLookup, services, zones, obstacles);
      } else {
        this.stepAirplane(ac, home, dt, terrain, population, obstacles);
      }
    }

    // Enforce gentle airborne separation & detect physical collisions (building / aircraft / terrain)
    if (this.crashCooldown > 0) {
      this.crashCooldown = Math.max(0, this.crashCooldown - dt);
    }
    const crashedIds = new Set<string>();
    const activeList = Array.from(this.aircraft.values()).filter(
      (a) => !a.rescueId && a.phase !== 'parked',
    );
    const isAirportInfra = (id: string): boolean => {
      const s = services.buildings.get(id);
      if (!s) return false;
      return (
        s.type === 'airport' ||
        s.type === 'airport_runway' ||
        s.type === 'airport_terminal' ||
        s.type === 'airport_tower' ||
        s.type === 'helipad'
      );
    };

    // 1) Aircraft-to-aircraft separation & mid-air collision check
    for (let i = 0; i < activeList.length; i++) {
      const a = activeList[i];
      if (crashedIds.has(a.id)) continue;
      const homeA = padLookup.get(a.homeServiceId);
      const padA = homeA ? this.getHomePadPosition(homeA) : null;
      const aNearPad = padA ? Math.hypot(a.x - padA.x, a.z - padA.z) < 36 && a.y < padA.y + 12 : false;
      for (let j = i + 1; j < activeList.length; j++) {
        const b = activeList[j];
        if (crashedIds.has(b.id)) continue;
        const homeB = padLookup.get(b.homeServiceId);
        const padB = homeB ? this.getHomePadPosition(homeB) : null;
        const bNearPad = padB ? Math.hypot(b.x - padB.x, b.z - padB.z) < 36 && b.y < padB.y + 12 : false;
        if (aNearPad || bNearPad) continue;

        const dx = b.x - a.x;
        const dz = b.z - a.z;
        const dy = b.y - a.y;
        const distXZ = Math.hypot(dx, dz);
        const rSum = (a.kind === 'airplane' ? 4.2 : 2.6) + (b.kind === 'airplane' ? 4.2 : 2.6);

        // Proactive vertical separation when approaching closely
        if (distXZ < rSum + 14 && Math.abs(dy) < 7.5 && distXZ > rSum * 0.65) {
          const sep = Math.min(4.5 * dt, (7.5 - Math.abs(dy)) * 0.5);
          if (a.y >= b.y) {
            a.y += sep;
          } else {
            b.y += sep;
          }
          continue;
        }

        // Physical mid-air intersection -> air crash
        if (this.crashCooldown <= 0 && distXZ < rSum * 0.65 && Math.abs(dy) < 1.8) {
          crashedIds.add(a.id);
          crashedIds.add(b.id);
          this.crashCooldown = 14;
          const mx = (a.x + b.x) * 0.5;
          const mz = (a.z + b.z) * 0.5;
          this.pendingCrashes.push({
            x: mx,
            y: terrain.getHeightAt(mx, mz),
            z: mz,
            kind: a.kind === 'airplane' || b.kind === 'airplane' ? 'airplane' : 'helicopter',
            cause: 'aircraft',
          });
          break;
        }
      }
    }

    // 2) Aircraft-to-building and terrain collision check
    for (const ac of activeList) {
      if (crashedIds.has(ac.id) || this.crashCooldown > 0) continue;
      const home = padLookup.get(ac.homeServiceId);
      const pad = home ? this.getHomePadPosition(home) : null;
      const nearHomePad = pad ? Math.hypot(ac.x - pad.x, ac.z - pad.z) < 30 : false;
      const acRadius = ac.kind === 'airplane' ? 3.5 : 2.0;
      const isTakeoffOrLanding = ac.phase === 'takeoff' || ac.phase === 'landing';

      // While rolling on the runway or lifting off/touching down right at home pad, skip false-positive airport hits
      if (isTakeoffOrLanding && nearHomePad && pad && ac.y < pad.y + 4.5) continue;

      let hitObs: AirObstacle | null = null;
      for (const obs of obstacles) {
        if (obs.id === ac.homeServiceId) continue;
        if (isTakeoffOrLanding && isAirportInfra(obs.id)) continue;
        if (ac.y > obs.topY - 0.5 || ac.y < obs.baseY - 0.5) continue;
        const d = Math.hypot(ac.x - obs.x, ac.z - obs.z);
        if (d < acRadius + obs.radius * 0.78) {
          hitObs = obs;
          break;
        }
      }

      if (hitObs) {
        crashedIds.add(ac.id);
        this.crashCooldown = 14;
        this.pendingCrashes.push({
          x: hitObs.x,
          y: terrain.getHeightAt(hitObs.x, hitObs.z),
          z: hitObs.z,
          kind: ac.kind,
          cause: 'building',
          targetBuildingId: hitObs.id,
        });
        continue;
      }

      if (ac.phase === 'cruise' && ac.y < terrain.getHeightAt(ac.x, ac.z) + 0.25) {
        crashedIds.add(ac.id);
        this.crashCooldown = 14;
        this.pendingCrashes.push({
          x: ac.x,
          y: terrain.getHeightAt(ac.x, ac.z),
          z: ac.z,
          kind: ac.kind,
          cause: 'terrain',
        });
      }
    }

    for (const id of crashedIds) {
      this.aircraft.delete(id);
    }
  }

  private buildHeliWaypoints(
    home: ServiceBuilding,
    allPads: ServiceBuilding[],
    services: ServiceSystem,
    zones: ZoneSystem | undefined,
    terrain: TerrainData,
  ): Vec2[] {
    const pts: Vec2[] = [];
    for (const p of allPads) {
      if (p.id !== home.id && Math.hypot(p.x - home.x, p.z - home.z) > 15) {
        pts.push({ x: p.x, z: p.z });
      }
    }
    for (const s of services.buildings.values()) {
      if (
        s.type === 'stadium' ||
        s.type === 'city_hall' ||
        s.type === 'university' ||
        s.type === 'police' ||
        s.type === 'skyscraper' ||
        s.type === 'skyscraper_twin'
      ) {
        if (s.type === 'skyscraper' || s.type === 'skyscraper_twin') {
          const ang = this.rand() * Math.PI * 2;
          pts.push({ x: s.x + Math.cos(ang) * 20, z: s.z + Math.sin(ang) * 20 });
        } else {
          pts.push({ x: s.x, z: s.z });
        }
      }
    }
    if (pts.length < 3 && zones && zones.buildings.size > 0) {
      const bArr = Array.from(zones.buildings.values());
      for (let i = 0; i < Math.min(3, bArr.length); i++) {
        const b = bArr[Math.floor(this.rand() * bArr.length)];
        pts.push({ x: b.x, z: b.z });
      }
    }

    const r = Math.min(95, terrain.halfSize * 0.55);
    while (pts.length < 4) {
      const ang = this.rand() * Math.PI * 2;
      pts.push({
        x: clamp(home.x + Math.cos(ang) * r, -terrain.halfSize + 24, terrain.halfSize - 24),
        z: clamp(home.z + Math.sin(ang) * r, -terrain.halfSize + 24, terrain.halfSize - 24),
      });
    }

    // Pick 3 shuffled waypoints so each flight takes an interesting loop
    const chosen: Vec2[] = [];
    for (let i = 0; i < 3; i++) {
      chosen.push(pts[Math.floor(this.rand() * pts.length)]);
    }
    return chosen;
  }

  private getRunwayMetrics(home: ServiceBuilding): {
    centerX: number;
    centerZ: number;
    fwdX: number;
    fwdZ: number;
    rightX: number;
    rightZ: number;
    halfLen: number;
    groundPadY: number;
  } {
    const isModular = home.type === 'airport_runway';
    const lateralX = isModular ? 0 : -3.8;
    const halfLen = isModular ? 24 : 13;
    const fwdX = Math.sin(home.angle);
    const fwdZ = Math.cos(home.angle);
    const rightX = Math.cos(home.angle);
    const rightZ = -Math.sin(home.angle);
    return {
      centerX: home.x + rightX * lateralX,
      centerZ: home.z + rightZ * lateralX,
      fwdX,
      fwdZ,
      rightX,
      rightZ,
      halfLen,
      groundPadY: home.y + 0.52,
    };
  }

  private buildAirplaneWaypoints(home: ServiceBuilding, terrain: TerrainData): Vec2[] {
    const rw = this.getRunwayMetrics(home);
    const orbitR = Math.max(85, terrain.halfSize * 0.68);
    const baseAng = home.angle;
    const pts: Vec2[] = [];
    // 4 scenic cruise waypoints around the city
    for (let i = 0; i < 4; i++) {
      const a = baseAng + ((i + 0.5) * Math.PI * 2) / 4;
      pts.push({
        x: clamp(Math.sin(a) * orbitR, -terrain.halfSize + 20, terrain.halfSize - 20),
        z: clamp(Math.cos(a) * orbitR, -terrain.halfSize + 20, terrain.halfSize - 20),
      });
    }
    // 5th waypoint leads smoothly onto the extended runway centerline behind the threshold
    const approachDist = rw.halfLen + 92;
    pts.push({
      x: clamp(rw.centerX - rw.fwdX * approachDist, -terrain.halfSize + 18, terrain.halfSize - 18),
      z: clamp(rw.centerZ - rw.fwdZ * approachDist, -terrain.halfSize + 18, terrain.halfSize - 18),
    });
    return pts;
  }

  public getHomePadPosition(home: ServiceBuilding): { x: number; y: number; z: number } {
    if (home.type === 'hospital') {
      return { x: home.x - 1.5, y: home.y + 6.9, z: home.z };
    }
    if (home.type === 'skyscraper') {
      return { x: home.x, y: home.y + 22.8, z: home.z };
    }
    if (home.type === 'airport' || home.type === 'airport_runway') {
      const rw = this.getRunwayMetrics(home);
      return {
        x: rw.centerX,
        y: rw.groundPadY,
        z: rw.centerZ,
      };
    }
    return { x: home.x, y: home.y + 0.45, z: home.z };
  }

  private spawnHelicopter(
    home: ServiceBuilding,
    allPads: ServiceBuilding[],
    services: ServiceSystem,
    zones: ZoneSystem | undefined,
    terrain: TerrainData,
  ): void {
    const pad = this.getHomePadPosition(home);
    const mission: AircraftMission =
      home.type === 'hospital'
        ? 'medical'
        : this.rand() < 0.4
          ? 'patrol'
          : this.rand() < 0.72
            ? 'news'
            : 'charter';
    const waypoints = this.buildHeliWaypoints(home, allPads, services, zones, terrain);
    const target = waypoints[0];
    const cruiseAltitude = 34 + this.rand() * 10;
    const id = `air_${this.nextSeq++}`;
    const passengers = mission === 'medical' ? 3 : 2 + Math.floor(this.rand() * 5);

    this.aircraft.set(id, {
      id,
      kind: 'helicopter',
      mission,
      colorIndex: mission === 'medical' ? 2 : mission === 'patrol' ? 1 : Math.floor(this.rand() * 4),
      homeServiceId: home.id,
      x: pad.x,
      y: pad.y,
      z: pad.z,
      angle: home.angle,
      pitch: 0,
      bank: 0,
      prevX: pad.x,
      prevY: pad.y,
      prevZ: pad.z,
      prevAngle: home.angle,
      prevPitch: 0,
      prevBank: 0,
      speed: 0,
      cruiseSpeed: 16 + this.rand() * 4,
      cruiseAltitude,
      targetX: target.x,
      targetZ: target.z,
      waypoints,
      waypointIndex: 0,
      phase: 'takeoff',
      phaseTimer: 0,
      passengers,
      capacity: 6,
      groundY: pad.y,
    });
  }

  private spawnAirplane(
    home: ServiceBuilding,
    terrain: TerrainData,
    population: number,
  ): void {
    const rw = this.getRunwayMetrics(home);
    const startOffset = -rw.halfLen * 0.78;
    const x = rw.centerX + rw.fwdX * startOffset;
    const z = rw.centerZ + rw.fwdZ * startOffset;
    const y = rw.groundPadY;
    const waypoints = this.buildAirplaneWaypoints(home, terrain);
    const id = `air_${this.nextSeq++}`;
    const capacity = 120;
    const passengers = Math.min(
      capacity,
      Math.max(18, Math.round(population * 0.35 + 24 + this.rand() * 35)),
    );

    this.aircraft.set(id, {
      id,
      kind: 'airplane',
      mission: 'commercial_flight',
      colorIndex: Math.floor(this.rand() * 4),
      homeServiceId: home.id,
      x,
      y,
      z,
      angle: home.angle,
      pitch: 0,
      bank: 0,
      prevX: x,
      prevY: y,
      prevZ: z,
      prevAngle: home.angle,
      prevPitch: 0,
      prevBank: 0,
      speed: 2,
      cruiseSpeed: 32 + this.rand() * 6,
      cruiseAltitude: 60 + this.rand() * 14,
      targetX: waypoints[0].x,
      targetZ: waypoints[0].z,
      waypoints,
      waypointIndex: 0,
      phase: 'takeoff',
      phaseTimer: 0,
      passengers,
      capacity,
      groundY: y,
    });
  }

  private stepHelicopter(
    ac: Aircraft,
    home: ServiceBuilding,
    dt: number,
    terrain: TerrainData,
    padLookup: Map<string, ServiceBuilding>,
    services: ServiceSystem,
    zones: ZoneSystem | undefined,
    obstacles: AirObstacle[],
  ): void {
    const pad = this.getHomePadPosition(home);
    ac.groundY = Math.max(pad.y, terrain.getHeightAt(ac.x, ac.z));

    if (ac.phase === 'parked') {
      ac.y = pad.y;
      ac.speed = 0;
      ac.pitch *= 0.85;
      ac.bank *= 0.85;
      ac.phaseTimer -= dt;
      if (ac.phaseTimer <= 0) {
        const pads = Array.from(padLookup.values());
        ac.waypoints = this.buildHeliWaypoints(home, pads, services, zones, terrain);
        ac.waypointIndex = 0;
        ac.targetX = ac.waypoints[0].x;
        ac.targetZ = ac.waypoints[0].z;
        ac.passengers = ac.mission === 'medical' ? 3 : 2 + Math.floor(this.rand() * 5);
        ac.phase = 'takeoff';
      }
      return;
    }

    const fwdX = Math.sin(ac.angle);
    const fwdZ = Math.cos(ac.angle);

    if (ac.phase === 'takeoff') {
      // Rise vertically first to clear nearby buildings before accelerating horizontally
      const targetY = Math.max(
        pad.y + ac.cruiseAltitude,
        this.getSafeClearanceY(ac.x, ac.z, fwdX, fwdZ, 18, 2.4, obstacles, home.id, terrain, 14),
      );
      ac.y = Math.min(targetY, ac.y + 5.2 * dt);
      const clearedPad = ac.y >= pad.y + 9.0;
      ac.speed = clearedPad
        ? Math.min(ac.cruiseSpeed * 0.45, ac.speed + 4.0 * dt)
        : Math.max(0, ac.speed - 4.0 * dt);
      if (clearedPad) {
        ac.x += fwdX * ac.speed * dt * 0.45;
        ac.z += fwdZ * ac.speed * dt * 0.45;
      }
      ac.pitch = clearedPad ? -0.06 : 0;
      ac.bank = 0;
      if (ac.y >= targetY - 1.2) {
        ac.phase = 'cruise';
      }
      return;
    }

    if (ac.phase === 'landing') {
      const dx = pad.x - ac.x;
      const dz = pad.z - ac.z;
      const dist = Math.hypot(dx, dz);
      if (dist > 1.2) {
        const desiredAngle = Math.atan2(dx, dz);
        const diff = wrapAngleDiff(desiredAngle, ac.angle);
        ac.angle += clamp(diff, -1.8 * dt, 1.8 * dt);
        const targetSpd = clamp(dist * 0.65, 1.2, ac.cruiseSpeed * 0.52);
        ac.speed += clamp(targetSpd - ac.speed, -5.0 * dt, 4.0 * dt);
        ac.x += Math.sin(ac.angle) * ac.speed * dt;
        ac.z += Math.cos(ac.angle) * ac.speed * dt;
      } else {
        ac.x += (pad.x - ac.x) * Math.min(1, dt * 3.0);
        ac.z += (pad.z - ac.z) * Math.min(1, dt * 3.0);
        ac.speed = Math.max(0, ac.speed - 6.0 * dt);
      }

      // Stay above obstacles while still approaching horizontally; descend slowly & smoothly once over the pad
      const approachFloor =
        dist > 10
          ? Math.max(
              pad.y + 10,
              this.getSafeClearanceY(ac.x, ac.z, Math.sin(ac.angle), Math.cos(ac.angle), 12, 2.4, obstacles, home.id, terrain, 10),
            )
          : pad.y + Math.max(0, (dist - 1.5) * 0.9);
      const heightAboveTarget = ac.y - approachFloor;
      if (heightAboveTarget > 0) {
        // Gentle flare descent: max 2.8 m/s high up, easing down to 0.7 m/s right before touchdown
        const descentRate = clamp(heightAboveTarget * 0.36, 0.7, 2.8);
        ac.y = Math.max(approachFloor, ac.y - descentRate * dt);
      } else {
        ac.y = Math.min(approachFloor, ac.y + 3.5 * dt);
      }

      ac.pitch = dist > 2.5 ? 0.04 : 0;
      ac.bank *= 0.85;

      if (dist <= 1.8 && ac.y <= pad.y + 0.14) {
        ac.x = pad.x;
        ac.y = pad.y;
        ac.z = pad.z;
        ac.speed = 0;
        ac.pitch = 0;
        ac.bank = 0;
        this.totalPassengersCarried += ac.passengers;
        ac.phase = 'parked';
        ac.phaseTimer = 2.8;
      }
      return;
    }

    // Cruise: stay safely above terrain AND all buildings along the flight path
    const safeClearY = this.getSafeClearanceY(ac.x, ac.z, fwdX, fwdZ, 42, 3.2, obstacles, null, terrain, 26);
    const targetY = Math.max(safeClearY, pad.y + ac.cruiseAltitude);
    ac.y += clamp(targetY - ac.y, -3.5 * dt, 7.5 * dt);

    const dx = ac.targetX - ac.x;
    const dz = ac.targetZ - ac.z;
    const dist = Math.hypot(dx, dz);

    if (dist < 10) {
      ac.waypointIndex += 1;
      if (ac.waypointIndex >= ac.waypoints.length) {
        ac.targetX = pad.x;
        ac.targetZ = pad.z;
        ac.phase = 'landing';
        return;
      }
      const nextWp = ac.waypoints[ac.waypointIndex];
      ac.targetX = nextWp.x;
      ac.targetZ = nextWp.z;
    }

    const desiredAngle = Math.atan2(ac.targetX - ac.x, ac.targetZ - ac.z);
    const diff = wrapAngleDiff(desiredAngle, ac.angle);
    const turn = clamp(diff, -1.85 * dt, 1.85 * dt);
    ac.angle += turn;
    ac.speed = Math.min(ac.cruiseSpeed, ac.speed + 8.0 * dt);
    ac.x += Math.sin(ac.angle) * ac.speed * dt;
    ac.z += Math.cos(ac.angle) * ac.speed * dt;
    ac.pitch = -0.14;
    ac.bank = clamp(-turn * 6.5, -0.35, 0.35);
  }

  private stepAirplane(
    ac: Aircraft,
    home: ServiceBuilding,
    dt: number,
    terrain: TerrainData,
    population: number,
    obstacles: AirObstacle[],
  ): void {
    const rw = this.getRunwayMetrics(home);
    const groundPadY = rw.groundPadY;
    const touchOffset = -rw.halfLen * 0.82;
    const touchX = rw.centerX + rw.fwdX * touchOffset;
    const touchZ = rw.centerZ + rw.fwdZ * touchOffset;
    ac.groundY = Math.max(groundPadY, terrain.getHeightAt(ac.x, ac.z));

    if (ac.phase === 'parked') {
      ac.y = groundPadY;
      ac.speed = 0;
      ac.pitch *= 0.8;
      ac.bank *= 0.8;
      ac.phaseTimer -= dt;
      if (ac.phaseTimer <= 0) {
        ac.waypoints = this.buildAirplaneWaypoints(home, terrain);
        ac.waypointIndex = 0;
        ac.targetX = ac.waypoints[0].x;
        ac.targetZ = ac.waypoints[0].z;
        ac.passengers = Math.min(
          ac.capacity,
          Math.max(18, Math.round(population * 0.35 + 24 + this.rand() * 35)),
        );
        ac.angle = home.angle;
        ac.phase = 'takeoff';
        ac.phaseTimer = 0;
      }
      return;
    }

    if (ac.phase === 'takeoff') {
      ac.phaseTimer += dt;
      const alongCenter = (ac.x - rw.centerX) * rw.fwdX + (ac.z - rw.centerZ) * rw.fwdZ;
      ac.speed = Math.min(ac.cruiseSpeed, ac.speed + 10.5 * dt);
      ac.angle += clamp(wrapAngleDiff(home.angle, ac.angle), -1.5 * dt, 1.5 * dt);
      ac.x += Math.sin(ac.angle) * ac.speed * dt;
      ac.z += Math.cos(ac.angle) * ac.speed * dt;

      // Roll on the runway until reaching rotation speed & near the far end, then rotate & climb smoothly
      const readyToLift = ac.speed >= 15 && (alongCenter >= rw.halfLen * 0.55 || ac.phaseTimer > 2.0);
      if (readyToLift) {
        const safeClimbY = this.getSafeClearanceY(
          ac.x,
          ac.z,
          Math.sin(ac.angle),
          Math.cos(ac.angle),
          28,
          4.0,
          obstacles,
          home.id,
          terrain,
          12,
        );
        const targetY = Math.max(groundPadY + ac.cruiseAltitude, safeClimbY);
        ac.y = Math.min(targetY, ac.y + 7.5 * dt);
        ac.pitch = clamp(ac.pitch + (-0.18 - ac.pitch) * Math.min(1, dt * 4), -0.22, 0.05);
        if (ac.y >= targetY - 3) {
          ac.phase = 'cruise';
          ac.phaseTimer = 0;
        }
      } else {
        ac.y = groundPadY;
        ac.pitch = ac.speed > 12 ? -0.05 : 0;
      }
      ac.bank *= 0.85;
      return;
    }

    if (ac.phase === 'landing') {
      // Sub-phases tracked cleanly via ac.phaseTimer:
      // 0 = intercept extended runway centerline (Final Approach Fix)
      // 1 = aligned gentle glide slope descent + pre-touchdown flare
      // 2 = smooth runway rollout & braking to a stop beside the taxiway/terminal
      const fafDist = rw.halfLen + 86;
      const fafX = rw.centerX - rw.fwdX * fafDist;
      const fafZ = rw.centerZ - rw.fwdZ * fafDist;

      // Signed distance along runway from aircraft to touchdown point (positive before touchdown)
      const alongToTouch = (touchX - ac.x) * rw.fwdX + (touchZ - ac.z) * rw.fwdZ;
      // Lateral deviation from runway centerline
      const crossErr = (ac.x - rw.centerX) * rw.rightX + (ac.z - rw.centerZ) * rw.rightZ;

      if (ac.phaseTimer < 0.5) {
        // Sub-phase 0: Line up with the Final Approach Fix behind the runway
        const dx = fafX - ac.x;
        const dz = fafZ - ac.z;
        const distFaf = Math.hypot(dx, dz);
        const desiredAngle = Math.atan2(dx, dz);
        const diff = wrapAngleDiff(desiredAngle, ac.angle);
        const turn = clamp(diff, -1.05 * dt, 1.05 * dt);
        ac.angle += turn;

        const targetSpeed = clamp(16 + distFaf * 0.12, 15, ac.cruiseSpeed * 0.72);
        ac.speed += clamp(targetSpeed - ac.speed, -6 * dt, 5 * dt);
        ac.x += Math.sin(ac.angle) * ac.speed * dt;
        ac.z += Math.cos(ac.angle) * ac.speed * dt;

        const safeFaf = this.getSafeClearanceY(
          ac.x,
          ac.z,
          Math.sin(ac.angle),
          Math.cos(ac.angle),
          24,
          4.0,
          obstacles,
          home.id,
          terrain,
          10,
        );
        const fafAlt = Math.max(groundPadY + 12.5, safeFaf);
        ac.y += clamp(fafAlt - ac.y, -3.2 * dt, 3.0 * dt);
        ac.pitch = clamp((ac.y - fafAlt) * 0.01, -0.04, 0.05);
        ac.bank = clamp(-turn * 5.0, -0.3, 0.3);

        const headingErr = Math.abs(wrapAngleDiff(home.angle, ac.angle));
        if (
          distFaf < 22 ||
          (alongToTouch > 32 && alongToTouch < fafDist + 18 && Math.abs(crossErr) < 14 && headingErr < 0.55)
        ) {
          ac.phaseTimer = 1;
        }
        return;
      }

      if (ac.phaseTimer < 1.5) {
        // Sub-phase 1: Aligned final approach on runway centerline + gentle glide slope + flare
        const lookAhead = clamp(alongToTouch * 0.55, 10, 34);
        const aimZ = Math.max(-rw.halfLen * 0.82, (ac.x - rw.centerX) * rw.fwdX + (ac.z - rw.centerZ) * rw.fwdZ + lookAhead);
        const aimX = rw.centerX + rw.fwdX * aimZ;
        const aimW = rw.centerZ + rw.fwdZ * aimZ;
        const desiredAngle = alongToTouch > 6 ? Math.atan2(aimX - ac.x, aimW - ac.z) : home.angle;
        const diff = wrapAngleDiff(desiredAngle, ac.angle);
        const turn = clamp(diff, -1.25 * dt, 1.25 * dt);
        ac.angle += turn;

        const touchSpeed = home.type === 'airport_runway' ? 12.0 : 10.5;
        const targetSpeed = clamp(touchSpeed + Math.max(0, alongToTouch) * 0.1, touchSpeed, 20);
        ac.speed += clamp(targetSpeed - ac.speed, -5.0 * dt, 3.5 * dt);
        ac.x += Math.sin(ac.angle) * ac.speed * dt;
        ac.z += Math.cos(ac.angle) * ac.speed * dt;

        // Gentle glide slope that flares smoothly into groundPadY at touchdown
        const desiredAlt = groundPadY + Math.max(0, alongToTouch) * 0.14;
        const maxDescent =
          ac.y < groundPadY + 3.5 ? 1.6 : ac.y > desiredAlt + 1.5 ? 4.4 : 2.8;
        ac.y += clamp(desiredAlt - ac.y, -maxDescent * dt, 2.2 * dt);
        if (ac.y < groundPadY) ac.y = groundPadY;

        // Smooth flare (slight nose-up) right before touchdown
        const targetPitch = alongToTouch < 20 && ac.y < groundPadY + 4.0 ? -0.055 : 0.035;
        ac.pitch += (targetPitch - ac.pitch) * Math.min(1, dt * 4.0);
        ac.bank = clamp(-turn * 3.0, -0.16, 0.16);

        if (alongToTouch <= 2.5 && ac.y <= groundPadY + 0.45) {
          ac.y = groundPadY;
          ac.phaseTimer = 2; // Transition seamlessly to runway rollout
        } else if (alongToTouch < -rw.halfLen * 0.35) {
          if (ac.y <= groundPadY + 1.2) {
            ac.y = groundPadY;
            ac.phaseTimer = 2;
          } else {
            // Smooth go-around instead of dropping abruptly onto the runway!
            ac.waypoints = this.buildAirplaneWaypoints(home, terrain);
            ac.waypointIndex = 0;
            ac.targetX = ac.waypoints[0].x;
            ac.targetZ = ac.waypoints[0].z;
            ac.phase = 'cruise';
            ac.phaseTimer = 0;
          }
        }
        return;
      }

      // Sub-phase 2: Runway rollout & smooth braking down the runway centerline
      const decel = home.type === 'airport_runway' ? 4.4 : 5.0;
      ac.speed = Math.max(0, ac.speed - decel * dt);
      ac.angle += clamp(wrapAngleDiff(home.angle, ac.angle), -2.5 * dt, 2.5 * dt);
      // Gently pull any residual lateral offset back onto the runway centerline
      const lateralPull = clamp(-crossErr * 2.5 * dt, -1.2 * dt, 1.2 * dt);
      ac.x += Math.sin(ac.angle) * ac.speed * dt + rw.rightX * lateralPull;
      ac.z += Math.cos(ac.angle) * ac.speed * dt + rw.rightZ * lateralPull;
      ac.y = groundPadY;
      ac.pitch *= 0.82;
      ac.bank *= 0.75;

      const alongCenter = (ac.x - rw.centerX) * rw.fwdX + (ac.z - rw.centerZ) * rw.fwdZ;
      if (ac.speed <= 0.5 || alongCenter >= rw.halfLen * 0.55) {
        ac.speed = 0;
        ac.pitch = 0;
        ac.bank = 0;
        ac.angle = home.angle;
        this.totalPassengersCarried += ac.passengers;
        ac.phase = 'parked';
        ac.phaseTimer = 3.2;
      }
      return;
    }

    // Cruise: stay safely above terrain AND all buildings/bridges along the flight path
    const safeCruiseY = this.getSafeClearanceY(
      ac.x,
      ac.z,
      Math.sin(ac.angle),
      Math.cos(ac.angle),
      85,
      7.5,
      obstacles,
      null,
      terrain,
      42,
    );
    const targetY = Math.max(safeCruiseY, groundPadY + ac.cruiseAltitude);
    ac.y += clamp(targetY - ac.y, -3.5 * dt, 9.5 * dt);

    const dx = ac.targetX - ac.x;
    const dz = ac.targetZ - ac.z;
    const dist = Math.hypot(dx, dz);

    if (dist < 18) {
      ac.waypointIndex += 1;
      if (ac.waypointIndex >= ac.waypoints.length) {
        ac.targetX = touchX;
        ac.targetZ = touchZ;
        ac.phase = 'landing';
        ac.phaseTimer = 0;
        return;
      }
      const nextWp = ac.waypoints[ac.waypointIndex];
      ac.targetX = nextWp.x;
      ac.targetZ = nextWp.z;
    }

    const desiredAngle = Math.atan2(ac.targetX - ac.x, ac.targetZ - ac.z);
    const diff = wrapAngleDiff(desiredAngle, ac.angle);
    const turn = clamp(diff, -0.95 * dt, 0.95 * dt);
    ac.angle += turn;
    ac.speed = Math.min(ac.cruiseSpeed, ac.speed + 9.0 * dt);
    ac.x += Math.sin(ac.angle) * ac.speed * dt;
    ac.z += Math.cos(ac.angle) * ac.speed * dt;
    ac.pitch = -0.02;
    ac.bank = clamp(-turn * 6.0, -0.42, 0.42);
  }

  public findAircraftNear(pos: Vec2, maxDist = 7.5): Aircraft | null {
    let best: Aircraft | null = null;
    let bestD2 = maxDist * maxDist;
    for (const ac of this.aircraft.values()) {
      const dx = ac.x - pos.x;
      const dz = ac.z - pos.z;
      const d2 = dx * dx + dz * dz;
      if (d2 <= bestD2) {
        bestD2 = d2;
        best = ac;
      }
    }
    return best;
  }

  public clear(): void {
    this.aircraft.clear();
    this.totalPassengersCarried = 0;
    this.nextSeq = 1;
  }
}
