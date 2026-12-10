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
  isGroundRoadType,
  isTunnelRoadType,
} from './RoadElevation';
import {
  ROAD_SPECS,
  type QuadCurve,
  type RoadDraftValidation,
  type RoadNode,
  type RoadSegment,
  type RoadType,
  type SnapResult,
  type Vec2,
} from './RoadTypes';

export class RoadGraph {
  public readonly nodes = new Map<string, RoadNode>();
  public readonly segments = new Map<string, RoadSegment>();
  public version = 0;

  private nextNodeSeq = 1;
  private nextSegSeq = 1;

  private genNodeId(): string {
    return `n_${this.nextNodeSeq++}`;
  }

  private genSegId(): string {
    return `s_${this.nextSegSeq++}`;
  }

  public getConnectedSegments(nodeId: string): RoadSegment[] {
    const out: RoadSegment[] = [];
    for (const seg of this.segments.values()) {
      if (seg.startNodeId === nodeId || seg.endNodeId === nodeId) {
        out.push(seg);
      }
    }
    return out;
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
      if (bestSegT < 0.07) {
        const n = this.nodes.get(bestSeg.startNodeId);
        if (n && n.id !== options?.excludeNodeId) {
          return { kind: 'node', point: { x: n.x, z: n.z }, nodeId: n.id };
        }
      } else if (bestSegT > 0.93) {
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
      ...(seg.bridgeHeightOffset ? { bridgeHeightOffset: seg.bridgeHeightOffset } : {}),
    });
    this.segments.set(segBId, {
      id: segBId,
      startNodeId: splitNodeId,
      endNodeId: seg.endNodeId,
      control: right.p1,
      type: seg.type,
      length: approxQuadBezierLength(right.p0, right.p1, right.p2),
      ...(seg.bridgeHeightOffset ? { bridgeHeightOffset: seg.bridgeHeightOffset } : {}),
    });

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
      if (!this.segments.has(cross.targetSegId)) continue;
      const splitNode = this.splitSegmentAt(cross.targetSegId, cross.tTarget, terrain);
      if (!splitNode) continue;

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

  public upgradeSegment(
    segmentId: string,
    targetType: RoadType,
  ): { ok: boolean; prevType?: RoadType; length: number } {
    const seg = this.segments.get(segmentId);
    if (!seg || seg.type === targetType) {
      return { ok: false, length: 0 };
    }
    const prevType = seg.type;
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

    for (const nodeId of endpoints) {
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
        this.segments.set(mergedId, {
          id: mergedId,
          startNodeId: other1,
          endNodeId: other2,
          control: midControl,
          type: s1.type,
          length: approxQuadBezierLength(n1, midControl, n2),
        });
      }
    }
  }

  public findSegmentNear(pos: Vec2, maxDist = 4.5): RoadSegment | null {
    let best: RoadSegment | null = null;
    let bestDistSq = maxDist * maxDist;

    for (const seg of this.segments.values()) {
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
      this.segments.set(s.id, {
        ...s,
        control: { ...s.control },
      });
      const m = /^s_(\d+)$/.exec(s.id);
      if (m) maxSeg = Math.max(maxSeg, Number(m[1]));
    }

    this.nextNodeSeq = maxNode + 1;
    this.nextSegSeq = maxSeg + 1;
    this.version += 1;
  }
}
