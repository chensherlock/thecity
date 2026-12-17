import type { TerrainData } from '../TerrainData';
import {
  approxQuadBezierLength,
  closestPointOnQuadBezier,
  evalQuadBezier,
  evalQuadBezierTangent,
  findCurveIntersections,
  isNearlyStraight,
  splitQuadBezier,
} from './BezierMath';
import {
  getElevatedDeckY,
  getGroundRoadDeckY,
  getMetroDeckY,
  getNodeDeckY,
  getSegmentBridgeClearance,
  isGroundRoadType,
  isTunnelRoadType,
  isZonableRoadType,
} from './RoadElevation';
import {
  ROAD_SPECS,
  type BridgeStyle,
  type QuadCurve,
  type RoadDraftValidation,
  type RoadNode,
  type RoadSegment,
  type RoadType,
  type SnapResult,
  type Vec2,
} from './RoadTypes';

type Endpoint = 'start' | 'end';

function setBans(seg: RoadSegment, end: Endpoint, ids: string[]): void {
  const bans = { ...seg.bannedTurns };
  if (ids.length) bans[end] = ids;
  else delete bans[end];
  if (bans.start || bans.end) seg.bannedTurns = bans;
  else delete seg.bannedTurns;
}

export class RoadGraph {
  public readonly nodes = new Map<string, RoadNode>();
  public readonly segments = new Map<string, RoadSegment>();
  public version = 0;

  private nextNodeSeq = 1;
  private nextSegSeq = 1;
  private adjCacheVersion = -1;
  private adjCache = new Map<string, RoadSegment[]>();
  private static readonly EMPTY_SEGS: RoadSegment[] = [];

  private genNodeId(): string {
    return `n_${this.nextNodeSeq++}`;
  }

  private genSegId(): string {
    return `s_${this.nextSegSeq++}`;
  }

  private invalidateAdjCache(): void {
    this.adjCacheVersion = -1;
  }

  public getConnectedSegments(nodeId: string): RoadSegment[] {
    if (this.adjCacheVersion !== this.version) {
      this.adjCacheVersion = this.version;
      this.adjCache.clear();
      for (const seg of this.segments.values()) {
        let a = this.adjCache.get(seg.startNodeId);
        if (!a) {
          a = [];
          this.adjCache.set(seg.startNodeId, a);
        }
        a.push(seg);
        if (seg.endNodeId !== seg.startNodeId) {
          let b = this.adjCache.get(seg.endNodeId);
          if (!b) {
            b = [];
            this.adjCache.set(seg.endNodeId, b);
          }
          b.push(seg);
        }
      }
    }
    return this.adjCache.get(nodeId) ?? RoadGraph.EMPTY_SEGS;
  }

  public findJunctionNodeNear(
    pos: Vec2,
    maxDist = 11,
  ): { node: RoadNode; degree: number } | null {
    let best: { node: RoadNode; degree: number } | null = null;
    let bestD2 = maxDist * maxDist;
    for (const node of this.nodes.values()) {
      const d2 = (node.x - pos.x) ** 2 + (node.z - pos.z) ** 2;
      if (d2 > bestD2) continue;
      const deg = this.getConnectedSegments(node.id).length;
      if (deg < 2) continue;
      bestD2 = d2;
      best = { node, degree: deg };
    }
    return best;
  }

  /**
   * Smooths a road-to-road junction (2-way bend or multi-way intersection):
   * - For 2-way corners, relaxes the vertex slightly and aligns both Bezier control points
   *   along a shared C1 tangent so the corner becomes a silky-smooth curve.
   * - For 3+ way intersections, straightens pinched approaches and aligns junction elevation.
   */
  public smoothJunction(
    nodeId: string,
    terrain: TerrainData,
  ): { ok: boolean; updatedSegments: string[]; reason?: string } {
    const node = this.nodes.get(nodeId);
    if (!node) return { ok: false, updatedSegments: [], reason: '找不到道路交接點' };

    const connected = this.getConnectedSegments(nodeId);
    if (connected.length < 2) {
      return { ok: false, updatedSegments: [], reason: '此處僅有一條路段，請點選兩條以上道路的交接點' };
    }

    const bound = terrain.halfSize - 12;
    const isGroundNode = connected.every((s) => isGroundRoadType(s.type));
    const isElevated = this.isNodeElevatedOnly(nodeId);

    if (connected.length === 2) {
      const [segA, segB] = connected;
      const otherA = this.nodes.get(segA.startNodeId === nodeId ? segA.endNodeId : segA.startNodeId);
      const otherB = this.nodes.get(segB.startNodeId === nodeId ? segB.endNodeId : segB.startNodeId);
      if (!otherA || !otherB) {
        return { ok: false, updatedSegments: [], reason: '相鄰節點資料不完整' };
      }

      // Gently pull sharp kink vertex toward chord midpoint (respecting water & volcano bounds)
      const midX = (otherA.x + otherB.x) * 0.5;
      const midZ = (otherA.z + otherB.z) * 0.5;
      const candX = Math.max(-bound, Math.min(bound, node.x + (midX - node.x) * 0.28));
      const candZ = Math.max(-bound, Math.min(bound, node.z + (midZ - node.z) * 0.28));
      const canMove =
        !terrain.isInVolcanoNoBuildZone(candX, candZ, 2) &&
        (!isGroundNode || terrain.getHeightAt(candX, candZ) >= terrain.waterLevel + 0.32);
      if (canMove) {
        node.x = candX;
        node.z = candZ;
      }

      // Compute shared C1 tangent unit vector from A -> B through the junction node
      const abX = otherB.x - otherA.x;
      const abZ = otherB.z - otherA.z;
      const abLen = Math.hypot(abX, abZ);
      if (abLen > 0.5) {
        const ux = abX / abLen;
        const uz = abZ / abLen;

        const dA = Math.hypot(node.x - otherA.x, node.z - otherA.z);
        const dB = Math.hypot(otherB.x - node.x, otherB.z - node.z);
        const handleA = Math.min(dA * 0.46, 22);
        const handleB = Math.min(dB * 0.46, 22);

        // Align control points along the shared tangent line so both Bezier arms meet smoothly (C1)
        const targetCtrlA = {
          x: node.x - ux * handleA,
          z: node.z - uz * handleA,
        };
        const targetCtrlB = {
          x: node.x + ux * handleB,
          z: node.z + uz * handleB,
        };

        segA.control.x = segA.control.x * 0.25 + targetCtrlA.x * 0.75;
        segA.control.z = segA.control.z * 0.25 + targetCtrlA.z * 0.75;
        segB.control.x = segB.control.x * 0.25 + targetCtrlB.x * 0.75;
        segB.control.z = segB.control.z * 0.25 + targetCtrlB.z * 0.75;
      }

      if (isElevated) {
        node.elevation = (otherA.elevation + otherB.elevation) * 0.5;
      } else {
        node.elevation = terrain.getHeightAt(node.x, node.z);
      }
    } else {
      // 3-way / 4-way+ intersection: relax pinched control points so all arms enter radially & smoothly
      let elevSum = 0;
      let elevCount = 0;
      for (const seg of connected) {
        const start = this.nodes.get(seg.startNodeId);
        const end = this.nodes.get(seg.endNodeId);
        if (!start || !end) continue;
        const other = seg.startNodeId === nodeId ? end : start;
        elevSum += other.elevation;
        elevCount += 1;

        const chordMidX = (start.x + end.x) * 0.5;
        const chordMidZ = (start.z + end.z) * 0.5;
        seg.control.x = seg.control.x * 0.35 + chordMidX * 0.65;
        seg.control.z = seg.control.z * 0.35 + chordMidZ * 0.65;
      }
      if (isElevated && elevCount > 0) {
        node.elevation = node.elevation * 0.35 + (elevSum / elevCount) * 0.65;
      } else {
        node.elevation = terrain.getHeightAt(node.x, node.z);
      }
    }

    const updatedSegments: string[] = [];
    for (const seg of connected) {
      const curve = this.getSegmentCurve(seg);
      seg.length = approxQuadBezierLength(curve.p0, curve.p1, curve.p2);
      updatedSegments.push(seg.id);
    }

    this.version += 1;
    return { ok: true, updatedSegments };
  }

