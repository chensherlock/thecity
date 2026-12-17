import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/examples/jsm/geometries/RoundedBoxGeometry.js';
import { mergeGeometriesSimple } from '../assets/GeoUtils';
import { PALETTE } from '../assets/Palette';
import { getProceduralTextures } from '../assets/ProceduralTextures';
import type { TerrainData } from '../sim/TerrainData';
import {
  closestPointOnQuadBezier,
  evalQuadBezier,
  evalQuadBezierTangent,
} from '../sim/road/BezierMath';
import {
  BRIDGE_GIRDER_DEPTH,
  LANDMARK_BRIDGE_CLEARANCE,
  TUNNEL_PORTAL_APPROACH,
  analyzeAutoRoadSpan,
  computeAutoRoadDeckY,
  getGroundRoadDeckY,
  getNodeDeckY,
  getPreviewDeckY,
  getRoadDeckSampleY,
  getSegmentSampleY,
  isGroundRoadType,
  isTunnelRoadType,
} from '../sim/road/RoadElevation';
import type { RoadGraph } from '../sim/road/RoadGraph';
import { ROAD_SPECS, type BridgeStyle, type RoadSegment, type RoadType, type Vec2 } from '../sim/road/RoadTypes';

export function getRoadDeckY(x: number, z: number, terrain: TerrainData): number {
  return getGroundRoadDeckY(x, z, terrain);
}

/**
 * Ensures upward-facing (+Y) triangle winding in Three.js right-handed XZ space.
 */
function pushTriUp(out: number[], a: THREE.Vector3, b: THREE.Vector3, c: THREE.Vector3): void {
  const crossY = (b.x - a.x) * (c.z - a.z) - (b.z - a.z) * (c.x - a.x);
  if (crossY > 0) {
    out.push(a.x, a.y, a.z, c.x, c.y, c.z, b.x, b.y, b.z);
  } else {
    out.push(a.x, a.y, a.z, b.x, b.y, b.z, c.x, c.y, c.z);
  }
}

function pushQuadUp(
  out: number[],
  a: THREE.Vector3,
  b: THREE.Vector3,
  c: THREE.Vector3,
  d: THREE.Vector3,
): void {
  pushTriUp(out, a, b, c);
  pushTriUp(out, a, c, d);
}

function pushTriDown(out: number[], a: THREE.Vector3, b: THREE.Vector3, c: THREE.Vector3): void {
  const crossY = (b.x - a.x) * (c.z - a.z) - (b.z - a.z) * (c.x - a.x);
  if (crossY < 0) {
    out.push(a.x, a.y, a.z, c.x, c.y, c.z, b.x, b.y, b.z);
  } else {
    out.push(a.x, a.y, a.z, b.x, b.y, b.z, c.x, c.y, c.z);
  }
}

function pushQuadDown(
  out: number[],
  a: THREE.Vector3,
  b: THREE.Vector3,
  c: THREE.Vector3,
  d: THREE.Vector3,
): void {
  pushTriDown(out, a, b, c);
  pushTriDown(out, a, c, d);
}

/**
 * Outward-facing vertical skirt wall from topA -> topB dropping down by `depth`.
 * Assumes outward direction is to the right of (topB - topA) or handled via cross check.
 */
function pushSideWall(
  out: number[],
  topA: THREE.Vector3,
  topB: THREE.Vector3,
  outwardNormalX: number,
  outwardNormalZ: number,
  depth = 1.15,
): void {
  const botA = new THREE.Vector3(topA.x, topA.y - depth, topA.z);
  const botB = new THREE.Vector3(topB.x, topB.y - depth, topB.z);

  // Check face normal of (topA, botA, topB)
  const ux = botA.x - topA.x;
  const uy = botA.y - topA.y;
  const uz = botA.z - topA.z;
  const vx = topB.x - topA.x;
  const vy = topB.y - topA.y;
  const vz = topB.z - topA.z;
  const nx = uy * vz - uz * vy;
  const nz = ux * vy - uy * vx;

  if (nx * outwardNormalX + nz * outwardNormalZ >= 0) {
    out.push(
      topA.x, topA.y, topA.z, botA.x, botA.y, botA.z, topB.x, topB.y, topB.z,
      topB.x, topB.y, topB.z, botA.x, botA.y, botA.z, botB.x, botB.y, botB.z,
    );
  } else {
    out.push(
      topA.x, topA.y, topA.z, topB.x, topB.y, topB.z, botA.x, botA.y, botA.z,
      topB.x, topB.y, topB.z, botB.x, botB.y, botB.z, botA.x, botA.y, botA.z,
    );
  }
}

function buildBufferGeo(positions: number[]): THREE.BufferGeometry {
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  const uvs = new Float32Array((positions.length / 3) * 2);
  for (let i = 0, u = 0; i < positions.length; i += 3, u += 2) {
    uvs[u] = positions[i] / 6;
    uvs[u + 1] = positions[i + 2] / 6;
  }
  geo.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
  geo.computeVertexNormals();
  return geo;
}

function smoothstep(t: number): number {
  const c = Math.max(0, Math.min(1, t));
  return c * c * (3 - 2 * c);
}

/**
 * Computes intersection of ray (pA + u*dirA) and (pB + v*dirB) in XZ.
 * Returns null if nearly parallel or intersection is behind/too far.
 */
function intersectLines2D(
  pA: Vec2,
  dirA: Vec2,
  pB: Vec2,
  dirB: Vec2,
  maxDist = 20,
): Vec2 | null {
  const det = dirA.x * dirB.z - dirA.z * dirB.x;
  if (Math.abs(det) < 0.14) return null;
  const dx = pB.x - pA.x;
  const dz = pB.z - pA.z;
  const u = (dx * dirB.z - dz * dirB.x) / det;
  const v = (dx * dirA.z - dz * dirA.x) / det;
  if (u < -1 || u > maxDist || v < -1 || v > maxDist) return null;
  return { x: pA.x + dirA.x * u, z: pA.z + dirA.z * u };
}

function evalQuadVec3(a: THREE.Vector3, ctrl: THREE.Vector3, b: THREE.Vector3, t: number): THREE.Vector3 {
  const omt = 1 - t;
  return new THREE.Vector3(
    omt * omt * a.x + 2 * omt * t * ctrl.x + t * t * b.x,
    omt * omt * a.y + 2 * omt * t * ctrl.y + t * t * b.y,
    omt * omt * a.z + 2 * omt * t * ctrl.z + t * t * b.z,
  );
}

/**
 * Generates a terrain-hugging (or elevated/sloped/arched) ribbon geometry for previews and highlights.
 */
export function buildRibbonPreviewGeometry(
  p0: Vec2,
  p1: Vec2,
  p2: Vec2,
  width: number,
  terrain: TerrainData,
  yOffset = 0.28,
  roadType?: RoadType,
  startYOverride?: number,
  endYOverride?: number,
  bridgeHeightOffset = 0,
): THREE.BufferGeometry {
  const approxLen = Math.hypot(p2.x - p0.x, p2.z - p0.z) + Math.hypot(p1.x - p0.x, p1.z - p0.z);
  const chordLen = Math.hypot(p2.x - p0.x, p2.z - p0.z);
  const previewLen = Math.max(approxLen * 0.5, chordLen);
  const steps = Math.max(10, Math.min(48, Math.ceil(approxLen / 2.2)));
  const halfW = width * 0.5;
  const verts: number[] = [];

  const isAutoRoad =
    (roadType === 'road_2lane' || roadType === 'road_4lane') &&
    startYOverride !== undefined &&
    endYOverride !== undefined;
  const autoSpanInfo = isAutoRoad
    ? analyzeAutoRoadSpan(p0, p1, p2, startYOverride, endYOverride, terrain)
    : undefined;

  let prevL: THREE.Vector3 | null = null;
  let prevR: THREE.Vector3 | null = null;

  for (let i = 0; i <= steps; i++) {
    const t = i / steps;
    const pt = evalQuadBezier(p0, p1, p2, t);
    const tan = evalQuadBezierTangent(p0, p1, p2, t);
    const rx = -tan.z;
    const rz = tan.x;

    const lx = pt.x - rx * halfW;
    const lz = pt.z - rz * halfW;
    const rxPos = pt.x + rx * halfW;
    const rzPos = pt.z + rz * halfW;

    let centerY: number;
    if (isAutoRoad && startYOverride !== undefined && endYOverride !== undefined) {
      centerY =
        computeAutoRoadDeckY(
          p0,
          p1,
          p2,
          previewLen,
          t,
          pt,
          startYOverride,
          endYOverride,
          terrain,
          autoSpanInfo,
          bridgeHeightOffset,
        ) + yOffset;
    } else if (startYOverride !== undefined && endYOverride !== undefined && (!roadType || !isTunnelRoadType(roadType))) {
      const groundFloor = getGroundRoadDeckY(pt.x, pt.z, terrain);
      centerY = Math.max(groundFloor, startYOverride + (endYOverride - startYOverride) * smoothstep(t)) + yOffset;
    } else if (roadType === 'road_tunnel' || roadType === 'road_mountain_tunnel') {
      centerY = getGroundRoadDeckY(pt.x, pt.z, terrain) + yOffset;
    } else if (roadType === 'road_bridge') {
      const baseY = getGroundRoadDeckY(pt.x, pt.z, terrain);
      const archY = Math.max(
        terrain.getHeightAt(pt.x, pt.z) + 0.5,
        terrain.waterLevel + LANDMARK_BRIDGE_CLEARANCE + bridgeHeightOffset,
      );
      const archFactor = Math.sin(t * Math.PI);
      centerY = baseY + Math.max(0, archY - baseY) * (archFactor * archFactor) + yOffset;
    } else {
      centerY = getPreviewDeckY(pt.x, pt.z, terrain, roadType) + yOffset;
    }

    const lVec = new THREE.Vector3(lx, centerY, lz);
    const rVec = new THREE.Vector3(rxPos, centerY, rzPos);

    if (prevL && prevR) {
      pushQuadUp(verts, prevL, prevR, rVec, lVec);
    }
    prevL = lVec;
    prevR = rVec;
  }

  return buildBufferGeo(verts);
}

interface JunctionArm {
  angle: number;
  dirX: number;
  dirZ: number;
  sideLeft: THREE.Vector3;
  sideRight: THREE.Vector3;
  aspLeft: THREE.Vector3;
  aspRight: THREE.Vector3;
  asphaltHalfW: number;
  totalHalfW: number;
  is4Lane: boolean;
  isBridgeSpan: boolean;
}

/**
 * Rebuilds procedural road ribbons, sidewalks, lane markings, bridge pillars,
 * and multi-way intersection polygons from the authoritative RoadGraph.
 */
function createLampGroundPoolTexture(): THREE.CanvasTexture | null {
  if (typeof document === 'undefined') return null;
  const size = 128;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;
  const grad = ctx.createRadialGradient(size / 2, size / 2, 2, size / 2, size / 2, size / 2);
  grad.addColorStop(0, 'rgba(255, 232, 168, 0.85)');
  grad.addColorStop(0.4, 'rgba(255, 206, 118, 0.42)');
  grad.addColorStop(0.75, 'rgba(255, 184, 86, 0.12)');
  grad.addColorStop(1, 'rgba(255, 184, 86, 0)');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, size, size);
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.needsUpdate = true;
  return tex;
}

export class RoadMeshBuilder {
  public readonly group = new THREE.Group();
  private builtVersion = -1;
  private builtTerrainVersion = -1;

  private readonly sidewalkMat = new THREE.MeshStandardMaterial({
    color: PALETTE.roadSidewalk,
    map: getProceduralTextures()?.sidewalk ?? null,
    bumpMap: getProceduralTextures()?.sidewalk ?? null,
    bumpScale: 0.025,
    roughness: 0.9,
    metalness: 0.02,
    flatShading: false,
    polygonOffset: true,
    polygonOffsetFactor: -1,
    polygonOffsetUnits: -1,
  });

  private readonly asphaltMat = new THREE.MeshStandardMaterial({
    color: PALETTE.roadAsphalt,
    map: getProceduralTextures()?.asphalt ?? null,
    roughness: 0.88,
    metalness: 0.04,
    flatShading: false,
    polygonOffset: true,
    polygonOffsetFactor: -2,
    polygonOffsetUnits: -2,
  });

  private readonly metroDeckMat = new THREE.MeshStandardMaterial({
    color: 0x7c858f,
    roughness: 0.86,
    metalness: 0.08,
    flatShading: false,
    polygonOffset: true,
    polygonOffsetFactor: -1,
    polygonOffsetUnits: -1,
  });

  private readonly railSteelMat = new THREE.MeshStandardMaterial({
    color: 0xd0d7de,
    roughness: 0.38,
    metalness: 0.65,
    flatShading: false,
    polygonOffset: true,
    polygonOffsetFactor: -2,
    polygonOffsetUnits: -2,
  });

  private readonly sleeperMat = new THREE.MeshStandardMaterial({
    color: 0x50565e,
    roughness: 0.9,
    flatShading: false,
    polygonOffset: true,
    polygonOffsetFactor: -1,
    polygonOffsetUnits: -1,
  });

  private readonly yellowLineMat = new THREE.MeshStandardMaterial({
    color: PALETTE.roadLineYellow,
    roughness: 0.7,
    polygonOffset: true,
    polygonOffsetFactor: -3,
    polygonOffsetUnits: -3,
  });

  private readonly whiteLineMat = new THREE.MeshStandardMaterial({
    color: PALETTE.roadLineWhite,
    roughness: 0.7,
    polygonOffset: true,
    polygonOffsetFactor: -3,
    polygonOffsetUnits: -3,
  });

  private readonly pillarMat = new THREE.MeshStandardMaterial({
    color: PALETTE.roadBridgePillar,
    roughness: 0.92,
    flatShading: false,
  });

  private readonly bridgeTowerMat = new THREE.MeshStandardMaterial({
    color: 0xc94a38,
    roughness: 0.62,
    metalness: 0.16,
    flatShading: false,
  });

  private readonly bridgeCableMat = new THREE.MeshStandardMaterial({
    color: 0xe2e8f0,
    roughness: 0.35,
    metalness: 0.55,
    flatShading: false,
  });

  private readonly lampPoleMat = new THREE.MeshStandardMaterial({
    color: 0x3b4048,
    roughness: 0.75,
    metalness: 0.25,
    flatShading: false,
  });

  private readonly lampBulbMat = new THREE.MeshStandardMaterial({
    color: 0xfff0c8,
    emissive: 0xffd27d,
    emissiveIntensity: 0,
    roughness: 0.3,
  });
  private readonly lampPoolTex = createLampGroundPoolTexture();
  private readonly lampPoolMat = new THREE.MeshBasicMaterial({
    color: 0xffdf99,
    map: this.lampPoolTex,
    transparent: true,
    opacity: 0,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
    polygonOffset: true,
    polygonOffsetFactor: -3,
  });

  private readonly tunnelConcreteMat = new THREE.MeshStandardMaterial({
    color: 0x8d959e,
    roughness: 0.88,
    metalness: 0.04,
  });

  private readonly tunnelInteriorMat = new THREE.MeshStandardMaterial({
    color: 0x1b2028,
    roughness: 0.96,
    metalness: 0.02,
    side: THREE.DoubleSide,
  });

  private readonly tunnelAccentMat = new THREE.MeshStandardMaterial({
    color: 0xf59e0b,
    roughness: 0.5,
    metalness: 0.1,
    flatShading: false,
  });

  private readonly tunnelEarthMat = new THREE.MeshStandardMaterial({
    color: PALETTE.grassValley,
    roughness: 0.92,
    metalness: 0.02,
    flatShading: false,
  });

  private readonly cSidewalkBase = new THREE.Color(PALETTE.roadSidewalk);
  private readonly cAsphaltBase = new THREE.Color(PALETTE.roadAsphalt);
  private readonly cSnowSurface = new THREE.Color(0xeaf2fa);
  private readonly cSnowAsphalt = new THREE.Color(0x97a4b2);
  private readonly cGrassBase = new THREE.Color(PALETTE.grassValley);

  private meshes: THREE.Object3D[] = [];
  private basculeBridges: Array<{
    segId: string;
    leafA: THREE.Group;
    leafB: THREE.Group;
  }> = [];
  private currentSnow = 0;
  private readonly xrayGroup = new THREE.Group();
  private xrayKey = '';

  constructor() {
    this.xrayGroup.renderOrder = 6;
    this.group.add(this.xrayGroup);
  }

  public setNightFactor(nightFactor: number): void {
    this.lampBulbMat.emissiveIntensity = nightFactor > 0.05 ? nightFactor * 2.5 : 0;
    this.lampPoolMat.visible = nightFactor > 0.05;
    this.lampPoolMat.opacity = nightFactor > 0.05 ? Math.min(0.72, nightFactor * 0.68) : 0;
  }

