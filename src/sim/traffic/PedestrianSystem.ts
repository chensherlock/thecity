import type { TerrainData } from '../TerrainData';
import { closestPointOnQuadBezier, evalQuadBezier, evalQuadBezierTangent } from '../road/BezierMath';
import { getRoadDeckSampleY, isGroundRoadType } from '../road/RoadElevation';
import type { RoadGraph } from '../road/RoadGraph';
import { ROAD_SPECS, type RoadSegment } from '../road/RoadTypes';
import type { ServiceSystem } from '../services/ServiceSystem';
import type { ZoneSystem } from '../zoning/ZoneSystem';
import type { CommuteFlow } from './CommuteTypes';

// The renderer has 900 slots; leave the existing 850 for local and event crowds.
const MAX_COMMUTERS = 50;

export interface Pedestrian {
  id: string;
  segmentId: string;
  side: 1 | -1;
  direction: 1 | -1;
  t: number;
  speed: number;
  walkPhase: number;
  shirtColorIndex: number;
  skinColorIndex: number;
  x: number;
  y: number;
  z: number;
  angle: number;
  prevX: number;
  prevY: number;
  prevZ: number;
  prevAngle: number;
  domeId?: string;
  domeRole?: 'attending' | 'leaving';
  commute?: {
    originId: string;
    destinationId: string;
    segmentId: string;
    side: 1 | -1;
    t: number;
  };
}

/**
 * Simulates citizens strolling along ground road sidewalks, parks, and transit stops.
 */
export class PedestrianSystem {
  public readonly pedestrians = new Map<string, Pedestrian>();
  private nextSeq = 1;
  private rng = 7331;
  private commutePeriod: CommuteFlow['period'] = 'offpeak';
  private commuteCursor = 0;
  private readonly departures = new Map<string, number>();

  public saveState() {
    return structuredClone({
      nextSeq: this.nextSeq,
      rng: this.rng,
      commutePeriod: this.commutePeriod,
      commuteCursor: this.commuteCursor,
      departures: Array.from(this.departures),
      pedestrians: Array.from(this.pedestrians.entries()),
    });
  }

  public loadState(saved: ReturnType<PedestrianSystem['saveState']>): void {
    const data = structuredClone(saved);
    this.nextSeq = data.nextSeq;
    this.rng = data.rng;
    this.commutePeriod = data.commutePeriod ?? 'offpeak';
    this.commuteCursor = data.commuteCursor ?? 0;
    this.departures.clear();
    for (const [key, count] of data.departures ?? []) this.departures.set(key, count);
    this.pedestrians.clear();
    for (const [id, value] of data.pedestrians) {
      if ('tour' in value || 'visit' in value) continue;
      this.pedestrians.set(id, value);
    }
  }

  private rand(): number {
    this.rng = (this.rng * 1664525 + 1013904223) >>> 0;
    return this.rng / 4294967296;
  }

  public syncWithRoads(roads: RoadGraph): void {
    for (const [id, p] of this.pedestrians) {
      const seg = roads.segments.get(p.segmentId);
      if (!seg || !isGroundRoadType(seg.type)) {
        this.pedestrians.delete(id);
      }
    }
  }

  private poseCacheRoadVer = -1;
  private poseCacheTerrainVer = -1;
  private poseCacheTerrainRef: TerrainData | null = null;
  private readonly sidewalkBoundsCache = new Map<string, { tStart: number; tEnd: number }>();
  private readonly poseTableCache = new Map<
    string,
    Array<{ x: number; z: number; rx: number; rz: number; tx: number; tz: number; yPos: number; yNeg: number }>
  >();