  /**
   * One-click area road auto-repair & normalizer: click anywhere near a messy road area
   * and it automatically:
   *  1. Merges overly close / overlapping nodes (<= 6.4m) on the same layer
   *  2. Deduplicates parallel / double-drawn segments between the same node pair
   *  3. Prunes accidental micro dead-end stubs (< 7.8m)
   *  4. Collapses flat sliver triangles (< 26 deg acute overlapping bypasses)
   *  5. Simplifies collinear degree-2 nodes, smooths remaining bends, and normalizes bowed control points
   */
  public smoothRoadArea(
    pos: Vec2,
    terrain: TerrainData,
    radius = 26,
  ): {
    ok: boolean;
    smoothedNodes: number;
    mergedNodes: number;
    removedSegments: number;
    updatedSegments: string[];
    reason?: string;
  } {
    const targetNodeIds = new Set<string>();
    const targetSegIds = new Set<string>();
    const r2 = radius * radius;

    for (const node of this.nodes.values()) {
      if ((node.x - pos.x) ** 2 + (node.z - pos.z) ** 2 <= r2) {
        targetNodeIds.add(node.id);
      }
    }

    for (const seg of this.segments.values()) {
      const curve = this.getSegmentCurve(seg);
      let near = false;
      for (const t of [0, 0.25, 0.5, 0.75, 1]) {
        const pt = evalQuadBezier(curve.p0, curve.p1, curve.p2, t);
        if ((pt.x - pos.x) ** 2 + (pt.z - pos.z) ** 2 <= r2) {
          near = true;
          break;
        }
      }
      if (near) {
        targetSegIds.add(seg.id);
        targetNodeIds.add(seg.startNodeId);
        targetNodeIds.add(seg.endNodeId);
      }
    }

    if (targetSegIds.size === 0) {
      const nearest = this.findSegmentNear(pos, radius + 8);
      if (nearest) {
        targetSegIds.add(nearest.id);
        targetNodeIds.add(nearest.startNodeId);
        targetNodeIds.add(nearest.endNodeId);
      }
    }

    if (targetSegIds.size === 0 && targetNodeIds.size === 0) {
      return {
        ok: false,
        smoothedNodes: 0,
        mergedNodes: 0,
        removedSegments: 0,
        updatedSegments: [],
        reason: '附近沒有道路可修復，請點選道路附近',
      };
    }

    const updatedSet = new Set<string>();
    let smoothedNodes = 0;
    let mergedNodes = 0;
    let removedSegments = 0;
    const bound = terrain.halfSize - 12;

    const getLayerTag = (type: RoadType): string => {
      if (isTunnelRoadType(type)) return 'tunnel';
      if (type === 'metro_track') return 'metro';
      if (type === 'road_elevated') return 'elevated';
      return 'ground';
    };

    const getNodeLayerTag = (nodeId: string): string => {
      const conn = this.getConnectedSegments(nodeId);
      if (conn.length === 0) return 'ground';
      if (conn.every((s) => isTunnelRoadType(s.type))) return 'tunnel';
      if (conn.every((s) => s.type === 'metro_track')) return 'metro';
      if (conn.every((s) => s.type === 'road_elevated')) return 'elevated';
      return 'ground';
    };

    // --- Stage 1: Merge overly close / overlapping nodes (<= 6.4m) on the same layer ---
    const MERGE_DIST = 6.4;
    for (let iter = 0; iter < 24; iter++) {
      const ids = Array.from(targetNodeIds).filter((id) => this.nodes.has(id));
      let bestPair: [string, string] | null = null;
      let bestDist = MERGE_DIST;

      for (let i = 0; i < ids.length; i++) {
        const na = this.nodes.get(ids[i]);
        if (!na) continue;
        const layerA = getNodeLayerTag(na.id);
        for (let j = i + 1; j < ids.length; j++) {
          const nb = this.nodes.get(ids[j]);
          if (!nb) continue;
          if (getNodeLayerTag(nb.id) !== layerA) continue;
          const d = Math.hypot(na.x - nb.x, na.z - nb.z);
          if (d <= bestDist) {
            bestDist = d;
            bestPair = [na.id, nb.id];
          }
        }
      }
      if (!bestPair) break;

      const [idA, idB] = bestPair;
      const degA = this.getConnectedSegments(idA).length;
      const degB = this.getConnectedSegments(idB).length;
      const keepId = degA >= degB ? idA : idB;
      const dropId = keepId === idA ? idB : idA;
      const keepNode = this.nodes.get(keepId)!;
      const dropNode = this.nodes.get(dropId)!;
      const keepDeg = Math.max(1, Math.max(degA, degB));
      const dropDeg = Math.max(1, Math.min(degA, degB));

      // Anchor major hubs; gently average only when degrees are comparable
      if (keepDeg <= dropDeg + 1) {
        const wx = (keepNode.x * keepDeg + dropNode.x * dropDeg) / (keepDeg + dropDeg);
        const wz = (keepNode.z * keepDeg + dropNode.z * dropDeg) / (keepDeg + dropDeg);
        const cx = Math.max(-bound, Math.min(bound, wx));
        const cz = Math.max(-bound, Math.min(bound, wz));
        const isGround = getNodeLayerTag(keepId) === 'ground';
        if (
          !terrain.isInVolcanoNoBuildZone(cx, cz, 2) &&
          (!isGround || terrain.getHeightAt(cx, cz) >= terrain.waterLevel + 0.3)
        ) {
          keepNode.x = cx;
          keepNode.z = cz;
        }
      }

      const dropSegs = this.getConnectedSegments(dropId);
      for (const seg of dropSegs) {
        const otherId = seg.startNodeId === dropId ? seg.endNodeId : seg.startNodeId;
        if (otherId === keepId) {
          // Collapsed micro-segment between keep and drop
          this.segments.delete(seg.id);
          this.invalidateAdjCache();
          targetSegIds.delete(seg.id);
          updatedSet.delete(seg.id);
          this.replaceTurnTarget(keepId, seg.id);
          removedSegments += 1;
          continue;
        }
        if (seg.startNodeId === dropId) seg.startNodeId = keepId;
        if (seg.endNodeId === dropId) seg.endNodeId = keepId;
        this.invalidateAdjCache();
        const sN = this.nodes.get(seg.startNodeId);
        const eN = this.nodes.get(seg.endNodeId);
        if (sN && eN) {
          seg.control.x = seg.control.x * 0.3 + (sN.x + eN.x) * 0.35;
          seg.control.z = seg.control.z * 0.3 + (sN.z + eN.z) * 0.35;
          seg.length = approxQuadBezierLength(sN, seg.control, eN);
        }
        targetSegIds.add(seg.id);
        updatedSet.add(seg.id);
      }

      this.nodes.delete(dropId);
      targetNodeIds.delete(dropId);
      mergedNodes += 1;
    }

    // --- Stage 2: Deduplicate parallel / double-drawn segments sharing the same node pair ---
    const pairGroups = new Map<string, RoadSegment[]>();
    for (const seg of this.segments.values()) {
      if (!targetNodeIds.has(seg.startNodeId) && !targetNodeIds.has(seg.endNodeId)) continue;
      const a = seg.startNodeId < seg.endNodeId ? seg.startNodeId : seg.endNodeId;
      const b = seg.startNodeId < seg.endNodeId ? seg.endNodeId : seg.startNodeId;
      const key = `${a}|${b}|${getLayerTag(seg.type)}`;
      const list = pairGroups.get(key) ?? [];
      list.push(seg);
      pairGroups.set(key, list);
    }

    const typePriority = (t: RoadType): number => {
      if (t === 'road_4lane') return 4;
      if (t === 'road_bridge' || t === 'road_elevated') return 3;
      if (t === 'road_2lane') return 2;
      return 1;
    };

    for (const group of pairGroups.values()) {
      if (group.length <= 1) continue;
      group.sort((s1, s2) => {
        const pDiff = typePriority(s2.type) - typePriority(s1.type);
        if (pDiff !== 0) return pDiff;
        const a1 = this.nodes.get(s1.startNodeId)!;
        const b1 = this.nodes.get(s1.endNodeId)!;
        const midX = (a1.x + b1.x) * 0.5;
        const midZ = (a1.z + b1.z) * 0.5;
        const d1 = Math.hypot(s1.control.x - midX, s1.control.z - midZ);
        const d2 = Math.hypot(s2.control.x - midX, s2.control.z - midZ);
        return d1 - d2;
      });
      const keeper = group[0];
      for (let i = 1; i < group.length; i++) {
        const dup = group[i];
        this.segments.delete(dup.id);
        this.invalidateAdjCache();
        targetSegIds.delete(dup.id);
        updatedSet.delete(dup.id);
        this.replaceTurnTarget(dup.startNodeId, dup.id, keeper.id);
        this.replaceTurnTarget(dup.endNodeId, dup.id, keeper.id);
        removedSegments += 1;
      }
      // Straighten surviving segment if it was part of a banana double-loop
      const ks = this.nodes.get(keeper.startNodeId);
      const ke = this.nodes.get(keeper.endNodeId);
      if (ks && ke) {
        const midX = (ks.x + ke.x) * 0.5;
        const midZ = (ks.z + ke.z) * 0.5;
        keeper.control.x = keeper.control.x * 0.25 + midX * 0.75;
        keeper.control.z = keeper.control.z * 0.25 + midZ * 0.75;
        keeper.length = approxQuadBezierLength(ks, keeper.control, ke);
        updatedSet.add(keeper.id);
      }
    }

    // --- Stage 3: Prune micro dead-end stubs (< 7.8m) sticking out of junctions ---
    for (let iter = 0; iter < 12; iter++) {
      let pruned = false;
      for (const nid of Array.from(targetNodeIds)) {
        if (!this.nodes.has(nid)) continue;
        const conn = this.getConnectedSegments(nid);
        if (conn.length !== 1) continue;
        const seg = conn[0];
        const otherId = seg.startNodeId === nid ? seg.endNodeId : seg.startNodeId;
        const otherDeg = this.getConnectedSegments(otherId).length;
        if (seg.length < 7.8 && otherDeg >= 2) {
          this.segments.delete(seg.id);
          this.invalidateAdjCache();
          targetSegIds.delete(seg.id);
          updatedSet.delete(seg.id);
          this.replaceTurnTarget(otherId, seg.id);
          this.nodes.delete(nid);
          targetNodeIds.delete(nid);
          removedSegments += 1;
          pruned = true;
        }
      }
      if (!pruned) break;
    }

    // --- Stage 4: Collapse flat sliver triangles (< 26 deg acute overlapping bypasses) ---
    for (let iter = 0; iter < 8; iter++) {
      let collapsed = false;
      for (const nid of Array.from(targetNodeIds)) {
        const node = this.nodes.get(nid);
        if (!node) continue;
        const conn = this.getConnectedSegments(nid);
        if (conn.length < 2) continue;

        outer: for (let i = 0; i < conn.length; i++) {
          for (let j = i + 1; j < conn.length; j++) {
            const s1 = conn[i];
            const s2 = conn[j];
            if (getLayerTag(s1.type) !== getLayerTag(s2.type)) continue;
            const n1Id = s1.startNodeId === nid ? s1.endNodeId : s1.startNodeId;
            const n2Id = s2.startNodeId === nid ? s2.endNodeId : s2.startNodeId;
            if (n1Id === n2Id) continue;
            const n1 = this.nodes.get(n1Id);
            const n2 = this.nodes.get(n2Id);
            if (!n1 || !n2) continue;

            // Check outgoing chord directions from nid
            const v1x = n1.x - node.x;
            const v1z = n1.z - node.z;
            const v2x = n2.x - node.x;
            const v2z = n2.z - node.z;
            const l1 = Math.hypot(v1x, v1z);
            const l2 = Math.hypot(v2x, v2z);
            if (l1 < 0.1 || l2 < 0.1) continue;
            const dot = Math.max(-1, Math.min(1, (v1x * v2x + v1z * v2z) / (l1 * l2)));
            const angleDeg = (Math.acos(dot) * 180) / Math.PI;
            if (angleDeg >= 26) continue;

            // Check if n1 and n2 are directly connected by a third segment s3 (forming a sliver triangle)
            const s3 = this.getConnectedSegments(n1Id).find(
              (s) =>
                (s.startNodeId === n2Id || s.endNodeId === n2Id) &&
                getLayerTag(s.type) === getLayerTag(s1.type),
            );
            if (!s3) continue;

            // Remove the redundant bypass edge (the longest edge of the flat sliver triangle)
            const tri = [s1, s2, s3].sort((a, b) => b.length - a.length);
            const redundant = tri[0];
            this.segments.delete(redundant.id);
            this.invalidateAdjCache();
            targetSegIds.delete(redundant.id);
            updatedSet.delete(redundant.id);
            this.replaceTurnTarget(redundant.startNodeId, redundant.id);
            this.replaceTurnTarget(redundant.endNodeId, redundant.id);
            updatedSet.add(tri[1].id);
            updatedSet.add(tri[2].id);
            removedSegments += 1;
            collapsed = true;
            break outer;
          }
        }
        if (collapsed) break;
      }
      if (!collapsed) break;
    }

    // --- Stage 5: Merge collinear degree-2 nodes, smooth junctions, and normalize bowed curves ---
    for (const nid of Array.from(targetNodeIds)) {
      if (!this.nodes.has(nid)) continue;
      this.cleanupOrMergeNode(nid);
      if (!this.nodes.has(nid)) {
        targetNodeIds.delete(nid);
      }
    }

    for (let pass = 0; pass < 2; pass++) {
      for (const nid of targetNodeIds) {
        if (!this.nodes.has(nid)) continue;
        const deg = this.getConnectedSegments(nid).length;
        if (deg < 2) continue;
        const res = this.smoothJunction(nid, terrain);
        if (res.ok) {
          if (pass === 0) smoothedNodes += 1;
          for (const sid of res.updatedSegments) updatedSet.add(sid);
        }
      }
    }

    // Normalize any overly bowed/twisted segments in range
    const segmentsToCheck = new Set<string>([...targetSegIds, ...updatedSet]);
    for (const sid of segmentsToCheck) {
      const seg = this.segments.get(sid);
      if (!seg) continue;
      const start = this.nodes.get(seg.startNodeId);
      const end = this.nodes.get(seg.endNodeId);
      if (!start || !end) continue;
      const midX = (start.x + end.x) * 0.5;
      const midZ = (start.z + end.z) * 0.5;
      const chordLen = Math.hypot(end.x - start.x, end.z - start.z);
      const ctrlDev = Math.hypot(seg.control.x - midX, seg.control.z - midZ);
      if ((smoothedNodes === 0 && mergedNodes === 0 && removedSegments === 0) || ctrlDev > chordLen * 0.24) {
        seg.control.x = seg.control.x * 0.3 + midX * 0.7;
        seg.control.z = seg.control.z * 0.3 + midZ * 0.7;
        const curve = this.getSegmentCurve(seg);
        seg.length = approxQuadBezierLength(curve.p0, curve.p1, curve.p2);
        updatedSet.add(seg.id);
      }
    }

    // Refresh elevations for all remaining target nodes
    for (const nid of targetNodeIds) {
      const node = this.nodes.get(nid);
      if (node) {
        node.elevation = getNodeDeckY(nid, this, terrain);
      }
    }

    this.version += 1;
    return {
      ok: true,
      smoothedNodes,
      mergedNodes,
      removedSegments,
      updatedSegments: Array.from(updatedSet).filter((sid) => this.segments.has(sid)),
    };
  }