  public updateBasculeBridges(
    basculeStates: ReadonlyMap<string, { openRatio: number }>,
  ): void {
    if (this.basculeBridges.length === 0) return;
    const maxAngle = 0.84; // ~48 degrees upward swing for passing ships
    for (const br of this.basculeBridges) {
      const r = basculeStates.get(br.segId)?.openRatio ?? 0;
      const smooth = r * r * (3 - 2 * r);
      const ang = smooth * maxAngle;
      br.leafA.rotation.x = -ang;
      br.leafB.rotation.x = ang;
    }
  }

  public setSnowAccumulation(snow: number): void {
    const s = Math.max(0, Math.min(1, snow));
    this.currentSnow = s;
    this.sidewalkMat.color.copy(this.cSidewalkBase).lerp(this.cSnowSurface, s * 0.9);
    this.asphaltMat.color.copy(this.cAsphaltBase).lerp(this.cSnowAsphalt, s * 0.72);
    this.tunnelEarthMat.color.copy(this.cGrassBase).lerp(this.cSnowSurface, s * 0.88);
  }

  public setRainWetness(wetness: number): void {
    const w = Math.max(0, Math.min(1, wetness)) * (1 - this.currentSnow);
    this.asphaltMat.roughness = 0.9 - w * 0.48;
  }

  public sync(roads: RoadGraph, terrain: TerrainData): void {
    if (roads.version === this.builtVersion && terrain.version === this.builtTerrainVersion) return;
    this.builtVersion = roads.version;
    this.builtTerrainVersion = terrain.version;

    this.clearMeshes();
    if (roads.segments.size === 0) return;

    const sidewalkVerts: number[] = [];
    const asphaltVerts: number[] = [];
    const metroDeckVerts: number[] = [];
    const steelRailVerts: number[] = [];
    const sleeperVerts: number[] = [];
    const soffitVerts: number[] = [];
    const yellowVerts: number[] = [];
    const whiteVerts: number[] = [];
    const railVerts: number[] = [];
    const tunnelInteriorVerts: number[] = [];
    const pillarPositions: Array<{ x: number; z: number; topY: number; bottomY: number }> = [];
    const lampPositions: Array<{ x: number; y: number; z: number; angle: number }> = [];
    const bridgeTowers: Array<{
      x: number;
      y: number;
      z: number;
      tx: number;
      tz: number;
      rx: number;
      rz: number;
      halfW: number;
      spanLength: number;
      anchors: Array<{ side: -1 | 1; tier: number; x: number; y: number; z: number }>;
    }> = [];
    const styledBridges: Array<{
      style: BridgeStyle;
      seg: RoadSegment;
      curve: { p0: Vec2; p1: Vec2; p2: Vec2 };
      halfW: number;
      basculeHingeA?: { x: number; y: number; z: number; t: number };
      basculeHingeB?: { x: number; y: number; z: number; t: number };
    }> = [];
    const tunnelPortals: Array<{
      x: number;
      y: number;
      z: number;
      tx: number;
      tz: number;
      halfW: number;
      aspHalfW: number;
    }> = [];

    // Precompute adaptive per-arm junction setbacks (accounts for acute-angle curb clearance)
    const nodeSetback = new Map<string, number>();
    const armSetback = new Map<string, number>();
    for (const [nodeId] of roads.nodes) {
      const connected = roads.getConnectedSegments(nodeId);
      if (connected.length >= 2) {
        let maxHalf = 0;
        const armInfos = connected.map((seg) => {
          const halfW = ROAD_SPECS[seg.type].totalWidth * 0.5;
          maxHalf = Math.max(maxHalf, halfW);
          const c = roads.getSegmentCurve(seg);
          const atStart = seg.startNodeId === nodeId;
          const tan = evalQuadBezierTangent(c.p0, c.p1, c.p2, atStart ? 0 : 1);
          const dir = atStart ? { x: tan.x, z: tan.z } : { x: -tan.x, z: -tan.z };
          return {
            seg,
            end: atStart ? ('start' as const) : ('end' as const),
            halfW,
            dir,
            angle: Math.atan2(dir.z, dir.x),
          };
        });

        if (armInfos.length === 2) {
          const dot = armInfos[0].dir.x * armInfos[1].dir.x + armInfos[0].dir.z * armInfos[1].dir.z;
          let setback: number;
          if (dot < -0.96) {
            setback = Math.max(1.8, Math.min(3.0, maxHalf * 0.45));
          } else if (dot <= 0.15) {
            setback = Math.max(2.6, Math.min(5.0, maxHalf * 0.85));
          } else {
            // Acute 2-way hairpin bend: pull back far enough so inner curbs don't cross
            const bendAngle = Math.acos(Math.max(-1, Math.min(1, dot)));
            const innerClear = maxHalf / Math.max(0.28, Math.tan(bendAngle * 0.5));
            setback = Math.max(maxHalf * 0.9, Math.min(maxHalf * 2.2, innerClear + 0.6));
          }
          nodeSetback.set(nodeId, setback);
          for (const info of armInfos) {
            armSetback.set(`${info.seg.id}:${info.end}`, setback);
          }
        } else {
          armInfos.sort((a, b) => a.angle - b.angle);
          let maxArmSetback = maxHalf * 1.15;
          for (let i = 0; i < armInfos.length; i++) {
            const curr = armInfos[i];
            const prev = armInfos[(i - 1 + armInfos.length) % armInfos.length];
            const next = armInfos[(i + 1) % armInfos.length];
            let s = maxHalf * 1.15;

            for (const neighbor of [prev, next]) {
              let gap =
                neighbor === next
                  ? neighbor.angle - curr.angle
                  : curr.angle - neighbor.angle;
              if (gap <= 0) gap += Math.PI * 2;
              if (gap > 0.08 && gap < Math.PI * 0.82) {
                const sinG = Math.sin(gap);
                const cosG = Math.cos(gap);
                const needed = (neighbor.halfW + curr.halfW * cosG) / Math.max(0.22, sinG) + 0.65;
                s = Math.max(s, Math.min(maxHalf * 2.6, needed));
              }
            }

            armSetback.set(`${curr.seg.id}:${curr.end}`, s);
            maxArmSetback = Math.max(maxArmSetback, s);
          }
          nodeSetback.set(nodeId, Math.min(maxHalf * 1.6, maxArmSetback));
        }
      } else {
        nodeSetback.set(nodeId, 0);
      }
    }

    const armsByNode = new Map<string, JunctionArm[]>();
    for (const [nodeId] of roads.nodes) {
      armsByNode.set(nodeId, []);
    }

    // Build segment ribbons
    for (const seg of roads.segments.values()) {
      this.buildSegmentGeometry(
        seg,
        roads,
        terrain,
        nodeSetback,
        armSetback,
        armsByNode,
        sidewalkVerts,
        asphaltVerts,
        metroDeckVerts,
        steelRailVerts,
        sleeperVerts,
        soffitVerts,
        yellowVerts,
        whiteVerts,
        railVerts,
        pillarPositions,
        lampPositions,
        bridgeTowers,
        styledBridges,
        tunnelInteriorVerts,
        tunnelPortals,
      );
    }

    // Build intersection hubs, 2-way width transitions & dead-end caps
    for (const [nodeId, node] of roads.nodes) {
      const arms = armsByNode.get(nodeId) ?? [];
      const hubY = getNodeDeckY(nodeId, roads, terrain);
      const isMetroHub = roads.isNodeMetro(nodeId);
      const connected = roads.getConnectedSegments(nodeId);
      const isPureElevatedHub =
        connected.length > 0 && connected.every((s) => s.type === 'road_elevated');

      if (arms.length === 1) {
        this.buildDeadEndCap(
          node,
          hubY,
          arms[0],
          isMetroHub,
          sidewalkVerts,
          asphaltVerts,
          metroDeckVerts,
        );
      } else if (arms.length === 2) {
        this.buildTwoWayTransition(
          node,
          hubY,
          arms[0],
          arms[1],
          isMetroHub,
          terrain,
          sidewalkVerts,
          asphaltVerts,
          metroDeckVerts,
          soffitVerts,
          yellowVerts,
          railVerts,
        );
      } else if (arms.length >= 3) {
        this.buildIntersectionHub(
          node,
          hubY,
          arms,
          isMetroHub,
          isPureElevatedHub,
          terrain,
          sidewalkVerts,
          asphaltVerts,
          metroDeckVerts,
          soffitVerts,
          whiteVerts,
        );
      }

      if (arms.length >= 1 && hubY - terrain.getHeightAt(node.x, node.z) > 1.8) {
        pillarPositions.push({
          x: node.x,
          z: node.z,
          topY: hubY - 0.55,
          bottomY: terrain.getHeightAt(node.x, node.z) - 0.8,
        });
      }
    }

    this.addBatchMesh(sidewalkVerts, this.sidewalkMat, true, true);
    this.addBatchMesh(asphaltVerts, this.asphaltMat, false, true);
    this.addBatchMesh(metroDeckVerts, this.metroDeckMat, false, true);
    this.addBatchMesh(sleeperVerts, this.sleeperMat, false, true);
    this.addBatchMesh(steelRailVerts, this.railSteelMat, false, false);
    this.addBatchMesh(soffitVerts, this.pillarMat, false, false);
    this.addBatchMesh(yellowVerts, this.yellowLineMat, false, false);
    this.addBatchMesh(whiteVerts, this.whiteLineMat, false, false);
    this.addBatchMesh(railVerts, this.pillarMat, true, true);
    this.addBatchMesh(tunnelInteriorVerts, this.tunnelInteriorMat, false, false);

    if (tunnelPortals.length > 0) {
      this.buildTunnelPortals(tunnelPortals);
    }

    if (bridgeTowers.length > 0) {
      this.buildCableStayedPylons(bridgeTowers);
    }
    if (styledBridges.length > 0) {
      this.buildStyledBridgeSuperstructures(styledBridges, roads, terrain);
    }

    if (pillarPositions.length > 0) {
      const cap = new THREE.BoxGeometry(1.75, 0.14, 1.75);
      cap.translate(0, 0.43, 0);
      const col = new THREE.CylinderGeometry(0.62, 0.85, 1, 20);
      const pillarGeo = mergeGeometriesSimple([col, cap]);
      const inst = new THREE.InstancedMesh(pillarGeo, this.pillarMat, pillarPositions.length);
      inst.castShadow = true;
      inst.receiveShadow = true;
      const dummy = new THREE.Object3D();
      pillarPositions.forEach((p, idx) => {
        const h = Math.max(0.5, p.topY - p.bottomY);
        dummy.position.set(p.x, p.bottomY + h * 0.5, p.z);
        dummy.scale.set(1, h, 1);
        dummy.updateMatrix();
        inst.setMatrixAt(idx, dummy.matrix);
      });
      this.group.add(inst);
      this.meshes.push(inst);
    }

    if (lampPositions.length > 0) {
      const hubNodes: Array<{ x: number; y: number; z: number; rSq: number }> = [];
      for (const [nodeId, node] of roads.nodes) {
        const arms = armsByNode.get(nodeId);
        if (!arms || arms.length < 2) continue;
        let maxHalf = 0;
        for (const a of arms) maxHalf = Math.max(maxHalf, a.totalHalfW);
        const hubY = getNodeDeckY(nodeId, roads, terrain);
        const r = arms.length >= 3 ? maxHalf * 1.65 : maxHalf * 1.15;
        hubNodes.push({ x: node.x, y: hubY, z: node.z, rSq: r * r });
      }
      const segChecks: Array<{
        curve: { p0: Vec2; p1: Vec2; p2: Vec2 };
        clearSq: number;
        minX: number;
        maxX: number;
        minZ: number;
        maxZ: number;
        seg: RoadSegment;
      }> = [];
      for (const seg of roads.segments.values()) {
        if (seg.type === 'metro_track' || isTunnelRoadType(seg.type)) continue;
        const curve = roads.getSegmentCurve(seg);
        const clear = ROAD_SPECS[seg.type].asphaltWidth * 0.5 + 0.42;
        segChecks.push({
          curve,
          clearSq: clear * clear,
          minX: Math.min(curve.p0.x, curve.p1.x, curve.p2.x) - clear,
          maxX: Math.max(curve.p0.x, curve.p1.x, curve.p2.x) + clear,
          minZ: Math.min(curve.p0.z, curve.p1.z, curve.p2.z) - clear,
          maxZ: Math.max(curve.p0.z, curve.p1.z, curve.p2.z) + clear,
          seg,
        });
      }

      const filteredLamps = lampPositions.filter((lp) => {
        for (const tw of bridgeTowers) {
          if (Math.hypot(lp.x - tw.x, lp.z - tw.z) < 4.5) {
            return false;
          }
        }
        for (const hub of hubNodes) {
          if (Math.abs(lp.y - hub.y) > 2.2) continue;
          const dx = lp.x - hub.x;
          const dz = lp.z - hub.z;
          if (dx * dx + dz * dz < hub.rSq) return false;
        }
        for (const sc of segChecks) {
          if (lp.x < sc.minX || lp.x > sc.maxX || lp.z < sc.minZ || lp.z > sc.maxZ) continue;
          const hit = closestPointOnQuadBezier(sc.curve.p0, sc.curve.p1, sc.curve.p2, lp, 12);
          if (hit.distSq < sc.clearSq) {
            const segY = getSegmentSampleY(sc.seg, hit.t, hit.point, roads, terrain);
            if (Math.abs(lp.y - segY) < 2.2) return false;
          }
        }
        return true;
      });
      lampPositions.length = 0;
      lampPositions.push(...filteredLamps);
    }

    if (lampPositions.length > 0) {
      const baseGeo = new THREE.CylinderGeometry(0.14, 0.2, 0.35, 18);
      baseGeo.translate(0, 0.175, 0);
      const shaftGeo = new THREE.CylinderGeometry(0.07, 0.11, 3.3, 18);
      shaftGeo.translate(0, 1.82, 0);
      const armGeo = new THREE.BoxGeometry(0.08, 0.08, 0.95);
      armGeo.translate(0, 3.45, 0.42);
      const hoodGeo = new THREE.ConeGeometry(0.24, 0.18, 18);
      hoodGeo.translate(0, 3.44, 0.82);
      const poleGeo = mergeGeometriesSimple([baseGeo, shaftGeo, armGeo, hoodGeo]);

      const bulbGeo = new THREE.SphereGeometry(0.17, 16, 12);
      bulbGeo.translate(0, 3.34, 0.82);

      const poolGeo = new THREE.CircleGeometry(4.8, 16);
      poolGeo.rotateX(-Math.PI / 2);

      const poles = new THREE.InstancedMesh(poleGeo, this.lampPoleMat, lampPositions.length);
      const bulbs = new THREE.InstancedMesh(bulbGeo, this.lampBulbMat, lampPositions.length);
      const pools = new THREE.InstancedMesh(poolGeo, this.lampPoolMat, lampPositions.length);
      poles.castShadow = false;
      pools.renderOrder = 1;

      const dummy = new THREE.Object3D();
      lampPositions.forEach((lp, idx) => {
        dummy.position.set(lp.x, lp.y, lp.z);
        dummy.rotation.set(0, lp.angle, 0);
        dummy.scale.set(1, 1, 1);
        dummy.updateMatrix();
        poles.setMatrixAt(idx, dummy.matrix);
        bulbs.setMatrixAt(idx, dummy.matrix);

        dummy.position.set(
          lp.x + Math.sin(lp.angle) * 1.15,
          lp.y + 0.06,
          lp.z + Math.cos(lp.angle) * 1.15,
        );
        dummy.rotation.set(0, 0, 0);
        dummy.updateMatrix();
        pools.setMatrixAt(idx, dummy.matrix);
      });
      this.group.add(poles, bulbs, pools);
      this.meshes.push(poles, bulbs, pools);
    }
  }

  private addBatchMesh(
    verts: number[],
    mat: THREE.Material,
    castShadow: boolean,
    receiveShadow: boolean,
  ): void {
    if (verts.length === 0) return;
    const geo = buildBufferGeo(verts);
    const mesh = new THREE.Mesh(geo, mat);
    mesh.castShadow = castShadow;
    mesh.receiveShadow = receiveShadow;
    this.group.add(mesh);
    this.meshes.push(mesh);
  }

  private hasGroundRoadNear(pt: Vec2, roads: RoadGraph, minClear = 6.5): boolean {
    const rSq = minClear * minClear;
    for (const seg of roads.segments.values()) {
      if (!isGroundRoadType(seg.type)) continue;
      const curve = roads.getSegmentCurve(seg);
      const hit = closestPointOnQuadBezier(curve.p0, curve.p1, curve.p2, pt, 16);
      if (hit.distSq <= rSq) return true;
    }
    return false;
  }

