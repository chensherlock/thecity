import type { TerrainData } from '../TerrainData';
import { approxQuadBezierLength, evalQuadBezier } from './BezierMath';
import { isGroundRoadType, isTunnelRoadType } from './RoadElevation';
import type { RoadGraph } from './RoadGraph';
import { ROAD_SPECS, type RoadType, type Vec2 } from './RoadTypes';

export interface RoadRouteSegmentSpec {
  start: Vec2;
  control: Vec2;
  end: Vec2;
  roadType: RoadType;
  bridgeHeightOffset?: number;
  length: number;
  cost: number;
  isBridge: boolean;
}

export type RouteOptionKind =
  | 'curved_detour'
  | 'multi_segment'
  | 'mountain_tunnel'
  | 'underground_tunnel'
  | 'downgrade_road';

export interface RoadRouteSuggestion {
  id: string;
  kind: RouteOptionKind;
  label: string;
  tag: string;
  colorHex: number;
  segments: RoadRouteSegmentSpec[];
  totalLength: number;
  totalCost: number;
  affordable: boolean;
  summary: string;
}

const SUGGESTION_COLORS = [0x22d3ee, 0x4ade80, 0xfbbf24, 0xc084fc];
const UNLIMITED_BUDGET = 999_999_999;

interface GridNode {
  gx: number;
  gz: number;
  g: number;
  f: number;
  parent: number;
}

function findNearestDryEndpoint(
  pt: Vec2,
  terrain: TerrainData,
): Vec2 {
  const bound = terrain.halfSize - 12;
  const h0 = terrain.getHeightAt(pt.x, pt.z);
  if (h0 >= terrain.waterLevel + 0.35 && Math.abs(pt.x) <= bound && Math.abs(pt.z) <= bound) {
    return pt;
  }
  for (const r of [6, 12, 18, 26]) {
    for (let k = 0; k < 12; k++) {
      const ang = (k * Math.PI * 2) / 12;
      const cx = Math.max(-bound, Math.min(bound, pt.x + Math.cos(ang) * r));
      const cz = Math.max(-bound, Math.min(bound, pt.z + Math.sin(ang) * r));
      if (terrain.getHeightAt(cx, cz) >= terrain.waterLevel + 0.42) {
        return { x: cx, z: cz };
      }
    }
  }
  return pt;
}

function validateSegment(
  start: Vec2,
  control: Vec2,
  end: Vec2,
  roadType: RoadType,
  roads: RoadGraph,
  terrain: TerrainData,
  bridgeHeightOffset: number,
): RoadRouteSegmentSpec | null {
  const check = roads.validateDraft(start, control, end, roadType, terrain, UNLIMITED_BUDGET);
  if (!check.valid) return null;
  return {
    start: { ...start },
    control: { ...control },
    end: { ...end },
    roadType,
    bridgeHeightOffset: isGroundRoadType(roadType) ? bridgeHeightOffset : 0,
    length: check.length,
    cost: check.cost,
    isBridge: check.isBridge,
  };
}

