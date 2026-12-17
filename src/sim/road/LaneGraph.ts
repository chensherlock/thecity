import type { TerrainData } from '../TerrainData';
import { evalQuadBezier, evalQuadBezierTangent } from './BezierMath';
import { getNodeDeckY, getRoadDeckSampleY } from './RoadElevation';
import type { RoadGraph } from './RoadGraph';
import { BRIDGE_STYLE_SPECS, ROAD_SPECS, type RoadType, type Vec2 } from './RoadTypes';

export interface LaneSample {
  x: number;
  y: number;
  z: number;
  dist: number;
  /** Three.js Y-rotation angle so local +Z faces travel direction */
  angle: number;
  /** Three.js X-rotation pitch angle in YXZ order (negative tilts local +Z nose upward) */
  pitch: number;
}

export interface DirectedLane {
  id: string;
  kind: 'segment' | 'connector';
  isMetro: boolean;
  segmentId?: string;
  nodeId?: string;
  fromNodeId?: string;
  toNodeId?: string;
  direction?: 1 | -1;
  laneIndex?: number;
  speedLimit: number;
  length: number;
  startPoint: Vec2;
  endPoint: Vec2;
  samples: LaneSample[];
  outgoing: string[];
  incoming: string[];
  incidentDelay?: number;
  congestion: number;
}

const LANE_OFFSETS: Record<RoadType, number[]> = {
  road_2lane: [1.25],
  road_4lane: [1.15, 3.45],
  road_bridge: [1.1, 2.85],
  road_elevated: [1.15, 3.1],
  road_ramp: [1.25],
  road_tunnel: [1.45],
  road_mountain_tunnel: [1.45],
  metro_track: [1.25],
};

function wrapAngleDiff(target: number, source: number): number {
  let diff = target - source;
  while (diff > Math.PI) diff -= Math.PI * 2;
  while (diff < -Math.PI) diff += Math.PI * 2;
  return diff;
}

export function sampleLaneAt(
  lane: DirectedLane,
  dist: number,
): { x: number; y: number; z: number; angle: number; pitch: number } {
  const samples = lane.samples;
  if (samples.length === 0) {
    return { x: lane.startPoint.x, y: 2.34, z: lane.startPoint.z, angle: 0, pitch: 0 };
  }
  if (dist <= 0) {
    const s = samples[0];
    return { x: s.x, y: s.y, z: s.z, angle: s.angle, pitch: s.pitch };
  }
  const last = samples[samples.length - 1];
  if (dist >= last.dist) {
    return { x: last.x, y: last.y, z: last.z, angle: last.angle, pitch: last.pitch };
  }

  let lo = 0;
  let hi = samples.length - 1;
  while (lo + 1 < hi) {
    const mid = (lo + hi) >> 1;
    if (samples[mid].dist <= dist) {
      lo = mid;
    } else {
      hi = mid;
    }
  }

  const a = samples[lo];
  const b = samples[hi];
  const span = b.dist - a.dist;
  const f = span > 1e-5 ? (dist - a.dist) / span : 0;
  const angle = a.angle + wrapAngleDiff(b.angle, a.angle) * f;
  const pitch = a.pitch + (b.pitch - a.pitch) * f;
  return {
    x: a.x + (b.x - a.x) * f,
    y: a.y + (b.y - a.y) * f,
    z: a.z + (b.z - a.z) * f,
    angle,
    pitch,
  };
}