  private buildSegmentGeometry(
    seg: RoadSegment,
    roads: RoadGraph,
    terrain: TerrainData,
    nodeSetback: Map<string, number>,
    armSetback: Map<string, number>,
    armsByNode: Map<string, JunctionArm[]>,
    sidewalkVerts: number[],
    asphaltVerts: number[],
    metroDeckVerts: number[],
    steelRailVerts: number[],
    sleeperVerts: number[],
    soffitVerts: number[],
    yellowVerts: number[],
    whiteVerts: number[],
    railVerts: number[],
    pillarPositions: Array<{ x: number; z: number; topY: number; bottomY: number }>,
    lampPositions: Array<{ x: number; y: number; z: number; angle: number }>,
    bridgeTowers: Array<{
      x: number;
      y: number;
      z: number;
      tx: number;
      tz: number;
      rx: number;
      rz: number;
      halfW: number;
      spanLength: number;
      anchors: Array<{ side: -1 | 1; tier: number; x: number; y: number; z: number }>;
    }>,
    styledBridges: Array<{
      style: BridgeStyle;
      seg: RoadSegment;
      curve: { p0: Vec2; p1: Vec2; p2: Vec2 };
      halfW: number;
      basculeHingeA?: { x: number; y: number; z: number; t: number };
      basculeHingeB?: { x: number; y: number; z: number; t: number };
    }>,
    tunnelInteriorVerts: number[],
    tunnelPortals: Array<{
      x: number;
      y: number;
      z: number;
      tx: number;
      tz: number;
      halfW: number;
      aspHalfW: number;
    }>,
  ): void {
    const curve = roads.getSegmentCurve(seg);
    const spec = ROAD_SPECS[seg.type];
    const totalHalfW = spec.totalWidth * 0.5;
    const aspHalfW = spec.asphaltWidth * 0.5;
    const isMetro = seg.type === 'metro_track';
    const isElevated = seg.type === 'road_elevated';
    const isLandmarkBridge = seg.type === 'road_bridge';
    const isRamp = seg.type === 'road_ramp';
    const isTunnel = isTunnelRoadType(seg.type);
    const isMountainTunnel = seg.type === 'road_mountain_tunnel';

    const rawStartSetback = armSetback.get(`${seg.id}:start`) ?? nodeSetback.get(seg.startNodeId) ?? 0;
    const rawEndSetback = armSetback.get(`${seg.id}:end`) ?? nodeSetback.get(seg.endNodeId) ?? 0;
    let startSetback = Math.min(seg.length * 0.44, rawStartSetback);
    let endSetback = Math.min(seg.length * 0.44, rawEndSetback);
    if (startSetback + endSetback > seg.length * 0.86 && startSetback + endSetback > 1e-4) {
      const scale = (seg.length * 0.86) / (startSetback + endSetback);
      startSetback *= scale;
      endSetback *= scale;
    }

    const tStart = seg.length > 1e-3 ? startSetback / seg.length : 0;
    const tEnd = seg.length > 1e-3 ? 1 - endSetback / seg.length : 1;
    if (tEnd <= tStart + 0.02) return;

    const trimmedLen = seg.length * (tEnd - tStart);
    const steps = Math.max(8, Math.ceil(trimmedLen / 1.8));

    interface SampleFrame {
      center: Vec2;
      y: number;
      rx: number;
      rz: number;
      tx: number;
      tz: number;
      dist: number;
      isBridge: boolean;
      isElevatedSpan: boolean;
      sideL: THREE.Vector3;
      sideR: THREE.Vector3;
      aspL: THREE.Vector3;
      aspR: THREE.Vector3;
    }

    const frames: SampleFrame[] = [];
    let accumDist = 0;
    let prevCenter: Vec2 | null = null;
    let nextPillarDist = 8;
    let nextLampDist = 8;
    let lampSideToggle = 1;
    let waterSamples = 0;
    let anyElevatedSpan = false;

    for (let i = 0; i <= steps; i++) {
      const u = i / steps;
      const t = tStart + (tEnd - tStart) * u;
      const pt = evalQuadBezier(curve.p0, curve.p1, curve.p2, t);
      const tan = evalQuadBezierTangent(curve.p0, curve.p1, curve.p2, t);
      const rx = -tan.z;
      const rz = tan.x;

      if (prevCenter) {
        accumDist += Math.hypot(pt.x - prevCenter.x, pt.z - prevCenter.z);
      }
      prevCenter = pt;

      const y = getRoadDeckSampleY(seg, t, pt, rx, rz, roads, terrain, totalHalfW);
      const aspY = y + 0.04;
      const groundH = terrain.getHeightAt(pt.x, pt.z);
      if (groundH < terrain.waterLevel + 0.25) {
        waterSamples += 1;
      }
      const isWaterBridge = !isTunnel && (groundH < terrain.waterLevel + 0.25 || isLandmarkBridge);
      const isElevatedSpan =
        !isTunnel && (isElevated || isMetro || isRamp || isLandmarkBridge || y - groundH > 1.35);
      if (isElevatedSpan) {
        anyElevatedSpan = true;
      }

      // Roadside cantilevered streetlamps (skip for metro tracks, tunnels, and bascule opening leaf zone)
      const inBasculeLeafZone = seg.bridgeStyle === 'bascule' && t >= 0.22 && t <= 0.78;
      if (!isMetro && !isTunnel && !inBasculeLeafZone && accumDist >= nextLampDist && i > 0 && i < steps) {
        nextLampDist = accumDist + 16;
        const lampOff = aspHalfW + 0.55;
        if (seg.type === 'road_4lane' || seg.type === 'road_elevated' || seg.type === 'road_bridge') {
          lampPositions.push({
            x: pt.x - rx * lampOff,
            y,
            z: pt.z - rz * lampOff,
            angle: Math.atan2(rx, rz),
          });
          lampPositions.push({
            x: pt.x + rx * lampOff,
            y,
            z: pt.z + rz * lampOff,
            angle: Math.atan2(-rx, -rz),
          });
        } else {
          lampPositions.push({
            x: pt.x + rx * lampOff * lampSideToggle,
            y,
            z: pt.z + rz * lampOff * lampSideToggle,
            angle: Math.atan2(-rx * lampSideToggle, -rz * lampSideToggle),
          });
          lampSideToggle *= -1;
        }
      }

      // Bridge / elevated / metro / ramp pier placement
      // Clear-span low-pier styles (arch / tied_arch / suspension / cable_stayed / extradosed / cantilever)
      // keep the central navigable waterway free of centerline piers so boats pass cleanly.
      const segBridgeStyle: BridgeStyle = seg.bridgeStyle ?? 'cable_stayed';
      const isNoMidWaterPierStyle =
        segBridgeStyle === 'arch' || segBridgeStyle === 'tied_arch' || segBridgeStyle === 'bascule';
      const isClearMainSpanStyle =
        segBridgeStyle === 'suspension' ||
        segBridgeStyle === 'cable_stayed' ||
        segBridgeStyle === 'extradosed' ||
        segBridgeStyle === 'cantilever';
      const inWater = groundH < terrain.waterLevel + 0.15;
      const skipForClearSpan =
        inWater &&
        (isNoMidWaterPierStyle || (isClearMainSpanStyle && t >= 0.2 && t <= 0.8));
      const needsPier = !isTunnel && !skipForClearSpan && (inWater || y - groundH > 1.65);
      if (needsPier && accumDist >= nextPillarDist && i > 0 && i < steps) {
        nextPillarDist = accumDist + (isLandmarkBridge || inWater ? 24 : isMetro || isElevated ? 16 : 14);
        const skipForLowerRoad =
          (isElevated || isMetro || isRamp) && this.hasGroundRoadNear(pt, roads, 6.5);
        if (!skipForLowerRoad) {
          pillarPositions.push({
            x: pt.x,
            z: pt.z,
            topY: y - 0.55,
            bottomY: groundH - 0.8,
          });
        }
      }

      const sideL = new THREE.Vector3(pt.x - rx * totalHalfW, y, pt.z - rz * totalHalfW);
      const sideR = new THREE.Vector3(pt.x + rx * totalHalfW, y, pt.z + rz * totalHalfW);
      const aspL = new THREE.Vector3(pt.x - rx * aspHalfW, aspY, pt.z - rz * aspHalfW);
      const aspR = new THREE.Vector3(pt.x + rx * aspHalfW, aspY, pt.z + rz * aspHalfW);

      frames.push({
        center: pt,
        y,
        rx,
        rz,
        tx: tan.x,
        tz: tan.z,
        dist: accumDist,
        isBridge: isWaterBridge || isElevatedSpan,
        isElevatedSpan,
        sideL,
        sideR,
        aspL,
        aspR,
      });
    }

    const hasAutoCableBridge =
      !isTunnel &&
      (seg.type === 'road_2lane' || seg.type === 'road_4lane') &&
      seg.length >= 30 &&
      waterSamples >= 2;
    const bridgeStyle: BridgeStyle = seg.bridgeStyle ?? 'cable_stayed';
    const hasStyledBridge = (isLandmarkBridge && seg.length >= 24) || hasAutoCableBridge;
    const hasBasculeOpening = hasStyledBridge && bridgeStyle === 'bascule' && frames.length >= 6;
    let basculeIdxA = -1;
    let basculeIdxB = -1;
    if (hasBasculeOpening) {
      const fCount = frames.length - 1;
      const tSpan = Math.max(1e-4, tEnd - tStart);
      // Keep bascule hinges well inside the flat central deck with static approach frames on both ends
      const minMarginIdx = Math.min(Math.floor(fCount * 0.25), Math.max(2, Math.round(fCount * 0.16)));
      const targetTA = Math.max(tStart + tSpan * 0.22, 0.30);
      const targetTB = Math.min(tEnd - tSpan * 0.22, 0.70);
      basculeIdxA = Math.max(minMarginIdx, Math.min(fCount - minMarginIdx - 2, Math.round(((targetTA - tStart) / tSpan) * fCount)));
      basculeIdxB = Math.max(basculeIdxA + 2, Math.min(fCount - minMarginIdx, Math.round(((targetTB - tStart) / tSpan) * fCount)));
    }
    if (hasStyledBridge) {
      const halfW = totalHalfW - 0.45;
      if (
        bridgeStyle === 'suspension' ||
        bridgeStyle === 'arch' ||
        bridgeStyle === 'tied_arch' ||
        bridgeStyle === 'truss' ||
        bridgeStyle === 'cantilever' ||
        bridgeStyle === 'extradosed' ||
        bridgeStyle === 'covered_timber' ||
        bridgeStyle === 'bascule'
      ) {
        const fA = hasBasculeOpening ? frames[basculeIdxA] : undefined;
        const fB = hasBasculeOpening ? frames[basculeIdxB] : undefined;
        const tAExact = hasBasculeOpening ? tStart + (basculeIdxA / (frames.length - 1)) * (tEnd - tStart) : 0.28;
        const tBExact = hasBasculeOpening ? tStart + (basculeIdxB / (frames.length - 1)) * (tEnd - tStart) : 0.72;
        styledBridges.push({
          style: bridgeStyle,
          seg,
          curve,
          halfW,
          ...(fA && fB
            ? {
                basculeHingeA: { x: fA.center.x, y: fA.y, z: fA.center.z, t: tAExact },
                basculeHingeB: { x: fB.center.x, y: fB.y, z: fB.center.z, t: tBExact },
              }
            : {}),
        });
      } else if (bridgeStyle === 'cable_stayed') {
        const towerTs = seg.length >= 65 ? [0.32, 0.68] : [0.5];
        const halfSpan = seg.length >= 65 ? seg.length * 0.24 : seg.length * 0.38;
        const cableSideX = halfW + 0.38;
        const cableOffsets = [5.5, 10.5, 16.0, 22.0].filter((d) => d <= halfSpan);
        for (const tt of towerTs) {
          const pt = evalQuadBezier(curve.p0, curve.p1, curve.p2, tt);
          const tan = evalQuadBezierTangent(curve.p0, curve.p1, curve.p2, tt);
          const ty = getSegmentSampleY(seg, tt, pt, roads, terrain);
          const anchors: Array<{ side: -1 | 1; tier: number; x: number; y: number; z: number }> = [];
          const segLen = Math.max(1, seg.length);
          for (const dir of [-1, 1] as const) {
            for (let c = 0; c < cableOffsets.length; c++) {
              const rawT = tt + (cableOffsets[c] * dir) / segLen;
              if (rawT < 0.06 || rawT > 0.94) continue;
              const aPt = evalQuadBezier(curve.p0, curve.p1, curve.p2, rawT);
              const aTan = evalQuadBezierTangent(curve.p0, curve.p1, curve.p2, rawT);
              const aRx = -aTan.z;
              const aRz = aTan.x;
              const aY = getSegmentSampleY(seg, rawT, aPt, roads, terrain);
              for (const side of [-1, 1] as const) {
                anchors.push({
                  side,
                  tier: c,
                  x: aPt.x + aRx * (side * cableSideX),
                  y: aY + 0.4,
                  z: aPt.z + aRz * (side * cableSideX),
                });
              }
            }
          }
          bridgeTowers.push({
            x: pt.x,
            y: ty,
            z: pt.z,
            tx: tan.x,
            tz: tan.z,
            rx: -tan.z,
            rz: tan.x,
            halfW,
            spanLength: halfSpan,
            anchors,
          });
        }
      }
    }

    const wallDepth =
      isElevated || isMetro || isLandmarkBridge || isRamp || anyElevatedSpan || waterSamples > 0
        ? BRIDGE_GIRDER_DEPTH
        : isTunnel
          ? 0.85
          : 1.65;
    const portalDist = isTunnel ? Math.min(TUNNEL_PORTAL_APPROACH, trimmedLen * 0.22) : 0;

    let mountainStartIdx = -1;
    let mountainEndIdx = -1;
    if (isMountainTunnel && frames.length >= 4) {
      for (let i = 0; i < frames.length; i++) {
        const f = frames[i];
        if (f.y + 2.0 < terrain.getHeightAt(f.center.x, f.center.z)) {
          if (mountainStartIdx === -1) mountainStartIdx = i;
          mountainEndIdx = i;
        }
      }
    }

    if (isTunnel && frames.length >= 4) {
      let startPortalIdx = 0;
      let endPortalIdx = frames.length - 1;
      if (isMountainTunnel && mountainStartIdx !== -1 && mountainEndIdx > mountainStartIdx + 1) {
        startPortalIdx = mountainStartIdx;
        endPortalIdx = mountainEndIdx;
      } else {
        for (let i = 0; i < frames.length; i++) {
          if (frames[i].dist >= portalDist) {
            startPortalIdx = i;
            break;
          }
        }
        for (let i = frames.length - 1; i >= 0; i--) {
          if (frames[i].dist <= trimmedLen - portalDist) {
            endPortalIdx = i;
            break;
          }
        }
      }
      if (startPortalIdx < endPortalIdx) {
        const sp = frames[startPortalIdx];
        tunnelPortals.push({
          x: sp.center.x,
          y: sp.y,
          z: sp.center.z,
          tx: -sp.tx,
          tz: -sp.tz,
          halfW: totalHalfW,
          aspHalfW,
        });
        const ep = frames[endPortalIdx];
        tunnelPortals.push({
          x: ep.center.x,
          y: ep.y,
          z: ep.center.z,
          tx: ep.tx,
          tz: ep.tz,
          halfW: totalHalfW,
          aspHalfW,
        });
      }
    }

    for (let i = 0; i < frames.length - 1; i++) {
      // Cut the static bridge mesh at the EXACT frame indices matching leafA/leafB hinges (zero seam gaps!)
      if (hasBasculeOpening && i >= basculeIdxA && i < basculeIdxB) {
        continue;
      }
      const a = frames[i];
      const b = frames[i + 1];

      // Sidewalk shoulders + outer girder skirt walls (skip underground buried bore middle)
      const inMountainBore =
        isMountainTunnel &&
        mountainStartIdx !== -1 &&
        i >= mountainStartIdx &&
        i + 1 <= mountainEndIdx;
      const isOutsidePortal =
        !isTunnel ||
        (isMountainTunnel && mountainStartIdx !== -1
          ? !inMountainBore
          : a.dist <= portalDist + 0.5 || b.dist >= trimmedLen - portalDist - 0.5);
      if (isOutsidePortal) {
        const isEdgeInsideOtherRoad = (pA: THREE.Vector3, pB: THREE.Vector3): boolean => {
          if (isElevated || isMetro || isTunnel) return false;
          const mx = (pA.x + pB.x) * 0.5;
          const mz = (pA.z + pB.z) * 0.5;
          const my = (pA.y + pB.y) * 0.5;
          for (const other of roads.segments.values()) {
            if (other.id === seg.id) continue;
            if (!isGroundRoadType(other.type)) continue;
            const oSpec = ROAD_SPECS[other.type];
            const oClear = oSpec.asphaltWidth * 0.5 + 0.15;
            const oCurve = roads.getSegmentCurve(other);
            const minX = Math.min(oCurve.p0.x, oCurve.p1.x, oCurve.p2.x) - oClear;
            const maxX = Math.max(oCurve.p0.x, oCurve.p1.x, oCurve.p2.x) + oClear;
            const minZ = Math.min(oCurve.p0.z, oCurve.p1.z, oCurve.p2.z) - oClear;
            const maxZ = Math.max(oCurve.p0.z, oCurve.p1.z, oCurve.p2.z) + oClear;
            if (mx < minX || mx > maxX || mz < minZ || mz > maxZ) continue;
            const hit = closestPointOnQuadBezier(oCurve.p0, oCurve.p1, oCurve.p2, { x: mx, z: mz }, 10);
            if (hit.distSq < oClear * oClear) {
              const oY = getSegmentSampleY(other, hit.t, hit.point, roads, terrain);
              if (Math.abs(my - oY) < 1.8) return true;
            }
          }
          return false;
        };

        if (!isEdgeInsideOtherRoad(a.sideL, b.sideL)) {
          pushQuadUp(sidewalkVerts, a.sideL, a.aspL, b.aspL, b.sideL);
          pushSideWall(sidewalkVerts, a.sideL, b.sideL, -a.rx, -a.rz, wallDepth);
        }
        if (!isEdgeInsideOtherRoad(a.sideR, b.sideR)) {
          pushQuadUp(sidewalkVerts, a.aspR, a.sideR, b.sideR, b.aspR);
          pushSideWall(sidewalkVerts, a.sideR, b.sideR, a.rx, a.rz, wallDepth);
        }
      }

      // Low graduated concrete curb wing walls on the flush surface approach (+Z outside portal)
      if (isTunnel && !isMountainTunnel && portalDist > 0.5) {
        const midDist = (a.dist + b.dist) * 0.5;
        let approachFrac = -1;
        if (midDist < portalDist) {
          approachFrac = midDist / portalDist;
        } else if (midDist > trimmedLen - portalDist) {
          approachFrac = (trimmedLen - midDist) / portalDist;
        }
        if (approachFrac >= 0) {
          const wallH_a =
            0.3 +
            Math.pow(Math.min(1, Math.min(a.dist, trimmedLen - a.dist) / portalDist), 1.4) * 1.45;
          const wallH_b =
            0.3 +
            Math.pow(Math.min(1, Math.min(b.dist, trimmedLen - b.dist) / portalDist), 1.4) * 1.45;
          const wThick = 0.38;

          const aLOut = new THREE.Vector3(a.sideL.x, a.sideL.y + wallH_a, a.sideL.z);
          const aLIn = new THREE.Vector3(a.sideL.x + a.rx * wThick, a.sideL.y + wallH_a, a.sideL.z + a.rz * wThick);
          const bLOut = new THREE.Vector3(b.sideL.x, b.sideL.y + wallH_b, b.sideL.z);
          const bLIn = new THREE.Vector3(b.sideL.x + b.rx * wThick, b.sideL.y + wallH_b, b.sideL.z + b.rz * wThick);
          pushQuadUp(railVerts, aLOut, aLIn, bLIn, bLOut);
          pushSideWall(railVerts, aLOut, bLOut, -a.rx, -a.rz, wallH_a + 0.35);
          pushSideWall(railVerts, aLIn, bLIn, a.rx, a.rz, wallH_a);

          const aROut = new THREE.Vector3(a.sideR.x, a.sideR.y + wallH_a, a.sideR.z);
          const aRIn = new THREE.Vector3(a.sideR.x - a.rx * wThick, a.sideR.y + wallH_a, a.sideR.z - a.rz * wThick);
          const bROut = new THREE.Vector3(b.sideR.x, b.sideR.y + wallH_b, b.sideR.z);
          const bRIn = new THREE.Vector3(b.sideR.x - b.rx * wThick, b.sideR.y + wallH_b, b.sideR.z - b.rz * wThick);
          pushQuadUp(railVerts, aRIn, aROut, bROut, bRIn);
          pushSideWall(railVerts, aROut, bROut, a.rx, a.rz, wallH_a + 0.35);
          pushSideWall(railVerts, aRIn, bRIn, -a.rx, -a.rz, wallH_a);
        }
      }

      // Underground / mountain tunnel arch bore shell when beneath ground surface
      const aUnderGround = a.y + (isMountainTunnel ? 2.0 : 3.5) < terrain.getHeightAt(a.center.x, a.center.z);
      const bUnderGround = b.y + (isMountainTunnel ? 2.0 : 3.5) < terrain.getHeightAt(b.center.x, b.center.z);
      const inBoreSpan = isMountainTunnel
        ? inMountainBore || aUnderGround || bUnderGround
        : a.dist >= portalDist + 2.0 && b.dist <= trimmedLen - portalDist - 2.0 && (aUnderGround || bUnderGround);
      if (isTunnel && inBoreSpan) {
        const rX = aspHalfW + 0.35;
        const rY = 3.6;
        const archSegs = 10;
        for (let k = 0; k < archSegs; k++) {
          const ang0 = (k / archSegs) * Math.PI;
          const ang1 = ((k + 1) / archSegs) * Math.PI;
          const off0 = -Math.cos(ang0) * rX;
          const h0 = Math.sin(ang0) * rY;
          const off1 = -Math.cos(ang1) * rX;
          const h1 = Math.sin(ang1) * rY;

          const p0a = new THREE.Vector3(a.center.x + a.rx * off0, a.y + h0, a.center.z + a.rz * off0);
          const p1a = new THREE.Vector3(a.center.x + a.rx * off1, a.y + h1, a.center.z + a.rz * off1);
          const p1b = new THREE.Vector3(b.center.x + b.rx * off1, b.y + h1, b.center.z + b.rz * off1);
          const p0b = new THREE.Vector3(b.center.x + b.rx * off0, b.y + h0, b.center.z + b.rz * off0);
          tunnelInteriorVerts.push(
            p0a.x, p0a.y, p0a.z, p1a.x, p1a.y, p1a.z, p1b.x, p1b.y, p1b.z,
            p0a.x, p0a.y, p0a.z, p1b.x, p1b.y, p1b.z, p0b.x, p0b.y, p0b.z,
          );
        }
      }

      // Underside soffit on elevated and water-bridge spans so camera tilt reveals a solid viaduct slab
      if (a.isBridge || b.isBridge || a.isElevatedSpan || b.isElevatedSpan) {
        const uAL = new THREE.Vector3(a.sideL.x, a.sideL.y - wallDepth, a.sideL.z);
        const uAR = new THREE.Vector3(a.sideR.x, a.sideR.y - wallDepth, a.sideR.z);
        const uBL = new THREE.Vector3(b.sideL.x, b.sideL.y - wallDepth, b.sideL.z);
        const uBR = new THREE.Vector3(b.sideR.x, b.sideR.y - wallDepth, b.sideR.z);
        // Downward-facing quad
        soffitVerts.push(
          uAL.x, uAL.y, uAL.z, uAR.x, uAR.y, uAR.z, uBR.x, uBR.y, uBR.z,
          uAL.x, uAL.y, uAL.z, uBR.x, uBR.y, uBR.z, uBL.x, uBL.y, uBL.z,
        );
      }

      // Parapets / acoustic barriers along bridges, elevated viaducts, and metro guideways
      if (a.isBridge || b.isBridge) {
        const rH = isMetro ? 0.56 : 0.46;
        const rW = 0.24;
        const aLIn = new THREE.Vector3(a.sideL.x + a.rx * rW, a.sideL.y + rH, a.sideL.z + a.rz * rW);
        const aLOut = new THREE.Vector3(a.sideL.x, a.sideL.y + rH, a.sideL.z);
        const bLIn = new THREE.Vector3(b.sideL.x + b.rx * rW, b.sideL.y + rH, b.sideL.z + b.rz * rW);
        const bLOut = new THREE.Vector3(b.sideL.x, b.sideL.y + rH, b.sideL.z);
        pushQuadUp(railVerts, aLOut, aLIn, bLIn, bLOut);
        pushSideWall(railVerts, aLOut, bLOut, -a.rx, -a.rz, rH);
        pushSideWall(railVerts, aLIn, bLIn, a.rx, a.rz, rH);

        const aRIn = new THREE.Vector3(a.sideR.x - a.rx * rW, a.sideR.y + rH, a.sideR.z - a.rz * rW);
        const aROut = new THREE.Vector3(a.sideR.x, a.sideR.y + rH, a.sideR.z);
        const bRIn = new THREE.Vector3(b.sideR.x - b.rx * rW, b.sideR.y + rH, b.sideR.z - b.rz * rW);
        const bROut = new THREE.Vector3(b.sideR.x, b.sideR.y + rH, b.sideR.z);
        pushQuadUp(railVerts, aRIn, aROut, bROut, bRIn);
        pushSideWall(railVerts, aROut, bROut, a.rx, a.rz, rH);
        pushSideWall(railVerts, aRIn, bRIn, -a.rx, -a.rz, rH);
      }

      if (isMetro) {
        // Ballast/concrete guideway surface + twin pairs of steel rails + sleeper ties
        pushQuadUp(metroDeckVerts, a.aspL, a.aspR, b.aspR, b.aspL);

        const railY = a.y + 0.14;
        const railYb = b.y + 0.14;
        for (const trackCenter of [-1.25, 1.25]) {
          for (const gauge of [-0.46, 0.46]) {
            const off = trackCenter + gauge;
            const rw = 0.08;
            const r1 = new THREE.Vector3(a.center.x + a.rx * (off - rw), railY, a.center.z + a.rz * (off - rw));
            const r2 = new THREE.Vector3(a.center.x + a.rx * (off + rw), railY, a.center.z + a.rz * (off + rw));
            const r3 = new THREE.Vector3(b.center.x + b.rx * (off + rw), railYb, b.center.z + b.rz * (off + rw));
            const r4 = new THREE.Vector3(b.center.x + b.rx * (off - rw), railYb, b.center.z + b.rz * (off - rw));
            pushQuadUp(steelRailVerts, r1, r2, r3, r4);
          }

          // Periodic sleeper ties
          if (a.dist % 2.2 < 1.1) {
            const tieY = a.y + 0.08;
            const tw = 0.82;
            const tl = 0.24;
            const s1 = new THREE.Vector3(
              a.center.x + a.rx * (trackCenter - tw) - a.tx * tl,
              tieY,
              a.center.z + a.rz * (trackCenter - tw) - a.tz * tl,
            );
            const s2 = new THREE.Vector3(
              a.center.x + a.rx * (trackCenter + tw) - a.tx * tl,
              tieY,
              a.center.z + a.rz * (trackCenter + tw) - a.tz * tl,
            );
            const s3 = new THREE.Vector3(
              a.center.x + a.rx * (trackCenter + tw) + a.tx * tl,
              tieY,
              a.center.z + a.rz * (trackCenter + tw) + a.tz * tl,
            );
            const s4 = new THREE.Vector3(
              a.center.x + a.rx * (trackCenter - tw) + a.tx * tl,
              tieY,
              a.center.z + a.rz * (trackCenter - tw) + a.tz * tl,
            );
            pushQuadUp(sleeperVerts, s1, s2, s3, s4);
          }
        }
        continue;
      }

      // Asphalt surface
      pushQuadUp(asphaltVerts, a.aspL, a.aspR, b.aspR, b.aspL);

      // Centerline markings
      const markY = a.y + 0.065;
      const markYb = b.y + 0.065;
      if (seg.type === 'road_4lane' || seg.type === 'road_elevated' || seg.type === 'road_bridge') {
        // Double solid yellow centerlines
        for (const offset of [-0.14, 0.14]) {
          const w = 0.07;
          const a1 = new THREE.Vector3(
            a.center.x + a.rx * (offset - w),
            markY,
            a.center.z + a.rz * (offset - w),
          );
          const a2 = new THREE.Vector3(
            a.center.x + a.rx * (offset + w),
            markY,
            a.center.z + a.rz * (offset + w),
          );
          const b1 = new THREE.Vector3(
            b.center.x + b.rx * (offset - w),
            markYb,
            b.center.z + b.rz * (offset - w),
          );
          const b2 = new THREE.Vector3(
            b.center.x + b.rx * (offset + w),
            markYb,
            b.center.z + b.rz * (offset + w),
          );
          pushQuadUp(yellowVerts, a1, a2, b2, b1);
        }

        // Dashed white lane dividers for 2 lanes per direction
        const dashPhase = ((a.dist + b.dist) * 0.5) % 4.4;
        if (dashPhase < 2.2) {
          for (const laneOffset of [-aspHalfW * 0.5, aspHalfW * 0.5]) {
            const w = 0.07;
            const a1 = new THREE.Vector3(
              a.center.x + a.rx * (laneOffset - w),
              markY + 0.004,
              a.center.z + a.rz * (laneOffset - w),
            );
            const a2 = new THREE.Vector3(
              a.center.x + a.rx * (laneOffset + w),
              markY + 0.004,
              a.center.z + a.rz * (laneOffset + w),
            );
            const b1 = new THREE.Vector3(
              b.center.x + b.rx * (laneOffset - w),
              markYb + 0.004,
              b.center.z + b.rz * (laneOffset - w),
            );
            const b2 = new THREE.Vector3(
              b.center.x + b.rx * (laneOffset + w),
              markYb + 0.004,
              b.center.z + b.rz * (laneOffset + w),
            );
            pushQuadUp(whiteVerts, a1, a2, b2, b1);
          }
        }
      } else {
        // 2-lane dashed yellow centerline
        const dashPhase = ((a.dist + b.dist) * 0.5) % 4.0;
        if (dashPhase < 2.1) {
          const w = 0.08;
          const a1 = new THREE.Vector3(a.center.x - a.rx * w, markY, a.center.z - a.rz * w);
          const a2 = new THREE.Vector3(a.center.x + a.rx * w, markY, a.center.z + a.rz * w);
          const b1 = new THREE.Vector3(b.center.x - b.rx * w, markYb, b.center.z - b.rz * w);
          const b2 = new THREE.Vector3(b.center.x + b.rx * w, markYb, b.center.z + b.rz * w);
          pushQuadUp(yellowVerts, a1, a2, b2, b1);
        }
      }
    }

    // Register trimmed end arms at both nodes for intersection / cap building
    const is4Lane =
      seg.type === 'road_4lane' || seg.type === 'road_elevated' || seg.type === 'road_bridge';
    const first = frames[0];
    armsByNode.get(seg.startNodeId)?.push({
      angle: Math.atan2(first.tz, first.tx),
      dirX: first.tx,
      dirZ: first.tz,
      // Facing outward from startNode: left is (sideL), right is (sideR)
      sideLeft: first.sideL.clone(),
      sideRight: first.sideR.clone(),
      aspLeft: first.aspL.clone(),
      aspRight: first.aspR.clone(),
      asphaltHalfW: aspHalfW,
      totalHalfW,
      is4Lane,
      isBridgeSpan: first.isBridge || first.isElevatedSpan,
    });

    const last = frames[frames.length - 1];
    // Facing outward from endNode is (-last.tx, -last.tz), so left/right swap!
    armsByNode.get(seg.endNodeId)?.push({
      angle: Math.atan2(-last.tz, -last.tx),
      dirX: -last.tx,
      dirZ: -last.tz,
      sideLeft: last.sideR.clone(),
      sideRight: last.sideL.clone(),
      aspLeft: last.aspR.clone(),
      aspRight: last.aspL.clone(),
      asphaltHalfW: aspHalfW,
      totalHalfW,
      is4Lane,
      isBridgeSpan: last.isBridge || last.isElevatedSpan,
    });
  }