  private computePose(
    seg: RoadSegment,
    t: number,
    side: 1 | -1,
    direction: 1 | -1,
    roads: RoadGraph,
    terrain: TerrainData,
  ): { x: number; y: number; z: number; angle: number } {
    if (
      this.poseCacheRoadVer !== roads.version ||
      this.poseCacheTerrainVer !== terrain.version ||
      this.poseCacheTerrainRef !== terrain
    ) {
      this.poseCacheRoadVer = roads.version;
      this.poseCacheTerrainVer = terrain.version;
      this.poseCacheTerrainRef = terrain;
      this.sidewalkBoundsCache.clear();
      this.poseTableCache.clear();
    }

    const SAMPLES = 16;
    let table = this.poseTableCache.get(seg.id);
    if (!table) {
      const curve = roads.getSegmentCurve(seg);
      const spec = ROAD_SPECS[seg.type];
      const latAbs = spec.asphaltWidth * 0.5 + spec.sidewalkWidth * 0.5;
      table = new Array(SAMPLES + 1);
      for (let i = 0; i <= SAMPLES; i++) {
        const st = i / SAMPLES;
        const pt = evalQuadBezier(curve.p0, curve.p1, curve.p2, st);
        const tan = evalQuadBezierTangent(curve.p0, curve.p1, curve.p2, st);
        const rx = -tan.z;
        const rz = tan.x;
        const centerGroundY = terrain.getHeightAt(pt.x, pt.z);
        const deckY = getRoadDeckSampleY(seg, st, pt, rx, rz, roads, terrain, spec.totalWidth * 0.5);
        const gPos = terrain.getHeightAt(pt.x + rx * latAbs, pt.z + rz * latAbs);
        const gNeg = terrain.getHeightAt(pt.x - rx * latAbs, pt.z - rz * latAbs);
        const baseElev =
          seg.type === 'road_ramp' ||
          (seg.bridgeHeightOffset ?? 0) > 0 ||
          centerGroundY <= terrain.waterLevel + 0.45;
        const yPos = baseElev || deckY > gPos + 0.16 ? deckY + 0.05 : Math.max(deckY + 0.03, gPos + 0.24);
        const yNeg = baseElev || deckY > gNeg + 0.16 ? deckY + 0.05 : Math.max(deckY + 0.03, gNeg + 0.24);
        table[i] = { x: pt.x, z: pt.z, rx, rz, tx: tan.x, tz: tan.z, yPos, yNeg };
      }
      this.poseTableCache.set(seg.id, table);
    }

    const clampedT = Math.max(0, Math.min(1, t));
    const f = clampedT * SAMPLES;
    const i0 = Math.min(SAMPLES - 1, Math.floor(f));
    const frac = f - i0;
    const a = table[i0];
    const b = table[i0 + 1];
    const spec = ROAD_SPECS[seg.type];
    const lateral = (spec.asphaltWidth * 0.5 + spec.sidewalkWidth * 0.5) * side;
    const px = a.x + (b.x - a.x) * frac;
    const pz = a.z + (b.z - a.z) * frac;
    const rx = a.rx + (b.rx - a.rx) * frac;
    const rz = a.rz + (b.rz - a.rz) * frac;
    const tx = a.tx + (b.tx - a.tx) * frac;
    const tz = a.tz + (b.tz - a.tz) * frac;
    const y = side === 1 ? a.yPos + (b.yPos - a.yPos) * frac : a.yNeg + (b.yNeg - a.yNeg) * frac;
    return {
      x: px + rx * lateral,
      y,
      z: pz + rz * lateral,
      angle: Math.atan2(tx * direction, tz * direction),
    };
  }

  private getSidewalkBounds(seg: RoadSegment, roads: RoadGraph): { tStart: number; tEnd: number } {
    if (this.poseCacheRoadVer !== roads.version) {
      this.sidewalkBoundsCache.clear();
    }
    const cached = this.sidewalkBoundsCache.get(seg.id);
    if (cached) return cached;
    const getNodeTrim = (nodeId: string): number => {
      const conn = roads.getConnectedSegments(nodeId);
      if (conn.length < 2) return 1.2;
      let maxHalf = ROAD_SPECS[seg.type].totalWidth * 0.5;
      for (const s of conn) {
        if (s.type === 'metro_track' || s.type === 'road_tunnel' || s.type === 'road_mountain_tunnel') continue;
        maxHalf = Math.max(maxHalf, ROAD_SPECS[s.type].totalWidth * 0.5);
      }
      return conn.length >= 3 ? maxHalf * 1.18 : Math.min(2.6, maxHalf * 0.55);
    };
    const len = Math.max(4, seg.length);
    const tStart = Math.min(0.36, Math.max(0.06, getNodeTrim(seg.startNodeId) / len));
    const tEnd = Math.max(0.64, Math.min(0.94, 1 - getNodeTrim(seg.endNodeId) / len));
    const res = { tStart, tEnd };
    this.sidewalkBoundsCache.set(seg.id, res);
    return res;
  }