  public setOneWay(id: string, direction: 0 | 1 | -1): boolean {
    const seg = this.segments.get(id);
    if (!seg || !isZonableRoadType(seg.type) || ![0, 1, -1].includes(direction)) return false;
    if ((seg.oneWay ?? 0) === direction) return false;
    if (direction === 0) delete seg.oneWay;
    else seg.oneWay = direction;
    this.version++;
    return true;
  }

  public setTurnAllowed(id: string, end: Endpoint, targetId: string, allowed: boolean): boolean {
    const source = this.segments.get(id);
    const target = this.segments.get(targetId);
    if (!source || !target || source === target || (end !== 'start' && end !== 'end')) return false;
    if (!isZonableRoadType(source.type) || !isZonableRoadType(target.type)) return false;
    const node = end === 'start' ? source.startNodeId : source.endNodeId;
    if (target.startNodeId !== node && target.endNodeId !== node) return false;
    const ids = source.bannedTurns?.[end] ?? [];
    if (ids.includes(targetId) !== allowed) return false;
    setBans(source, end, allowed ? ids.filter(t => t !== targetId) : [...ids, targetId]);
    this.version++;
    return true;
  }

  public setSignal(nodeId: string, mode: 'auto' | 'fixed' | 'off', seconds: number): boolean {
    const node = this.nodes.get(nodeId);
    if (!node || !['auto', 'fixed', 'off'].includes(mode) || !Number.isFinite(seconds)) return false;
    const connected = this.getConnectedSegments(nodeId);
    if (connected.length < 3 || connected.some(seg => seg.type === 'metro_track')) return false;
    const green = mode === 'fixed' ? Math.max(3, Math.min(30, Math.round(seconds))) : undefined;
    if ((node.signalMode ?? 'auto') === mode && node.greenSeconds === green) return false;
    node.signalMode = mode;
    if (green === undefined) delete node.greenSeconds;
    else node.greenSeconds = green;
    this.version++;
    return true;
  }