  private buildTunnelPortals(
    portals: Array<{
      x: number;
      y: number;
      z: number;
      tx: number;
      tz: number;
      halfW: number;
      aspHalfW: number;
    }>,
  ): void {
    const concreteGeos: THREE.BufferGeometry[] = [];
    const interiorGeos: THREE.BufferGeometry[] = [];
    const accentGeos: THREE.BufferGeometry[] = [];
    const bulbGeos: THREE.BufferGeometry[] = [];
    const earthGeos: THREE.BufferGeometry[] = [];

    for (const p of portals) {
      const yaw = Math.atan2(p.tx, p.tz);
      const rotMat = new THREE.Matrix4().makeRotationY(yaw);
      const placeGeo = (geo: THREE.BufferGeometry, lx: number, ly: number, lz: number) => {
        geo.translate(lx, ly, lz);
        geo.applyMatrix4(rotMat);
        geo.translate(p.x, p.y, p.z);
        return geo;
      };

      // Modern arched horseshoe civil-engineering tunnel portal
      const archR = p.aspHalfW + 0.35;
      const springY = 2.05;
      const archSegs = 10;

      // 1) Lower curved abutment piers + flared retaining wing-walls (+Z)
      for (const side of [-1, 1] as const) {
        concreteGeos.push(
          placeGeo(
            new RoundedBoxGeometry(0.82, springY + 0.4, 2.2, 2, 0.08),
            side * (archR + 0.35),
            springY * 0.5,
            -0.35,
          ),
        );
        // Sloped & flared retaining wing wall blending into approach road
        const wing = new RoundedBoxGeometry(0.42, 2.15, 3.2, 2, 0.06);
        wing.rotateY(-side * 0.28);
        wing.rotateX(0.18);
        concreteGeos.push(placeGeo(wing, side * (archR + 0.85), 0.92, 1.95));

        // Subtle chevron safety bumper strip at road level
        accentGeos.push(
          placeGeo(
            new RoundedBoxGeometry(0.18, 0.85, 0.22, 2, 0.03),
            side * (p.aspHalfW + 0.14),
            0.72,
            0.76,
          ),
        );
      }

      // 2) Smooth segmented masonry/concrete horseshoe arch collar + recessed inner vault
      for (let i = 0; i < archSegs; i++) {
        const a0 = (i / archSegs) * Math.PI;
        const a1 = ((i + 1) / archSegs) * Math.PI;
        const am = (a0 + a1) * 0.5;
        const segArc = (Math.PI / archSegs) * (archR + 0.45);
        const ax = Math.cos(am) * (archR + 0.38);
        const ay = springY + Math.sin(am) * (archR * 0.58 + 0.32);

        const voussoir = new RoundedBoxGeometry(segArc + 0.22, 0.72, 2.35, 2, 0.07);
        voussoir.rotateZ(am - Math.PI * 0.5);
        concreteGeos.push(placeGeo(voussoir, ax, ay, -0.35));

        // Subtle protruding outer decorative stone coping ring
        const trim = new RoundedBoxGeometry(segArc + 0.18, 0.22, 0.32, 2, 0.04);
        trim.rotateZ(am - Math.PI * 0.5);
        concreteGeos.push(
          placeGeo(
            trim,
            Math.cos(am) * (archR + 0.68),
            springY + Math.sin(am) * (archR * 0.58 + 0.62),
            0.75,
          ),
        );

        // Dark curved interior tunnel vault matching the horseshoe arch
        const vaultSeg = new THREE.BoxGeometry(segArc + 0.12, 0.26, 4.2);
        vaultSeg.rotateZ(am - Math.PI * 0.5);
        interiorGeos.push(
          placeGeo(
            vaultSeg,
            Math.cos(am) * (archR - 0.02),
            springY + Math.sin(am) * (archR * 0.58 - 0.02),
            -2.1,
          ),
        );
      }

      // 3) Clean architectural headwall parapet above arch crown + sleek overhead gantry sign
      const crownY = springY + archR * 0.58 + 0.55;
      concreteGeos.push(
        placeGeo(
          new RoundedBoxGeometry(archR * 2 + 1.5, 0.58, 1.85, 2, 0.08),
          0,
          crownY + 0.12,
          -0.25,
        ),
      );
      accentGeos.push(
        placeGeo(
          new RoundedBoxGeometry(p.aspHalfW * 1.45, 0.34, 0.16, 2, 0.04),
          0,
          crownY - 0.22,
          0.84,
        ),
      );

      // 4) Low-profile tapered hillside earth cap tucked neatly behind headwall (-Z)
      const berm = new THREE.SphereGeometry(1, 20, 14);
      berm.scale(archR + 1.9, crownY * 0.72, 4.2);
      earthGeos.push(placeGeo(berm, 0, 0.25, -4.65));

      // 5) Recessed dark lower tunnel walls & deep backplate (-Z)
      for (const side of [-1, 1] as const) {
        interiorGeos.push(
          placeGeo(
            new THREE.BoxGeometry(0.22, springY + 0.2, 4.2),
            side * (archR - 0.05),
            springY * 0.5,
            -2.1,
          ),
        );
      }
      interiorGeos.push(
        placeGeo(
          new THREE.PlaneGeometry(archR * 2, crownY),
          0,
          crownY * 0.5,
          -4.05,
        ),
      );

      // 6) Sleek warm LED linear light strips inside portal ceiling
      for (const lz of [0.2, -1.1, -2.4]) {
        for (const lx of [-p.aspHalfW * 0.45, p.aspHalfW * 0.45]) {
          bulbGeos.push(
            placeGeo(
              new THREE.BoxGeometry(0.18, 0.08, 0.72),
              lx,
              springY + archR * 0.48,
              lz,
            ),
          );
        }
      }
    }

    if (earthGeos.length > 0) {
      const merged = mergeGeometriesSimple(earthGeos);
      const mesh = new THREE.Mesh(merged, this.tunnelEarthMat);
      mesh.castShadow = true;
      mesh.receiveShadow = true;
      this.group.add(mesh);
      this.meshes.push(mesh);
    }

    if (concreteGeos.length > 0) {
      const merged = mergeGeometriesSimple(concreteGeos);
      const mesh = new THREE.Mesh(merged, this.tunnelConcreteMat);
      mesh.castShadow = true;
      mesh.receiveShadow = true;
      this.group.add(mesh);
      this.meshes.push(mesh);
    }
    if (interiorGeos.length > 0) {
      const merged = mergeGeometriesSimple(interiorGeos);
      const mesh = new THREE.Mesh(merged, this.tunnelInteriorMat);
      this.group.add(mesh);
      this.meshes.push(mesh);
    }
    if (accentGeos.length > 0) {
      const merged = mergeGeometriesSimple(accentGeos);
      const mesh = new THREE.Mesh(merged, this.tunnelAccentMat);
      this.group.add(mesh);
      this.meshes.push(mesh);
    }
    if (bulbGeos.length > 0) {
      const merged = mergeGeometriesSimple(bulbGeos);
      const mesh = new THREE.Mesh(merged, this.lampBulbMat);
      this.group.add(mesh);
      this.meshes.push(mesh);
    }
  }

