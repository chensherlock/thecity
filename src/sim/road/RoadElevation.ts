import type { TerrainData } from '../TerrainData';
import { evalQuadBezier } from './BezierMath';
import type { RoadGraph } from './RoadGraph';
import type { RoadSegment, RoadType, Vec2 } from './RoadTypes';

export const GROUND_DECK_OFFSET = 0.24;
export const WATER_BRIDGE_CLEARANCE = 2.2;
export const LANDMARK_BRIDGE_CLEARANCE = 6.8;
export const BRIDGE_GIRDER_DEPTH = 1.15;
export const ELEVATED_CLEARANCE = 5.4;
export const METRO_CLEARANCE = 7.2;
export const RAMP_LENGTH = 15;
export const TUNNEL_DEPTH = 4.8;
export const TUNNEL_PORTAL_APPROACH = 4.6;
export const TUNNEL_PORTAL_RAMP = 9.0;

function smoothstep(t: number): number {
  const c = Math.max(0, Math.min(1, t));
  return c * c * (3 - 2 * c);
}

export function isZonableRoadType(type: RoadType): boolean {
  return type === 'road_2lane' || type === 'road_4lane';
}

export function isGroundRoadType(type: RoadType): boolean {
  return type === 'road_2lane' || type === 'road_4lane' || type === 'road_bridge';
}

export function isTunnelRoadType(type: RoadType): boolean {
  return type === 'road_tunnel' || type === 'road_mountain_tunnel';
}

export function getGroundRoadDeckY(x: number, z: number, terrain: TerrainData): number {
  const h = terrain.getHeightAt(x, z);
  if (h < terrain.waterLevel + 0.25) {
    return terrain.waterLevel + WATER_BRIDGE_CLEARANCE;
  }
  return h + GROUND_DECK_OFFSET;
}

export function getElevatedDeckY(x: number, z: number, terrain: TerrainData): number {
  return Math.max(terrain.getHeightAt(x, z) + ELEVATED_CLEARANCE, terrain.waterLevel + 6.4);
}

export function getMetroDeckY(x: number, z: number, terrain: TerrainData): number {
  return Math.max(terrain.getHeightAt(x, z) + METRO_CLEARANCE, terrain.waterLevel + 8.0);
}

export function isNodeGroundConnected(nodeId: string, roads: RoadGraph): boolean {
  for (const seg of roads.getConnectedSegments(nodeId)) {
    if (isGroundRoadType(seg.type)) return true;
  }
  return false;
}

export function getNodeDeckY(nodeId: string, roads: RoadGraph, terrain: TerrainData): number {
  const node = roads.nodes.get(nodeId);
  if (!node) return 2.34;
  const connected = roads.getConnectedSegments(nodeId);
  let hasGround = false;
  let hasMetro = false;
  let hasElevated = false;
  for (const seg of connected) {
    if (seg.type === 'metro_track') hasMetro = true;
    else if (isGroundRoadType(seg.type)) hasGround = true;
    else if (seg.type === 'road_elevated') hasElevated = true;
  }
  if (hasMetro) return getMetroDeckY(node.x, node.z, terrain);
  if (hasGround) return getGroundRoadDeckY(node.x, node.z, terrain);
  if (hasElevated) return getElevatedDeckY(node.x, node.z, terrain);
  return getGroundRoadDeckY(node.x, node.z, terrain);
}

export function getPreviewDeckY(
  x: number,
  z: number,
  terrain: TerrainData,
  roadType?: RoadType,
): number {
  if (roadType === 'metro_track') return getMetroDeckY(x, z, terrain);
  if (roadType === 'road_elevated') return getElevatedDeckY(x, z, terrain);
  return getGroundRoadDeckY(x, z, terrain);
}