function findAStarPolyline(
  start: Vec2,
  end: Vec2,
  terrain: TerrainData,
): Vec2[] | null {
  const dist = Math.hypot(end.x - start.x, end.z - start.z);
  if (dist < 10) return null;

  const cellSize = Math.max(10, Math.min(16, dist / 12));
  const pad = 64;
  const bound = terrain.halfSize - 11;
  const minX = Math.max(-bound, Math.min(start.x, end.x) - pad);
  const maxX = Math.min(bound, Math.max(start.x, end.x) + pad);
  const minZ = Math.max(-bound, Math.min(start.z, end.z) - pad);
  const maxZ = Math.min(bound, Math.max(start.z, end.z) + pad);

  const cols = Math.max(4, Math.floor((maxX - minX) / cellSize) + 1);
  const rows = Math.max(4, Math.floor((maxZ - minZ) / cellSize) + 1);
  if (cols * rows > 2500) return null;

  const toGrid = (p: Vec2) => ({
    gx: Math.max(0, Math.min(cols - 1, Math.round((p.x - minX) / cellSize))),
    gz: Math.max(0, Math.min(rows - 1, Math.round((p.z - minZ) / cellSize))),
  });
  const toWorld = (gx: number, gz: number): Vec2 => ({
    x: minX + gx * cellSize,
    z: minZ + gz * cellSize,
  });

  const sGrid = toGrid(start);
  const eGrid = toGrid(end);
  const startKey = sGrid.gz * cols + sGrid.gx;
  const endKey = eGrid.gz * cols + eGrid.gx;

  const open: GridNode[] = [
    {
      gx: sGrid.gx,
      gz: sGrid.gz,
      g: 0,
      f: Math.hypot(eGrid.gx - sGrid.gx, eGrid.gz - sGrid.gz) * cellSize,
      parent: -1,
    },
  ];
  const closed = new Set<number>();
  const bestG = new Map<number, number>([[startKey, 0]]);
  const nodesByKey = new Map<number, GridNode>([[startKey, open[0]]]);

  const dirs = [
    [1, 0, 1],
    [-1, 0, 1],
    [0, 1, 1],
    [0, -1, 1],
    [1, 1, Math.SQRT2],
    [-1, 1, Math.SQRT2],
    [1, -1, Math.SQRT2],
    [-1, -1, Math.SQRT2],
  ];

  let expansions = 0;
  let reachedKey: number | null = null;

  while (open.length > 0 && expansions < 480) {
    let bestIdx = 0;
    for (let i = 1; i < open.length; i++) {
      if (open[i].f < open[bestIdx].f) bestIdx = i;
    }
    const curr = open.splice(bestIdx, 1)[0];
    const currKey = curr.gz * cols + curr.gx;
    if (closed.has(currKey)) continue;
    closed.add(currKey);
    expansions += 1;

    if (currKey === endKey || (Math.abs(curr.gx - eGrid.gx) <= 1 && Math.abs(curr.gz - eGrid.gz) <= 1)) {
      reachedKey = currKey;
      break;
    }

    const currW = currKey === startKey ? start : toWorld(curr.gx, curr.gz);
    const currH = terrain.getHeightAt(currW.x, currW.z);

    for (const [dx, dz, stepMult] of dirs) {
      const nx = curr.gx + dx;
      const nz = curr.gz + dz;
      if (nx < 0 || nx >= cols || nz < 0 || nz >= rows) continue;
      const nKey = nz * cols + nx;
      if (closed.has(nKey)) continue;

      const nw = nKey === endKey ? end : toWorld(nx, nz);
      const nh = terrain.getHeightAt(nw.x, nw.z);
      const stepDist = cellSize * stepMult;
      const segGrade = Math.abs(nh - currH) / Math.max(1, stepDist);
      const localSlope = terrain.getSlopeAt(nw.x, nw.z);

      let penalty = 1;
      if (nh < terrain.waterLevel + 0.25) {
        penalty = 1.85; // Bridges cost more than flat ground
      } else if (segGrade > 0.36 || localSlope > 0.44) {
        penalty = 14; // Avoid cliffs/steep slopes strongly
      } else if (segGrade > 0.2 || localSlope > 0.26) {
        penalty = 3.2;
      }

      const ng = curr.g + stepDist * penalty;
      const prevBest = bestG.get(nKey);
      if (prevBest !== undefined && ng >= prevBest) continue;

      const hDist = Math.hypot(eGrid.gx - nx, eGrid.gz - nz) * cellSize;
      const node: GridNode = {
        gx: nx,
        gz: nz,
        g: ng,
        f: ng + hDist,
        parent: currKey,
      };
      bestG.set(nKey, ng);
      nodesByKey.set(nKey, node);
      open.push(node);
    }
  }

  if (reachedKey === null) return null;

  const reversed: Vec2[] = [];
  let cursor: number = reachedKey;
  while (cursor !== -1) {
    const n = nodesByKey.get(cursor);
    if (!n) break;
    reversed.push(cursor === endKey ? end : cursor === startKey ? start : toWorld(n.gx, n.gz));
    cursor = n.parent;
  }
  reversed.reverse();
  if (reversed.length < 2) return null;
  reversed[0] = { ...start };
  reversed[reversed.length - 1] = { ...end };
  return reversed;
}

function buildMultiSegmentFromPolyline(
  pts: Vec2[],
  roadType: RoadType,
  roads: RoadGraph,
  terrain: TerrainData,
  bridgeHeightOffset: number,
): RoadRouteSegmentSpec[] | null {
  if (pts.length < 2) return null;
  const specs: RoadRouteSegmentSpec[] = [];
  let idx = 0;

  while (idx < pts.length - 1 && specs.length < 6) {
    const a = pts[idx];
    let pickedNext = -1;
    let pickedSpec: RoadRouteSegmentSpec | null = null;

    // Greedily find farthest reachable dry anchor along the A* path
    for (let j = pts.length - 1; j > idx; j--) {
      const b = pts[j];
      const hB = terrain.getHeightAt(b.x, b.z);
      if (j < pts.length - 1 && hB < terrain.waterLevel + 0.35) continue;
      const mid = { x: (a.x + b.x) * 0.5, z: (a.z + b.z) * 0.5 };
      const spec = validateSegment(a, mid, b, roadType, roads, terrain, bridgeHeightOffset);
      if (spec) {
        pickedNext = j;
        pickedSpec = spec;
        break;
      }
    }

    if (!pickedSpec || pickedNext <= idx) {
      return null;
    }
    specs.push(pickedSpec);
    idx = pickedNext;
  }

  return idx === pts.length - 1 && specs.length > 0 ? specs : null;
}