  private buildCableStayedPylons(
    towers: Array<{
      x: number;
      y: number;
      z: number;
      tx: number;
      tz: number;
      rx: number;
      rz: number;
      halfW: number;
      spanLength: number;
      anchors: Array<{ side: -1 | 1; tier: number; x: number; y: number; z: number }>;
    }>,
  ): void {
    const towerGeos: THREE.BufferGeometry[] = [];
    const cableGeos: THREE.BufferGeometry[] = [];
    const towerHeight = 14.5;

    for (const tw of towers) {
      const yaw = Math.atan2(tw.tx, tw.tz);
      const rotMat = new THREE.Matrix4().makeRotationY(yaw);
      const cableSideX = tw.halfW + 0.38;

      // Left and right tapered pylon legs + upper & mid crossbeams on outer edges
      for (const side of [-1, 1] as const) {
        const leg = new THREE.BoxGeometry(0.75, towerHeight, 0.95);
        leg.translate(side * cableSideX, towerHeight * 0.5 - 0.6, 0);
        leg.applyMatrix4(rotMat);
        leg.translate(tw.x, tw.y, tw.z);
        towerGeos.push(leg);

        const cap = new THREE.ConeGeometry(0.62, 1.3, 4);
        cap.rotateY(Math.PI / 4);
        cap.translate(side * cableSideX, towerHeight + 0.05, 0);
        cap.applyMatrix4(rotMat);
        cap.translate(tw.x, tw.y, tw.z);
        towerGeos.push(cap);
      }

      const topBeam = new THREE.BoxGeometry(cableSideX * 2 + 0.7, 0.75, 0.75);
      topBeam.translate(0, towerHeight - 1.4, 0);
      topBeam.applyMatrix4(rotMat);
      topBeam.translate(tw.x, tw.y, tw.z);
      towerGeos.push(topBeam);

      const midBeam = new THREE.BoxGeometry(cableSideX * 2 + 0.5, 0.55, 0.65);
      midBeam.translate(0, towerHeight * 0.66, 0);
      midBeam.applyMatrix4(rotMat);
      midBeam.translate(tw.x, tw.y, tw.z);
      towerGeos.push(midBeam);

      // Symmetrical fan of diagonal steel stay cables anchored cleanly along curved outer parapets
      for (const anchor of tw.anchors) {
        const topY = tw.y + towerHeight - 1.4 - anchor.tier * 0.48;
        const topPos = new THREE.Vector3(
          tw.x + tw.rx * (anchor.side * cableSideX),
          topY,
          tw.z + tw.rz * (anchor.side * cableSideX),
        );
        const deckPos = new THREE.Vector3(anchor.x, anchor.y, anchor.z);
        const len = topPos.distanceTo(deckPos);
        if (len < 1.0) continue;
        const mid = topPos.clone().add(deckPos).multiplyScalar(0.5);
        const cableGeo = new THREE.CylinderGeometry(0.055, 0.055, len, 12);
        const q = new THREE.Quaternion().setFromUnitVectors(
          new THREE.Vector3(0, 1, 0),
          topPos.clone().sub(deckPos).normalize(),
        );
        cableGeo.applyQuaternion(q);
        cableGeo.translate(mid.x, mid.y, mid.z);
        cableGeos.push(cableGeo);
      }
    }

    if (towerGeos.length > 0) {
      const merged = mergeGeometriesSimple(towerGeos);
      towerGeos.forEach((g) => g.dispose());
      const mesh = new THREE.Mesh(merged, this.bridgeTowerMat);
      mesh.castShadow = true;
      mesh.receiveShadow = true;
      this.group.add(mesh);
      this.meshes.push(mesh);
    }

    if (cableGeos.length > 0) {
      const merged = mergeGeometriesSimple(cableGeos);
      cableGeos.forEach((g) => g.dispose());
      const mesh = new THREE.Mesh(merged, this.bridgeCableMat);
      this.group.add(mesh);
      this.meshes.push(mesh);
    }
  }

  private addCylinderBetween(
    list: THREE.BufferGeometry[],
    a: THREE.Vector3,
    b: THREE.Vector3,
    radius: number,
    segments = 8,
  ): void {
    const len = a.distanceTo(b);
    if (len < 0.15) return;
    const mid = a.clone().add(b).multiplyScalar(0.5);
    const geo = new THREE.CylinderGeometry(radius, radius, len, segments);
    const q = new THREE.Quaternion().setFromUnitVectors(
      new THREE.Vector3(0, 1, 0),
      b.clone().sub(a).normalize(),
    );
    geo.applyQuaternion(q);
    geo.translate(mid.x, mid.y, mid.z);
    list.push(geo);
  }