  // A turn belongs to one junction. On a split, each end points to a different child.
  private replaceTurnTarget(nodeId: string, oldId: string, newId?: string): void {
    for (const source of this.segments.values()) {
      if (!source.bannedTurns) continue;
      const end = source.startNodeId === nodeId ? 'start' : source.endNodeId === nodeId ? 'end' : null;
      if (!end) continue;
      const ids = source.bannedTurns[end];
      if (!ids?.includes(oldId)) continue;
      setBans(source, end, newId ? ids.map(id => id === oldId ? newId : id) : ids.filter(id => id !== oldId));
    }
  }

  public getSegmentCurve(segment: RoadSegment): QuadCurve {
    const start = this.nodes.get(segment.startNodeId);
    const end = this.nodes.get(segment.endNodeId);
    if (!start || !end) {
      throw new Error(`Missing node for segment ${segment.id}`);
    }
    return {
      p0: { x: start.x, z: start.z },
      p1: { x: segment.control.x, z: segment.control.z },
      p2: { x: end.x, z: end.z },
    };
  }

  public isNodeMetro(nodeId: string): boolean {
    const connected = this.getConnectedSegments(nodeId);
    if (connected.length === 0) return false;
    return connected.every((s) => s.type === 'metro_track');
  }

  public isNodeElevatedOnly(nodeId: string): boolean {
    const connected = this.getConnectedSegments(nodeId);
    if (connected.length === 0) return false;
    let hasElev = false;
    for (const s of connected) {
      if (isGroundRoadType(s.type) || s.type === 'metro_track') return false;
      if (s.type === 'road_elevated') hasElev = true;
    }
    return hasElev;
  }

  private canSnapSegmentType(draftType: RoadType, targetType: RoadType): boolean {
    if (isTunnelRoadType(targetType)) return false;
    if (draftType === 'metro_track') return targetType === 'metro_track';
    if (targetType === 'metro_track') return false;
    if (isTunnelRoadType(draftType)) {
      return isGroundRoadType(targetType) || targetType === 'road_ramp';
    }
    if (isGroundRoadType(draftType)) {
      return isGroundRoadType(targetType) || targetType === 'road_ramp';
    }
    // road_elevated & road_ramp can snap to ground, ramp, or elevated
    return true;
  }

  private canSnapNodeForType(draftType: RoadType, nodeId: string): boolean {
    const isMetro = this.isNodeMetro(nodeId);
    if (draftType === 'metro_track') return isMetro;
    if (isMetro) return false;
    if (isGroundRoadType(draftType) || isTunnelRoadType(draftType)) {
      return !this.isNodeElevatedOnly(nodeId);
    }
    return true;
  }

