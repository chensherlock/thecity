import type { TerrainData } from '../TerrainData';
import { closestPointOnQuadBezier } from '../road/BezierMath';
import { isGroundRoadType, isTunnelRoadType } from '../road/RoadElevation';
import type { RoadGraph } from '../road/RoadGraph';
import { ROAD_SPECS, type Vec2 } from '../road/RoadTypes';
import type { ZoneSystem } from '../zoning/ZoneSystem';
import type { Building } from '../zoning/ZoneTypes';
import {
  SERVICE_SPECS,
  type BuildingUtilityStatus,
  type DomeEventKind,
  type SegmentCoverage,
  type ServiceBuilding,
  type ServiceType,
  type TaxRates,
  type UtilitySummary,
} from './ServiceTypes';

export interface ServicePlacementCheck {
  valid: boolean;
  reason?: string;
  angle: number;
  nearestSegmentId: string | null;
  y: number;
  foundationDepth?: number;
}

// Sample a rotated flat slab (helipad / airport runway / airport) across its full footprint
// so uphill terrain never pokes through the deck and the foundation skirt reaches the lowest edge.
function flatPadBase(
  terrain: TerrainData,
  pos: Vec2,
  angle: number,
  halfWidth: number,
  halfLength: number,
  stepsX = 8,
  stepsZ = 16,
) {
  const c = Math.cos(angle);
  const s = Math.sin(angle);
  let high = -Infinity;
  let low = Infinity;
  for (let i = -stepsX; i <= stepsX; i++) {
    const lx = (i / stepsX) * halfWidth;
    for (let j = -stepsZ; j <= stepsZ; j++) {
      const lz = (j / stepsZ) * halfLength;
      const wx = pos.x + lx * c + lz * s;
      const wz = pos.z + lz * c - lx * s;
      const h = terrain.getHeightAt(wx, wz);
      if (h > high) high = h;
      if (h < low) low = h;
    }
  }
  return { y: high + 0.14, foundationDepth: high - low + 0.8 };
}

function getFlatPadMetrics(type: ServiceType, terrain: TerrainData, pos: Vec2, angle: number) {
  if (type === 'helipad') return flatPadBase(terrain, pos, angle, 4.3, 4.3, 6, 6);
  if (type === 'airport_runway') return flatPadBase(terrain, pos, angle, 8.0, 30.8, 6, 20);
  if (type === 'airport') return flatPadBase(terrain, pos, angle, 9.2, 17.8, 6, 14);
  return null;
}

function clamp(v: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, v));
}

export class ServiceSystem {
  public readonly buildings = new Map<string, ServiceBuilding>();
  public readonly segmentCoverage = new Map<string, SegmentCoverage>();
  public readonly segmentLandValue = new Map<string, number>();
  public readonly buildingUtilityStatus = new Map<string, BuildingUtilityStatus>();
  public utilities: UtilitySummary = {
    powerSupply: 25,
    powerDemand: 0,
    waterSupply: 25,
    waterDemand: 0,
    wasteCapacity: 30,
    wasteProduced: 0,
    unpoweredCount: 0,
    unwateredCount: 0,
  };
  public version = 0;

  private nextSeq = 1;