  private buildStyledBridgeSuperstructures(
    entries: Array<{
      style: BridgeStyle;
      seg: RoadSegment;
      curve: { p0: Vec2; p1: Vec2; p2: Vec2 };
      halfW: number;
      basculeHingeA?: { x: number; y: number; z: number; t: number };
      basculeHingeB?: { x: number; y: number; z: number; t: number };
    }>,
    roads: RoadGraph,
    terrain: TerrainData,
  ): void {
    const steelGeos: THREE.BufferGeometry[] = [];
    const redTowerGeos: THREE.BufferGeometry[] = [];
    const cableGeos: THREE.BufferGeometry[] = [];

    for (const item of entries) {
      const { style, seg, curve, halfW } = item;
      const sideX = halfW + 0.42;

      const sampleEdge = (t: number, side: -1 | 1, yOffset = 0): THREE.Vector3 => {
        const pt = evalQuadBezier(curve.p0, curve.p1, curve.p2, t);
        const tan = evalQuadBezierTangent(curve.p0, curve.p1, curve.p2, t);
        const rx = -tan.z;
        const rz = tan.x;
        const y = getSegmentSampleY(seg, t, pt, roads, terrain);
        return new THREE.Vector3(pt.x + rx * (side * sideX), y + yOffset, pt.z + rz * (side * sideX));
      };

      if (style === 'suspension') {
        // Golden Gate inspired twin red-orange suspension towers + catenary main cables + vertical hangers
        const tA = 0.26;
        const tB = 0.74;
        const towerH = 16.5;
        for (const tt of [tA, tB]) {
          const pt = evalQuadBezier(curve.p0, curve.p1, curve.p2, tt);
          const tan = evalQuadBezierTangent(curve.p0, curve.p1, curve.p2, tt);
          const yaw = Math.atan2(tan.x, tan.z);
          const rot = new THREE.Matrix4().makeRotationY(yaw);
          const y = getSegmentSampleY(seg, tt, pt, roads, terrain);
          for (const side of [-1, 1] as const) {
            const leg = new THREE.BoxGeometry(0.95, towerH + 4.5, 1.15);
            leg.translate(side * sideX, towerH * 0.5 - 2.2, 0);
            leg.applyMatrix4(rot);
            leg.translate(pt.x, y, pt.z);
            redTowerGeos.push(leg);
          }
          for (const by of [towerH - 1.2, towerH * 0.66, towerH * 0.36]) {
            const beam = new THREE.BoxGeometry(sideX * 2 + 0.8, 0.72, 0.85);
            beam.translate(0, by, 0);
            beam.applyMatrix4(rot);
            beam.translate(pt.x, y, pt.z);
            redTowerGeos.push(beam);
          }
        }

        const steps = 20;
        for (const side of [-1, 1] as const) {
          let prevPt: THREE.Vector3 | null = null;
          for (let i = 0; i <= steps; i++) {
            const t = 0.04 + (i / steps) * 0.92;
            let cableH: number;
            if (t < tA) {
              const u = (t - 0.04) / (tA - 0.04);
              cableH = 0.8 + (towerH - 1.6) * u * u;
            } else if (t <= tB) {
              const u = ((t - tA) / (tB - tA)) * 2 - 1;
              cableH = 2.8 + (towerH - 3.6) * u * u;
            } else {
              const u = (0.96 - t) / (0.96 - tB);
              cableH = 0.8 + (towerH - 1.6) * u * u;
            }
            const topPt = sampleEdge(t, side, cableH);
            if (prevPt) {
              this.addCylinderBetween(redTowerGeos, prevPt, topPt, 0.16, 8);
            }
            prevPt = topPt;

            if (i % 2 === 0 && i > 0 && i < steps) {
              const deckPt = sampleEdge(t, side, 0.35);
              this.addCylinderBetween(cableGeos, deckPt, topPt, 0.055, 6);
            }
          }
        }
      } else if (style === 'arch') {
        // Sweeping twin through-arch ribs + top cross-bracing + vertical hangers
        const archH = Math.max(8.5, Math.min(16.5, seg.length * 0.22));
        const steps = 18;
        const leftPts: THREE.Vector3[] = [];
        const rightPts: THREE.Vector3[] = [];

        for (let i = 0; i <= steps; i++) {
          const u = i / steps;
          const t = 0.08 + u * 0.84;
          const h = Math.sin(u * Math.PI) * archH;
          const lp = sampleEdge(t, -1, h);
          const rp = sampleEdge(t, 1, h);
          leftPts.push(lp);
          rightPts.push(rp);

          if (i > 0) {
            this.addCylinderBetween(steelGeos, leftPts[i - 1], lp, 0.34, 8);
            this.addCylinderBetween(steelGeos, rightPts[i - 1], rp, 0.34, 8);
          }
          if (i >= 2 && i <= steps - 2 && i % 2 === 0) {
            this.addCylinderBetween(cableGeos, sampleEdge(t, -1, 0.35), lp, 0.065, 6);
            this.addCylinderBetween(cableGeos, sampleEdge(t, 1, 0.35), rp, 0.065, 6);
            if (h > 4.5) {
              this.addCylinderBetween(steelGeos, lp, rp, 0.2, 6);
            }
          }
        }
      } else if (style === 'truss') {
        // Industrial steel Warren truss cage along both sides + overhead struts
        const trussH = 4.6;
        const bays = Math.max(4, Math.min(14, Math.round(seg.length / 7.5)));
        for (let i = 0; i < bays; i++) {
          const t0 = 0.06 + (i / bays) * 0.88;
          const t1 = 0.06 + ((i + 1) / bays) * 0.88;
          const tm = (t0 + t1) * 0.5;
          for (const side of [-1, 1] as const) {
            const b0 = sampleEdge(t0, side, 0.35);
            const b1 = sampleEdge(t1, side, 0.35);
            const u0 = sampleEdge(t0, side, trussH);
            const u1 = sampleEdge(t1, side, trussH);
            const um = sampleEdge(tm, side, trussH);
            this.addCylinderBetween(steelGeos, b0, u0, 0.16, 6);
            this.addCylinderBetween(steelGeos, u0, u1, 0.18, 6);
            this.addCylinderBetween(steelGeos, b0, um, 0.13, 6);
            this.addCylinderBetween(steelGeos, um, b1, 0.13, 6);
            if (i === bays - 1) {
              this.addCylinderBetween(steelGeos, b1, u1, 0.16, 6);
            }
          }
          this.addCylinderBetween(steelGeos, sampleEdge(t0, -1, trussH), sampleEdge(t0, 1, trussH), 0.16, 6);
          if (i === bays - 1) {
            this.addCylinderBetween(steelGeos, sampleEdge(t1, -1, trussH), sampleEdge(t1, 1, trussH), 0.16, 6);
          }
        }
      } else if (style === 'tied_arch') {
        // Basket-handle inward-leaning twin white steel arches + criss-cross network hangers
        const archH = Math.max(9.0, Math.min(17.0, seg.length * 0.24));
        const steps = 18;
        const leftPts: THREE.Vector3[] = [];
        const rightPts: THREE.Vector3[] = [];

        const sampleLeanEdge = (t: number, side: -1 | 1, u: number, h: number): THREE.Vector3 => {
          const pt = evalQuadBezier(curve.p0, curve.p1, curve.p2, t);
          const tan = evalQuadBezierTangent(curve.p0, curve.p1, curve.p2, t);
          const rx = -tan.z;
          const rz = tan.x;
          const y = getSegmentSampleY(seg, t, pt, roads, terrain);
          // Lean arches inward toward crown ("basket-handle" silhouette)
          const leanScale = 1 - Math.sin(u * Math.PI) * 0.52;
          return new THREE.Vector3(
            pt.x + rx * (side * sideX * leanScale),
            y + h,
            pt.z + rz * (side * sideX * leanScale),
          );
        };

        for (let i = 0; i <= steps; i++) {
          const u = i / steps;
          const t = 0.06 + u * 0.88;
          const h = Math.sin(u * Math.PI) * archH;
          const lp = sampleLeanEdge(t, -1, u, h);
          const rp = sampleLeanEdge(t, 1, u, h);
          leftPts.push(lp);
          rightPts.push(rp);

          if (i > 0) {
            this.addCylinderBetween(steelGeos, leftPts[i - 1], lp, 0.36, 8);
            this.addCylinderBetween(steelGeos, rightPts[i - 1], rp, 0.36, 8);
          }
          if (i >= 3 && i <= steps - 3 && i % 3 === 0) {
            this.addCylinderBetween(steelGeos, lp, rp, 0.18, 6);
          }
          // Network criss-cross diagonal hangers
          if (i >= 2 && i <= steps - 2 && i % 2 === 0) {
            const tPrev = 0.06 + (Math.max(1, i - 2) / steps) * 0.88;
            const tNext = 0.06 + (Math.min(steps - 1, i + 2) / steps) * 0.88;
            this.addCylinderBetween(cableGeos, sampleEdge(tPrev, -1, 0.35), lp, 0.055, 6);
            this.addCylinderBetween(cableGeos, sampleEdge(tNext, -1, 0.35), lp, 0.055, 6);
            this.addCylinderBetween(cableGeos, sampleEdge(tPrev, 1, 0.35), rp, 0.055, 6);
            this.addCylinderBetween(cableGeos, sampleEdge(tNext, 1, 0.35), rp, 0.055, 6);
          }
        }
      } else if (style === 'cantilever') {
        // Forth-Bridge inspired iconic red-oxide double-diamond cantilever towers + suspended center span
        const towerTs = [0.28, 0.72];
        const peakH = Math.max(9.5, Math.min(15.5, seg.length * 0.2));
        const armHalf = 0.2;
        for (const tt of towerTs) {
          const tL = Math.max(0.05, tt - armHalf);
          const tR = Math.min(0.95, tt + armHalf);
          const tML = (tt + tL) * 0.5;
          const tMR = (tt + tR) * 0.5;
          for (const side of [-1, 1] as const) {
            const baseC = sampleEdge(tt, side, 0.35);
            const topC = sampleEdge(tt, side, peakH);
            const tipL = sampleEdge(tL, side, 2.8);
            const tipR = sampleEdge(tR, side, 2.8);
            const deckL = sampleEdge(tL, side, 0.35);
            const deckR = sampleEdge(tR, side, 0.35);
            const midTopL = sampleEdge(tML, side, peakH * 0.58);
            const midTopR = sampleEdge(tMR, side, peakH * 0.58);
            const midDeckL = sampleEdge(tML, side, 0.35);
            const midDeckR = sampleEdge(tMR, side, 0.35);

            // Main vertical tower column & diagonal upper/lower chords
            this.addCylinderBetween(redTowerGeos, baseC, topC, 0.34, 8);
            this.addCylinderBetween(redTowerGeos, topC, tipL, 0.28, 8);
            this.addCylinderBetween(redTowerGeos, topC, tipR, 0.28, 8);
            this.addCylinderBetween(redTowerGeos, deckL, tipL, 0.22, 6);
            this.addCylinderBetween(redTowerGeos, deckR, tipR, 0.22, 6);
            // Internal web diagonals
            this.addCylinderBetween(redTowerGeos, baseC, midTopL, 0.2, 6);
            this.addCylinderBetween(redTowerGeos, baseC, midTopR, 0.2, 6);
            this.addCylinderBetween(redTowerGeos, midDeckL, midTopL, 0.18, 6);
            this.addCylinderBetween(redTowerGeos, midDeckR, midTopR, 0.18, 6);
            this.addCylinderBetween(redTowerGeos, midDeckL, topC, 0.16, 6);
            this.addCylinderBetween(redTowerGeos, midDeckR, topC, 0.16, 6);
          }
          // Overhead portal cross-bracing between left & right cantilever towers
          this.addCylinderBetween(redTowerGeos, sampleEdge(tt, -1, peakH), sampleEdge(tt, 1, peakH), 0.26, 6);
          this.addCylinderBetween(redTowerGeos, sampleEdge(tt, -1, peakH * 0.62), sampleEdge(tt, 1, peakH * 0.62), 0.2, 6);
        }
        // Center suspended truss linking the two cantilever tips
        for (const side of [-1, 1] as const) {
          this.addCylinderBetween(redTowerGeos, sampleEdge(0.48, side, 2.8), sampleEdge(0.52, side, 2.8), 0.22, 6);
        }
      } else if (style === 'extradosed') {
        // Modern low-profile concrete fin pylons with shallow-angle golden/steel stay cables
        const pylonTs = seg.length >= 60 ? [0.28, 0.72] : [0.5];
        const finH = 7.4;
        for (const tt of pylonTs) {
          const pt = evalQuadBezier(curve.p0, curve.p1, curve.p2, tt);
          const tan = evalQuadBezierTangent(curve.p0, curve.p1, curve.p2, tt);
          const yaw = Math.atan2(tan.x, tan.z);
          const rot = new THREE.Matrix4().makeRotationY(yaw);
          const y = getSegmentSampleY(seg, tt, pt, roads, terrain);
          for (const side of [-1, 1] as const) {
            const fin = new RoundedBoxGeometry(0.55, finH, 2.4, 2, 0.08);
            fin.translate(side * sideX, finH * 0.5 - 0.3, 0);
            fin.applyMatrix4(rot);
            fin.translate(pt.x, y, pt.z);
            steelGeos.push(fin);
          }
          for (const dir of [-1, 1] as const) {
            for (let k = 1; k <= 4; k++) {
              const dtT = tt + (dir * k * 0.048);
              if (dtT < 0.05 || dtT > 0.95) continue;
              const anchorH = finH - 0.45 - k * 0.42;
              for (const side of [-1, 1] as const) {
                this.addCylinderBetween(
                  cableGeos,
                  sampleEdge(tt, side, anchorH),
                  sampleEdge(dtT, side, 0.42),
                  0.07,
                  6,
                );
              }
            }
          }
        }
      } else if (style === 'covered_timber') {
        // Scenic traditional wooden covered bridge with pitched timber roof & lattice side bays
        const eaveH = 4.35;
        const ridgeH = 6.2;
        const bays = Math.max(5, Math.min(16, Math.round(seg.length / 5.5)));
        for (let i = 0; i < bays; i++) {
          const t0 = 0.05 + (i / bays) * 0.9;
          const t1 = 0.05 + ((i + 1) / bays) * 0.9;
          const tm = (t0 + t1) * 0.5;
          const pt0 = evalQuadBezier(curve.p0, curve.p1, curve.p2, t0);
          const pt1 = evalQuadBezier(curve.p0, curve.p1, curve.p2, t1);
          const y0 = getSegmentSampleY(seg, t0, pt0, roads, terrain);
          const y1 = getSegmentSampleY(seg, t1, pt1, roads, terrain);
          const ridge0 = new THREE.Vector3(pt0.x, y0 + ridgeH, pt0.z);
          const ridge1 = new THREE.Vector3(pt1.x, y1 + ridgeH, pt1.z);

          // Ridge beam
          this.addCylinderBetween(redTowerGeos, ridge0, ridge1, 0.22, 6);

          for (const side of [-1, 1] as const) {
            const b0 = sampleEdge(t0, side, 0.35);
            const b1 = sampleEdge(t1, side, 0.35);
            const e0 = sampleEdge(t0, side, eaveH);
            const e1 = sampleEdge(t1, side, eaveH);
            const bm = sampleEdge(tm, side, 1.5);
            // Vertical timber posts, eave beam, lower waist rail & X-lattice
            this.addCylinderBetween(redTowerGeos, b0, e0, 0.16, 6);
            this.addCylinderBetween(redTowerGeos, e0, e1, 0.18, 6);
            this.addCylinderBetween(redTowerGeos, sampleEdge(t0, side, 1.5), sampleEdge(t1, side, 1.5), 0.14, 6);
            this.addCylinderBetween(redTowerGeos, b0, bm, 0.1, 6);
            this.addCylinderBetween(redTowerGeos, bm, b1, 0.1, 6);
            // Pitched roof rafters & roof planks
            this.addCylinderBetween(redTowerGeos, e0, ridge0, 0.16, 6);
            const midRoof0 = e0.clone().lerp(ridge0, 0.5);
            const midRoof1 = e1.clone().lerp(ridge1, 0.5);
            this.addCylinderBetween(redTowerGeos, midRoof0, midRoof1, 0.28, 6);
            const lowRoof0 = e0.clone().lerp(ridge0, 0.2);
            const lowRoof1 = e1.clone().lerp(ridge1, 0.2);
            this.addCylinderBetween(redTowerGeos, lowRoof0, lowRoof1, 0.28, 6);
            const hiRoof0 = e0.clone().lerp(ridge0, 0.8);
            const hiRoof1 = e1.clone().lerp(ridge1, 0.8);
            this.addCylinderBetween(redTowerGeos, hiRoof0, hiRoof1, 0.28, 6);

            if (i === bays - 1) {
              this.addCylinderBetween(redTowerGeos, b1, e1, 0.16, 6);
              this.addCylinderBetween(redTowerGeos, e1, ridge1, 0.16, 6);
            }
          }
          // Tie beam at eaves
          this.addCylinderBetween(redTowerGeos, sampleEdge(t0, -1, eaveH), sampleEdge(t0, 1, eaveH), 0.14, 6);
          if (i === bays - 1) {
            this.addCylinderBetween(redTowerGeos, sampleEdge(t1, -1, eaveH), sampleEdge(t1, 1, eaveH), 0.14, 6);
          }
        }
      } else if (style === 'bascule') {
        // Classic harbor double-leaf bascule drawbridge: exact frame-aligned hinges + compact exterior towers
        const tA = item.basculeHingeA?.t ?? 0.28;
        const tB = item.basculeHingeB?.t ?? 0.72;
        const towerH = 10.2;
        const ptA = item.basculeHingeA
          ? { x: item.basculeHingeA.x, z: item.basculeHingeA.z }
          : evalQuadBezier(curve.p0, curve.p1, curve.p2, tA);
        const ptB = item.basculeHingeB
          ? { x: item.basculeHingeB.x, z: item.basculeHingeB.z }
          : evalQuadBezier(curve.p0, curve.p1, curve.p2, tB);
        const yA = item.basculeHingeA?.y ?? getSegmentSampleY(seg, tA, ptA, roads, terrain);
        const yB = item.basculeHingeB?.y ?? getSegmentSampleY(seg, tB, ptB, roads, terrain);

        for (const tt of [tA, tB]) {
          const pt = evalQuadBezier(curve.p0, curve.p1, curve.p2, tt);
          const groundY = Math.min(terrain.getHeightAt(pt.x, pt.z) - 0.8, terrain.waterLevel - 1.2);
          const deckY = getSegmentSampleY(seg, tt, pt, roads, terrain);
          const legLBot = sampleEdge(tt, -1, groundY - deckY);
          const legRBot = sampleEdge(tt, 1, groundY - deckY);
          const legLTop = sampleEdge(tt, -1, towerH);
          const legRTop = sampleEdge(tt, 1, towerH);
          // Sleek dark-steel twin tower columns + cross-portal gantry (strictly outside sidewalk curb, no intersection intrusion)
          this.addCylinderBetween(steelGeos, legLBot, legLTop, 0.46, 8);
          this.addCylinderBetween(steelGeos, legRBot, legRTop, 0.46, 8);
          this.addCylinderBetween(steelGeos, sampleEdge(tt, -1, towerH * 0.62), sampleEdge(tt, 1, towerH * 0.62), 0.28, 8);
          this.addCylinderBetween(steelGeos, legLTop, legRTop, 0.34, 8);
          // Compact outer counterweight knee-braces staying strictly outside the sidewalk edge
          const backT = tt === tA ? Math.max(0.08, tt - 0.055) : Math.min(0.92, tt + 0.055);
          for (const side of [-1, 1] as const) {
            this.addCylinderBetween(steelGeos, sampleEdge(tt, side, towerH * 0.78), sampleEdge(backT, side, 0.35), 0.2, 6);
          }
        }

        // Animated twin drawbridge leaves hinged at the EXACT static-mesh cut points (ptA, yA) and (ptB, yB)
        const spanDx = ptB.x - ptA.x;
        const spanDz = ptB.z - ptA.z;
        const spanLen = Math.hypot(spanDx, spanDz);
        const hingeOverlap = 0.45;
        const leafLen = Math.max(2.0, spanLen * 0.504);
        const fullLeafLen = leafLen + hingeOverlap;
        const spanAngle = Math.atan2(spanDx, spanDz);
        const slopePitch = Math.atan2(yB - yA, Math.max(0.5, spanLen));
        const spec = ROAD_SPECS[seg.type];
        const totalW = spec.totalWidth;
        const aspW = spec.asphaltWidth;
        const swW = Math.max(0.4, (totalW - aspW) * 0.5);

        const makeLeaf = (hingeX: number, hingeY: number, hingeZ: number, dirSign: 1 | -1): THREE.Group => {
          const anchor = new THREE.Group();
          anchor.position.set(hingeX, hingeY, hingeZ);
          anchor.rotation.order = 'YXZ';
          anchor.rotation.y = spanAngle;
          anchor.rotation.x = -slopePitch;
          const pivot = new THREE.Group();
          anchor.add(pivot);

          // Extend slightly behind the hinge (hingeOverlap) so curved bridges never show a V-gap at the tower seam
          const zMid = dirSign * ((leafLen - hingeOverlap) * 0.5);

          // Sleek dark-steel girder underside (looks crisp from underneath when raised)
          const soffitGeo = new THREE.BoxGeometry(totalW, 0.52, fullLeafLen);
          soffitGeo.translate(0, -0.3, zMid);
          const soffitMesh = new THREE.Mesh(soffitGeo, this.bridgeTowerMat);
          soffitMesh.castShadow = true;
          soffitMesh.receiveShadow = true;
          pivot.add(soffitMesh);

          // Matching dark asphalt roadway surface (top flush with static aspY = y + 0.04)
          const aspGeo = new THREE.BoxGeometry(aspW, 0.08, fullLeafLen);
          aspGeo.translate(0, 0.0, zMid);
          const aspMesh = new THREE.Mesh(aspGeo, this.asphaltMat);
          aspMesh.receiveShadow = true;
          pivot.add(aspMesh);

          // Matching centerline stripes (double yellow for 4-lane/landmark, dashed yellow for 2-lane)
          if (seg.type === 'road_4lane' || seg.type === 'road_bridge') {
            for (const lx of [-0.14, 0.14]) {
              const lineGeo = new THREE.BoxGeometry(0.08, 0.02, fullLeafLen - 0.08);
              lineGeo.translate(lx, 0.055, zMid);
              const lineMesh = new THREE.Mesh(lineGeo, this.yellowLineMat);
              pivot.add(lineMesh);
            }
          } else {
            const dashStep = 4.0;
            const dashLen = 2.0;
            for (let d = 1.0; d < leafLen - 0.8; d += dashStep) {
              const segDash = Math.min(dashLen, leafLen - 0.4 - d);
              if (segDash < 0.4) break;
              const lineGeo = new THREE.BoxGeometry(0.14, 0.02, segDash);
              lineGeo.translate(0, 0.055, dirSign * (d + segDash * 0.5));
              const lineMesh = new THREE.Mesh(lineGeo, this.yellowLineMat);
              pivot.add(lineMesh);
            }
          }

          // Matching light-grey sidewalk shoulders + sleek steel bridge railings (top flush with static sidewalk y)
          for (const side of [-1, 1] as const) {
            const swGeo = new THREE.BoxGeometry(swW, 0.12, fullLeafLen);
            swGeo.translate(side * (aspW * 0.5 + swW * 0.5), -0.055, zMid);
            const swMesh = new THREE.Mesh(swGeo, this.sidewalkMat);
            swMesh.receiveShadow = true;
            pivot.add(swMesh);

            const topRailGeo = new THREE.BoxGeometry(0.14, 0.14, leafLen);
            topRailGeo.translate(side * (totalW * 0.5 - 0.12), 1.05, dirSign * (leafLen * 0.5));
            const topRailMesh = new THREE.Mesh(topRailGeo, this.bridgeTowerMat);
            topRailMesh.castShadow = true;
            pivot.add(topRailMesh);

            const midRailGeo = new THREE.BoxGeometry(0.1, 0.1, leafLen);
            midRailGeo.translate(side * (totalW * 0.5 - 0.12), 0.58, dirSign * (leafLen * 0.5));
            const midRailMesh = new THREE.Mesh(midRailGeo, this.bridgeTowerMat);
            pivot.add(midRailMesh);
          }

          this.group.add(anchor);
          this.meshes.push(anchor);
          return pivot;
        };

        const leafA = makeLeaf(ptA.x, yA, ptA.z, 1);
        const leafB = makeLeaf(ptB.x, yB, ptB.z, -1);
        this.basculeBridges.push({
          segId: seg.id,
          leafA,
          leafB,
        });
      }
    }

    if (steelGeos.length > 0) {
      const merged = mergeGeometriesSimple(steelGeos);
      steelGeos.forEach((g) => g.dispose());
      const mesh = new THREE.Mesh(merged, this.bridgeTowerMat);
      mesh.castShadow = true;
      mesh.receiveShadow = true;
      this.group.add(mesh);
      this.meshes.push(mesh);
    }

    if (redTowerGeos.length > 0) {
      const merged = mergeGeometriesSimple(redTowerGeos);
      redTowerGeos.forEach((g) => g.dispose());
      const mesh = new THREE.Mesh(merged, this.tunnelAccentMat);
      mesh.castShadow = true;
      mesh.receiveShadow = true;
      this.group.add(mesh);
      this.meshes.push(mesh);
    }

    if (cableGeos.length > 0) {
      const merged = mergeGeometriesSimple(cableGeos);
      cableGeos.forEach((g) => g.dispose());
      const mesh = new THREE.Mesh(merged, this.bridgeCableMat);
      this.group.add(mesh);
      this.meshes.push(mesh);
    }
  }

