import type { TerrainData } from '../TerrainData';
import type { Vec2 } from '../road/RoadTypes';
import type { ServiceSystem } from '../services/ServiceSystem';
import type { ServiceBuilding } from '../services/ServiceTypes';
import type { ZoneSystem } from '../zoning/ZoneSystem';

export type AircraftKind = 'helicopter' | 'airplane';
export type AircraftMission = 'patrol' | 'medical' | 'news' | 'charter' | 'commercial_flight';
export type AircraftPhase = 'takeoff' | 'cruise' | 'landing' | 'parked';

export interface Aircraft {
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

  private nextSeq = 1;
  private rng = 7331;

  private rand(): number {
    this.rng = (this.rng * 1664525 + 1013904223) >>> 0;
    return this.rng / 4294967296;
  }

  public getActivePassengers(): number {
    let total = 0;
    for (const ac of this.aircraft.values()) {
      total += ac.passengers;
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
  ): void {
    if (!services) return;

    const helipads: ServiceBuilding[] = [];
    const airports: ServiceBuilding[] = [];
    const hospitals: ServiceBuilding[] = [];
    const padLookup = new Map<string, ServiceBuilding>();

    for (const s of services.buildings.values()) {
      if (s.type === 'helipad') {
        helipads.push(s);
        padLookup.set(s.id, s);
      } else if (s.type === 'airport') {
        airports.push(s);
        padLookup.set(s.id, s);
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

      if (heliCount < 14) {
        for (const src of heliSources) {
          if (heliCount >= 14) break;
          const capForHome = src.type === 'helipad' ? 2 : 1;
          if ((perHomeHeli.get(src.id) ?? 0) < capForHome) {
            this.spawnHelicopter(src, heliSources, services, zones, terrain);
            heliCount += 1;
            perHomeHeli.set(src.id, (perHomeHeli.get(src.id) ?? 0) + 1);
          }
        }
      }

      if (planeCount < 8) {
        for (const ap of airports) {
          if (planeCount >= 8) break;
          if ((perHomePlane.get(ap.id) ?? 0) < 3) {
            this.spawnAirplane(ap, terrain, population);
            planeCount += 1;
            perHomePlane.set(ap.id, (perHomePlane.get(ap.id) ?? 0) + 1);
          }
        }
      }
    }

    for (const ac of this.aircraft.values()) {
      ac.prevX = ac.x;
      ac.prevY = ac.y;
      ac.prevZ = ac.z;
      ac.prevAngle = ac.angle;
      ac.prevPitch = ac.pitch;
      ac.prevBank = ac.bank;

      const home = padLookup.get(ac.homeServiceId);
      if (!home) continue;

      if (ac.kind === 'helicopter') {
        this.stepHelicopter(ac, home, dt, terrain, padLookup, services, zones);
      } else {
        this.stepAirplane(ac, home, dt, terrain, population);
      }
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
        pts.push({ x: s.x, z: s.z });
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

  private buildAirplaneWaypoints(home: ServiceBuilding, terrain: TerrainData): Vec2[] {
    const orbitR = Math.max(85, terrain.halfSize * 0.68);
    const baseAng = home.angle;
    const pts: Vec2[] = [];
    for (let i = 0; i < 5; i++) {
      const a = baseAng + (i * Math.PI * 2) / 5;
      pts.push({
        x: clamp(Math.sin(a) * orbitR, -terrain.halfSize + 20, terrain.halfSize - 20),
        z: clamp(Math.cos(a) * orbitR, -terrain.halfSize + 20, terrain.halfSize - 20),
      });
    }
    return pts;
  }

  private getHomePadPosition(home: ServiceBuilding): { x: number; y: number; z: number } {
    if (home.type === 'hospital') {
      return { x: home.x - 1.5, y: home.y + 6.9, z: home.z };
    }
    if (home.type === 'skyscraper') {
      return { x: home.x, y: home.y + 22.8, z: home.z };
    }
    if (home.type === 'airport') {
      return {
        x: home.x + Math.sin(home.angle) * 5.2,
        y: home.y + 0.55,
        z: home.z + Math.cos(home.angle) * 5.2,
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
    const cruiseAltitude = 24 + this.rand() * 10;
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
    const startOffset = -6.5;
    const x = home.x + Math.sin(home.angle) * startOffset;
    const z = home.z + Math.cos(home.angle) * startOffset;
    const y = home.y + 0.55;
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
      speed: 4,
      cruiseSpeed: 32 + this.rand() * 6,
      cruiseAltitude: 44 + this.rand() * 12,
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
  ): void {
    const pad = this.getHomePadPosition(home);
    ac.groundY = Math.max(pad.y, terrain.getHeightAt(ac.x, ac.z));

    if (ac.phase === 'parked') {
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

    if (ac.phase === 'takeoff') {
      const targetY = pad.y + ac.cruiseAltitude;
      ac.y = Math.min(targetY, ac.y + 9.5 * dt);
      ac.speed = Math.min(ac.cruiseSpeed * 0.45, ac.speed + 5.0 * dt);
      ac.x += Math.sin(ac.angle) * ac.speed * dt * 0.4;
      ac.z += Math.cos(ac.angle) * ac.speed * dt * 0.4;
      ac.pitch = -0.06;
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
      if (dist > 1.5) {
        const desiredAngle = Math.atan2(dx, dz);
        const diff = wrapAngleDiff(desiredAngle, ac.angle);
        ac.angle += clamp(diff, -2.0 * dt, 2.0 * dt);
        ac.speed = Math.min(dist * 1.4, ac.cruiseSpeed * 0.6);
        ac.x += Math.sin(ac.angle) * ac.speed * dt;
        ac.z += Math.cos(ac.angle) * ac.speed * dt;
      } else {
        ac.x = pad.x;
        ac.z = pad.z;
        ac.speed = 0;
      }

      ac.y = Math.max(pad.y, ac.y - 7.5 * dt);
      ac.pitch = 0.05;
      ac.bank *= 0.85;

      if (dist <= 2.2 && ac.y <= pad.y + 0.15) {
        ac.x = pad.x;
        ac.y = pad.y;
        ac.z = pad.z;
        ac.pitch = 0;
        ac.bank = 0;
        this.totalPassengersCarried += ac.passengers;
        ac.phase = 'parked';
        ac.phaseTimer = 2.6;
      }
      return;
    }

    // Cruise
    const targetY = Math.max(terrain.getHeightAt(ac.x, ac.z) + 18, pad.y + ac.cruiseAltitude);
    ac.y += clamp(targetY - ac.y, -5 * dt, 5 * dt);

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
  ): void {
    const touchX = home.x - Math.sin(home.angle) * 6.5;
    const touchZ = home.z - Math.cos(home.angle) * 6.5;
    const groundPadY = home.y + 0.55;
    ac.groundY = Math.max(groundPadY, terrain.getHeightAt(ac.x, ac.z));

    if (ac.phase === 'parked') {
      ac.speed = 0;
      ac.pitch = 0;
      ac.bank = 0;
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
      ac.speed = Math.min(ac.cruiseSpeed, ac.speed + 12.0 * dt);
      ac.x += Math.sin(ac.angle) * ac.speed * dt;
      ac.z += Math.cos(ac.angle) * ac.speed * dt;

      if (ac.phaseTimer > 1.2) {
        const targetY = groundPadY + ac.cruiseAltitude;
        ac.y = Math.min(targetY, ac.y + 8.2 * dt);
        ac.pitch = -0.2;
        if (ac.y >= targetY - 3) {
          ac.phase = 'cruise';
        }
      } else {
        ac.y = groundPadY;
        ac.pitch = 0;
      }
      ac.bank = 0;
      return;
    }

    if (ac.phase === 'landing') {
      const dx = touchX - ac.x;
      const dz = touchZ - ac.z;
      const dist = Math.hypot(dx, dz);
      const desiredAngle = dist > 3 ? Math.atan2(dx, dz) : home.angle;
      const diff = wrapAngleDiff(desiredAngle, ac.angle);
      const turn = clamp(diff, -1.2 * dt, 1.2 * dt);
      ac.angle += turn;

      const approachSpeed = clamp(dist * 0.65, 11, ac.cruiseSpeed * 0.72);
      ac.speed = approachSpeed;
      ac.x += Math.sin(ac.angle) * ac.speed * dt;
      ac.z += Math.cos(ac.angle) * ac.speed * dt;

      const desiredAlt = groundPadY + Math.min(ac.cruiseAltitude, dist * 0.42);
      ac.y += clamp(desiredAlt - ac.y, -9.0 * dt, 4.0 * dt);
      ac.pitch = ac.y > groundPadY + 2 ? 0.1 : 0.02;
      ac.bank = clamp(-turn * 4.5, -0.25, 0.25);

      if (dist <= 6.0) {
        ac.x = touchX;
        ac.y = groundPadY;
        ac.z = touchZ;
        ac.angle = home.angle;
        ac.pitch = 0;
        ac.bank = 0;
        this.totalPassengersCarried += ac.passengers;
        ac.phase = 'parked';
        ac.phaseTimer = 2.8;
      }
      return;
    }

    // Cruise
    const targetY = Math.max(terrain.getHeightAt(ac.x, ac.z) + 28, groundPadY + ac.cruiseAltitude);
    ac.y += clamp(targetY - ac.y, -6 * dt, 6 * dt);

    const dx = ac.targetX - ac.x;
    const dz = ac.targetZ - ac.z;
    const dist = Math.hypot(dx, dz);

    if (dist < 16) {
      ac.waypointIndex += 1;
      if (ac.waypointIndex >= ac.waypoints.length) {
        ac.targetX = touchX;
        ac.targetZ = touchZ;
        ac.phase = 'landing';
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