function buildCurveSamples(
  p0: Vec2,
  p1: Vec2,
  p2: Vec2,
  startY = 2.34,
  endY = 2.34,
  midY?: number,
): { samples: LaneSample[]; length: number } {
  const approxLen = Math.hypot(p2.x - p0.x, p2.z - p0.z) + Math.hypot(p1.x - p0.x, p1.z - p0.z);
  const steps = Math.max(6, Math.ceil(approxLen / 2.0));
  const samples: LaneSample[] = [];
  const avgEndY = (startY + endY) * 0.5;
  const controlY = midY !== undefined ? 2 * midY - avgEndY : avgEndY;
  let accum = 0;
  let prev = p0;

  for (let i = 0; i <= steps; i++) {
    const t = i / steps;
    const omt = 1 - t;
    const pt = evalQuadBezier(p0, p1, p2, t);
    const tan = evalQuadBezierTangent(p0, p1, p2, t);
    if (i > 0) {
      accum += Math.hypot(pt.x - prev.x, pt.z - prev.z);
    }
    samples.push({
      x: pt.x,
      y: omt * omt * startY + 2 * omt * t * controlY + t * t * endY,
      z: pt.z,
      dist: accum,
      angle: Math.atan2(tan.x, tan.z),
      pitch: 0,
    });
    prev = pt;
  }

  for (let i = 0; i < samples.length; i++) {
    const a = samples[Math.max(0, i - 1)];
    const b = samples[Math.min(samples.length - 1, i + 1)];
    const ds = Math.max(0.05, b.dist - a.dist);
    samples[i].pitch = -Math.atan2(b.y - a.y, ds);
  }

  return { samples, length: accum };
}

function computeIntersectionControl(
  inPoint: Vec2,
  inDir: Vec2,
  outPoint: Vec2,
  outDir: Vec2,
  nodeCenter: Vec2,
): Vec2 {
  const det = inDir.x * outDir.z - inDir.z * outDir.x;
  if (Math.abs(det) > 0.15) {
    const dx = outPoint.x - inPoint.x;
    const dz = outPoint.z - inPoint.z;
    const t = (dx * outDir.z - dz * outDir.x) / det;
    const s = (inDir.x * dz - inDir.z * dx) / det;
    if (t > 0 && t < 18 && s > 0 && s < 18) {
      const ix = inPoint.x + inDir.x * t;
      const iz = inPoint.z + inDir.z * t;
      if (Math.hypot(ix - nodeCenter.x, iz - nodeCenter.z) < 16) {
        return { x: ix, z: iz };
      }
    }
  }
  return {
    x: (inPoint.x + outPoint.x) * 0.5,
    z: (inPoint.z + outPoint.z) * 0.5,
  };
}

export class LaneGraph {
  public readonly lanes = new Map<string, DirectedLane>();
  public readonly lanesBySegment = new Map<string, string[]>();
  public readonly segmentMidpoints = new Map<string, Vec2>();
  public builtRoadVersion = -1;