  private clampedEdgeCtrl(
    node: { x: number; z: number },
    pA: THREE.Vector3,
    inDirA: Vec2,
    pB: THREE.Vector3,
    inDirB: Vec2,
    y: number,
    maxRadius: number,
  ): THREE.Vector3 {
    const hit = intersectLines2D(
      { x: pA.x, z: pA.z },
      inDirA,
      { x: pB.x, z: pB.z },
      inDirB,
      maxRadius * 2.2,
    );
    if (hit && Math.hypot(hit.x - node.x, hit.z - node.z) <= maxRadius) {
      return new THREE.Vector3(hit.x, y, hit.z);
    }
    return new THREE.Vector3((pA.x + pB.x) * 0.5, y, (pA.z + pB.z) * 0.5);
  }

  private buildTwoWayTransition(
    node: { x: number; z: number },
    baseY: number,
    armA: JunctionArm,
    armB: JunctionArm,
    isMetro: boolean,
    terrain: TerrainData,
    sidewalkVerts: number[],
    asphaltVerts: number[],
    metroDeckVerts: number[],
    soffitVerts: number[],
    yellowVerts: number[],
    railVerts: number[],
  ): void {
    const deckVerts = isMetro ? metroDeckVerts : asphaltVerts;
    const inDirA = { x: -armA.dirX, z: -armA.dirZ };
    const inDirB = { x: -armB.dirX, z: -armB.dirZ };
    const maxHalf = Math.max(armA.totalHalfW, armB.totalHalfW);
    const maxRadius = maxHalf * 1.65;

    const midSideY = (armA.sideLeft.y + armB.sideLeft.y) * 0.5;
    const midAspY = (armA.aspLeft.y + armB.aspLeft.y) * 0.5;

    const ctrlSide0 = this.clampedEdgeCtrl(
      node,
      armA.sideRight,
      inDirA,
      armB.sideLeft,
      inDirB,
      midSideY,
      maxRadius,
    );
    const ctrlAsp0 = this.clampedEdgeCtrl(
      node,
      armA.aspRight,
      inDirA,
      armB.aspLeft,
      inDirB,
      midAspY,
      maxRadius,
    );

    const ctrlSide1 = this.clampedEdgeCtrl(
      node,
      armA.sideLeft,
      inDirA,
      armB.sideRight,
      inDirB,
      midSideY,
      maxRadius,
    );
    const ctrlAsp1 = this.clampedEdgeCtrl(
      node,
      armA.aspLeft,
      inDirA,
      armB.aspRight,
      inDirB,
      midAspY,
      maxRadius,
    );

    const groundH = terrain.getHeightAt(node.x, node.z);
    const isBridgeNode =
      armA.isBridgeSpan ||
      armB.isBridgeSpan ||
      midSideY - groundH > 1.25 ||
      groundH < terrain.waterLevel + 0.25;
    const wallDepth = isBridgeNode ? 1.35 : 1.15;

    const centerA = new THREE.Vector3(
      (armA.aspLeft.x + armA.aspRight.x) * 0.5,
      armA.aspLeft.y + 0.025,
      (armA.aspLeft.z + armA.aspRight.z) * 0.5,
    );
    const centerB = new THREE.Vector3(
      (armB.aspLeft.x + armB.aspRight.x) * 0.5,
      armB.aspLeft.y + 0.025,
      (armB.aspLeft.z + armB.aspRight.z) * 0.5,
    );
    const ctrlCenter = new THREE.Vector3(node.x, midAspY + 0.025, node.z);

    const steps = 8;
    let prevSL = armA.sideLeft;
    let prevAL = armA.aspLeft;
    let prevAR = armA.aspRight;
    let prevSR = armA.sideRight;
    let prevC = centerA;

    for (let i = 1; i <= steps; i++) {
      const t = i / steps;
      const curSL = i === steps ? armB.sideRight : evalQuadVec3(armA.sideLeft, ctrlSide1, armB.sideRight, t);
      const curAL = i === steps ? armB.aspRight : evalQuadVec3(armA.aspLeft, ctrlAsp1, armB.aspRight, t);
      const curAR = i === steps ? armB.aspLeft : evalQuadVec3(armA.aspRight, ctrlAsp0, armB.aspLeft, t);
      const curSR = i === steps ? armB.sideLeft : evalQuadVec3(armA.sideRight, ctrlSide0, armB.sideLeft, t);
      const curC = i === steps ? centerB : evalQuadVec3(centerA, ctrlCenter, centerB, t);

      pushQuadUp(sidewalkVerts, prevSL, prevAL, curAL, curSL);
      pushQuadUp(deckVerts, prevAL, prevAR, curAR, curAL);
      pushQuadUp(sidewalkVerts, prevAR, prevSR, curSR, curAR);

      // Outward tangent normals for sidewalk skirts
      const dxL = curSL.x - prevSL.x;
      const dzL = curSL.z - prevSL.z;
      const lenL = Math.hypot(dxL, dzL) || 1;
      const outLx = -dzL / lenL;
      const outLz = dxL / lenL;
      pushSideWall(sidewalkVerts, prevSL, curSL, outLx, outLz, wallDepth);

      const dxR = curSR.x - prevSR.x;
      const dzR = curSR.z - prevSR.z;
      const lenR = Math.hypot(dxR, dzR) || 1;
      const outRx = dzR / lenR;
      const outRz = -dxR / lenR;
      pushSideWall(sidewalkVerts, prevSR, curSR, outRx, outRz, wallDepth);

      if (isBridgeNode) {
        const uPrevL = new THREE.Vector3(prevSL.x, prevSL.y - wallDepth, prevSL.z);
        const uPrevR = new THREE.Vector3(prevSR.x, prevSR.y - wallDepth, prevSR.z);
        const uCurL = new THREE.Vector3(curSL.x, curSL.y - wallDepth, curSL.z);
        const uCurR = new THREE.Vector3(curSR.x, curSR.y - wallDepth, curSR.z);
        pushQuadDown(soffitVerts, uPrevL, uPrevR, uCurR, uCurL);

        const rH = isMetro ? 0.56 : 0.46;
        const rW = 0.24;
        const pLIn = new THREE.Vector3(prevSL.x - outLx * rW, prevSL.y + rH, prevSL.z - outLz * rW);
        const pLOut = new THREE.Vector3(prevSL.x, prevSL.y + rH, prevSL.z);
        const cLIn = new THREE.Vector3(curSL.x - outLx * rW, curSL.y + rH, curSL.z - outLz * rW);
        const cLOut = new THREE.Vector3(curSL.x, curSL.y + rH, curSL.z);
        pushQuadUp(railVerts, pLOut, pLIn, cLIn, cLOut);
        pushSideWall(railVerts, pLOut, cLOut, outLx, outLz, rH);
        pushSideWall(railVerts, pLIn, cLIn, -outLx, -outLz, rH);

        const pRIn = new THREE.Vector3(prevSR.x - outRx * rW, prevSR.y + rH, prevSR.z - outRz * rW);
        const pROut = new THREE.Vector3(prevSR.x, prevSR.y + rH, prevSR.z);
        const cRIn = new THREE.Vector3(curSR.x - outRx * rW, curSR.y + rH, curSR.z - outRz * rW);
        const cROut = new THREE.Vector3(curSR.x, curSR.y + rH, curSR.z);
        pushQuadUp(railVerts, pRIn, pROut, cROut, cRIn);
        pushSideWall(railVerts, pROut, cROut, outRx, outRz, rH);
        pushSideWall(railVerts, pRIn, cRIn, -outRx, -outRz, rH);
      }

      if (!isMetro) {
        const cDx = curC.x - prevC.x;
        const cDz = curC.z - prevC.z;
        const cLen = Math.hypot(cDx, cDz) || 1;
        const crx = -cDz / cLen;
        const crz = cDx / cLen;
        if (armA.is4Lane || armB.is4Lane) {
          for (const offset of [-0.14, 0.14]) {
            const w = 0.07;
            const a1 = new THREE.Vector3(prevC.x + crx * (offset - w), prevC.y, prevC.z + crz * (offset - w));
            const a2 = new THREE.Vector3(prevC.x + crx * (offset + w), prevC.y, prevC.z + crz * (offset + w));
            const b1 = new THREE.Vector3(curC.x + crx * (offset - w), curC.y, curC.z + crz * (offset - w));
            const b2 = new THREE.Vector3(curC.x + crx * (offset + w), curC.y, curC.z + crz * (offset + w));
            pushQuadUp(yellowVerts, a1, a2, b2, b1);
          }
        } else if (i % 2 === 1) {
          const w = 0.08;
          const a1 = new THREE.Vector3(prevC.x - crx * w, prevC.y, prevC.z - crz * w);
          const a2 = new THREE.Vector3(prevC.x + crx * w, prevC.y, prevC.z + crz * w);
          const b1 = new THREE.Vector3(curC.x - crx * w, curC.y, curC.z - crz * w);
          const b2 = new THREE.Vector3(curC.x + crx * w, curC.y, curC.z + crz * w);
          pushQuadUp(yellowVerts, a1, a2, b2, b1);
        }
      }

      prevSL = curSL;
      prevAL = curAL;
      prevAR = curAR;
      prevSR = curSR;
      prevC = curC;
    }
    void baseY;
  }

  private buildDeadEndCap(
    node: { x: number; z: number },
    y: number,
    arm: JunctionArm,
    isMetro: boolean,
    sidewalkVerts: number[],
    asphaltVerts: number[],
    metroDeckVerts: number[],
  ): void {
    const centerSide = new THREE.Vector3(node.x, y, node.z);
    const centerAsp = new THREE.Vector3(node.x, y + 0.04, node.z);
    const deckVerts = isMetro ? metroDeckVerts : asphaltVerts;

    // Outward direction from node into segment is (arm.dirX, arm.dirZ); cap extends opposite
    const backAngle = Math.atan2(-arm.dirZ, -arm.dirX);
    const rightAngle = Math.atan2(arm.sideRight.z - node.z, arm.sideRight.x - node.x);
    const segs = 16;

    const prevSide = arm.sideRight.clone();
    const prevAsp = arm.aspRight.clone();

    for (let i = 1; i <= segs; i++) {
      const theta = rightAngle + (i / segs) * Math.PI;
      const cos = Math.cos(theta);
      const sin = Math.sin(theta);

      const nextSide =
        i === segs
          ? arm.sideLeft.clone()
          : new THREE.Vector3(node.x + cos * arm.totalHalfW, y, node.z + sin * arm.totalHalfW);
      const nextAsp =
        i === segs
          ? arm.aspLeft.clone()
          : new THREE.Vector3(
              node.x + cos * arm.asphaltHalfW,
              y + 0.04,
              node.z + sin * arm.asphaltHalfW,
            );

      pushTriUp(sidewalkVerts, centerSide, prevSide, nextSide);
      pushTriUp(deckVerts, centerAsp, prevAsp, nextAsp);
      const midX = (prevSide.x + nextSide.x) * 0.5 - node.x;
      const midZ = (prevSide.z + nextSide.z) * 0.5 - node.z;
      pushSideWall(sidewalkVerts, prevSide, nextSide, midX, midZ);

      prevSide.copy(nextSide);
      prevAsp.copy(nextAsp);
    }
    void backAngle;
  }

