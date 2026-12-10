import type { TerrainData } from '../TerrainData';
import { evalQuadBezier, evalQuadBezierTangent } from '../road/BezierMath';
import { getRoadDeckSampleY, isGroundRoadType } from '../road/RoadElevation';
import type { RoadGraph } from '../road/RoadGraph';
import { ROAD_SPECS, type RoadSegment } from '../road/RoadTypes';
import type { ServiceSystem } from '../services/ServiceSystem';
import type { ZoneSystem } from '../zoning/ZoneSystem';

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
}

/**
 * Simulates citizens strolling along ground road sidewalks, parks, and transit stops.
 */
export class PedestrianSystem {
  public readonly pedestrians = new Map<string, Pedestrian>();
  private nextSeq = 1;
  private rng = 7331;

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

  private computePose(
    seg: RoadSegment,
    t: number,
    side: 1 | -1,
    direction: 1 | -1,
    roads: RoadGraph,
    terrain: TerrainData,
  ): { x: number; y: number; z: number; angle: number } {
    const curve = roads.getSegmentCurve(seg);
    const pt = evalQuadBezier(curve.p0, curve.p1, curve.p2, t);
    const tan = evalQuadBezierTangent(curve.p0, curve.p1, curve.p2, t);
    const spec = ROAD_SPECS[seg.type];
    const lateral = (spec.asphaltWidth * 0.5 + spec.sidewalkWidth * 0.5) * side;
    const rx = -tan.z;
    const rz = tan.x;
    const x = pt.x + rx * lateral;
    const z = pt.z + rz * lateral;
    const y = getRoadDeckSampleY(seg, t, pt, rx, rz, roads, terrain, spec.totalWidth * 0.5) + 0.05;
    const angle = Math.atan2(tan.x * direction, tan.z * direction);
    return { x, y, z, angle };
  }

  public tick(
    dt: number,
    tickCount: number,
    roads: RoadGraph,
    zones: ZoneSystem,
    services: ServiceSystem,
    terrain: TerrainData,
    floodedSegments?: ReadonlyMap<string, { depth: number; reason: string }>,
  ): void {
    const isBlocked = (segId: string): boolean => Boolean(floodedSegments?.has(segId));
    const groundSegments: RoadSegment[] = [];
    for (const seg of roads.segments.values()) {
      if (isGroundRoadType(seg.type) && !isBlocked(seg.id)) groundSegments.push(seg);
    }

    if (groundSegments.length === 0) {
      if (this.pedestrians.size > 0) this.pedestrians.clear();
      return;
    }

    let poiCount = 0;
    for (const s of services.buildings.values()) {
      if (
        s.type === 'park' ||
        s.type === 'bus_stop' ||
        s.type === 'metro_station' ||
        s.type === 'shop' ||
        s.type === 'convenience_store'
      ) {
        poiCount += 1;
      }
    }

    const pop = zones.getTotals().population;
    const target =
      zones.buildings.size === 0 && poiCount === 0
        ? 0
        : Math.min(180, Math.max(8, Math.floor(pop * 0.45) + poiCount * 6));

    // Spawn pedestrians along active sidewalks
    if (tickCount % 4 === 0 && this.pedestrians.size < target) {
      const preferredSegIds: string[] = [];
      for (const b of zones.buildings.values()) {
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

      const spawnBatch = Math.min(3, target - this.pedestrians.size);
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
      for (const id of this.pedestrians.keys()) {
        if (toDrop <= 0) break;
        this.pedestrians.delete(id);
        toDrop -= 1;
      }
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

      p.t += ((p.speed * dt) / Math.max(2, seg.length)) * p.direction;
      p.walkPhase += dt * p.speed * 5.2;

      let activeSeg = seg;
      if (p.t >= 0.95 || p.t <= 0.05) {
        const nodeId = p.t >= 0.95 ? seg.endNodeId : seg.startNodeId;
        const connected = roads
          .getConnectedSegments(nodeId)
          .filter((s) => isGroundRoadType(s.type) && !isBlocked(s.id));
        const others = connected.filter((s) => s.id !== seg.id);

        if (others.length > 0) {
          activeSeg = others[Math.floor(this.rand() * others.length)];
          p.segmentId = activeSeg.id;
          if (activeSeg.startNodeId === nodeId) {
            p.direction = 1;
            p.t = 0.06;
          } else {
            p.direction = -1;
            p.t = 0.94;
          }
          p.side = this.rand() < 0.5 ? 1 : -1;
        } else {
          // Turn around onto opposite sidewalk at dead-end
          p.direction = p.direction === 1 ? -1 : 1;
          p.side = p.side === 1 ? -1 : 1;
          p.t = Math.max(0.06, Math.min(0.94, p.t));
        }
      }

      const pose = this.computePose(activeSeg, p.t, p.side, p.direction, roads, terrain);
      p.x = pose.x;
      p.y = pose.y;
      p.z = pose.z;
      p.angle = pose.angle;
    }
  }

  public clear(): void {
    this.pedestrians.clear();
    this.nextSeq = 1;
  }
}