  private spawnCommuters(
    flow: CommuteFlow,
    active: number,
    roads: RoadGraph,
    zones: ZoneSystem,
    terrain: TerrainData,
    blocked: (id: string) => boolean,
  ): void {
    const limit = Math.ceil(MAX_COMMUTERS * Math.min(1, flow.intensity));
    let batch = Math.min(3, limit - active, 900 - this.pedestrians.size);
    const inbound = flow.period === 'morning';
    // Bounded round-robin sampling, including when most trips are by car.
    const attempts = Math.min(flow.pairs.length, 48);
    for (let i = 0; i < attempts && batch > 0; i++) {
      const pair = flow.pairs[this.commuteCursor++ % flow.pairs.length];
      if (pair.walk <= 0) continue;
      const key = pair.homeId + '>' + pair.workId;
      const sent = this.departures.get(key) ?? 0;
      if (sent >= pair.walk) continue;
      const home = zones.buildings.get(pair.homeId);
      const work = zones.buildings.get(pair.workId);
      if (!home?.residents || !work?.jobs) continue;
      const origin = inbound ? home : work;
      const destination = inbound ? work : home;
      const from = zones.lots.get(origin.lotId);
      const to = zones.lots.get(destination.lotId);
      if (!from || !to || blocked(from.segmentId) || blocked(to.segmentId)) continue;
      const a = roads.segments.get(from.segmentId);
      const b = roads.segments.get(to.segmentId);
      if (!a || !b || !isGroundRoadType(a.type) || !isGroundRoadType(b.type)) continue;
      const connects = (id: string) => b.startNodeId === id || b.endNodeId === id;
      if (a !== b && !connects(a.startNodeId) && !connects(a.endNodeId)) continue;
      const project = (seg: RoadSegment, point: { x: number; z: number }) => {
        const { p0, p1, p2 } = roads.getSegmentCurve(seg);
        return closestPointOnQuadBezier(p0, p1, p2, point).t;
      };
      const t = project(a, origin);
      const goal = project(b, destination);
      const forward = a === b ? goal >= t : connects(a.endNodeId);
      const direction = forward ? 1 : -1;
      const pose = this.computePose(a, t, from.side, direction, roads, terrain);
      const id = 'ped_' + this.nextSeq++;
      this.pedestrians.set(id, {
        id, segmentId: a.id, side: from.side, direction, t,
        speed: 1.7 + (sent % 4) * 0.14, walkPhase: sent,
        shirtColorIndex: this.nextSeq % 8, skinColorIndex: this.nextSeq % 4,
        ...pose, prevX: pose.x, prevY: pose.y, prevZ: pose.z, prevAngle: pose.angle,
        commute: {
          originId: origin.id, destinationId: destination.id,
          segmentId: b.id, side: to.side, t: goal,
        },
      });
      this.departures.set(key, sent + 1);
      batch--;
    }
  }