  public validatePlacement(
    pos: Vec2,
    type: ServiceType,
    roads: RoadGraph,
    terrain: TerrainData,
    treasury: number,
  ): ServicePlacementCheck {
    const spec = SERVICE_SPECS[type];
    const bound = terrain.halfSize - 12;

    if (Math.abs(pos.x) > bound || Math.abs(pos.z) > bound) {
      return { valid: false, reason: '超出可建範圍', angle: 0, nearestSegmentId: null, y: 2.2 };
    }

    if (terrain.isInVolcanoNoBuildZone(pos.x, pos.z, spec.size * 0.45)) {
      return {
        valid: false,
        reason: '火山禁建區（火山口至山腳）禁止興建建築物',
        angle: 0,
        nearestSegmentId: null,
        y: terrain.getHeightAt(pos.x, pos.z),
      };
    }

    const y = terrain.getHeightAt(pos.x, pos.z);
    if (type === 'ferry_pier') {
      if (y < terrain.waterLevel + 0.1 || terrain.getSlopeAt(pos.x, pos.z) >= 0.42) {
        return { valid: false, reason: '碼頭需建於平緩岸邊土地', angle: 0, nearestSegmentId: null, y };
      }
    } else if (type === 'cable_car_station') {
      if (y < terrain.waterLevel + 0.35 || terrain.getSlopeAt(pos.x, pos.z) >= 0.58) {
        return { valid: false, reason: '纜車站需建於陸地或山坡上', angle: 0, nearestSegmentId: null, y };
      }
    } else if (!terrain.isBuildable(pos.x, pos.z)) {
      return { valid: false, reason: '地形過陡或位於水域', angle: 0, nearestSegmentId: null, y };
    }

    const nearWaterRadius = type === 'desalination_plant' ? 16 : 26;
    if (spec.requiresNearWater && !terrain.isNearWater(pos.x, pos.z, nearWaterRadius)) {
      return {
        valid: false,
        reason: type === 'desalination_plant' ? '海水淡化廠必須靠海／緊鄰水邊興建' : '需鄰近水域興建',
        angle: 0,
        nearestSegmentId: null,
        y,
      };
    }

    // Check overlap with road segments & locate nearest road (or metro track for metro_station)
    let nearestGroundSegId: string | null = null;
    let nearestGroundPt: Vec2 | null = null;
    const roadSnapRange = Math.max(24, spec.size * 0.5 + 16);
    let nearestGroundDistSq = roadSnapRange * roadSnapRange;

    let nearestMetroSegId: string | null = null;
    let nearestMetroPt: Vec2 | null = null;
    let nearestMetroDistSq = 28 * 28;

    for (const seg of roads.segments.values()) {
      if (isTunnelRoadType(seg.type)) {
        const portalClear = 9.0;
        const startNode = roads.nodes.get(seg.startNodeId);
        const endNode = roads.nodes.get(seg.endNodeId);
        if (
          (startNode && Math.hypot(startNode.x - pos.x, startNode.z - pos.z) < portalClear) ||
          (endNode && Math.hypot(endNode.x - pos.x, endNode.z - pos.z) < portalClear)
        ) {
          return {
            valid: false,
            reason: '與隧道出入口位置重疊',
            angle: 0,
            nearestSegmentId: null,
            y,
          };
        }
        continue;
      }

      const curve = roads.getSegmentCurve(seg);
      const hit = closestPointOnQuadBezier(curve.p0, curve.p1, curve.p2, pos, 24);
      const isGround = isGroundRoadType(seg.type) || seg.type === 'road_ramp';

      if (isGround) {
        const minClear = ROAD_SPECS[seg.type].totalWidth * 0.5 + spec.size * 0.54 + 0.45;
        if (hit.distSq < minClear * minClear) {
          return {
            valid: false,
            reason: '與道路位置重疊',
            angle: 0,
            nearestSegmentId: null,
            y,
          };
        }
        if (seg.type !== 'road_ramp' && hit.distSq < nearestGroundDistSq) {
          nearestGroundDistSq = hit.distSq;
          nearestGroundSegId = seg.id;
          nearestGroundPt = hit.point;
        }
      } else if (seg.type === 'metro_track') {
        if (type !== 'metro_station') {
          const minClear = ROAD_SPECS[seg.type].totalWidth * 0.5 + spec.size * 0.42;
          if (hit.distSq < minClear * minClear) {
            return {
              valid: false,
              reason: '與高架墩柱位置重疊',
              angle: 0,
              nearestSegmentId: null,
              y,
            };
          }
        }
        if (hit.distSq < nearestMetroDistSq) {
          nearestMetroDistSq = hit.distSq;
          nearestMetroSegId = seg.id;
          nearestMetroPt = hit.point;
        }
      } else {
        // Elevated viaduct corridor
        const minClear = ROAD_SPECS[seg.type].totalWidth * 0.5 + spec.size * 0.42;
        if (hit.distSq < minClear * minClear) {
          return {
            valid: false,
            reason: '與高架墩柱位置重疊',
            angle: 0,
            nearestSegmentId: null,
            y,
          };
        }
      }
    }

    if (type === 'metro_station' && !nearestMetroSegId) {
      return { valid: false, reason: '請先在 28 公尺內鋪設捷運軌道', angle: 0, nearestSegmentId: null, y };
    }
    const useMetroAttach = type === 'metro_station' && nearestMetroSegId !== null;
    const nearestSegId = useMetroAttach ? nearestMetroSegId : nearestGroundSegId;
    const nearestPt = useMetroAttach ? nearestMetroPt : nearestGroundPt;
    let angle = nearestPt ? Math.atan2(nearestPt.x - pos.x, nearestPt.z - pos.z) : 0;
    if (type === 'ferry_pier') {
      const waterDir = terrain.getWaterDirection(pos.x, pos.z, 28);
      if (waterDir) {
        angle = Math.atan2(waterDir.x, waterDir.z);
      }
    }

    if (spec.requiresRoad && !nearestGroundSegId) {
      return {
        valid: false,
        reason: '需鄰近地面道路興建',
        angle,
        nearestSegmentId: null,
        y,
      };
    }

    for (const existing of this.buildings.values()) {
      const minDist = (existing.size + spec.size) * 0.52 + 0.4;
      if (Math.hypot(existing.x - pos.x, existing.z - pos.z) < minDist) {
        return {
          valid: false,
          reason: '與既有公共設施重疊',
          angle,
          nearestSegmentId: nearestSegId,
          y,
        };
      }
    }

    if (treasury < spec.cost) {
      return {
        valid: false,
        reason: '資金不足',
        angle,
        nearestSegmentId: nearestSegId,
        y,
      };
    }

    const padBase = getFlatPadMetrics(type, terrain, pos, angle);
    return {
      valid: true,
      angle,
      nearestSegmentId: nearestSegId,
      ...(padBase ?? { y }),
    };
  }

  public placeService(
    pos: Vec2,
    type: ServiceType,
    roads: RoadGraph,
    terrain: TerrainData,
    zones: ZoneSystem,
    treasury: number,
  ): { ok: boolean; cost: number; building?: ServiceBuilding; reason?: string } {
    const check = this.validatePlacement(pos, type, roads, terrain, treasury);
    const spec = SERVICE_SPECS[type];
    if (!check.valid) {
      return { ok: false, cost: spec.cost, reason: check.reason };
    }

    const id = `svc_${this.nextSeq++}`;
    const building: ServiceBuilding = {
      id,
      type,
      x: pos.x,
      y: check.y,
      ...(check.foundationDepth !== undefined ? { foundationDepth: check.foundationDepth } : {}),
      z: pos.z,
      angle: check.angle,
      size: spec.size,
      nearestSegmentId: check.nearestSegmentId,
      ...(type === 'dome'
        ? {
            domeEvent: 'none' as DomeEventKind,
            domeEventTimer: 8,
            domeCrowdPhase: 'idle' as const,
            domeAttendance: 0,
            domeDispersalTimer: 0,
            domeNextEventIndex: 0,
            domeManualOverride: false,
          }
        : {}),
      ...(type === 'parking_lot'
        ? {
            parkedCars: [
              { slotIndex: 0, kind: 'sedan' as const, colorIndex: 0 },
              { slotIndex: 2, kind: 'suv' as const, colorIndex: 2 },
            ],
            parkingServed: 2,
          }
        : type === 'parking_garage'
          ? {
              parkedCars: [
                { slotIndex: 6, kind: 'sedan' as const, colorIndex: 1 },
                { slotIndex: 8, kind: 'suv' as const, colorIndex: 3 },
                { slotIndex: 9, kind: 'taxi' as const, colorIndex: 4 },
              ],
              parkingServed: 3,
            }
          : {}),
    };
    this.buildings.set(id, building);

    // Clear any overlapping zoned lots/buildings under the civic footprint
    const clearRadius = spec.size * 0.58 + 4.4;
    zones.paintZoneAt(pos, clearRadius, 'none');

    this.version += 1;
    this.recomputeCoverage(roads, terrain, zones);
    return { ok: true, cost: spec.cost, building };
  }