  private buildIntersectionHub(
    node: { x: number; z: number },
    baseY: number,
    arms: JunctionArm[],
    isMetro: boolean,
    isPureElevated: boolean,
    terrain: TerrainData,
    sidewalkVerts: number[],
    asphaltVerts: number[],
    metroDeckVerts: number[],
    soffitVerts: number[],
    whiteVerts: number[],
  ): void {
    // Sort arms counter-clockwise around node center in XZ
    const sorted = [...arms].sort((a, b) => a.angle - b.angle);
    let hubY = 0;
    let maxHalf = 0;
    let anyBridgeArm = false;
    for (const a of sorted) {
      hubY += a.sideLeft.y;
      maxHalf = Math.max(maxHalf, a.totalHalfW);
      if (a.isBridgeSpan) anyBridgeArm = true;
    }
    hubY = sorted.length > 0 ? hubY / sorted.length : baseY;
    const groundH = terrain.getHeightAt(node.x, node.z);
    // Keep intersection hub deck above surrounding sloped terrain so grass never pokes through
    let maxHubTerrain = groundH;
    for (const a of sorted) {
      maxHubTerrain = Math.max(
        maxHubTerrain,
        terrain.getHeightAt(a.sideLeft.x, a.sideLeft.z),
        terrain.getHeightAt(a.sideRight.x, a.sideRight.z),
      );
    }
    hubY = Math.max(hubY, maxHubTerrain + 0.24);
    const isBridgeHub =
      anyBridgeArm || isPureElevated || hubY - groundH > 1.25 || groundH < terrain.waterLevel + 0.25;
    const wallDepth = isBridgeHub ? 1.35 : 1.15;
    const maxFilletRadius = maxHalf * 1.65;

    const centerAsp = new THREE.Vector3(node.x, hubY + 0.04, node.z);
    const deckVerts = isMetro ? metroDeckVerts : asphaltVerts;

    // Pre-pass: detect angular gaps and crossed acute corners so we never draw backwards
    // curb/retaining-wall arcs through active lanes or X-overlapping crosswalks.
    const cornerGaps: number[] = [];
    const cornerCrossed: boolean[] = [];
    for (let i = 0; i < sorted.length; i++) {
      const curr = sorted[i];
      const next = sorted[(i + 1) % sorted.length];
      let gap = next.angle - curr.angle;
      if (gap <= 0) gap += Math.PI * 2;
      cornerGaps.push(gap);

      const vAx = curr.sideRight.x - node.x;
      const vAz = curr.sideRight.z - node.z;
      const vBx = next.sideLeft.x - node.x;
      const vBz = next.sideLeft.z - node.z;
      const sideCross = vAx * vBz - vAz * vBx;

      const aspAx = curr.aspRight.x - node.x;
      const aspAz = curr.aspRight.z - node.z;
      const aspBx = next.aspLeft.x - node.x;
      const aspBz = next.aspLeft.z - node.z;
      const aspCross = aspAx * aspBz - aspAz * aspBx;

      cornerCrossed.push(gap < Math.PI - 0.12 && (sideCross <= 0.1 || aspCross <= 0.1));
    }

    for (let i = 0; i < sorted.length; i++) {
      const curr = sorted[i];
      const next = sorted[(i + 1) % sorted.length];
      const prevIdx = (i - 1 + sorted.length) % sorted.length;

      // 1. Arm's own mouth triangle (asphalt only; sidewalks form a closed outer ring in step 2)
      pushTriUp(deckVerts, centerAsp, curr.aspLeft, curr.aspRight);

      // 2. Corner fillet bridging curr.Right -> next.Left
      const gap = cornerGaps[i];
      const isCrossedAcute = cornerCrossed[i];
      const edgeSideY = (curr.sideRight.y + next.sideLeft.y) * 0.5;
      const edgeAspY = (curr.aspRight.y + next.aspLeft.y) * 0.5;

      if (isCrossedAcute) {
        // Adjacent arms' mouths still overlap (e.g. very short acute segment):
        // fill asphalt cleanly and close any outer sidewalk/skirt gap without drawing backwards arcs.
        pushTriUp(deckVerts, centerAsp, curr.aspRight, next.aspLeft);
        pushQuadUp(sidewalkVerts, curr.aspRight, curr.sideRight, next.sideLeft, next.aspLeft);
        pushSideWall(
          sidewalkVerts,
          curr.sideRight,
          next.sideLeft,
          (curr.sideRight.x + next.sideLeft.x) * 0.5 - node.x,
          (curr.sideRight.z + next.sideLeft.z) * 0.5 - node.z,
          wallDepth,
        );
        if (isBridgeHub) {
          const uCenter = new THREE.Vector3(node.x, hubY - wallDepth, node.z);
          const uCurrR = new THREE.Vector3(curr.sideRight.x, curr.sideRight.y - wallDepth, curr.sideRight.z);
          const uNextL = new THREE.Vector3(next.sideLeft.x, next.sideLeft.y - wallDepth, next.sideLeft.z);
          pushTriDown(soffitVerts, uCenter, uCurrR, uNextL);
        }
      } else if (Math.abs(gap - Math.PI) < 0.28) {
        // Straight-through side of a T-junction: flush straight curb + sidewalk shoulder (no bulge)
        pushQuadUp(sidewalkVerts, curr.aspRight, curr.sideRight, next.sideLeft, next.aspLeft);
        pushTriUp(deckVerts, centerAsp, curr.aspRight, next.aspLeft);
        pushSideWall(
          sidewalkVerts,
          curr.sideRight,
          next.sideLeft,
          (curr.sideRight.x + next.sideLeft.x) * 0.5 - node.x,
          (curr.sideRight.z + next.sideLeft.z) * 0.5 - node.z,
          wallDepth,
        );
        if (isBridgeHub) {
          const uCenter = new THREE.Vector3(node.x, hubY - wallDepth, node.z);
          const uCurrR = new THREE.Vector3(curr.sideRight.x, curr.sideRight.y - wallDepth, curr.sideRight.z);
          const uNextL = new THREE.Vector3(next.sideLeft.x, next.sideLeft.y - wallDepth, next.sideLeft.z);
          pushTriDown(soffitVerts, uCenter, uCurrR, uNextL);
        }
      } else if (gap > Math.PI + 0.18) {
        // Reflex outer angle (> 190 deg): build a smooth rounded circular arc around the hub
        // instead of intersecting rays outward into a sharp triangular beak.
        const angStart = Math.atan2(curr.sideRight.z - node.z, curr.sideRight.x - node.x);
        const angEnd = Math.atan2(next.sideLeft.z - node.z, next.sideLeft.x - node.x);
        let sweep = angEnd - angStart;
        if (sweep <= 0) sweep += Math.PI * 2;
        const rSideStart = Math.hypot(curr.sideRight.x - node.x, curr.sideRight.z - node.z);
        const rSideEnd = Math.hypot(next.sideLeft.x - node.x, next.sideLeft.z - node.z);
        const rAspStart = Math.hypot(curr.aspRight.x - node.x, curr.aspRight.z - node.z);
        const rAspEnd = Math.hypot(next.aspLeft.x - node.x, next.aspLeft.z - node.z);
        const midSideR = Math.min(maxHalf * 1.15, (rSideStart + rSideEnd) * 0.5);
        const midAspR = Math.min(maxHalf * 0.92, (rAspStart + rAspEnd) * 0.5);

        const steps = 12;
        let prevS = curr.sideRight;
        let prevA = curr.aspRight;
        for (let s = 1; s <= steps; s++) {
          const t = s / steps;
          const theta = angStart + sweep * t;
          const cos = Math.cos(theta);
          const sin = Math.sin(theta);
          const archBlend = Math.sin(t * Math.PI);
          const linSideR = rSideStart + (rSideEnd - rSideStart) * t;
          const linAspR = rAspStart + (rAspEnd - rAspStart) * t;
          const rS = linSideR + (midSideR - linSideR) * archBlend * 0.65;
          const rA = linAspR + (midAspR - linAspR) * archBlend * 0.65;
          const yS = curr.sideRight.y + (next.sideLeft.y - curr.sideRight.y) * t;
          const yA = curr.aspRight.y + (next.aspLeft.y - curr.aspRight.y) * t;

          const nextS =
            s === steps
              ? next.sideLeft
              : new THREE.Vector3(node.x + cos * rS, yS, node.z + sin * rS);
          const nextA =
            s === steps
              ? next.aspLeft
              : new THREE.Vector3(node.x + cos * rA, yA, node.z + sin * rA);

          pushQuadUp(sidewalkVerts, prevA, prevS, nextS, nextA);
          pushTriUp(deckVerts, centerAsp, prevA, nextA);
          pushSideWall(
            sidewalkVerts,
            prevS,
            nextS,
            (prevS.x + nextS.x) * 0.5 - node.x,
            (prevS.z + nextS.z) * 0.5 - node.z,
            wallDepth,
          );
          if (isBridgeHub) {
            const uCenter = new THREE.Vector3(node.x, hubY - wallDepth, node.z);
            const uPrevS = new THREE.Vector3(prevS.x, prevS.y - wallDepth, prevS.z);
            const uNextS = new THREE.Vector3(nextS.x, nextS.y - wallDepth, nextS.z);
            pushTriDown(soffitVerts, uCenter, uPrevS, uNextS);
          }

          prevS = nextS;
          prevA = nextA;
        }
      } else {
        // Intersect curb tangents inward, clamped so oblique corners never spike
        const inDirA = { x: -curr.dirX, z: -curr.dirZ };
        const inDirB = { x: -next.dirX, z: -next.dirZ };
        const ctrlSide = this.clampedEdgeCtrl(
          node,
          curr.sideRight,
          inDirA,
          next.sideLeft,
          inDirB,
          edgeSideY,
          maxFilletRadius,
        );
        const ctrlAsp = this.clampedEdgeCtrl(
          node,
          curr.aspRight,
          inDirA,
          next.aspLeft,
          inDirB,
          edgeAspY,
          maxFilletRadius,
        );

        const steps = 8;
        let prevS = curr.sideRight;
        let prevA = curr.aspRight;
        for (let s = 1; s <= steps; s++) {
          const t = s / steps;
          const nextS =
            s === steps
              ? next.sideLeft
              : evalQuadVec3(curr.sideRight, ctrlSide, next.sideLeft, t);
          const nextA =
            s === steps
              ? next.aspLeft
              : evalQuadVec3(curr.aspRight, ctrlAsp, next.aspLeft, t);

          pushQuadUp(sidewalkVerts, prevA, prevS, nextS, nextA);
          pushTriUp(deckVerts, centerAsp, prevA, nextA);
          pushSideWall(
            sidewalkVerts,
            prevS,
            nextS,
            (prevS.x + nextS.x) * 0.5 - node.x,
            (prevS.z + nextS.z) * 0.5 - node.z,
            wallDepth,
          );
          if (isBridgeHub) {
            const uCenter = new THREE.Vector3(node.x, hubY - wallDepth, node.z);
            const uPrevS = new THREE.Vector3(prevS.x, prevS.y - wallDepth, prevS.z);
            const uNextS = new THREE.Vector3(nextS.x, nextS.y - wallDepth, nextS.z);
            pushTriDown(soffitVerts, uCenter, uPrevS, uNextS);
          }

          prevS = nextS;
          prevA = nextA;
        }
      }

      if (isBridgeHub) {
        const uCenter = new THREE.Vector3(node.x, hubY - wallDepth, node.z);
        const uCurrL = new THREE.Vector3(curr.sideLeft.x, curr.sideLeft.y - wallDepth, curr.sideLeft.z);
        const uCurrR = new THREE.Vector3(curr.sideRight.x, curr.sideRight.y - wallDepth, curr.sideRight.z);
        pushTriDown(soffitVerts, uCenter, uCurrL, uCurrR);
      }

      // 3. Crosswalk zebra bars at ground 3+ way intersections (skip cramped/overlapping acute mouths)
      const armCramped =
        cornerCrossed[i] ||
        cornerCrossed[prevIdx] ||
        cornerGaps[i] < 0.62 ||
        cornerGaps[prevIdx] < 0.62;
      if (!isMetro && !isPureElevated && sorted.length >= 3 && !armCramped) {
        this.addCrosswalkStripes(curr, whiteVerts);
      }
    }
  }

  private addCrosswalkStripes(arm: JunctionArm, whiteVerts: number[]): void {
    const midX = (arm.aspLeft.x + arm.aspRight.x) * 0.5;
    const midZ = (arm.aspLeft.z + arm.aspRight.z) * 0.5;
    const y = Math.max(arm.aspLeft.y, arm.aspRight.y) + 0.025;

    // Right vector across road from aspLeft -> aspRight
    const dx = arm.aspRight.x - arm.aspLeft.x;
    const dz = arm.aspRight.z - arm.aspLeft.z;
    const width = Math.hypot(dx, dz);
    if (width < 1) return;
    const rx = dx / width;
    const rz = dz / width;

    const stripeCount = Math.max(3, Math.floor(width / 1.1));
    const stripeW = 0.24;
    const stripeLen = 0.72;
    const inset = 0.65;

    const cx = midX + arm.dirX * inset;
    const cz = midZ + arm.dirZ * inset;

    for (let i = 0; i < stripeCount; i++) {
      const frac = (i + 0.5) / stripeCount - 0.5;
      const lat = frac * (width - 0.9);
      const sx = cx + rx * lat;
      const sz = cz + rz * lat;

      const a = new THREE.Vector3(
        sx - rx * stripeW - arm.dirX * stripeLen,
        y,
        sz - rz * stripeW - arm.dirZ * stripeLen,
      );
      const b = new THREE.Vector3(
        sx + rx * stripeW - arm.dirX * stripeLen,
        y,
        sz + rz * stripeW - arm.dirZ * stripeLen,
      );
      const c = new THREE.Vector3(
        sx + rx * stripeW + arm.dirX * stripeLen,
        y,
        sz + rz * stripeW + arm.dirZ * stripeLen,
      );
      const d = new THREE.Vector3(
        sx - rx * stripeW + arm.dirX * stripeLen,
        y,
        sz - rz * stripeW + arm.dirZ * stripeLen,
      );
      pushQuadUp(whiteVerts, a, b, c, d);
    }
  }

  public setXrayTunnel(
    segmentId: string | null,
    floodDepth: number,
    roads: RoadGraph,
    terrain: TerrainData,
  ): void {
    const key = segmentId ? `${segmentId}_${roads.version}_${Math.round(floodDepth * 20)}` : '';
    if (key === this.xrayKey) return;
    this.xrayKey = key;

    while (this.xrayGroup.children.length > 0) {
      const child = this.xrayGroup.children.pop()!;
      this.xrayGroup.remove(child);
      if (child instanceof THREE.Mesh) {
        child.geometry.dispose();
        if (Array.isArray(child.material)) child.material.forEach((m) => m.dispose());
        else child.material.dispose();
      }
    }

    if (!segmentId) return;
    const seg = roads.segments.get(segmentId);
    if (!seg || !isTunnelRoadType(seg.type)) return;

    const curve = roads.getSegmentCurve(seg);
    const spec = ROAD_SPECS[seg.type];
    const rX = spec.asphaltWidth * 0.5 + 0.4;
    const rY = 3.7;
    const steps = Math.max(12, Math.ceil(seg.length / 2.0));

    const shellVerts: number[] = [];
    const lightVerts: number[] = [];
    const waterVerts: number[] = [];
    const waterFill = Math.min(2.0, floodDepth);

    for (let i = 0; i < steps; i++) {
      const t0 = i / steps;
      const t1 = (i + 1) / steps;
      const p0 = evalQuadBezier(curve.p0, curve.p1, curve.p2, t0);
      const p1 = evalQuadBezier(curve.p0, curve.p1, curve.p2, t1);
      const tan0 = evalQuadBezierTangent(curve.p0, curve.p1, curve.p2, t0);
      const tan1 = evalQuadBezierTangent(curve.p0, curve.p1, curve.p2, t1);
      const rx0 = -tan0.z;
      const rz0 = tan0.x;
      const rx1 = -tan1.z;
      const rz1 = tan1.x;
      const y0 = getSegmentSampleY(seg, t0, p0, roads, terrain);
      const y1 = getSegmentSampleY(seg, t1, p1, roads, terrain);

      const archSegs = 8;
      for (let k = 0; k < archSegs; k++) {
        const ang0 = (k / archSegs) * Math.PI;
        const ang1 = ((k + 1) / archSegs) * Math.PI;
        const off0 = -Math.cos(ang0) * rX;
        const h0 = Math.sin(ang0) * rY;
        const off1 = -Math.cos(ang1) * rX;
        const h1 = Math.sin(ang1) * rY;
        const a0 = new THREE.Vector3(p0.x + rx0 * off0, y0 + h0, p0.z + rz0 * off0);
        const a1 = new THREE.Vector3(p0.x + rx0 * off1, y0 + h1, p0.z + rz0 * off1);
        const b1 = new THREE.Vector3(p1.x + rx1 * off1, y1 + h1, p1.z + rz1 * off1);
        const b0 = new THREE.Vector3(p1.x + rx1 * off0, y1 + h0, p1.z + rz1 * off0);
        shellVerts.push(
          a0.x, a0.y, a0.z, a1.x, a1.y, a1.z, b1.x, b1.y, b1.z,
          a0.x, a0.y, a0.z, b1.x, b1.y, b1.z, b0.x, b0.y, b0.z,
        );
      }

      // Glowing ceiling inspection strip
      const lw = 0.28;
      const c0L = new THREE.Vector3(p0.x - rx0 * lw, y0 + rY - 0.16, p0.z - rz0 * lw);
      const c0R = new THREE.Vector3(p0.x + rx0 * lw, y0 + rY - 0.16, p0.z + rz0 * lw);
      const c1R = new THREE.Vector3(p1.x + rx1 * lw, y1 + rY - 0.16, p1.z + rz1 * lw);
      const c1L = new THREE.Vector3(p1.x - rx1 * lw, y1 + rY - 0.16, p1.z - rz1 * lw);
      pushQuadUp(lightVerts, c0L, c0R, c1R, c1L);

      // Visible water layer inside flooded tunnels
      if (waterFill > 0.05) {
        const hw = spec.asphaltWidth * 0.5 + 0.1;
        const w0L = new THREE.Vector3(p0.x - rx0 * hw, y0 + waterFill, p0.z - rz0 * hw);
        const w0R = new THREE.Vector3(p0.x + rx0 * hw, y0 + waterFill, p0.z + rz0 * hw);
        const w1R = new THREE.Vector3(p1.x + rx1 * hw, y1 + waterFill, p1.z + rz1 * hw);
        const w1L = new THREE.Vector3(p1.x - rx1 * hw, y1 + waterFill, p1.z - rz1 * hw);
        pushQuadUp(waterVerts, w0L, w0R, w1R, w1L);
      }
    }

    if (shellVerts.length > 0) {
      const m = new THREE.Mesh(
        buildBufferGeo(shellVerts),
        new THREE.MeshBasicMaterial({
          color: 0x38bdf8,
          transparent: true,
          opacity: 0.28,
          side: THREE.DoubleSide,
          depthWrite: false,
        }),
      );
      m.renderOrder = 6;
      this.xrayGroup.add(m);
    }

    if (lightVerts.length > 0) {
      const m = new THREE.Mesh(
        buildBufferGeo(lightVerts),
        new THREE.MeshBasicMaterial({
          color: 0xfef08a,
          side: THREE.DoubleSide,
        }),
      );
      m.renderOrder = 7;
      this.xrayGroup.add(m);
    }

    if (waterVerts.length > 0) {
      const m = new THREE.Mesh(
        buildBufferGeo(waterVerts),
        new THREE.MeshBasicMaterial({
          color: 0x0284c7,
          transparent: true,
          opacity: 0.62,
          side: THREE.DoubleSide,
          depthWrite: false,
        }),
      );
      m.renderOrder = 7;
      this.xrayGroup.add(m);
    }
  }

  private clearMeshes(): void {
    for (const obj of this.meshes) {
      this.group.remove(obj);
      if (obj instanceof THREE.Mesh || obj instanceof THREE.InstancedMesh) {
        obj.geometry.dispose();
      } else {
        obj.traverse((child) => {
          if (child instanceof THREE.Mesh || child instanceof THREE.InstancedMesh) {
            child.geometry.dispose();
          }
        });
      }
    }
    this.meshes = [];
    this.basculeBridges = [];
  }

  public dispose(): void {
    this.setXrayTunnel(null, 0, { segments: new Map() } as RoadGraph, {} as TerrainData);
    this.clearMeshes();
    this.sidewalkMat.dispose();
    this.asphaltMat.dispose();
    this.metroDeckMat.dispose();
    this.railSteelMat.dispose();
    this.sleeperMat.dispose();
    this.yellowLineMat.dispose();
    this.whiteLineMat.dispose();
    this.pillarMat.dispose();
    this.bridgeTowerMat.dispose();
    this.bridgeCableMat.dispose();
    this.lampPoleMat.dispose();
    this.lampBulbMat.dispose();
    this.lampPoolMat.dispose();
    this.lampPoolTex?.dispose();
    this.tunnelConcreteMat.dispose();
    this.tunnelInteriorMat.dispose();
    this.tunnelAccentMat.dispose();
    this.tunnelEarthMat.dispose();
  }
}