  public tick(
    dt: number,
    tickCount: number,
    roads: RoadGraph,
    zones: ZoneSystem,
    services: ServiceSystem,
    terrain: TerrainData,
    floodedSegments?: ReadonlyMap<string, { depth: number; reason: string }>,
    flow?: CommuteFlow,
    basculeBlockedSegments?: ReadonlySet<string>,
  ): void {
    if (this.commutePeriod !== (flow?.period ?? 'offpeak')) {
      this.commutePeriod = flow?.period ?? 'offpeak';
      this.departures.clear();
      this.commuteCursor = 0;
    }
    const isBlocked = (segId: string): boolean => Boolean(floodedSegments?.has(segId));
    const groundSegments: RoadSegment[] = [];
    for (const seg of roads.segments.values()) {
      if (isGroundRoadType(seg.type) && !isBlocked(seg.id)) groundSegments.push(seg);
    }

    if (groundSegments.length === 0) {
      this.pedestrians.clear();
      return;
    }

    let poiCount = 0;
    const activeDomes: Array<{ id: string; x: number; z: number; segId: string | null }> = [];
    const dispersingDomes: Array<{ id: string; x: number; z: number; segId: string | null }> = [];
    const domePhaseById = new Map<string, { x: number; z: number; phase: string }>();

    for (const s of services.buildings.values()) {
      if (
        s.type === 'park' ||
        s.type === 'bus_stop' ||
        s.type === 'metro_station' ||
        s.type === 'shop' ||
        s.type === 'convenience_store'
      ) {
        poiCount += 1;
      } else if (s.type === 'dome') {
        const phase = s.domeCrowdPhase ?? (s.domeEvent && s.domeEvent !== 'none' ? 'active' : 'idle');
        domePhaseById.set(s.id, { x: s.x, z: s.z, phase });
        if (s.domeEvent && s.domeEvent !== 'none') {
          activeDomes.push({ id: s.id, x: s.x, z: s.z, segId: s.nearestSegmentId });
        } else if (phase === 'dispersing') {
          dispersingDomes.push({ id: s.id, x: s.x, z: s.z, segId: s.nearestSegmentId });
        }
      }
    }

    // Flip attending pedestrians to 'leaving' as soon as a dome event ends
    let commuting = 0;
    for (const p of this.pedestrians.values()) {
      if (p.commute) commuting++;
      if (p.domeId && p.domeRole === 'attending') {
        const info = domePhaseById.get(p.domeId);
        if (!info || info.phase === 'dispersing' || info.phase === 'idle') {
          p.domeRole = 'leaving';
          p.direction = p.direction === 1 ? -1 : 1;
        }
      }
    }

    const domeEventBoost = activeDomes.length * 42 + dispersingDomes.length * 24;
    const pop = zones.getTotals().population;
    const localTarget =
      zones.buildings.size === 0 && poiCount === 0 && domeEventBoost === 0
        ? 0
        : pop > 0
          ? Math.min(
              850,
              Math.max(Math.min(pop, 12), Math.round(pop * 0.72) + poiCount * 6) + domeEventBoost,
            )
          : Math.min(140, Math.max(6, poiCount * 8) + domeEventBoost);
    const target = localTarget + commuting;

    // Helper: pick direction along a segment that moves toward or away from a point
    const orientRelativeTo = (
      seg: RoadSegment,
      tx: number,
      tz: number,
      toward: boolean,
    ): 1 | -1 => {
      const startNode = roads.nodes.get(seg.startNodeId);
      const endNode = roads.nodes.get(seg.endNodeId);
      if (!startNode || !endNode) return this.rand() < 0.5 ? 1 : -1;
      const dStart = Math.hypot(startNode.x - tx, startNode.z - tz);
      const dEnd = Math.hypot(endNode.x - tx, endNode.z - tz);
      if (toward) {
        return dEnd <= dStart ? 1 : -1;
      }
      return dEnd >= dStart ? 1 : -1;
    };

    // Spawn pedestrians along active sidewalks (fast batching so crowd matches population & dome events)
    if (tickCount % 2 === 0 && this.pedestrians.size < target) {
      const preferredSegIds: string[] = [];
      for (const b of zones.buildings.values()) {
        if (b.zone === 'residential' && b.residents === 0) continue;
        const lot = zones.lots.get(b.lotId);
        if (lot && roads.segments.has(lot.segmentId) && !isBlocked(lot.segmentId)) {
          preferredSegIds.push(lot.segmentId);
        }
      }
      for (const s of services.buildings.values()) {
        if (
          (s.type === 'park' ||
            s.type === 'bus_stop' ||
            s.type === 'metro_station' ||
            s.type === 'shop' ||
            s.type === 'convenience_store') &&
          s.nearestSegmentId
        ) {
          const seg = roads.segments.get(s.nearestSegmentId);
          if (seg && isGroundRoadType(seg.type) && !isBlocked(seg.id)) preferredSegIds.push(seg.id);
        }
      }

      // Dedicated crowd spawning for active dome events (walking toward dome) and dispersing events (leaving dome)
      const spawnDomeCrowd = (
        dome: { id: string; x: number; z: number; segId: string | null },
        role: 'attending' | 'leaving',
        count: number,
      ) => {
        const nearSegs = groundSegments.filter((seg) => {
          const a = roads.nodes.get(seg.startNodeId);
          const b = roads.nodes.get(seg.endNodeId);
          if (!a || !b) return false;
          const mx = (a.x + b.x) * 0.5;
          const mz = (a.z + b.z) * 0.5;
          const d = Math.hypot(mx - dome.x, mz - dome.z);
          return role === 'leaving' ? d <= 36 : d <= 80;
        });
        const domeSeg = dome.segId ? roads.segments.get(dome.segId) : undefined;
        const pool =
          role === 'leaving' && domeSeg && isGroundRoadType(domeSeg.type) && !isBlocked(domeSeg.id)
            ? [domeSeg, ...nearSegs]
            : nearSegs.length > 0
              ? nearSegs
              : domeSeg && isGroundRoadType(domeSeg.type) && !isBlocked(domeSeg.id)
                ? [domeSeg]
                : [];
        if (pool.length === 0) return;

        for (let k = 0; k < count && this.pedestrians.size < target; k++) {
          const seg =
            role === 'leaving' && domeSeg && this.rand() < 0.65
              ? domeSeg
              : pool[Math.floor(this.rand() * pool.length)];
          if (!seg || !isGroundRoadType(seg.type)) continue;
        if (basculeBlockedSegments?.has(seg.id)) continue;
          const t = role === 'leaving' ? 0.3 + this.rand() * 0.4 : 0.1 + this.rand() * 0.8;
          const side: 1 | -1 = this.rand() < 0.5 ? 1 : -1;
          const direction = orientRelativeTo(seg, dome.x, dome.z, role === 'attending');
          const speed = (role === 'leaving' ? 2.0 : 1.85) + this.rand() * 0.85;
          const pose = this.computePose(seg, t, side, direction, roads, terrain);
          const id = `ped_${this.nextSeq++}`;
          this.pedestrians.set(id, {
            id,
            segmentId: seg.id,
            side,
            direction,
            t,
            speed,
            walkPhase: this.rand() * Math.PI * 2,
            shirtColorIndex: Math.floor(this.rand() * 8),
            skinColorIndex: Math.floor(this.rand() * 4),
            x: pose.x,
            y: pose.y,
            z: pose.z,
            angle: pose.angle,
            prevX: pose.x,
            prevY: pose.y,
            prevZ: pose.z,
            prevAngle: pose.angle,
            domeId: dome.id,
            domeRole: role,
          });
        }
      };

      for (const dome of activeDomes) {
        spawnDomeCrowd(dome, 'attending', 5);
      }
      for (const dome of dispersingDomes) {
        spawnDomeCrowd(dome, 'leaving', 6);
      }

      const spawnBatch = Math.min(14, target - this.pedestrians.size);
      for (let i = 0; i < spawnBatch; i++) {
        let seg: RoadSegment | undefined;
        if (preferredSegIds.length > 0 && this.rand() < 0.8) {
          const sid = preferredSegIds[Math.floor(this.rand() * preferredSegIds.length)];
          seg = roads.segments.get(sid);
        }
        if (!seg) {
          seg = groundSegments[Math.floor(this.rand() * groundSegments.length)];
        }
        if (!seg || !isGroundRoadType(seg.type)) continue;
        if (basculeBlockedSegments?.has(seg.id)) continue;

        const t = 0.1 + this.rand() * 0.8;
        const side: 1 | -1 = this.rand() < 0.5 ? 1 : -1;
        const direction: 1 | -1 = this.rand() < 0.5 ? 1 : -1;
        const speed = 1.65 + this.rand() * 0.85;
        const pose = this.computePose(seg, t, side, direction, roads, terrain);
        const id = `ped_${this.nextSeq++}`;

        this.pedestrians.set(id, {
          id,
          segmentId: seg.id,
          side,
          direction,
          t,
          speed,
          walkPhase: this.rand() * Math.PI * 2,
          shirtColorIndex: Math.floor(this.rand() * 8),
          skinColorIndex: Math.floor(this.rand() * 4),
          x: pose.x,
          y: pose.y,
          z: pose.z,
          angle: pose.angle,
          prevX: pose.x,
          prevY: pose.y,
          prevZ: pose.z,
          prevAngle: pose.angle,
        });
      }
    } else if (this.pedestrians.size > target) {
      let toDrop = this.pedestrians.size - target;
      for (const [id, p] of this.pedestrians) {
        if (toDrop <= 0) break;
        if (p.commute) continue;
        this.pedestrians.delete(id);
        toDrop -= 1;
      }
    }

    if (flow && flow.period !== 'offpeak' && flow.intensity > 0 && tickCount % 5 === 0) {
      this.spawnCommuters(flow, commuting, roads, zones, terrain, isBlocked);
    }

    // Advance pedestrians along sidewalks & intersections
    for (const [id, p] of this.pedestrians) {
      const seg = roads.segments.get(p.segmentId);
      if (!seg || !isGroundRoadType(seg.type) || isBlocked(seg.id)) {
        this.pedestrians.delete(id);
        continue;
      }

      p.prevX = p.x;
      p.prevY = p.y;
      p.prevZ = p.z;
      p.prevAngle = p.angle;

      // Stop pedestrians safely before the bascule drawbridge hinge when the bridge is clearing/open/closing
      if (basculeBlockedSegments?.has(seg.id)) {
        const waitingWest = p.direction === 1 && p.t >= 0.19 && p.t < 0.25;
        const waitingEast = p.direction === -1 && p.t <= 0.81 && p.t > 0.75;
        if (waitingWest || waitingEast) {
          continue;
        }
        // Pedestrians already on the movable span hurry off to clear the leaves
        const onSpan = p.t >= 0.25 && p.t <= 0.75;
        const speedMult = onSpan ? 1.65 : 1.0;
        p.t += ((p.speed * speedMult * dt) / Math.max(2, seg.length)) * p.direction;
        p.walkPhase += dt * p.speed * speedMult * 5.2;
      } else {
        p.t += ((p.speed * dt) / Math.max(2, seg.length)) * p.direction;
        p.walkPhase += dt * p.speed * 5.2;
      }

      let activeSeg = seg;
      const bounds = this.getSidewalkBounds(seg, roads);
      const goal = p.commute;
      if (goal) {
        const dest = roads.segments.get(goal.segmentId);
        const building = zones.buildings.get(goal.destinationId);
        const attached = building ? zones.lots.get(building.lotId)?.segmentId :
          services.buildings.get(goal.destinationId)?.nearestSegmentId;
        if (!dest || attached !== dest.id ||
            !isGroundRoadType(dest.type) || isBlocked(dest.id)) {
          this.pedestrians.delete(id);
          continue;
        }
        const destBounds = this.getSidewalkBounds(dest, roads);
        const finalLeg = seg === dest;
        const clampedGoalT = Math.max(destBounds.tStart, Math.min(destBounds.tEnd, goal.t));
        const stopT = finalLeg ? clampedGoalT : p.direction === 1 ? bounds.tEnd : bounds.tStart;
        if ((p.t - stopT) * p.direction >= 0) {
          const node = p.direction === 1 ? seg.endNodeId : seg.startNodeId;
          if (!finalLeg && dest.startNodeId !== node && dest.endNodeId !== node) {
            this.pedestrians.delete(id);
            continue;
          }
          // Cross at the crosswalk stop line (or opposite the door) at walking speed.
          const entryT = finalLeg ? clampedGoalT : dest.startNodeId === node ? destBounds.tStart : destBounds.tEnd;
          const direction = entryT === destBounds.tEnd ? -1 : 1;
          const entry = this.computePose(dest, entryT, goal.side, direction, roads, terrain);
          const dx = entry.x - p.x;
          const dz = entry.z - p.z;
          const distance = Math.hypot(dx, dz);
          if (distance > p.speed * dt) {
            const fraction = p.speed * dt / distance;
            p.t = stopT;
            p.x += dx * fraction;
            p.z += dz * fraction;
            p.y += (entry.y - p.y) * fraction;
            p.angle = Math.atan2(dx, dz);
            continue;
          }
          if (finalLeg) {
            this.pedestrians.delete(id);
            continue;
          }
          activeSeg = dest;
          p.segmentId = dest.id;
          p.direction = direction;
          p.side = goal.side;
          p.t = entryT;
        }
      } else if (p.t >= bounds.tEnd || p.t <= bounds.tStart) {
        const nodeId = p.t >= bounds.tEnd ? seg.endNodeId : seg.startNodeId;
        const connected = roads
          .getConnectedSegments(nodeId)
          .filter((s) => isGroundRoadType(s.type) && !isBlocked(s.id));
        const others = connected.filter((s) => s.id !== seg.id);

        if (others.length > 0) {
          const domeInfo = p.domeId ? domePhaseById.get(p.domeId) : undefined;
          if (domeInfo && p.domeRole) {
            // Steer toward dome when attending, or away from dome when leaving
            const toward = p.domeRole === 'attending';
            let bestSeg = others[0];
            let bestDist = toward ? Infinity : -Infinity;
            for (const cand of others) {
              const farNodeId = cand.startNodeId === nodeId ? cand.endNodeId : cand.startNodeId;
              const farNode = roads.nodes.get(farNodeId);
              if (!farNode) continue;
              const d = Math.hypot(farNode.x - domeInfo.x, farNode.z - domeInfo.z);
              if (toward ? d < bestDist : d > bestDist) {
                bestDist = d;
                bestSeg = cand;
              }
            }
            activeSeg = bestSeg;
          } else {
            activeSeg = others[Math.floor(this.rand() * others.length)];
          }
          const nextBounds = this.getSidewalkBounds(activeSeg, roads);
          const nextDir: 1 | -1 = activeSeg.startNodeId === nodeId ? 1 : -1;
          const nextT = nextDir === 1 ? nextBounds.tStart : nextBounds.tEnd;
          // Pick the sidewalk side on activeSeg that is closest to the pedestrian's current corner
          // so they turn along the sidewalk corner instead of teleporting across lanes.
          const posePos = this.computePose(activeSeg, nextT, 1, nextDir, roads, terrain);
          const poseNeg = this.computePose(activeSeg, nextT, -1, nextDir, roads, terrain);
          const dPos = Math.hypot(posePos.x - p.x, posePos.z - p.z);
          const dNeg = Math.hypot(poseNeg.x - p.x, poseNeg.z - p.z);
          p.segmentId = activeSeg.id;
          p.direction = nextDir;
          p.t = nextT;
          p.side = dPos <= dNeg ? 1 : -1;
        } else {
          // Turn around onto opposite sidewalk at dead-end
          p.direction = p.direction === 1 ? -1 : 1;
          p.side = p.side === 1 ? -1 : 1;
          p.t = Math.max(bounds.tStart, Math.min(bounds.tEnd, p.t));
        }
      }

      const pose = this.computePose(activeSeg, p.t, p.side, p.direction, roads, terrain);
      p.x = pose.x;
      p.y = pose.y;
      p.z = pose.z;
      p.angle = pose.angle;

      // Despawn leaving dome crowd once they have walked away from the venue
      if (p.domeId && p.domeRole === 'leaving') {
        const domeInfo = domePhaseById.get(p.domeId);
        if (!domeInfo || Math.hypot(p.x - domeInfo.x, p.z - domeInfo.z) > 74) {
          this.pedestrians.delete(id);
        }
      }
    }
  }

  public clear(): void {
    this.pedestrians.clear();
    this.nextSeq = 1;
    this.commutePeriod = 'offpeak';
    this.commuteCursor = 0;
    this.departures.clear();
  }
}