  public removeService(
    id: string,
    roads: RoadGraph,
    terrain: TerrainData,
    zones: ZoneSystem,
  ): { ok: boolean; refund: number } {
    const b = this.buildings.get(id);
    if (!b) return { ok: false, refund: 0 };
    const refund = Math.round(SERVICE_SPECS[b.type].cost * 0.5);
    this.buildings.delete(id);
    this.version += 1;
    this.recomputeCoverage(roads, terrain, zones);
    return { ok: true, refund };
  }

  public setDomeEvent(id: string, event: DomeEventKind): boolean {
    const b = this.buildings.get(id);
    if (!b || b.type !== 'dome') return false;
    const prevEvent = b.domeEvent ?? 'none';
    b.domeEvent = event;
    if (event === 'none') {
      b.domeManualOverride = false;
      b.domeEventTimer = 28;
      if (prevEvent !== 'none' || (b.domeAttendance ?? 0) > 10) {
        b.domeCrowdPhase = 'dispersing';
        b.domeDispersalTimer = 16;
      } else {
        b.domeCrowdPhase = 'idle';
        b.domeDispersalTimer = 0;
        b.domeAttendance = 0;
      }
    } else {
      b.domeManualOverride = true;
      b.domeEventTimer = 28;
      b.domeCrowdPhase = 'arriving';
      b.domeDispersalTimer = 0;
    }
    return true;
  }

  public tickDomeEvents(dt: number, hourOfDay = 12, population = 0): void {
    const eventCycle: DomeEventKind[] = ['concert', 'baseball', 'esports', 'expo'];
    const isNightCurfew = hourOfDay >= 23 || hourOfDay < 9;
    const canStartNewEvent = hourOfDay >= 9 && hourOfDay < 22;

    for (const b of this.buildings.values()) {
      if (b.type !== 'dome') continue;

      if (!b.domeEvent) {
        b.domeEvent = 'none';
        b.domeEventTimer = 8;
        b.domeCrowdPhase = 'idle';
        b.domeAttendance = 0;
        b.domeDispersalTimer = 0;
        b.domeNextEventIndex = 0;
        b.domeManualOverride = false;
      }

      // Late-night curfew (23:00–08:59): end non-manual events and stay closed overnight
      if (isNightCurfew && b.domeEvent !== 'none' && !b.domeManualOverride) {
        b.domeEvent = 'none';
        b.domeCrowdPhase = 'dispersing';
        b.domeDispersalTimer = 16;
        b.domeEventTimer = 24;
      }

      const targetAttendance = Math.min(12000, Math.max(120, Math.round(population * 0.48 + 180)));

      if (b.domeEvent !== 'none') {
        b.domeEventTimer = (b.domeEventTimer ?? 28) - dt;
        const currAtt = b.domeAttendance ?? 0;
        const rampRate = Math.max(25, targetAttendance / 8);
        b.domeAttendance = Math.min(targetAttendance, Math.round(currAtt + rampRate * dt));
        b.domeCrowdPhase = b.domeAttendance < targetAttendance * 0.8 ? 'arriving' : 'active';
        b.domeDispersalTimer = 0;

        if (b.domeEventTimer <= 0) {
          // Event ends -> enter dispersal phase so crowds visibly leave the dome
          b.domeEvent = 'none';
          b.domeManualOverride = false;
          b.domeCrowdPhase = 'dispersing';
          b.domeDispersalTimer = 16;
          b.domeEventTimer = 30;
        }
      } else {
        // No active event: either dispersing crowd from a just-ended event or resting idle
        if ((b.domeDispersalTimer ?? 0) > 0) {
          b.domeDispersalTimer = Math.max(0, (b.domeDispersalTimer ?? 0) - dt);
          b.domeCrowdPhase = 'dispersing';
          const drainRate = Math.max(30, targetAttendance / 12);
          b.domeAttendance = Math.max(0, Math.round((b.domeAttendance ?? 0) - drainRate * dt));
          if (b.domeDispersalTimer <= 0) {
            b.domeCrowdPhase = 'idle';
            b.domeAttendance = 0;
          }
        } else {
          b.domeCrowdPhase = 'idle';
          b.domeAttendance = 0;
        }

        // Only count down toward the next scheduled event during daytime/evening hours
        if (canStartNewEvent) {
          b.domeEventTimer = (b.domeEventTimer ?? 28) - dt;
          if (b.domeEventTimer <= 0) {
            const idx = (b.domeNextEventIndex ?? 0) % eventCycle.length;
            b.domeEvent = eventCycle[idx];
            b.domeNextEventIndex = (idx + 1) % eventCycle.length;
            b.domeEventTimer = 28;
            b.domeCrowdPhase = 'arriving';
            b.domeDispersalTimer = 0;
            b.domeManualOverride = false;
          }
        } else {
          // Overnight: keep closed and ready for daytime schedule
          b.domeEventTimer = Math.max(6, b.domeEventTimer ?? 12);
        }
      }
    }
  }