  public rebuild(roads: RoadGraph, terrain?: TerrainData): void {
    this.lanes.clear();
    this.lanesBySegment.clear();
    this.segmentMidpoints.clear();
    this.builtRoadVersion = roads.version;

    if (roads.segments.size === 0) return;

    const nodeSetback = new Map<string, number>();
    const nodeDegree = new Map<string, number>();
    for (const [nodeId] of roads.nodes) {
      const connected = roads.getConnectedSegments(nodeId);
      nodeDegree.set(nodeId, connected.length);
      if (connected.length >= 2) {
        let maxHalf = 0;
        for (const s of connected) {
          maxHalf = Math.max(maxHalf, ROAD_SPECS[s.type].totalWidth * 0.5);
        }
        const setback =
          connected.length === 2
            ? Math.max(2.4, Math.min(4.0, maxHalf * 0.62))
            : maxHalf * 1.15;
        nodeSetback.set(nodeId, setback);
      } else {
        nodeSetback.set(nodeId, 0);
      }
    }

    const incomingAtNode = new Map<string, Array<{ lane: DirectedLane; endDir: Vec2 }>>();
    const outgoingAtNode = new Map<string, Array<{ lane: DirectedLane; startDir: Vec2 }>>();
    for (const [nodeId] of roads.nodes) {
      incomingAtNode.set(nodeId, []);
      outgoingAtNode.set(nodeId, []);
    }

    for (const seg of roads.segments.values()) {
      const curve = roads.getSegmentCurve(seg);
      const spec = ROAD_SPECS[seg.type];
      const offsets = LANE_OFFSETS[seg.type];
      const segLaneIds: string[] = [];

      this.segmentMidpoints.set(seg.id, evalQuadBezier(curve.p0, curve.p1, curve.p2, 0.5));

      const startSetback = Math.min(seg.length * 0.34, nodeSetback.get(seg.startNodeId) ?? 0);
      const endSetback = Math.min(seg.length * 0.34, nodeSetback.get(seg.endNodeId) ?? 0);

      const tStart = seg.length > 1e-3 ? startSetback / seg.length : 0;
      const tEnd = seg.length > 1e-3 ? 1 - endSetback / seg.length : 1;
      if (tEnd <= tStart + 0.02) {
        this.lanesBySegment.set(seg.id, segLaneIds);
        continue;
      }

      const trimmedLen = seg.length * (tEnd - tStart);
      const steps = Math.max(8, Math.ceil(trimmedLen / 1.8));
      const totalHalfW = spec.totalWidth * 0.5;

      for (let laneIdx = 0; laneIdx < offsets.length; laneIdx++) {
        const offset = offsets[laneIdx];

        for (const dir of [1, -1] as const) {
          if (seg.oneWay && seg.oneWay !== dir) continue;
          const laneId = `${seg.id}_d${dir}_l${laneIdx}`;
          const samples: LaneSample[] = [];
          let accum = 0;
          let prevPt: Vec2 | null = null;
          let firstDir: Vec2 = { x: 1, z: 0 };
          let lastDir: Vec2 = { x: 1, z: 0 };

          for (let i = 0; i <= steps; i++) {
            const frac = i / steps;
            const t = dir === 1 ? tStart + (tEnd - tStart) * frac : tEnd - (tEnd - tStart) * frac;
            const basePt = evalQuadBezier(curve.p0, curve.p1, curve.p2, t);
            const rawTan = evalQuadBezierTangent(curve.p0, curve.p1, curve.p2, t);

            // Right-hand side of travel direction
            const travelX = rawTan.x * dir;
            const travelZ = rawTan.z * dir;
            const rightX = -travelZ;
            const rightZ = travelX;
            const segRx = -rawTan.z;
            const segRz = rawTan.x;

            const px = basePt.x + rightX * offset;
            const pz = basePt.z + rightZ * offset;
            const py = terrain
              ? getRoadDeckSampleY(seg, t, basePt, segRx, segRz, roads, terrain, totalHalfW)
              : 2.34;

            if (prevPt) {
              accum += Math.hypot(px - prevPt.x, pz - prevPt.z);
            }
            if (i === 0) firstDir = { x: travelX, z: travelZ };
            if (i === steps) lastDir = { x: travelX, z: travelZ };

            samples.push({
              x: px,
              y: py,
              z: pz,
              dist: accum,
              angle: Math.atan2(travelX, travelZ),
              pitch: 0,
            });
            prevPt = { x: px, z: pz };
          }

          for (let i = 0; i < samples.length; i++) {
            const a = samples[Math.max(0, i - 1)];
            const b = samples[Math.min(samples.length - 1, i + 1)];
            const ds = Math.max(0.05, b.dist - a.dist);
            samples[i].pitch = -Math.atan2(b.y - a.y, ds);
          }

          const fromNodeId = dir === 1 ? seg.startNodeId : seg.endNodeId;
          const toNodeId = dir === 1 ? seg.endNodeId : seg.startNodeId;
          const startPoint = { x: samples[0].x, z: samples[0].z };
          const endPoint = {
            x: samples[samples.length - 1].x,
            z: samples[samples.length - 1].z,
          };

          const lane: DirectedLane = {
            id: laneId,
            kind: 'segment',
            isMetro: seg.type === 'metro_track',
            segmentId: seg.id,
            fromNodeId,
            toNodeId,
            direction: dir,
            laneIndex: laneIdx,
            speedLimit:
              Math.round(
                spec.speedLimit *
                  (seg.bridgeStyle ? BRIDGE_STYLE_SPECS[seg.bridgeStyle].speedMultiplier : 1) *
                  10,
              ) / 10,
            length: Math.max(0.5, accum),
            startPoint,
            endPoint,
            samples,
            outgoing: [],
            incoming: [],
            congestion: 0,
          };

          this.lanes.set(laneId, lane);
          segLaneIds.push(laneId);
          outgoingAtNode.get(fromNodeId)?.push({ lane, startDir: firstDir });
          incomingAtNode.get(toNodeId)?.push({ lane, endDir: lastDir });
        }
      }

      this.lanesBySegment.set(seg.id, segLaneIds);
    }

    // Build intersection turn connectors & dead-end U-turns
    for (const [nodeId, node] of roads.nodes) {
      const deg = nodeDegree.get(nodeId) ?? 0;
      const inList = incomingAtNode.get(nodeId) ?? [];
      const outList = outgoingAtNode.get(nodeId) ?? [];
      const hubY = terrain ? getNodeDeckY(nodeId, roads, terrain) : undefined;

      for (const inc of inList) {
        const source = roads.segments.get(inc.lane.segmentId!)!;
        const banned = source.bannedTurns?.[nodeId === source.startNodeId ? 'start' : 'end'];
        for (const out of outList) {
          if (inc.lane.isMetro !== out.lane.isMetro) continue;
          if (banned?.includes(out.lane.segmentId!)) continue;
          if (deg >= 2) {
            if (inc.lane.segmentId === out.lane.segmentId) continue;
            // When 4-lane meets 2-lane, map outer/inner lanes cleanly without N*M explosion
            const inCount = this.countSameSegDir(inList, inc.lane.segmentId!);
            const outCount = this.countSameSegDir(outList, out.lane.segmentId!);
            if (inCount === outCount && inc.lane.laneIndex !== out.lane.laneIndex) {
              continue;
            }
          } else {
            // Dead-end U-turn: only connect same segment opposite direction
            if (inc.lane.segmentId !== out.lane.segmentId) continue;
            if (inc.lane.laneIndex !== out.lane.laneIndex) continue;
          }

          const p0 = inc.lane.endPoint;
          const p2 = out.lane.startPoint;
          const span = Math.hypot(p2.x - p0.x, p2.z - p0.z);
          const uTurnExt = Math.max(2.4, span * 0.65);
          const p1 =
            deg >= 2
              ? computeIntersectionControl(p0, inc.endDir, p2, out.startDir, {
                  x: node.x,
                  z: node.z,
                })
              : {
                  x: (p0.x + p2.x) * 0.5 + inc.endDir.x * uTurnExt,
                  z: (p0.z + p2.z) * 0.5 + inc.endDir.z * uTurnExt,
                };

          const startY = inc.lane.samples[inc.lane.samples.length - 1]?.y ?? 2.34;
          const endY = out.lane.samples[0]?.y ?? 2.34;
          const safeHubY = hubY !== undefined ? Math.max(hubY, Math.max(startY, endY)) : undefined;
          const { samples, length } = buildCurveSamples(p0, p1, p2, startY, endY, safeHubY);
          const connId = `c_${nodeId}_${inc.lane.id}__${out.lane.id}`;
          const conn: DirectedLane = {
            id: connId,
            kind: 'connector',
            isMetro: inc.lane.isMetro,
            nodeId,
            speedLimit: Math.min(inc.lane.speedLimit, out.lane.speedLimit, 10),
            length: Math.max(0.5, length),
            startPoint: p0,
            endPoint: p2,
            samples,
            outgoing: [out.lane.id],
            incoming: [inc.lane.id],
            congestion: 0,
          };

          this.lanes.set(connId, conn);
          inc.lane.outgoing.push(connId);
          out.lane.incoming.push(connId);
        }
      }
    }
  }

  private countSameSegDir(
    list: Array<{ lane: DirectedLane }>,
    segmentId: string,
  ): number {
    let count = 0;
    for (const item of list) {
      if (item.lane.segmentId === segmentId) count += 1;
    }
    return count;
  }
}