export function getPreviewPointY(
  x: number,
  z: number,
  terrain: TerrainData,
  roadType: RoadType,
  snappedNodeId?: string,
  snappedSegmentId?: string,
  roads?: RoadGraph,
): number {
  if (roads) {
    if (snappedNodeId) {
      return getNodeDeckY(snappedNodeId, roads, terrain);
    }
    if (snappedSegmentId) {
      const seg = roads.segments.get(snappedSegmentId);
      if (seg) {
        if (seg.type === 'metro_track') return getMetroDeckY(x, z, terrain);
        if (seg.type === 'road_elevated') return getElevatedDeckY(x, z, terrain);
        return getGroundRoadDeckY(x, z, terrain);
      }
    }
  }
  return getPreviewDeckY(x, z, terrain, roadType);
}

export interface AutoRoadSpanInfo {
  crossesWater: boolean;
  crossesValley: boolean;
  maxDip: number;
}

export function analyzeAutoRoadSpan(
  p0: Vec2,
  p1: Vec2,
  p2: Vec2,
  startY: number,
  endY: number,
  terrain: TerrainData,
): AutoRoadSpanInfo {
  let crossesWater = false;
  let maxDip = 0;
  for (let i = 1; i <= 9; i++) {
    const t = i / 10;
    const pt = evalQuadBezier(p0, p1, p2, t);
    const h = terrain.getHeightAt(pt.x, pt.z);
    if (h < terrain.waterLevel + 0.25) {
      crossesWater = true;
    }
    const chordY = startY + (endY - startY) * smoothstep(t);
    const dip = chordY - (h + GROUND_DECK_OFFSET);
    if (dip > maxDip) {
      maxDip = dip;
    }
  }
  return {
    crossesWater,
    crossesValley: maxDip > 1.75,
    maxDip,
  };
}

export function computeAutoRoadDeckY(
  p0: Vec2,
  p1: Vec2,
  p2: Vec2,
  length: number,
  t: number,
  pt: Vec2,
  startY: number,
  endY: number,
  terrain: TerrainData,
  spanInfo?: AutoRoadSpanInfo,
  bridgeHeightOffset = 0,
): number {
  const clampedT = Math.max(0, Math.min(1, t));
  const chordY = startY + (endY - startY) * smoothstep(clampedT);
  const groundH = terrain.getHeightAt(pt.x, pt.z);
  const terrainDeckY = groundH + GROUND_DECK_OFFSET;
  const s = Math.sin(clampedT * Math.PI);
  const arch = s * s;
  const endDist = Math.min(clampedT, 1 - clampedT) * Math.max(1, length);
  const edgeT = smoothstep(Math.min(1, endDist / 5.0));
  const extraH = Math.max(0, Math.min(10, bridgeHeightOffset));

  const span = spanInfo ?? analyzeAutoRoadSpan(p0, p1, p2, startY, endY, terrain);

  if (span.crossesWater) {
    const baseClear = length >= 36 ? 6.8 : 4.8;
    const clearance = baseClear + extraH;
    const archTarget = Math.max(
      chordY + Math.max(length >= 36 ? 2.0 : 1.0, extraH * 0.85),
      terrain.waterLevel + clearance,
    );
    const bridgeY = chordY + Math.max(0, archTarget - chordY) * arch;
    const clampedSurface = Math.max(
      groundH < terrain.waterLevel + 0.25 ? terrain.waterLevel + WATER_BRIDGE_CLEARANCE : terrainDeckY,
      terrainDeckY,
    );
    const surfaceBlend = chordY + (clampedSurface - chordY) * edgeT;
    return Math.max(surfaceBlend, bridgeY);
  }

  if (span.crossesValley) {
    const viaductY = chordY + (Math.min(1.2, span.maxDip * 0.12) + extraH * 0.7) * arch;
    const surfaceBlend = chordY + (terrainDeckY - chordY) * edgeT;
    return Math.max(surfaceBlend, viaductY);
  }

  return chordY + (terrainDeckY - chordY) * edgeT;
}