  public findServiceNear(pos: Vec2, maxDist = 5.4): ServiceBuilding | null {
    let best: ServiceBuilding | null = null;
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

  private computeRoadCoverageForTypes(
    types: ServiceType[],
    radius: number,
    roads: RoadGraph,
    seedNearbyGroundRoads = false,
  ): Map<string, number> {
    const cov = new Map<string, number>();
    if (radius <= 0 || roads.segments.size === 0) return cov;

    // Seed road-network Dijkstra from each matching civic building's attached segment
    const nodeDist = new Map<string, number>();
    const segSeedDist = new Map<string, number>();

    for (const b of this.buildings.values()) {
      if (!types.includes(b.type)) continue;
      let startSegId = b.nearestSegmentId;
      if (!startSegId || !roads.segments.has(startSegId)) {
        const near = roads.findSegmentNear({ x: b.x, z: b.z }, 28);
        startSegId = near ? near.id : null;
      }

      const seedSeg = (segId: string, baseD = 0) => {
        const seg = roads.segments.get(segId);
        if (!seg) return;
        segSeedDist.set(seg.id, Math.min(segSeedDist.get(seg.id) ?? Infinity, baseD));
        const halfLen = baseD + seg.length * 0.5;
        if (halfLen < (nodeDist.get(seg.startNodeId) ?? Infinity)) {
          nodeDist.set(seg.startNodeId, halfLen);
        }
        if (halfLen < (nodeDist.get(seg.endNodeId) ?? Infinity)) {
          nodeDist.set(seg.endNodeId, halfLen);
        }
      };

      if (startSegId) seedSeg(startSegId, 0);

      if (seedNearbyGroundRoads) {
        const nearGround = roads.findSegmentNear({ x: b.x, z: b.z }, 36);
        if (nearGround && nearGround.id !== startSegId) {
          seedSeg(nearGround.id, 10);
        }
      }
    }

    if (nodeDist.size === 0 && segSeedDist.size === 0) return cov;

    // Standard Dijkstra over RoadGraph nodes
    const visited = new Set<string>();
    const queue = Array.from(nodeDist.keys());

    while (queue.length > 0) {
      let bestIdx = 0;
      let bestDist = nodeDist.get(queue[0]) ?? Infinity;
      for (let i = 1; i < queue.length; i++) {
        const d = nodeDist.get(queue[i]) ?? Infinity;
        if (d < bestDist) {
          bestDist = d;
          bestIdx = i;
        }
      }
      const u = queue.splice(bestIdx, 1)[0];
      if (visited.has(u) || bestDist > radius) continue;
      visited.add(u);

      for (const seg of roads.getConnectedSegments(u)) {
        const v = seg.startNodeId === u ? seg.endNodeId : seg.startNodeId;
        const alt = bestDist + seg.length;
        if (alt <= radius && alt < (nodeDist.get(v) ?? Infinity)) {
          nodeDist.set(v, alt);
          if (!visited.has(v) && !queue.includes(v)) {
            queue.push(v);
          }
        }
      }
    }

    for (const seg of roads.segments.values()) {
      const seed = segSeedDist.get(seg.id);
      const dStart = nodeDist.get(seg.startNodeId) ?? Infinity;
      const dEnd = nodeDist.get(seg.endNodeId) ?? Infinity;
      const d = seed !== undefined ? seed : Math.min(dStart, dEnd) + seg.length * 0.25;
      if (d < radius) {
        cov.set(seg.id, clamp(1 - d / radius, 0, 1));
      }
    }

    return cov;
  }

  private computeUtilityReach(
    sources: ServiceBuilding[],
    roads: RoadGraph,
  ): Map<string, { strength: number; distance: number }> {
    const reach = new Map<string, { strength: number; distance: number }>();
    if (sources.length === 0 || roads.segments.size === 0) return reach;

    const nodeDist = new Map<string, number>();
    const nodeMaxRadius = new Map<string, number>();
    const segBestDist = new Map<string, { dist: number; maxR: number }>();

    for (const src of sources) {
      const directR = SERVICE_SPECS[src.type].utilityRadius ?? 95;
      const roadMaxR = directR * 1.35;

      for (const seg of roads.segments.values()) {
        const curve = roads.getSegmentCurve(seg);
        const hit = closestPointOnQuadBezier(curve.p0, curve.p1, curve.p2, { x: src.x, z: src.z }, 12);
        const d = Math.sqrt(hit.distSq);
        if (d <= directR) {
          const prev = segBestDist.get(seg.id);
          if (!prev || d < prev.dist) {
            segBestDist.set(seg.id, { dist: d, maxR: roadMaxR });
          }
          const endDist = d + seg.length * 0.5;
          if (endDist < (nodeDist.get(seg.startNodeId) ?? Infinity)) {
            nodeDist.set(seg.startNodeId, endDist);
            nodeMaxRadius.set(seg.startNodeId, Math.max(nodeMaxRadius.get(seg.startNodeId) ?? 0, roadMaxR));
          }
          if (endDist < (nodeDist.get(seg.endNodeId) ?? Infinity)) {
            nodeDist.set(seg.endNodeId, endDist);
            nodeMaxRadius.set(seg.endNodeId, Math.max(nodeMaxRadius.get(seg.endNodeId) ?? 0, roadMaxR));
          }
        }
      }
    }

    const visited = new Set<string>();
    const queue = Array.from(nodeDist.keys());

    while (queue.length > 0) {
      let bestIdx = 0;
      let bestDist = nodeDist.get(queue[0]) ?? Infinity;
      for (let i = 1; i < queue.length; i++) {
        const d = nodeDist.get(queue[i]) ?? Infinity;
        if (d < bestDist) {
          bestDist = d;
          bestIdx = i;
        }
      }
      const u = queue.splice(bestIdx, 1)[0];
      const maxR = nodeMaxRadius.get(u) ?? 120;
      if (visited.has(u) || bestDist > maxR) continue;
      visited.add(u);

      for (const seg of roads.getConnectedSegments(u)) {
        const v = seg.startNodeId === u ? seg.endNodeId : seg.startNodeId;
        const alt = bestDist + seg.length;
        if (alt <= maxR && alt < (nodeDist.get(v) ?? Infinity)) {
          nodeDist.set(v, alt);
          nodeMaxRadius.set(v, Math.max(nodeMaxRadius.get(v) ?? 0, maxR));
          if (!visited.has(v) && !queue.includes(v)) {
            queue.push(v);
          }
        }
      }
    }

    for (const seg of roads.segments.values()) {
      const direct = segBestDist.get(seg.id);
      const dStart = nodeDist.get(seg.startNodeId) ?? Infinity;
      const dEnd = nodeDist.get(seg.endNodeId) ?? Infinity;
      const nodeD = Math.min(dStart, dEnd) + seg.length * 0.25;
      const nodeMaxR =
        dStart <= dEnd
          ? (nodeMaxRadius.get(seg.startNodeId) ?? 120)
          : (nodeMaxRadius.get(seg.endNodeId) ?? 120);

      const bestD = direct ? Math.min(direct.dist, nodeD) : nodeD;
      const effMax = direct ? Math.max(direct.maxR, nodeMaxR) : nodeMaxR;
      if (bestD <= effMax) {
        reach.set(seg.id, {
          strength: clamp(1 - bestD / effMax, 0.15, 1),
          distance: bestD,
        });
      }
    }

    return reach;
  }

  public recomputeCoverage(
    roads: RoadGraph,
    terrain: TerrainData,
    zones: ZoneSystem,
    options?: { infiniteUtilities?: boolean; utilityRadiusMult?: number; utilitySupplyMult?: number },
  ): void {
    this.segmentCoverage.clear();
    this.segmentLandValue.clear();
    this.buildingUtilityStatus.clear();

    const infiniteUtilities = options?.infiniteUtilities ?? false;
    const utilityRadiusMult = options?.utilityRadiusMult ?? 1.0;
    const utilitySupplyMult = options?.utilitySupplyMult ?? 1.0;

    // Refresh nearestSegmentId attachments after road edits
    for (const b of this.buildings.values()) {
      const metro = b.type === 'metro_station';
      const attached = b.nearestSegmentId && roads.segments.get(b.nearestSegmentId);
      if (!attached || (attached.type === 'metro_track') !== metro) {
        const near = roads.findSegmentNear(b, 28, s => metro ? s.type === 'metro_track' :
          isGroundRoadType(s.type) || s.type === 'road_ramp');
        b.nearestSegmentId = near?.id ?? null;
      }
    }

    const fireCov = this.computeRoadCoverageForTypes(['fire'], SERVICE_SPECS.fire.coverageRadius, roads);
    const policeCov = this.computeRoadCoverageForTypes(['police'], SERVICE_SPECS.police.coverageRadius, roads);
    const clinicCov = this.computeRoadCoverageForTypes(['clinic'], SERVICE_SPECS.clinic.coverageRadius, roads);
    const hospitalCov = this.computeRoadCoverageForTypes(
      ['hospital'],
      SERVICE_SPECS.hospital.coverageRadius,
      roads,
    );
    const schoolCov = this.computeRoadCoverageForTypes(['school'], SERVICE_SPECS.school.coverageRadius, roads);
    const universityCov = this.computeRoadCoverageForTypes(
      ['university'],
      SERVICE_SPECS.university.coverageRadius,
      roads,
    );
    const parkCov = this.computeRoadCoverageForTypes(['park'], SERVICE_SPECS.park.coverageRadius, roads);
    const stadiumCov = this.computeRoadCoverageForTypes(
      ['stadium'],
      SERVICE_SPECS.stadium.coverageRadius,
      roads,
    );
    const cityHallCov = this.computeRoadCoverageForTypes(
      ['city_hall'],
      SERVICE_SPECS.city_hall.coverageRadius,
      roads,
    );
    const skyscraperCov = this.computeRoadCoverageForTypes(
      ['skyscraper'],
      SERVICE_SPECS.skyscraper.coverageRadius,
      roads,
    );
    const twinTowerCov = this.computeRoadCoverageForTypes(
      ['skyscraper_twin'],
      SERVICE_SPECS.skyscraper_twin.coverageRadius,
      roads,
    );
    const wasteCov = this.computeRoadCoverageForTypes(
      ['incinerator'],
      SERVICE_SPECS.incinerator.coverageRadius,
      roads,
    );
    const busCov = this.computeRoadCoverageForTypes(
      ['bus_stop', 'parking_lot', 'parking_garage'],
      SERVICE_SPECS.parking_garage.coverageRadius,
      roads,
    );
    const metroCov = this.computeRoadCoverageForTypes(
      ['metro_station'],
      SERVICE_SPECS.metro_station.coverageRadius,
      roads,
      true,
    );
    const pierCov = this.computeRoadCoverageForTypes(
      ['ferry_pier'],
      SERVICE_SPECS.ferry_pier.coverageRadius,
      roads,
      true,
    );
    const cableCarCov = this.computeRoadCoverageForTypes(
      ['cable_car_station'],
      SERVICE_SPECS.cable_car_station.coverageRadius,
      roads,
      true,
    );
    const helipadCov = this.computeRoadCoverageForTypes(
      ['helipad'],
      SERVICE_SPECS.helipad.coverageRadius,
      roads,
      true,
    );
    const airportCov = this.computeRoadCoverageForTypes(
      ['airport'],
      SERVICE_SPECS.airport.coverageRadius,
      roads,
    );
    const shopCov = this.computeRoadCoverageForTypes(['shop'], SERVICE_SPECS.shop.coverageRadius, roads);
    const convenienceCov = this.computeRoadCoverageForTypes(
      ['convenience_store'],
      SERVICE_SPECS.convenience_store.coverageRadius,
      roads,
    );

    const powerNeed = (b: Building) => 3 + b.level * 2;
    const powerSources: ServiceBuilding[] = [];
    const waterProducers: ServiceBuilding[] = [];
    const waterStorageTowers: ServiceBuilding[] = [];
    let powerSupply = 25;
    let waterSupply = 25;
    let waterStorage = 0;
    let wasteCapacity = 30;
    let powerDemand = 0;
    let waterDemand = 0;
    let wasteProduced = 0;

    for (const s of this.buildings.values()) {
      const spec = SERVICE_SPECS[s.type];
      if (spec.powerOutput > 0) powerSources.push(s);
      if (spec.waterOutput > 0) waterProducers.push(s);
      if ((spec.waterStorage ?? 0) > 0) {
        waterStorageTowers.push(s);
        waterStorage += spec.waterStorage ?? 0;
      }
      powerSupply += spec.powerOutput;
      waterSupply += spec.waterOutput;
      wasteCapacity += spec.wasteOutput ?? 0;
      powerDemand += s.type === 'desalination_plant' ? 14 : s.type === 'moisture_collector' ? 6 : 3;
      waterDemand += 2;
      wasteProduced += 1;
    }

    // Water towers store & distribute water once actual water producers exist, but cannot produce water on their own
    const waterSources: ServiceBuilding[] =
      waterProducers.length > 0 ? [...waterProducers, ...waterStorageTowers] : [];

    const facilityDemand = powerDemand;
    for (const b of zones.buildings.values()) {
      powerDemand += powerNeed(b);
      waterDemand += 3 + b.level * 2;
      wasteProduced += 2 + b.level * 2;
    }

    if (utilitySupplyMult > 1.0) {
      powerSupply = Math.round(powerSupply * utilitySupplyMult);
      waterSupply = Math.round(waterSupply * utilitySupplyMult);
    }

    if (infiniteUtilities) {
      powerSupply = Math.max(powerSupply, powerDemand + 9999);
      waterSupply = Math.max(waterSupply, waterDemand + 9999);
      wasteCapacity = Math.max(wasteCapacity, wasteProduced + 9999);
    }

    const powerReach = this.computeUtilityReach(powerSources, roads);
    const waterReach = this.computeUtilityReach(waterSources, roads);

    // Per-building power & water allocation so shortages pinpoint exact districts/buildings
    const segHasUnpowered = new Set<string>();
    const segHasUnwatered = new Set<string>();
    let unpoweredCount = 0;
    let unwateredCount = 0;

    const getBuildingMinDistToSources = (b: Building, sources: ServiceBuilding[]): number => {
      let minD = Infinity;
      for (const s of sources) {
        const d = Math.hypot(b.x - s.x, b.z - s.z);
        const r = (SERVICE_SPECS[s.type].utilityRadius ?? 95) * utilityRadiusMult;
        if (d <= r && d < minD) minD = d;
      }
      return minD;
    };

    const allocStatus = new Map<string, BuildingUtilityStatus>();
    for (const b of zones.buildings.values()) {
      allocStatus.set(b.id, { hasPower: true, hasWater: true });
    }

    if (!infiniteUtilities) {
      const buildingList = Array.from(zones.buildings.values());

      // Power allocation
      const powerInReach: Array<{ b: Building; segId: string | null; dist: number }> = [];
      for (const b of buildingList) {
        const lot = zones.lots.get(b.lotId);
        const segId = lot?.segmentId ?? null;
        if (powerSources.length === 0) {
          powerInReach.push({ b, segId, dist: Math.hypot(b.x, b.z) });
        } else {
          const segDist = segId ? powerReach.get(segId)?.distance : undefined;
          const directDist = getBuildingMinDistToSources(b, powerSources);
          const minDist = Math.min(segDist ?? Infinity, directDist);
          if (Number.isFinite(minDist)) {
            powerInReach.push({ b, segId, dist: minDist });
          } else {
            const st = allocStatus.get(b.id)!;
            st.hasPower = false;
            st.powerReason = 'no_coverage';
            unpoweredCount += 1;
            if (segId) segHasUnpowered.add(segId);
          }
        }
      }
      powerInReach.sort((a, b) => a.dist - b.dist);
      let remPower = Math.max(0, powerSupply - facilityDemand);
      for (const entry of powerInReach) {
        const need = powerNeed(entry.b);
        if (remPower >= need) {
          remPower -= need;
        } else {
          const st = allocStatus.get(entry.b.id)!;
          st.hasPower = false;
          st.powerReason = 'overload';
          unpoweredCount += 1;
          if (entry.segId) segHasUnpowered.add(entry.segId);
        }
      }

      // Water allocation
      const waterInReach: Array<{ b: Building; segId: string | null; dist: number }> = [];
      for (const b of buildingList) {
        const lot = zones.lots.get(b.lotId);
        const segId = lot?.segmentId ?? null;
        if (waterSources.length === 0) {
          waterInReach.push({ b, segId, dist: Math.hypot(b.x, b.z) });
        } else {
          const segDist = segId ? waterReach.get(segId)?.distance : undefined;
          const directDist = getBuildingMinDistToSources(b, waterSources);
          const minDist = Math.min(segDist ?? Infinity, directDist);
          if (Number.isFinite(minDist)) {
            waterInReach.push({ b, segId, dist: minDist });
          } else {
            const st = allocStatus.get(b.id)!;
            st.hasWater = false;
            st.waterReason = 'no_coverage';
            unwateredCount += 1;
            if (segId) segHasUnwatered.add(segId);
          }
        }
      }
      waterInReach.sort((a, b) => a.dist - b.dist);
      let remWater = Math.max(0, waterSupply - this.buildings.size * 2);
      for (const entry of waterInReach) {
        const need = 3 + entry.b.level * 2;
        if (remWater >= need) {
          remWater -= need;
        } else {
          const st = allocStatus.get(entry.b.id)!;
          st.hasWater = false;
          st.waterReason = 'overload';
          unwateredCount += 1;
          if (entry.segId) segHasUnwatered.add(entry.segId);
        }
      }
    }

    for (const [id, st] of allocStatus) {
      this.buildingUtilityStatus.set(id, st);
    }

    // Collect industrial & polluting service positions for local land-value penalty
    const polluters: Array<{ x: number; z: number; radius: number; penalty: number }> = [];
    for (const b of zones.buildings.values()) {
      if (b.zone === 'industrial') {
        polluters.push({ x: b.x, z: b.z, radius: 28, penalty: 14 });
      }
    }
    for (const s of this.buildings.values()) {
      const pr = SERVICE_SPECS[s.type].pollutionRadius;
      if (pr && pr > 0) {
        polluters.push({ x: s.x, z: s.z, radius: pr, penalty: 18 });
      }
    }

    for (const seg of roads.segments.values()) {
      const transit = Math.max(
        busCov.get(seg.id) ?? 0,
        metroCov.get(seg.id) ?? 0,
        pierCov.get(seg.id) ?? 0,
        cableCarCov.get(seg.id) ?? 0,
        helipadCov.get(seg.id) ?? 0,
        airportCov.get(seg.id) ?? 0,
      );
      const healthcare = Math.max(clinicCov.get(seg.id) ?? 0, hospitalCov.get(seg.id) ?? 0);
      const education = Math.max(schoolCov.get(seg.id) ?? 0, universityCov.get(seg.id) ?? 0);
      const recreation = Math.max(
        parkCov.get(seg.id) ?? 0,
        stadiumCov.get(seg.id) ?? 0,
        cityHallCov.get(seg.id) ?? 0,
        skyscraperCov.get(seg.id) ?? 0,
        twinTowerCov.get(seg.id) ?? 0,
        (shopCov.get(seg.id) ?? 0) * 0.75,
        (convenienceCov.get(seg.id) ?? 0) * 0.85,
      );

      let segPower = 1;
      let segWater = 1;
      if (!infiniteUtilities) {
        if (segHasUnpowered.has(seg.id)) {
          segPower = 0;
        } else if (powerSources.length > 0) {
          segPower = powerReach.get(seg.id)?.strength ?? 0;
        } else {
          segPower = powerDemand > powerSupply ? 0.35 : 0.85;
        }

        if (segHasUnwatered.has(seg.id)) {
          segWater = 0;
        } else if (waterSources.length > 0) {
          segWater = waterReach.get(seg.id)?.strength ?? 0;
        } else {
          segWater = waterDemand > waterSupply ? 0.35 : 0.85;
        }
      }

      const cov: SegmentCoverage = {
        fire: fireCov.get(seg.id) ?? 0,
        police: policeCov.get(seg.id) ?? 0,
        clinic: healthcare,
        education,
        park: recreation,
        transit,
        waste: wasteCov.get(seg.id) ?? 0,
        power: segPower,
        water: segWater,
      };
      this.segmentCoverage.set(seg.id, cov);

      const n1 = roads.nodes.get(seg.startNodeId);
      const n2 = roads.nodes.get(seg.endNodeId);
      const midX = n1 && n2 ? (n1.x + n2.x) * 0.5 : 0;
      const midZ = n1 && n2 ? (n1.z + n2.z) * 0.5 : 0;

      let lv = 40;
      if (terrain.isNearWater(midX, midZ, 22)) lv += 16;

      lv +=
        cov.park * 24 +
        cov.clinic * 12 +
        cov.education * 12 +
        cov.police * 10 +
        cov.fire * 8 +
        (metroCov.get(seg.id) ?? 0) * 18 +
        (pierCov.get(seg.id) ?? 0) * 11 +
        (cableCarCov.get(seg.id) ?? 0) * 14 +
        (airportCov.get(seg.id) ?? 0) * 14 +
        (cityHallCov.get(seg.id) ?? 0) * 14 +
        (skyscraperCov.get(seg.id) ?? 0) * 16 +
        (twinTowerCov.get(seg.id) ?? 0) * 20 +
        (shopCov.get(seg.id) ?? 0) * 10 +
        (convenienceCov.get(seg.id) ?? 0) * 12 +
        (busCov.get(seg.id) ?? 0) * 7;

      for (const p of polluters) {
        if (Math.hypot(p.x - midX, p.z - midZ) < p.radius) {
          lv -= p.penalty;
          break;
        }
      }

      this.segmentLandValue.set(seg.id, Math.round(clamp(lv, 10, 100)));
    }

    this.utilities = {
      powerSupply,
      powerDemand,
      waterSupply,
      waterDemand,
      waterStorage,
      wasteCapacity,
      wasteProduced,
      unpoweredCount,
      unwateredCount,
    };
  }

  public getAverageSegmentCoverage(segmentId: string): number {
    const cov = this.segmentCoverage.get(segmentId);
    if (!cov) return 0;
    return (cov.fire + cov.police + cov.clinic + cov.education + cov.park + cov.transit) / 6;
  }

  /**
   * Computes external R/C/I demand lift generated by major transit hubs,
   * universities, and iconic landmarks so growing cities never plateau in a closed loop.
   */
  public computeExternalDemandBoost(): { residential: number; commercial: number; industrial: number } {
    let r = 0;
    let c = 0;
    let i = 0;
    for (const s of this.buildings.values()) {
      switch (s.type) {
        case 'airport':
          r += 0.1;
          c += 0.18;
          i += 0.12;
          break;
        case 'ferry_pier':
          r += 0.05;
          c += 0.07;
          i += 0.05;
          break;
        case 'university':
          r += 0.09;
          c += 0.1;
          i += 0.12;
          break;
        case 'school':
          r += 0.05;
          break;
        case 'stadium':
          r += 0.06;
          c += 0.12;
          break;
        case 'city_hall':
          r += 0.06;
          c += 0.08;
          i += 0.04;
          break;
        case 'skyscraper':
        case 'skyscraper_twin':
          r += 0.07;
          c += 0.12;
          break;
        case 'bus_stop':
        case 'parking_lot':
        case 'parking_garage':
        case 'cable_car_station':
        case 'helipad':
          r += 0.025;
          c += 0.03;
          break;
        default:
          break;
      }
    }
    return {
      residential: Math.min(0.32, r),
      commercial: Math.min(0.36, c),
      industrial: Math.min(0.32, i),
    };
  }

  public computeHappiness(
    taxRates: TaxRates,
    avgCongestion: number,
    extraPenalty = 0,
  ): number {
    let covSum = 0;
    let transitSum = 0;
    for (const cov of this.segmentCoverage.values()) {
      covSum += (cov.fire + cov.police + cov.clinic + cov.education + cov.park) * 0.2;
      transitSum += cov.transit;
    }
    const segCount = this.segmentCoverage.size;
    const avgCov = segCount > 0 ? covSum / segCount : 0;
    const avgTransit = segCount > 0 ? transitSum / segCount : 0;

    let utilityMod = 6;
    if (this.utilities.powerDemand > this.utilities.powerSupply) {
      const ratio =
        (this.utilities.powerDemand - this.utilities.powerSupply) /
        Math.max(1, this.utilities.powerDemand);
      utilityMod -= Math.min(14, ratio * 24);
    } else if (this.utilities.unpoweredCount > 0) {
      utilityMod -= Math.min(8, this.utilities.unpoweredCount * 1.2);
    }
    if (this.utilities.waterDemand > this.utilities.waterSupply) {
      const ratio =
        (this.utilities.waterDemand - this.utilities.waterSupply) /
        Math.max(1, this.utilities.waterDemand);
      utilityMod -= Math.min(14, ratio * 24);
    } else if (this.utilities.unwateredCount > 0) {
      utilityMod -= Math.min(8, this.utilities.unwateredCount * 1.2);
    }
    if (this.utilities.wasteProduced > this.utilities.wasteCapacity) {
      const ratio =
        (this.utilities.wasteProduced - this.utilities.wasteCapacity) /
        Math.max(1, this.utilities.wasteProduced);
      utilityMod -= Math.min(12, ratio * 20);
    }

    const avgTax = (taxRates.residential + taxRates.commercial + taxRates.industrial) / 3;
    const taxMod = (9 - avgTax) * 2.2;
    const trafficPenalty = avgCongestion * 12;

    const score =
      70 + avgCov * 18 + avgTransit * 8 + utilityMod + taxMod - trafficPenalty - extraPenalty;
    return Math.round(clamp(score, 10, 100));
  }

  public refreshElevations(terrain: TerrainData): void {
    if (this.buildings.size === 0) return;
    for (const b of this.buildings.values()) {
      const padBase = getFlatPadMetrics(b.type, terrain, b, b.angle);
      if (padBase) Object.assign(b, padBase);
      else b.y = terrain.getHeightAt(b.x, b.z);
    }
    this.version += 1;
  }

  public clear(roads: RoadGraph, terrain: TerrainData, zones: ZoneSystem): void {
    this.buildings.clear();
    this.nextSeq = 1;
    this.version += 1;
    this.recomputeCoverage(roads, terrain, zones);
  }

  public serialize(): ServiceBuilding[] {
    return structuredClone(Array.from(this.buildings.values()));
  }

  public loadSnapshot(
    items: ServiceBuilding[],
    roads: RoadGraph,
    terrain: TerrainData,
    zones: ZoneSystem,
  ): void {
    this.buildings.clear();
    let maxSeq = 0;
    for (const item of items) {
      const building = { ...item };
      const padBase = getFlatPadMetrics(item.type, terrain, item, item.angle);
      if (padBase) Object.assign(building, padBase);
      this.buildings.set(item.id, building);
      const m = /^svc_(\d+)$/.exec(item.id);
      if (m) maxSeq = Math.max(maxSeq, Number(m[1]));
    }
    this.nextSeq = maxSeq + 1;
    this.version += 1;
    this.recomputeCoverage(roads, terrain, zones);
  }
}