  public findSnapTarget(
    pos: Vec2,
    options?: {
      snapRadius?: number;
      excludeNodeId?: string;
      angleRef?: Vec2;
      roadType?: RoadType;
    },
  ): SnapResult {
    const isRamp = options?.roadType === 'road_ramp';
    const nodeRadius = options?.snapRadius ?? (isRamp ? 5.0 : 3.8);
    const segRadius = isRamp ? 4.2 : 3.2;
    const draftType = options?.roadType;

    // 1. Snap to existing node (layer-aware)
    let bestNode: RoadNode | null = null;
    let bestNodeDistSq = nodeRadius * nodeRadius;
    for (const node of this.nodes.values()) {
      if (options?.excludeNodeId && node.id === options.excludeNodeId) continue;
      if (draftType && !this.canSnapNodeForType(draftType, node.id)) continue;
      const dx = node.x - pos.x;
      const dz = node.z - pos.z;
      const d2 = dx * dx + dz * dz;
      if (d2 <= bestNodeDistSq) {
        bestNodeDistSq = d2;
        bestNode = node;
      }
    }
    if (bestNode) {
      return {
        kind: 'node',
        point: { x: bestNode.x, z: bestNode.z },
        nodeId: bestNode.id,
      };
    }

    // 2. Snap to existing segment mid-span (or its endpoints if near ends)
    let bestSeg: RoadSegment | null = null;
    let bestSegT = 0;
    let bestSegPt: Vec2 = pos;
    let bestSegDistSq = segRadius * segRadius;

    for (const seg of this.segments.values()) {
      if (draftType && !this.canSnapSegmentType(draftType, seg.type)) continue;
      const curve = this.getSegmentCurve(seg);
      const hit = closestPointOnQuadBezier(curve.p0, curve.p1, curve.p2, pos);
      if (hit.distSq <= bestSegDistSq) {
        bestSegDistSq = hit.distSq;
        bestSeg = seg;
        bestSegT = hit.t;
        bestSegPt = hit.point;
      }
    }

    if (bestSeg) {
      const endSnapDist = Math.max(4.5, ROAD_SPECS[bestSeg.type].totalWidth * 0.45);
      const distFromStart = bestSegT * bestSeg.length;
      const distFromEnd = (1 - bestSegT) * bestSeg.length;
      if (bestSegT < 0.07 || distFromStart < endSnapDist) {
        const n = this.nodes.get(bestSeg.startNodeId);
        if (n && n.id !== options?.excludeNodeId) {
          return { kind: 'node', point: { x: n.x, z: n.z }, nodeId: n.id };
        }
      } else if (bestSegT > 0.93 || distFromEnd < endSnapDist) {
        const n = this.nodes.get(bestSeg.endNodeId);
        if (n && n.id !== options?.excludeNodeId) {
          return { kind: 'node', point: { x: n.x, z: n.z }, nodeId: n.id };
        }
      } else {
        return {
          kind: 'segment',
          point: bestSegPt,
          segmentId: bestSeg.id,
          t: bestSegT,
        };
      }
    }

    // 3. Gentle 45-degree angle snap relative to angleRef
    if (options?.angleRef) {
      const dx = pos.x - options.angleRef.x;
      const dz = pos.z - options.angleRef.z;
      const len = Math.hypot(dx, dz);
      if (len > 4) {
        const angle = Math.atan2(dz, dx);
        const step = Math.PI / 4; // 45 deg
        const nearest = Math.round(angle / step) * step;
        const diffDeg = Math.abs(angle - nearest) * (180 / Math.PI);
        if (diffDeg <= 4.5) {
          return {
            kind: 'ground',
            point: {
              x: options.angleRef.x + Math.cos(nearest) * len,
              z: options.angleRef.z + Math.sin(nearest) * len,
            },
          };
        }
      }
    }

    return { kind: 'ground', point: { x: pos.x, z: pos.z } };
  }

  public validateDraft(
    start: Vec2,
    control: Vec2,
    end: Vec2,
    type: RoadType,
    terrain: TerrainData,
    treasury: number,
  ): RoadDraftValidation {
    const bound = terrain.halfSize - 10;
    const inBounds = (p: Vec2) => Math.abs(p.x) <= bound && Math.abs(p.z) <= bound;

    if (!inBounds(start) || !inBounds(end)) {
      return { valid: false, reason: '超出可建範圍', length: 0, cost: 0, isBridge: false };
    }

    for (const t of [0, 0.25, 0.5, 0.75, 1]) {
      const pt = evalQuadBezier(start, control, end, t);
      if (terrain.isInVolcanoNoBuildZone(pt.x, pt.z, 2)) {
        return {
          valid: false,
          reason: '火山禁建區（火山口至山腳）禁止興建道路與建築物',
          length: 0,
          cost: 0,
          isBridge: false,
        };
      }
    }

    const startSnap = this.findSnapTarget(start, { roadType: type });
    const endSnap = this.findSnapTarget(end, { roadType: type });
    const startH = terrain.getHeightAt(start.x, start.z);
    const endH = terrain.getHeightAt(end.x, end.z);
    const allowOverWaterEndpoint = !isGroundRoadType(type) && !isTunnelRoadType(type);
    if (
      (!allowOverWaterEndpoint || startSnap.kind === 'ground') &&
      startH < terrain.waterLevel + 0.35
    ) {
      return { valid: false, reason: '道路端點不可位於水中', length: 0, cost: 0, isBridge: false };
    }
    if (
      (!allowOverWaterEndpoint || endSnap.kind === 'ground') &&
      endH < terrain.waterLevel + 0.35
    ) {
      return { valid: false, reason: '道路端點不可位於水中', length: 0, cost: 0, isBridge: false };
    }

    const isTunnel = isTunnelRoadType(type);
    const length = approxQuadBezierLength(start, control, end);
    const minLen = isTunnel ? 18 : 5;
    if (length < minLen) {
      return {
        valid: false,
        reason: isTunnel ? '隧道過短（至少 18m）' : '路段過短',
        length,
        cost: 0,
        isBridge: false,
      };
    }
    const maxLen =
      type === 'road_bridge'
        ? 200
        : type === 'road_mountain_tunnel'
          ? 240
          : type === 'road_tunnel'
            ? 220
            : type === 'road_2lane' || type === 'road_4lane'
              ? 180
              : 140;
    if (length > maxLen) {
      return { valid: false, reason: '路段過長', length, cost: 0, isBridge: false };
    }

    // Check sharp foldback when curved
    if (!isNearlyStraight(start, control, end, 0.35)) {
      const v1x = control.x - start.x;
      const v1z = control.z - start.z;
      const v2x = end.x - control.x;
      const v2z = end.z - control.z;
      const l1 = Math.hypot(v1x, v1z);
      const l2 = Math.hypot(v2x, v2z);
      if (l1 > 1e-4 && l2 > 1e-4) {
        const dot = (v1x * v2x + v1z * v2z) / (l1 * l2);
        if (dot < -0.5) {
          return { valid: false, reason: '彎曲角度過急', length, cost: 0, isBridge: false };
        }
      }
    }

    let isWaterSpan = false;
    let isViaductSpan = false;
    const isAutoRoad = type === 'road_2lane' || type === 'road_4lane';
    const startDeckY = getGroundRoadDeckY(start.x, start.z, terrain);
    const endDeckY = getGroundRoadDeckY(end.x, end.z, terrain);
    if (
      type === 'road_mountain_tunnel' &&
      Math.abs(endDeckY - startDeckY) / Math.max(1, length) > 0.28
    ) {
      return { valid: false, reason: '隧道端點高低差過大', length, cost: 0, isBridge: false };
    }
    if (
      !isTunnel &&
      isGroundRoadType(type) &&
      Math.abs(endDeckY - startDeckY) / Math.max(1, length) > 0.36
    ) {
      return { valid: false, reason: '坡度過陡', length, cost: 0, isBridge: false };
    }

    const maxSlope = isAutoRoad ? 0.42 : isGroundRoadType(type) && type !== 'road_bridge' ? 0.38 : 0.58;
    const samples = 12;
    for (let i = 0; i <= samples; i++) {
      const t = i / samples;
      const pt = evalQuadBezier(start, control, end, t);
      if (!inBounds(pt)) {
        return { valid: false, reason: '超出可建範圍', length, cost: 0, isBridge: false };
      }
      if (isTunnel) continue;
      const h = terrain.getHeightAt(pt.x, pt.z);
      const chordT = t * t * (3 - 2 * t);
      const chordY = startDeckY + (endDeckY - startDeckY) * chordT;
      if (h < terrain.waterLevel + 0.25) {
        isWaterSpan = true;
      } else if (isAutoRoad && chordY - (h + 0.24) > 1.75) {
        isViaductSpan = true;
      } else if (terrain.getSlopeAt(pt.x, pt.z) > maxSlope) {
        return { valid: false, reason: '坡度過陡', length, cost: 0, isBridge: false };
      }
    }

    const isBridge =
      isTunnel
        ? false
        : isWaterSpan || isViaductSpan || type === 'road_bridge' || !isGroundRoadType(type);
    const spec = ROAD_SPECS[type];
    const bridgeMult =
      (isWaterSpan || isViaductSpan) && isAutoRoad ? 1.45 : 1;
    const cost = Math.round(length * spec.costPerMeter * bridgeMult);
    if (treasury < cost) {
      return { valid: false, reason: '資金不足', length, cost, isBridge };
    }

    return { valid: true, length, cost, isBridge };
  }