/**
 * Generates up to 4 feasible alternative road routes (with lengths and exact cost breakdown)
 * whenever a direct straight segment cannot be built.
 */
export function planRoadRouteSuggestions(
  start: Vec2,
  end: Vec2,
  requestedType: RoadType,
  roads: RoadGraph,
  terrain: TerrainData,
  treasury: number,
  bridgeHeightOffset = 0,
  failureReason?: string,
): RoadRouteSuggestion[] {
  const bound = terrain.halfSize - 10;
  if (Math.abs(start.x) > bound || Math.abs(start.z) > bound) return [];

  const targetEnd = findNearestDryEndpoint(end, terrain);
  if (Math.abs(targetEnd.x) > bound || Math.abs(targetEnd.z) > bound) return [];

  const dx = targetEnd.x - start.x;
  const dz = targetEnd.z - start.z;
  const dist = Math.hypot(dx, dz);
  if (dist < 6) return [];

  const rawOptions: Array<Omit<RoadRouteSuggestion, 'colorHex'>> = [];
  const nx = -dz / dist;
  const nz = dx / dist;

  // Strategy A: Curved left/right detours (single smooth Bezier around obstacles/hills)
  for (const side of [1, -1] as const) {
    let bestSide: RoadRouteSegmentSpec | null = null;
    for (const ratio of [0.18, 0.3, 0.45, 0.62]) {
      for (const along of [0.5, 0.38, 0.62]) {
        const ctrl: Vec2 = {
          x: start.x + dx * along + nx * dist * ratio * side,
          z: start.z + dz * along + nz * dist * ratio * side,
        };
        if (Math.abs(ctrl.x) > terrain.halfSize - 6 || Math.abs(ctrl.z) > terrain.halfSize - 6) {
          continue;
        }
        const seg = validateSegment(
          start,
          ctrl,
          targetEnd,
          requestedType,
          roads,
          terrain,
          bridgeHeightOffset,
        );
        if (seg && (!bestSide || seg.cost < bestSide.cost)) {
          bestSide = seg;
        }
      }
      if (bestSide) break;
    }

    if (bestSide) {
      rawOptions.push({
        id: side > 0 ? 'curve_left' : 'curve_right',
        kind: 'curved_detour',
        label: side > 0 ? '左側弧線繞道' : '右側弧線繞道',
        tag: bestSide.isBridge ? '繞行架橋' : '曲線繞道',
        segments: [bestSide],
        totalLength: bestSide.length,
        totalCost: bestSide.cost,
        affordable: bestSide.cost <= treasury,
        summary: `${Math.round(bestSide.length)}m 單段曲線`,
      });
    }
  }

  // Strategy B1: Long-distance multi-segment straight split
  if (dist > 140 || failureReason === '路段過長') {
    const count = Math.min(4, Math.max(2, Math.ceil(dist / 130)));
    const splitSegs: RoadRouteSegmentSpec[] = [];
    let allOk = true;
    for (let i = 0; i < count; i++) {
      const t0 = i / count;
      const t1 = (i + 1) / count;
      const a = { x: start.x + dx * t0, z: start.z + dz * t0 };
      const b = { x: start.x + dx * t1, z: start.z + dz * t1 };
      if (i > 0 && terrain.getHeightAt(a.x, a.z) < terrain.waterLevel + 0.35) {
        allOk = false;
        break;
      }
      const mid = { x: (a.x + b.x) * 0.5, z: (a.z + b.z) * 0.5 };
      const seg = validateSegment(a, mid, b, requestedType, roads, terrain, bridgeHeightOffset);
      if (!seg) {
        allOk = false;
        break;
      }
      splitSegs.push(seg);
    }
    if (allOk && splitSegs.length >= 2) {
      const totalLength = splitSegs.reduce((acc, s) => acc + s.length, 0);
      const totalCost = splitSegs.reduce((acc, s) => acc + s.cost, 0);
      rawOptions.push({
        id: 'split_straight',
        kind: 'multi_segment',
        label: `分段直達 (${splitSegs.length}段)`,
        tag: '超距分段',
        segments: splitSegs,
        totalLength,
        totalCost,
        affordable: totalCost <= treasury,
        summary: `${splitSegs.length} 段直線銜接`,
      });
    }
  }

  // Strategy B2: Multi-segment A* terrain-following route
  const aStarPts = findAStarPolyline(start, targetEnd, terrain);
  if (aStarPts) {
    const segs = buildMultiSegmentFromPolyline(
      aStarPts,
      requestedType,
      roads,
      terrain,
      bridgeHeightOffset,
    );
    if (segs && segs.length >= 2) {
      const totalLength = segs.reduce((acc, s) => acc + s.length, 0);
      const totalCost = segs.reduce((acc, s) => acc + s.cost, 0);
      rawOptions.push({
        id: 'astar_detour',
        kind: 'multi_segment',
        label: `地形緩坡繞道 (${segs.length}段)`,
        tag: '避坡繞行',
        segments: segs,
        totalLength,
        totalCost,
        affordable: totalCost <= treasury,
        summary: `${segs.length} 段依地形繞行`,
      });
    }
  }

  // Strategy C: Mountain tunnel / Underground tunnel alternative for surface roads
  if (isGroundRoadType(requestedType) && !isTunnelRoadType(requestedType) && dist >= 18) {
    const mid = { x: (start.x + targetEnd.x) * 0.5, z: (start.z + targetEnd.z) * 0.5 };
    const mtnSeg = validateSegment(start, mid, targetEnd, 'road_mountain_tunnel', roads, terrain, 0);
    if (mtnSeg) {
      rawOptions.push({
        id: 'mountain_tunnel',
        kind: 'mountain_tunnel',
        label: '改建穿山隧道',
        tag: '穿山',
        segments: [mtnSeg],
        totalLength: mtnSeg.length,
        totalCost: mtnSeg.cost,
        affordable: mtnSeg.cost <= treasury,
        summary: '直線貫穿山體縮短里程',
      });
    } else {
      const undSeg = validateSegment(start, mid, targetEnd, 'road_tunnel', roads, terrain, 0);
      if (undSeg) {
        rawOptions.push({
          id: 'underground_tunnel',
          kind: 'underground_tunnel',
          label: '改建地下隧道',
          tag: '隧道',
          segments: [undSeg],
          totalLength: undSeg.length,
          totalCost: undSeg.cost,
          affordable: undSeg.cost <= treasury,
          summary: '地底穿越陡坡與水路',
        });
      }
    }
  }

  // Strategy D: Economy 2-lane road option when requested type is more expensive
  if (
    requestedType !== 'road_2lane' &&
    (failureReason === '資金不足' || rawOptions.every((o) => !o.affordable))
  ) {
    const mid = { x: (start.x + targetEnd.x) * 0.5, z: (start.z + targetEnd.z) * 0.5 };
    let econSeg = validateSegment(start, mid, targetEnd, 'road_2lane', roads, terrain, bridgeHeightOffset);
    if (!econSeg) {
      for (const side of [1, -1] as const) {
        const ctrl = {
          x: mid.x + nx * dist * 0.28 * side,
          z: mid.z + nz * dist * 0.28 * side,
        };
        econSeg = validateSegment(start, ctrl, targetEnd, 'road_2lane', roads, terrain, bridgeHeightOffset);
        if (econSeg) break;
      }
    }
    if (econSeg) {
      rawOptions.push({
        id: 'economy_2lane',
        kind: 'downgrade_road',
        label: `經濟雙線道路`,
        tag: '省錢',
        segments: [econSeg],
        totalLength: econSeg.length,
        totalCost: econSeg.cost,
        affordable: econSeg.cost <= treasury,
        summary: `改用${ROAD_SPECS.road_2lane.label}降低造價`,
      });
    }
  }

  // Deduplicate near-identical options & sort (affordable first, then cheapest)
  const deduped: Array<Omit<RoadRouteSuggestion, 'colorHex'>> = [];
  for (const opt of rawOptions) {
    const duplicate = deduped.some(
      (prev) =>
        prev.segments.length === opt.segments.length &&
        prev.segments[0].roadType === opt.segments[0].roadType &&
        Math.abs(prev.totalCost - opt.totalCost) < 120 &&
        Math.abs(
          evalQuadBezier(prev.segments[0].start, prev.segments[0].control, prev.segments[0].end, 0.5).x -
            evalQuadBezier(opt.segments[0].start, opt.segments[0].control, opt.segments[0].end, 0.5).x,
        ) < 6 &&
        Math.abs(
          approxQuadBezierLength(prev.segments[0].start, prev.segments[0].control, prev.segments[0].end) -
            approxQuadBezierLength(opt.segments[0].start, opt.segments[0].control, opt.segments[0].end),
        ) < 4,
    );
    if (!duplicate) deduped.push(opt);
  }

  deduped.sort((a, b) => {
    if (a.affordable !== b.affordable) return a.affordable ? -1 : 1;
    return a.totalCost - b.totalCost;
  });

  return deduped.slice(0, 4).map((opt, idx) => ({
    ...opt,
    colorHex: SUGGESTION_COLORS[idx % SUGGESTION_COLORS.length],
  }));
}
