import type { TerrainData } from '../TerrainData';
import { evalQuadBezier } from './BezierMath';
import type { RoadGraph } from './RoadGraph';
import { BRIDGE_STYLE_SPECS, ROAD_SPECS, type RoadSegment, type RoadType, type Vec2 } from './RoadTypes';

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
  const landY = h + GROUND_DECK_OFFSET;
  const waterY = terrain.waterLevel + WATER_BRIDGE_CLEARANCE;
  if (h <= terrain.waterLevel - 0.25) {
    return waterY;
  }
  if (h < terrain.waterLevel + 0.45) {
    const u = smoothstep((h - (terrain.waterLevel - 0.25)) / 0.7);
    return waterY + (landY - waterY) * u;
  }
  return landY;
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
  deepWater: boolean;
  waterSamples: number;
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
  let deepWater = false;
  let waterSamples = 0;
  let maxDip = 0;
  for (let i = 1; i <= 9; i++) {
    const t = i / 10;
    const pt = evalQuadBezier(p0, p1, p2, t);
    const h = terrain.getHeightAt(pt.x, pt.z);
    if (h < terrain.waterLevel + 0.25) {
      crossesWater = true;
      waterSamples += 1;
      if (h < terrain.waterLevel - 0.35) {
        deepWater = true;
      }
    }
    const chordY = startY + (endY - startY) * smoothstep(t);
    const dip = chordY - (h + GROUND_DECK_OFFSET);
    if (dip > maxDip) {
      maxDip = dip;
    }
  }
  return {
    crossesWater,
    deepWater,
    waterSamples,
    crossesValley: maxDip > 1.75,
    maxDip,
  };
}

/**
 * Returns the normalized endpoint margin [0..0.24] reserved for an intersection hub
 * so bridge decks finish descending to ground level before the junction setback.
 */
export function getEndpointLandingMarginFrac(
  nodeId: string,
  segLength: number,
  roads: RoadGraph,
): number {
  const connected = roads.getConnectedSegments(nodeId);
  if (connected.length < 2) return 0;
  let maxHalf = 0;
  for (const s of connected) {
    maxHalf = Math.max(maxHalf, ROAD_SPECS[s.type].totalWidth * 0.5);
  }
  const setback = connected.length === 2 ? Math.min(4.8, maxHalf * 0.85) : maxHalf * 1.45;
  return Math.min(0.24, setback / Math.max(16, segLength));
}

/**
 * Trapezoidal bridge elevation profile: climbs smoothly from ground level at both approaches
 * (after any intersection landing margin) to maintain a wide, flat full-height elevated deck
 * across the central waterway.
 */
function bridgeDeckProfile(
  t: number,
  length: number,
  extraH: number,
  startMargin = 0,
  endMargin = 0,
): number {
  const ct = Math.max(0, Math.min(1, t));
  const uStart = Math.max(0, Math.min(0.26, startMargin));
  const uEnd = Math.max(uStart + 0.25, Math.min(1, 1 - Math.max(0, Math.min(0.26, endMargin))));
  if (ct <= uStart || ct >= uEnd) return 0;
  const usable = uEnd - uStart;
  const u = (ct - uStart) / usable;
  const rampFrac = Math.min(0.32, Math.max(0.16, (9.0 + extraH * 1.35) / Math.max(24, length * usable)));
  if (u < rampFrac) return smoothstep(u / rampFrac);
  if (u > 1 - rampFrac) return smoothstep((1 - u) / rampFrac);
  return 1.0;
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
  startMargin = 0,
  endMargin = 0,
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
    const isRealBridge = span.deepWater || span.waterSamples >= 3 || length >= 28;
    if (!isRealBridge) {
      // Shallow shoreline graze on a short coastal road: keep a smooth low causeway instead of a 4.8m roller-coaster hump
      const causewayFloor = terrain.waterLevel + 1.15 + extraH * arch;
      const surfaceBlend = chordY + (Math.max(terrainDeckY, causewayFloor) - chordY) * edgeT;
      return Math.max(chordY, surfaceBlend);
    }
    const baseClear = length >= 36 ? 6.8 : 4.8;
    const clearance = baseClear + extraH;
    const archTarget = Math.max(
      chordY + Math.max(length >= 36 ? 2.0 : 1.0, extraH * 0.85),
      terrain.waterLevel + clearance,
    );
    const profile = bridgeDeckProfile(clampedT, length, extraH, startMargin, endMargin);
    const bridgeY = chordY + Math.max(0, archTarget - chordY) * profile;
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
  const physicalClearance = Math.max(0.2, Math.round((refDeckY - BRIDGE_GIRDER_DEPTH - liveSeaY) * 10) / 10);
  // Bascule drawbridges open their twin leaves automatically for approaching ships
  if (seg.bridgeStyle === 'bascule') {
    return Math.max(12.0, physicalClearance);
  }
  return physicalClearance;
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
    const styleBonus = seg.bridgeStyle ? BRIDGE_STYLE_SPECS[seg.bridgeStyle].clearanceBonusM : 0;
    const startMargin = getEndpointLandingMarginFrac(seg.startNodeId, seg.length, roads);
    const endMargin = getEndpointLandingMarginFrac(seg.endNodeId, seg.length, roads);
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
      (seg.bridgeHeightOffset ?? 0) + styleBonus,
      startMargin,
      endMargin,
    );
  }
  if (seg.type === 'metro_track') {
    return getMetroDeckY(pt.x, pt.z, terrain);
  }
  if (seg.type === 'road_bridge') {
    const styleBonus = seg.bridgeStyle ? BRIDGE_STYLE_SPECS[seg.bridgeStyle].clearanceBonusM : 0;
    const extraH = Math.max(0, Math.min(12, (seg.bridgeHeightOffset ?? 0) + styleBonus));
    const baseY = getGroundRoadDeckY(pt.x, pt.z, terrain);
    const archY = Math.max(
      terrain.getHeightAt(pt.x, pt.z) + 0.5,
      terrain.waterLevel + LANDMARK_BRIDGE_CLEARANCE + extraH,
    );
    const startMargin = getEndpointLandingMarginFrac(seg.startNodeId, seg.length, roads);
    const endMargin = getEndpointLandingMarginFrac(seg.endNodeId, seg.length, roads);
    const profile = bridgeDeckProfile(t, seg.length, extraH, startMargin, endMargin);
    return baseY + Math.max(0, archY - baseY) * profile;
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
    const sideClearY = Math.max(leftH, rightH) + 0.18;
    if (sideClearY > y) {
      const dStart = t * seg.length;
      const dEnd = (1 - t) * seg.length;
      const edgeFade = Math.max(0.35, Math.min(1, dStart / 4.0, dEnd / 4.0));
      const lift = Math.min(1.15, sideClearY - y) * smoothstep(edgeFade);
      y += lift;
    }
  }
  return y;
}