  public splitSegmentAt(segmentId: string, t: number, terrain: TerrainData): RoadNode | null {
    const seg = this.segments.get(segmentId);
    if (!seg) return null;
    const clampedT = Math.max(0.05, Math.min(0.95, t));
    const curve = this.getSegmentCurve(seg);
    const [left, right] = splitQuadBezier(curve.p0, curve.p1, curve.p2, clampedT);

    const splitNodeId = this.genNodeId();
    const splitElev =
      seg.type === 'metro_track'
        ? getMetroDeckY(left.p2.x, left.p2.z, terrain)
        : seg.type === 'road_elevated'
          ? getElevatedDeckY(left.p2.x, left.p2.z, terrain)
          : getGroundRoadDeckY(left.p2.x, left.p2.z, terrain);
    const splitNode: RoadNode = {
      id: splitNodeId,
      x: left.p2.x,
      z: left.p2.z,
      elevation: splitElev,
    };
    this.nodes.set(splitNodeId, splitNode);

    this.segments.delete(segmentId);

    const segAId = this.genSegId();
    const segBId = this.genSegId();
    this.segments.set(segAId, {
      id: segAId,
      startNodeId: seg.startNodeId,
      endNodeId: splitNodeId,
      control: left.p1,
      type: seg.type,
      length: approxQuadBezierLength(left.p0, left.p1, left.p2),
      ...(seg.oneWay && { oneWay: seg.oneWay }),
      ...(seg.bannedTurns?.start && { bannedTurns: { start: [...seg.bannedTurns.start] } }),
      ...(seg.bridgeHeightOffset ? { bridgeHeightOffset: seg.bridgeHeightOffset } : {}),
      ...(seg.bridgeStyle ? { bridgeStyle: seg.bridgeStyle } : {}),
    });
    this.segments.set(segBId, {
      id: segBId,
      startNodeId: splitNodeId,
      endNodeId: seg.endNodeId,
      control: right.p1,
      type: seg.type,
      length: approxQuadBezierLength(right.p0, right.p1, right.p2),
      ...(seg.oneWay && { oneWay: seg.oneWay }),
      ...(seg.bannedTurns?.end && { bannedTurns: { end: [...seg.bannedTurns.end] } }),
      ...(seg.bridgeHeightOffset ? { bridgeHeightOffset: seg.bridgeHeightOffset } : {}),
      ...(seg.bridgeStyle ? { bridgeStyle: seg.bridgeStyle } : {}),
    });

    this.invalidateAdjCache();
    this.replaceTurnTarget(seg.startNodeId, seg.id, segAId);
    this.replaceTurnTarget(seg.endNodeId, seg.id, segBId);
    this.version += 1;
    return splitNode;
  }

  private getOrCreateEndpointNode(
    pos: Vec2,
    terrain: TerrainData,
    roadType: RoadType,
    excludeNodeId?: string,
  ): RoadNode {
    const snapRadius = roadType === 'road_ramp' ? 5.0 : 3.8;
    const snap = this.findSnapTarget(pos, { snapRadius, excludeNodeId, roadType });
    if (snap.kind === 'node' && snap.nodeId) {
      const existing = this.nodes.get(snap.nodeId);
      if (existing) return existing;
    }
    if (snap.kind === 'segment' && snap.segmentId && snap.t !== undefined) {
      const split = this.splitSegmentAt(snap.segmentId, snap.t, terrain);
      if (split) return split;
    }

    const id = this.genNodeId();
    const baseElev =
      roadType === 'metro_track'
        ? Math.max(terrain.getHeightAt(pos.x, pos.z) + 7.2, terrain.waterLevel + 8.0)
        : roadType === 'road_elevated'
          ? Math.max(terrain.getHeightAt(pos.x, pos.z) + 5.4, terrain.waterLevel + 6.4)
          : Math.max(terrain.getHeightAt(pos.x, pos.z), terrain.waterLevel + 1.3);
    const node: RoadNode = {
      id,
      x: pos.x,
      z: pos.z,
      elevation: baseElev,
    };
    this.nodes.set(id, node);
    return node;
  }

  private isDuplicateSegment(nodeAId: string, nodeBId: string, control: Vec2): boolean {
    for (const seg of this.segments.values()) {
      const samePair =
        (seg.startNodeId === nodeAId && seg.endNodeId === nodeBId) ||
        (seg.startNodeId === nodeBId && seg.endNodeId === nodeAId);
      if (!samePair) continue;
      if (Math.hypot(seg.control.x - control.x, seg.control.z - control.z) < 2.0) {
        return true;
      }
    }
    return false;
  }

