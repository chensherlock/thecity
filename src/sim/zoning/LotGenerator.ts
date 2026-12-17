import type { TerrainData } from '../TerrainData';
import {
  closestPointOnQuadBezier,
  evalQuadBezier,
  evalQuadBezierTangent,
} from '../road/BezierMath';
import { isTunnelRoadType, isZonableRoadType } from '../road/RoadElevation';
import type { RoadGraph } from '../road/RoadGraph';
import { ROAD_SPECS, type QuadCurve, type RoadSegment, type RoadType } from '../road/RoadTypes';
import type { ServiceSystem } from '../services/ServiceSystem';
import { LOT_SIZE, LOT_SPACING, type Lot } from './ZoneTypes';

export type CandidateLot = Omit<Lot, 'id' | 'zone' | 'buildingId'>;

interface CachedSegmentCurve {
  id: string;
  type: RoadType;
  curve: QuadCurve;
  startX: number;
  startZ: number;
  endX: number;
  endZ: number;
}

interface PreparedZonableSegment {
  seg: RoadSegment;
  curve: QuadCurve;
  baseOffset: number;
  startD: number;
  endD: number;
  totalArc: number;
  tableT: number[];
  tableDist: number[];
}

export function generateCandidateLots(
  roads: RoadGraph,
  terrain: TerrainData,
  services?: ServiceSystem,
): CandidateLot[] {
  const candidates: CandidateLot[] = [];
  if (roads.segments.size === 0) return candidates;

  const allSegments: CachedSegmentCurve[] = [];
  for (const seg of roads.segments.values()) {
    const curve = roads.getSegmentCurve(seg);
    allSegments.push({
      id: seg.id,
      type: seg.type,
      curve,
      startX: curve.p0.x,
      startZ: curve.p0.z,
      endX: curve.p2.x,
      endZ: curve.p2.z,
    });
  }

  const serviceFootprints = services ? Array.from(services.buildings.values()) : [];

  // Precompute max road half-width at each node for intersection setback
  const nodeMaxHalfWidth = new Map<string, number>();
  const nodeDegree = new Map<string, number>();
  for (const [nodeId] of roads.nodes) {
    const connected = roads.getConnectedSegments(nodeId);
    nodeDegree.set(nodeId, connected.length);
    let maxHalf = 0;
    for (const s of connected) {
      maxHalf = Math.max(maxHalf, ROAD_SPECS[s.type].totalWidth * 0.5);
    }
    nodeMaxHalfWidth.set(nodeId, maxHalf);
  }

  // Prepare arc-length tables once per zonable road segment
  const prepared: PreparedZonableSegment[] = [];
  for (const seg of roads.segments.values()) {
    if (!isZonableRoadType(seg.type)) continue;
    const startDeg = nodeDegree.get(seg.startNodeId) ?? 1;
    const endDeg = nodeDegree.get(seg.endNodeId) ?? 1;

    const startSetback =
      startDeg >= 2 ? (nodeMaxHalfWidth.get(seg.startNodeId) ?? 3.5) * 0.95 + 1.4 : 1.4;
    const endSetback =
      endDeg >= 2 ? (nodeMaxHalfWidth.get(seg.endNodeId) ?? 3.5) * 0.95 + 1.4 : 1.4;

    if (seg.length - startSetback - endSetback < LOT_SIZE * 0.45) {
      continue;
    }

    const curve = roads.getSegmentCurve(seg);
    const spec = ROAD_SPECS[seg.type];
    const baseOffset = spec.totalWidth * 0.5 + LOT_SIZE * 0.5 + 0.95;

    const steps = Math.max(10, Math.ceil(seg.length / 1.8));
    const tableT: number[] = [0];
    const tableDist: number[] = [0];
    let prevPt = curve.p0;
    let totalArc = 0;

    for (let i = 1; i <= steps; i++) {
      const t = i / steps;
      const pt = evalQuadBezier(curve.p0, curve.p1, curve.p2, t);
      totalArc += Math.hypot(pt.x - prevPt.x, pt.z - prevPt.z);
      tableT.push(t);
      tableDist.push(totalArc);
      prevPt = pt;
    }

    prepared.push({
      seg,
      curve,
      baseOffset,
      startD: startSetback + LOT_SIZE * 0.45,
      endD: totalArc - endSetback - LOT_SIZE * 0.45,
      totalArc,
      tableT,
      tableDist,
    });
  }

  const minLotDist = LOT_SIZE * 0.96;
  const minLotDistSq = minLotDist * minLotDist;
  const cornerHalf = LOT_SIZE * 0.4;

  // Spatial hash grid for O(1) lot overlap tests
  const gridCell = LOT_SIZE * 1.15;
  const spatialGrid = new Map<string, CandidateLot[]>();
  const cellKey = (cx: number, cz: number) => `${cx},${cz}`;

  const hasOverlappingLot = (lx: number, lz: number): boolean => {
    const cx = Math.floor(lx / gridCell);
    const cz = Math.floor(lz / gridCell);
    for (let dz = -1; dz <= 1; dz++) {
      for (let dx = -1; dx <= 1; dx++) {
        const bucket = spatialGrid.get(cellKey(cx + dx, cz + dz));
        if (!bucket) continue;
        for (let i = 0; i < bucket.length; i++) {
          const otherLot = bucket[i];
          const ox = otherLot.x - lx;
          const oz = otherLot.z - lz;
          if (ox * ox + oz * oz < minLotDistSq) {
            return true;
          }
        }
      }
    }
    return false;
  };

  const insertLot = (lot: CandidateLot): void => {
    candidates.push(lot);
    const cx = Math.floor(lot.x / gridCell);
    const cz = Math.floor(lot.z / gridCell);
    const key = cellKey(cx, cz);
    let bucket = spatialGrid.get(key);
    if (!bucket) {
      bucket = [];
      spatialGrid.set(key, bucket);
    }
    bucket.push(lot);
  };

  const lookupT = (p: PreparedZonableSegment, dist: number): number => {
    if (dist <= 0) return 0;
    if (dist >= p.totalArc) return 1;
    const { tableDist, tableT } = p;
    for (let i = 1; i < tableDist.length; i++) {
      if (tableDist[i] >= dist) {
        const d0 = tableDist[i - 1];
        const d1 = tableDist[i];
        const frac = d1 > d0 ? (dist - d0) / (d1 - d0) : 0;
        return tableT[i - 1] + (tableT[i] - tableT[i - 1]) * frac;
      }
    }
    return 1;
  };

  // Generate at most 2 rows deep along roads (row 0 = streetfront, row 1 = second row)
  const MAX_DEPTH_ROWS = 2;
  for (let row = 0; row < MAX_DEPTH_ROWS; row++) {
    for (let pIdx = 0; pIdx < prepared.length; pIdx++) {
      const prep = prepared[pIdx];
      const { seg, curve, baseOffset, startD, endD } = prep;
      const offset = baseOffset + row * LOT_SPACING;

      for (let d = startD; d <= endD; d += LOT_SPACING) {
        const t = lookupT(prep, d);
        const pt = evalQuadBezier(curve.p0, curve.p1, curve.p2, t);
        // Skip bridge spans over water
        if (terrain.getHeightAt(pt.x, pt.z) < terrain.waterLevel + 0.32) {
          continue;
        }

        const tan = evalQuadBezierTangent(curve.p0, curve.p1, curve.p2, t);
        const rx = -tan.z;
        const rz = tan.x;

        for (const side of [-1, 1] as const) {
          const outX = rx * side;
          const outZ = rz * side;
          const lx = pt.x + outX * offset;
          const lz = pt.z + outZ * offset;

          if (!terrain.isBuildable(lx, lz)) continue;

          // Check all 4 corners stay safely above water
          let cornersOk = true;
          for (const cx of [-cornerHalf, cornerHalf]) {
            for (const cz of [-cornerHalf, cornerHalf]) {
              if (terrain.getHeightAt(lx + cx, lz + cz) < terrain.waterLevel + 0.28) {
                cornersOk = false;
                break;
              }
            }
            if (!cornersOk) break;
          }
          if (!cornersOk) continue;

          // Fast check against already accepted lots before road-distance check
          if (hasOverlappingLot(lx, lz)) continue;

          // Ensure lot does not overlap any road, bridge, ramp, or viaduct
          let hitsRoad = false;
          for (let i = 0; i < allSegments.length; i++) {
            const other = allSegments[i];
            if (isTunnelRoadType(other.type)) {
              const portalR = ROAD_SPECS[other.type].totalWidth * 0.5 + LOT_SIZE * 0.72 + 2.5;
              if (
                Math.hypot(other.startX - lx, other.startZ - lz) < portalR ||
                Math.hypot(other.endX - lx, other.endZ - lz) < portalR
              ) {
                hitsRoad = true;
                break;
              }
              const tClear = ROAD_SPECS[other.type].totalWidth * 0.5 + LOT_SIZE * 0.52;
              const hit = closestPointOnQuadBezier(
                other.curve.p0,
                other.curve.p1,
                other.curve.p2,
                { x: lx, z: lz },
                16,
              );
              const nearPortalMouth =
                Math.hypot(other.startX - hit.point.x, other.startZ - hit.point.z) < 14 ||
                Math.hypot(other.endX - hit.point.x, other.endZ - hit.point.z) < 14;
              if (nearPortalMouth && hit.distSq < tClear * tClear) {
                hitsRoad = true;
                break;
              }
              continue;
            }

            const minClear =
              other.type === 'road_elevated' || other.type === 'metro_track'
                ? ROAD_SPECS[other.type].totalWidth * 0.5 + LOT_SIZE * 0.46
                : ROAD_SPECS[other.type].totalWidth * 0.5 + LOT_SIZE * 0.5;
            const hit = closestPointOnQuadBezier(
              other.curve.p0,
              other.curve.p1,
              other.curve.p2,
              { x: lx, z: lz },
              16,
            );
            if (hit.distSq < minClear * minClear) {
              hitsRoad = true;
              break;
            }
          }
          if (hitsRoad) continue;

          // Ensure lot does not overlap any placed civic service facility
          let hitsService = false;
          for (let i = 0; i < serviceFootprints.length; i++) {
            const svc = serviceFootprints[i];
            const minSvcDist = svc.size * 0.5 + LOT_SIZE * 0.5;
            if (Math.hypot(svc.x - lx, svc.z - lz) < minSvcDist) {
              hitsService = true;
              break;
            }
          }
          if (hitsService) continue;

          // Local +Z faces toward the road (-outX, -outZ)
          const angle = Math.atan2(-outX, -outZ);
          insertLot({
            segmentId: seg.id,
            side,
            x: lx,
            y: terrain.getHeightAt(lx, lz),
            z: lz,
            angle,
            width: LOT_SIZE,
            depth: LOT_SIZE,
          });
        }
      }
    }
  }

  return candidates;
}