export function getSegmentBridgeClearance(
  seg: RoadSegment,
  roads: RoadGraph,
  terrain: TerrainData,
  tideOffset = 0,
): number | null {
  if (isTunnelRoadType(seg.type) || seg.type === 'metro_track' || seg.type === 'road_elevated' || seg.type === 'road_ramp') {
    return null;
  }
  const curve = roads.getSegmentCurve(seg);
  let hasWater = false;
  let maxChannelDeckY = -Infinity;
  let maxWaterDeckY = -Infinity;

  for (let i = 1; i <= 15; i++) {
    const t = i / 16;
    const pt = evalQuadBezier(curve.p0, curve.p1, curve.p2, t);
    const h = terrain.getHeightAt(pt.x, pt.z);
    if (h < terrain.waterLevel + 0.25) {
      hasWater = true;
      const deckY = getSegmentSampleY(seg, t, pt, roads, terrain);
      if (deckY > maxWaterDeckY) maxWaterDeckY = deckY;
      if (h < terrain.waterLevel - 0.35 && deckY > maxChannelDeckY) {
        maxChannelDeckY = deckY;
      }
    }
  }

  if (!hasWater && seg.type !== 'road_bridge') return null;
  const refDeckY = Number.isFinite(maxChannelDeckY) && maxChannelDeckY > -Infinity
    ? maxChannelDeckY
    : Number.isFinite(maxWaterDeckY) && maxWaterDeckY > -Infinity
      ? maxWaterDeckY
      : getSegmentSampleY(
          seg,
          0.5,
          evalQuadBezier(curve.p0, curve.p1, curve.p2, 0.5),
          roads,
          terrain,
        );
  const liveSeaY = terrain.waterLevel + tideOffset;
  return Math.max(0.2, Math.round((refDeckY - BRIDGE_GIRDER_DEPTH - liveSeaY) * 10) / 10);
}