  public addRoad(
    startPos: Vec2,
    control: Vec2,
    endPos: Vec2,
    type: RoadType,
    terrain: TerrainData,
    bridgeHeightOffset = 0,
    bridgeStyle?: BridgeStyle,
  ): { segmentIds: string[]; totalLength: number; isBridge: boolean } | null {
    const startNode = this.getOrCreateEndpointNode(startPos, terrain, type);
    const endNode = this.getOrCreateEndpointNode(endPos, terrain, type, startNode.id);
    if (startNode.id === endNode.id) return null;

    const p0: Vec2 = { x: startNode.x, z: startNode.z };
    const p2: Vec2 = { x: endNode.x, z: endNode.z };
    const straightOriginal = isNearlyStraight(startPos, control, endPos, 0.25);
    const p1: Vec2 = straightOriginal
      ? { x: (p0.x + p2.x) * 0.5, z: (p0.z + p2.z) * 0.5 }
      : { x: control.x, z: control.z };

    if (this.isDuplicateSegment(startNode.id, endNode.id, p1)) {
      return null;
    }

    const newCurve: QuadCurve = { p0, p1, p2 };

    // Detect mid-span crossings only within the same vertical elevation layer
    const existingList = Array.from(this.segments.values());
    const crossings: Array<{ tNew: number; targetSegId: string; tTarget: number }> = [];

    for (const existing of existingList) {
      if (type === 'road_ramp') break; // Ramps connect at endpoints only; allow passing over/under streets
      if (isTunnelRoadType(type) || isTunnelRoadType(existing.type)) continue;
      if (type === 'metro_track' && existing.type !== 'metro_track') continue;
      if (type === 'road_elevated' && existing.type !== 'road_elevated') continue;
      if (isGroundRoadType(type) && !isGroundRoadType(existing.type)) continue;
      if (
        existing.startNodeId === startNode.id ||
        existing.endNodeId === startNode.id ||
        existing.startNodeId === endNode.id ||
        existing.endNodeId === endNode.id
      ) {
        continue;
      }
      const existingCurve = this.getSegmentCurve(existing);
      const hits = findCurveIntersections(newCurve, existingCurve);
      for (const hit of hits) {
        crossings.push({
          tNew: hit.tA,
          targetSegId: existing.id,
          tTarget: hit.tB,
        });
      }
    }

    crossings.sort((a, b) => a.tNew - b.tNew);

    // Deduplicate crossings that fall very close along the new curve
    const filteredCrossings: typeof crossings = [];
    for (const c of crossings) {
      const prev = filteredCrossings[filteredCrossings.length - 1];
      if (!prev || c.tNew - prev.tNew > 0.05) {
        filteredCrossings.push(c);
      }
    }

    // Split crossed segments and collect ordered nodes along the new curve
    const chainNodes: RoadNode[] = [startNode];
    const subCurves: QuadCurve[] = [];

    let remCurve = newCurve;
    let remTStart = 0;

    for (const cross of filteredCrossings) {
      const targetSeg = this.segments.get(cross.targetSegId);
      if (!targetSeg) continue;
      let splitNode: RoadNode | null = null;
      const dStart = cross.tTarget * targetSeg.length;
      const dEnd = (1 - cross.tTarget) * targetSeg.length;
      if (dStart < 3.5) {
        splitNode = this.nodes.get(targetSeg.startNodeId) ?? null;
      } else if (dEnd < 3.5) {
        splitNode = this.nodes.get(targetSeg.endNodeId) ?? null;
      } else {
        splitNode = this.splitSegmentAt(cross.targetSegId, cross.tTarget, terrain);
      }
      if (!splitNode) continue;
      if (splitNode.id === chainNodes[chainNodes.length - 1].id || splitNode.id === endNode.id) {
        continue;
      }

      const localT = Math.max(
        0.04,
        Math.min(0.96, (cross.tNew - remTStart) / Math.max(1e-5, 1 - remTStart)),
      );
      const [left, right] = splitQuadBezier(remCurve.p0, remCurve.p1, remCurve.p2, localT);
      left.p2 = { x: splitNode.x, z: splitNode.z };
      right.p0 = { x: splitNode.x, z: splitNode.z };
      subCurves.push(left);
      chainNodes.push(splitNode);
      remCurve = right;
      remTStart = cross.tNew;
    }

    subCurves.push(remCurve);
    chainNodes.push(endNode);

    const createdIds: string[] = [];
    let totalLength = 0;

    for (let i = 0; i < subCurves.length; i++) {
      const a = chainNodes[i];
      const b = chainNodes[i + 1];
      if (a.id === b.id) continue;
      const sub = subCurves[i];
      const len = approxQuadBezierLength(sub.p0, sub.p1, sub.p2);
      if (len < 0.5) continue;

      const segId = this.genSegId();
      const clampedHeight = Math.max(0, Math.min(10, Math.round(bridgeHeightOffset * 10) / 10));
      this.segments.set(segId, {
        id: segId,
        startNodeId: a.id,
        endNodeId: b.id,
        control: sub.p1,
        type,
        length: len,
        ...(clampedHeight > 0 ? { bridgeHeightOffset: clampedHeight } : {}),
        ...(bridgeStyle && bridgeStyle !== 'cable_stayed' ? { bridgeStyle } : {}),
      });
      createdIds.push(segId);
      totalLength += len;
    }

    if (createdIds.length === 0) return null;

    let isBridge = false;
    if (!isTunnelRoadType(type)) {
      for (let i = 0; i <= 12; i++) {
        const pt = evalQuadBezier(p0, p1, p2, i / 12);
        if (terrain.getHeightAt(pt.x, pt.z) < terrain.waterLevel + 0.25) {
          isBridge = true;
          break;
        }
      }
    }

    // For bridges crossing navigable water, automatically pick a low-pier clear-span style
    // (suspension / cable_stayed / arch) when unspecified and raise bridgeHeightOffset if needed
    // so ferries and ships can pass safely even at high tide.
    if (
      isBridge &&
      !isTunnelRoadType(type) &&
      type !== 'metro_track' &&
      type !== 'road_elevated' &&
      type !== 'road_ramp'
    ) {
      for (const segId of createdIds) {
        const seg = this.segments.get(segId);
        if (!seg) continue;
        const curve = this.getSegmentCurve(seg);
        let waterHits = 0;
        let minGroundH = Infinity;
        for (let s = 1; s <= 11; s++) {
          const sp = evalQuadBezier(curve.p0, curve.p1, curve.p2, s / 12);
          const gh = terrain.getHeightAt(sp.x, sp.z);
          if (gh < terrain.waterLevel + 0.25) waterHits += 1;
          if (gh < minGroundH) minGroundH = gh;
        }
        const isNavigableChannel = minGroundH < terrain.waterLevel - 0.35 && waterHits >= 2;
        if (!isNavigableChannel && seg.type !== 'road_bridge') continue;

        // Prefer clear-span low-pier bridge styles when caller did not explicitly choose a style
        if (!bridgeStyle) {
          if (seg.length >= 80) {
            seg.bridgeStyle = 'suspension';
          } else if (seg.length >= 36) {
            seg.bridgeStyle = 'cable_stayed';
          } else if (seg.length < 28 && minGroundH < terrain.waterLevel - 1.1) {
            // Short deep-water crossings would have overly steep fixed ramps; use a bascule drawbridge
            seg.bridgeStyle = 'bascule';
          } else {
            seg.bridgeStyle = 'arch';
          }
        }

        // Auto-raise deck if high-tide navigational clearance is below target for ferries/sailboats
        const targetClearance =
          minGroundH < terrain.waterLevel - 1.5 && seg.length >= 44 ? 6.2 : 4.6;
        const highTideClearance = getSegmentBridgeClearance(seg, this, terrain, 0.55);
        if (highTideClearance !== null && highTideClearance < targetClearance) {
          const deficit = targetClearance - highTideClearance;
          const nextOffset = Math.min(
            10,
            Math.round(((seg.bridgeHeightOffset ?? 0) + deficit + 0.2) * 10) / 10,
          );
          if (nextOffset > 0) {
            seg.bridgeHeightOffset = nextOffset;
          }
        }
      }
    }

    this.version += 1;
    return { segmentIds: createdIds, totalLength, isBridge };
  }

  public setSegmentBridgeHeight(segmentId: string, heightOffset: number): boolean {
    const seg = this.segments.get(segmentId);
    if (!seg) return false;
    const clamped = Math.max(0, Math.min(10, Math.round(heightOffset * 10) / 10));
    if ((seg.bridgeHeightOffset ?? 0) === clamped) return false;
    if (clamped <= 0) {
      delete seg.bridgeHeightOffset;
    } else {
      seg.bridgeHeightOffset = clamped;
    }
    this.version += 1;
    return true;
  }

  public setSegmentBridgeStyle(segmentId: string, style: BridgeStyle): boolean {
    const seg = this.segments.get(segmentId);
    if (!seg) return false;
    const current: BridgeStyle = seg.bridgeStyle ?? 'cable_stayed';
    if (current === style) return false;
    if (style === 'cable_stayed') {
      delete seg.bridgeStyle;
    } else {
      seg.bridgeStyle = style;
    }
    this.version += 1;
    return true;
  }

  public upgradeSegment(
    segmentId: string,
    targetType: RoadType,
  ): { ok: boolean; prevType?: RoadType; length: number } {
    const seg = this.segments.get(segmentId);
    if (!seg || seg.type === targetType) {
      return { ok: false, length: 0 };
    }
    const prevType = seg.type;
    if (!isZonableRoadType(targetType) && isZonableRoadType(prevType)) {
      delete seg.oneWay;
      delete seg.bannedTurns;
      this.replaceTurnTarget(seg.startNodeId, seg.id);
      this.replaceTurnTarget(seg.endNodeId, seg.id);
    }
    seg.type = targetType;
    this.version += 1;
    return { ok: true, prevType, length: seg.length };
  }

  public removeSegment(segmentId: string): { removed: boolean; length: number; type?: RoadType } {
    const seg = this.segments.get(segmentId);
    if (!seg) return { removed: false, length: 0 };

    const removedLength = seg.length;
    const removedType = seg.type;
    const endpoints = [seg.startNodeId, seg.endNodeId];
    this.segments.delete(segmentId);
    this.invalidateAdjCache();

    for (const nodeId of endpoints) {
      this.replaceTurnTarget(nodeId, segmentId);
      this.cleanupOrMergeNode(nodeId);
    }

    this.version += 1;
    return { removed: true, length: removedLength, type: removedType };
  }

  private cleanupOrMergeNode(nodeId: string): void {
    const node = this.nodes.get(nodeId);
    if (!node) return;
    const connected = this.getConnectedSegments(nodeId);
    if (connected.length === 0) {
      this.nodes.delete(nodeId);
      return;
    }

    if (connected.length === 2) {
      const [s1, s2] = connected;
      if (s1.type !== s2.type) return;
      // Preserve non-default junctions and incompatible traffic directions.
      const inner1 = s1.startNodeId === nodeId ? 'start' : 'end';
      const inner2 = s2.startNodeId === nodeId ? 'start' : 'end';
      if (s1.bannedTurns?.[inner1]?.length || s2.bannedTurns?.[inner2]?.length) return;
      const forward1 = (s1.oneWay ?? 0) * (inner1 === 'end' ? 1 : -1);
      const forward2 = (s2.oneWay ?? 0) * (inner2 === 'start' ? 1 : -1);
      if (forward1 !== forward2) return;

      const c1 = this.getSegmentCurve(s1);
      const c2 = this.getSegmentCurve(s2);
      if (!isNearlyStraight(c1.p0, c1.p1, c1.p2, 0.25)) return;
      if (!isNearlyStraight(c2.p0, c2.p1, c2.p2, 0.25)) return;

      const other1 = s1.startNodeId === nodeId ? s1.endNodeId : s1.startNodeId;
      const other2 = s2.startNodeId === nodeId ? s2.endNodeId : s2.startNodeId;
      if (other1 === other2) return;

      const dir1 =
        s1.startNodeId === nodeId
          ? evalQuadBezierTangent(c1.p0, c1.p1, c1.p2, 0)
          : (() => {
              const t = evalQuadBezierTangent(c1.p0, c1.p1, c1.p2, 1);
              return { x: -t.x, z: -t.z };
            })();
      const dir2 =
        s2.startNodeId === nodeId
          ? evalQuadBezierTangent(c2.p0, c2.p1, c2.p2, 0)
          : (() => {
              const t = evalQuadBezierTangent(c2.p0, c2.p1, c2.p2, 1);
              return { x: -t.x, z: -t.z };
            })();

      // Collinear opposite outgoing directions => dot product near -1
      const dot = dir1.x * dir2.x + dir1.z * dir2.z;
      if (dot < -0.996) {
        const n1 = this.nodes.get(other1);
        const n2 = this.nodes.get(other2);
        if (!n1 || !n2) return;

        const midControl: Vec2 = { x: (n1.x + n2.x) * 0.5, z: (n1.z + n2.z) * 0.5 };
        if (this.isDuplicateSegment(other1, other2, midControl)) return;

        this.segments.delete(s1.id);
        this.segments.delete(s2.id);
        this.nodes.delete(nodeId);

        const mergedId = this.genSegId();
        const merged: RoadSegment = {
          id: mergedId,
          startNodeId: other1,
          endNodeId: other2,
          control: midControl,
          type: s1.type,
          length: approxQuadBezierLength(n1, midControl, n2),
        };
        if (forward1 === 1 || forward1 === -1) merged.oneWay = forward1;
        const startBans = s1.bannedTurns?.[inner1 === 'end' ? 'start' : 'end'];
        const endBans = s2.bannedTurns?.[inner2 === 'start' ? 'end' : 'start'];
        if (startBans) setBans(merged, 'start', [...startBans]);
        if (endBans) setBans(merged, 'end', [...endBans]);
        this.segments.set(mergedId, merged);
        this.invalidateAdjCache();
        this.replaceTurnTarget(other1, s1.id, mergedId);
        this.replaceTurnTarget(other2, s2.id, mergedId);
      }
    }
  }

  public findSegmentNear(pos: Vec2, maxDist = 4.5, accept?: (segment: RoadSegment) => boolean): RoadSegment | null {
    let best: RoadSegment | null = null;
    let bestDistSq = maxDist * maxDist;

    for (const seg of this.segments.values()) {
      if (accept && !accept(seg)) continue;
      const curve = this.getSegmentCurve(seg);
      const hit = closestPointOnQuadBezier(curve.p0, curve.p1, curve.p2, pos);
      if (hit.distSq <= bestDistSq) {
        bestDistSq = hit.distSq;
        best = seg;
      }
    }
    return best;
  }

  public refreshElevations(terrain: TerrainData): void {
    if (this.nodes.size === 0) return;
    for (const node of this.nodes.values()) {
      node.elevation = getNodeDeckY(node.id, this, terrain);
    }
    this.version += 1;
  }

  public clear(): void {
    this.nodes.clear();
    this.segments.clear();
    this.nextNodeSeq = 1;
    this.nextSegSeq = 1;
    this.version += 1;
  }

  public loadSnapshot(nodes: RoadNode[], segments: RoadSegment[]): void {
    this.nodes.clear();
    this.segments.clear();
    let maxNode = 0;
    let maxSeg = 0;

    for (const n of nodes) {
      this.nodes.set(n.id, { ...n });
      const m = /^n_(\d+)$/.exec(n.id);
      if (m) maxNode = Math.max(maxNode, Number(m[1]));
    }
    for (const s of segments) {
      this.segments.set(s.id, structuredClone(s));
      const m = /^s_(\d+)$/.exec(s.id);
      if (m) maxSeg = Math.max(maxSeg, Number(m[1]));
    }

    this.nextNodeSeq = maxNode + 1;
    this.nextSegSeq = maxSeg + 1;
    this.version += 1;
  }
}