export function getSegmentSampleY(
  seg: RoadSegment,
  t: number,
  pt: Vec2,
  roads: RoadGraph,
  terrain: TerrainData,
): number {
  if (seg.type === 'road_2lane' || seg.type === 'road_4lane') {
    const startY = getNodeDeckY(seg.startNodeId, roads, terrain);
    const endY = getNodeDeckY(seg.endNodeId, roads, terrain);
    const curve = roads.getSegmentCurve(seg);
    return computeAutoRoadDeckY(
      curve.p0,
      curve.p1,
      curve.p2,
      seg.length,
      t,
      pt,
      startY,
      endY,
      terrain,
      undefined,
      seg.bridgeHeightOffset ?? 0,
    );
  }
  if (seg.type === 'metro_track') {
    return getMetroDeckY(pt.x, pt.z, terrain);
  }
  if (seg.type === 'road_bridge') {
    const extraH = Math.max(0, Math.min(10, seg.bridgeHeightOffset ?? 0));
    const baseY = getGroundRoadDeckY(pt.x, pt.z, terrain);
    const archY = Math.max(
      terrain.getHeightAt(pt.x, pt.z) + 0.5,
      terrain.waterLevel + LANDMARK_BRIDGE_CLEARANCE + extraH,
    );
    const archFactor = Math.sin(Math.max(0, Math.min(1, t)) * Math.PI);
    return baseY + Math.max(0, archY - baseY) * (archFactor * archFactor);
  }
  if (seg.type === 'road_mountain_tunnel') {
    const startNode = roads.nodes.get(seg.startNodeId);
    const endNode = roads.nodes.get(seg.endNodeId);
    const startY = startNode
      ? getGroundRoadDeckY(startNode.x, startNode.z, terrain)
      : getGroundRoadDeckY(pt.x, pt.z, terrain);
    const endY = endNode
      ? getGroundRoadDeckY(endNode.x, endNode.z, terrain)
      : getGroundRoadDeckY(pt.x, pt.z, terrain);
    return startY + (endY - startY) * smoothstep(t);
  }

  if (seg.type === 'road_tunnel') {
    const startNode = roads.nodes.get(seg.startNodeId);
    const endNode = roads.nodes.get(seg.endNodeId);
    const startY = startNode
      ? getGroundRoadDeckY(startNode.x, startNode.z, terrain)
      : getGroundRoadDeckY(pt.x, pt.z, terrain);
    const endY = endNode
      ? getGroundRoadDeckY(endNode.x, endNode.z, terrain)
      : getGroundRoadDeckY(pt.x, pt.z, terrain);
    const linearEndY = startY + (endY - startY) * t;
    const groundH = terrain.getHeightAt(pt.x, pt.z);
    const targetUnderY = Math.min(
      linearEndY - 3.8,
      groundH - TUNNEL_DEPTH,
      terrain.waterLevel - 2.8,
    );
    const approach = Math.min(TUNNEL_PORTAL_APPROACH, seg.length * 0.14);
    const ramp = Math.min(TUNNEL_PORTAL_RAMP, seg.length * 0.28);
    const dStart = t * seg.length;
    const dEnd = (1 - t) * seg.length;

    let depthFactor = 1;
    if (dStart < approach) {
      depthFactor = 0;
    } else if (dStart < approach + ramp && ramp > 1e-4) {
      depthFactor *= smoothstep((dStart - approach) / ramp);
    }
    if (dEnd < approach) {
      depthFactor = 0;
    } else if (dEnd < approach + ramp && ramp > 1e-4) {
      depthFactor *= smoothstep((dEnd - approach) / ramp);
    }
    return linearEndY + (targetUnderY - linearEndY) * depthFactor;
  }

  const gY = getGroundRoadDeckY(pt.x, pt.z, terrain);

  if (seg.type === 'road_ramp') {
    const startY = getNodeDeckY(seg.startNodeId, roads, terrain);
    const endY = getNodeDeckY(seg.endNodeId, roads, terrain);
    const interp = startY + (endY - startY) * smoothstep(t);
    return Math.max(gY, interp);
  }

  // road_elevated: smoothly ramp down to any ground-connected endpoint
  const eY = getElevatedDeckY(pt.x, pt.z, terrain);
  const startRamp = isNodeGroundConnected(seg.startNodeId, roads);
  const endRamp = isNodeGroundConnected(seg.endNodeId, roads);

  let elevFactor = 1;
  if (startRamp && seg.length > 1) {
    const dStart = t * seg.length;
    if (dStart < RAMP_LENGTH) {
      elevFactor *= smoothstep(dStart / RAMP_LENGTH);
    }
  }
  if (endRamp && seg.length > 1) {
    const dEnd = (1 - t) * seg.length;
    if (dEnd < RAMP_LENGTH) {
      elevFactor *= smoothstep(dEnd / RAMP_LENGTH);
    }
  }

  return gY + (eY - gY) * elevFactor;
}

/**
 * Shared authoritative road deck Y used identically by RoadMeshBuilder, LaneGraph,
 * and PedestrianSystem so vehicle wheels and sidewalks never sink on cross-sloped terrain.
 */
export function getRoadDeckSampleY(
  seg: RoadSegment,
  t: number,
  pt: Vec2,
  rx: number,
  rz: number,
  roads: RoadGraph,
  terrain: TerrainData,
  sideHalfWidth = 3.6,
): number {
  let y = getSegmentSampleY(seg, t, pt, roads, terrain);
  if (seg.type === 'road_2lane' || seg.type === 'road_4lane') {
    const leftH = terrain.getHeightAt(pt.x - rx * sideHalfWidth, pt.z - rz * sideHalfWidth);
    const rightH = terrain.getHeightAt(pt.x + rx * sideHalfWidth, pt.z + rz * sideHalfWidth);
    const sideClearY = Math.max(leftH, rightH) + 0.12;
    if (sideClearY > y) {
      const dStart = t * seg.length;
      const dEnd = (1 - t) * seg.length;
      const edgeFade = Math.min(1, dStart / 4.0, dEnd / 4.0);
      const lift = Math.min(0.45, sideClearY - y) * smoothstep(edgeFade);
      y += lift;
    }
  }
  return y;
}
