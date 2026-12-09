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
  LANDMARK_BRIDGE_CLEARANCE,
  TUNNEL_PORTAL_APPROACH,
  getGroundRoadDeckY,
  getNodeDeckY,
  getPreviewDeckY,
  getRoadDeckSampleY,
  getSegmentSampleY,
  isGroundRoadType,
} from '../sim/road/RoadElevation';
import type { RoadGraph } from '../sim/road/RoadGraph';
import { ROAD_SPECS, type RoadSegment, type RoadType, type Vec2 } from '../sim/road/RoadTypes';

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
): THREE.BufferGeometry {
  const approxLen = Math.hypot(p2.x - p0.x, p2.z - p0.z) + Math.hypot(p1.x - p0.x, p1.z - p0.z);
  const steps = Math.max(10, Math.min(48, Math.ceil(approxLen / 2.2)));
  const halfW = width * 0.5;
  const verts: number[] = [];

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
    if (startYOverride !== undefined && endYOverride !== undefined && roadType !== 'road_tunnel') {
      const groundFloor = getGroundRoadDeckY(pt.x, pt.z, terrain);
      centerY = Math.max(groundFloor, startYOverride + (endYOverride - startYOverride) * smoothstep(t)) + yOffset;
    } else if (roadType === 'road_tunnel') {
      centerY = getGroundRoadDeckY(pt.x, pt.z, terrain) + yOffset;
    } else if (roadType === 'road_bridge') {
      const baseY = getGroundRoadDeckY(pt.x, pt.z, terrain);
      const archY = Math.max(
        terrain.getHeightAt(pt.x, pt.z) + 0.5,
        terrain.waterLevel + LANDMARK_BRIDGE_CLEARANCE,
      );
      const archFactor = Math.sin(t * Math.PI);
      centerY = baseY + Math.max(0, archY - baseY) * Math.pow(archFactor, 0.72) + yOffset;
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
}

/**
 * Rebuilds procedural road ribbons, sidewalks, lane markings, bridge pillars,
 * and multi-way intersection polygons from the authoritative RoadGraph.
 */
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

  public setNightFactor(nightFactor: number): void {
    this.lampBulbMat.emissiveIntensity = nightFactor > 0.05 ? nightFactor * 2.2 : 0;
  }

  public setSnowAccumulation(snow: number): void {
    const s = Math.max(0, Math.min(1, snow));
    this.sidewalkMat.color.copy(this.cSidewalkBase).lerp(this.cSnowSurface, s * 0.9);
    this.asphaltMat.color.copy(this.cAsphaltBase).lerp(this.cSnowAsphalt, s * 0.72);
    this.tunnelEarthMat.color.copy(this.cGrassBase).lerp(this.cSnowSurface, s * 0.88);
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
    const tunnelPortals: Array<{
      x: number;
      y: number;
      z: number;
      tx: number;
      tz: number;
      halfW: number;
      aspHalfW: number;
    }> = [];

    // Precompute junction setback radius per node (tighter for 2-way transitions)
    const nodeSetback = new Map<string, number>();
    for (const [nodeId] of roads.nodes) {
      const connected = roads.getConnectedSegments(nodeId);
      if (connected.length >= 2) {
        let maxHalf = 0;
        for (const seg of connected) {
          maxHalf = Math.max(maxHalf, ROAD_SPECS[seg.type].totalWidth * 0.5);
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
          sidewalkVerts,
          asphaltVerts,
          metroDeckVerts,
        );
      } else if (arms.length >= 3) {
        this.buildIntersectionHub(
          node,
          hubY,
          arms,
          isMetroHub,
          isPureElevatedHub,
          sidewalkVerts,
          asphaltVerts,
          metroDeckVerts,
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

    if (pillarPositions.length > 0) {
      const cap = new THREE.BoxGeometry(1.75, 0.25, 1.75);
      cap.translate(0, 0.42, 0);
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
      const filteredLamps = lampPositions.filter((lp) => {
        for (const tw of bridgeTowers) {
          if (Math.hypot(lp.x - tw.x, lp.z - tw.z) < 4.5) {
            return false;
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

      const poles = new THREE.InstancedMesh(poleGeo, this.lampPoleMat, lampPositions.length);
      const bulbs = new THREE.InstancedMesh(bulbGeo, this.lampBulbMat, lampPositions.length);
      poles.castShadow = true;

      const dummy = new THREE.Object3D();
      lampPositions.forEach((lp, idx) => {
        dummy.position.set(lp.x, lp.y, lp.z);
        dummy.rotation.set(0, lp.angle, 0);
        dummy.scale.set(1, 1, 1);
        dummy.updateMatrix();
        poles.setMatrixAt(idx, dummy.matrix);
        bulbs.setMatrixAt(idx, dummy.matrix);
      });
      this.group.add(poles, bulbs);
      this.meshes.push(poles, bulbs);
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
    const isTunnel = seg.type === 'road_tunnel';

    const startSetback = Math.min(seg.length * 0.34, nodeSetback.get(seg.startNodeId) ?? 0);
    const endSetback = Math.min(seg.length * 0.34, nodeSetback.get(seg.endNodeId) ?? 0);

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
      const isWaterBridge = !isTunnel && (groundH < terrain.waterLevel + 0.25 || isLandmarkBridge);
      const isElevatedSpan =
        !isTunnel && (isElevated || isMetro || isRamp || isLandmarkBridge || y - groundH > 1.5);

      // Roadside cantilevered streetlamps (skip for metro tracks & tunnels)
      if (!isMetro && !isTunnel && accumDist >= nextLampDist && i > 0 && i < steps) {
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
      const needsPier = !isTunnel && (groundH < terrain.waterLevel + 0.15 || y - groundH > 1.65);
      if (needsPier && accumDist >= nextPillarDist && i > 0 && i < steps) {
        nextPillarDist = accumDist + (isLandmarkBridge ? 22 : isMetro || isElevated ? 16 : 14);
        const skipForLowerRoad =
          (isElevated || isMetro || isRamp) && this.hasGroundRoadNear(pt, roads, 6.5);
        if (!skipForLowerRoad) {
          pillarPositions.push({
            x: pt.x,
            z: pt.z,
            topY: y - (isElevated || isMetro || isLandmarkBridge || isRamp ? 0.55 : 0.15),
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

    if (isLandmarkBridge && seg.length >= 24) {
      const towerTs = seg.length >= 65 ? [0.32, 0.68] : [0.5];
      const halfSpan = seg.length >= 65 ? seg.length * 0.24 : seg.length * 0.38;
      const halfW = totalHalfW - 0.45;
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

    const wallDepth = isElevated || isMetro || isLandmarkBridge || isRamp ? 1.35 : isTunnel ? 0.85 : 1.65;
    const portalDist = isTunnel ? Math.min(TUNNEL_PORTAL_APPROACH, trimmedLen * 0.22) : 0;

    if (isTunnel && frames.length >= 4) {
      let startPortalIdx = 0;
      let endPortalIdx = frames.length - 1;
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
      const a = frames[i];
      const b = frames[i + 1];

      // Sidewalk shoulders + outer girder skirt walls (skip underground buried bore middle)
      const isOutsidePortal = !isTunnel || a.dist <= portalDist + 0.5 || b.dist >= trimmedLen - portalDist - 0.5;
      if (isOutsidePortal) {
        pushQuadUp(sidewalkVerts, a.sideL, a.aspL, b.aspL, b.sideL);
        pushQuadUp(sidewalkVerts, a.aspR, a.sideR, b.sideR, b.aspR);
        pushSideWall(sidewalkVerts, a.sideL, b.sideL, -a.rx, -a.rz, wallDepth);
        pushSideWall(sidewalkVerts, a.sideR, b.sideR, a.rx, a.rz, wallDepth);
      }

      // Low graduated concrete curb wing walls on the flush surface approach (+Z outside portal)
      if (isTunnel && portalDist > 0.5) {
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

      // Underground tunnel arch bore shell strictly when deeply beneath ground surface
      const aUnderGround = a.y + 3.5 < terrain.getHeightAt(a.center.x, a.center.z);
      const bUnderGround = b.y + 3.5 < terrain.getHeightAt(b.center.x, b.center.z);
      if (isTunnel && a.dist >= portalDist + 2.0 && b.dist <= trimmedLen - portalDist - 2.0 && (aUnderGround || bUnderGround)) {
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

      // Underside soffit on elevated spans so camera tilt reveals a solid viaduct slab
      if (a.isElevatedSpan || b.isElevatedSpan) {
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
        const dashPhase = a.dist % 4.4;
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
        const dashPhase = a.dist % 4.0;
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

      // Left & right concrete piers + chamfered portal wing walls meeting open-cut walls (+Z)
      for (const side of [-1, 1] as const) {
        concreteGeos.push(
          placeGeo(
            new RoundedBoxGeometry(0.95, 4.0, 1.45, 2, 0.08),
            side * (p.aspHalfW + 0.45),
            1.95,
            0,
          ),
        );
        concreteGeos.push(
          placeGeo(
            new RoundedBoxGeometry(0.46, 3.0, 2.2, 2, 0.06),
            side * (p.aspHalfW + 0.52),
            1.45,
            1.5,
          ),
        );
      }

      // Upper concrete lintel & top coping cap
      concreteGeos.push(
        placeGeo(
          new RoundedBoxGeometry(p.halfW * 2 + 0.8, 1.25, 1.55, 2, 0.1),
          0,
          3.95,
          0,
        ),
      );
      concreteGeos.push(
        placeGeo(
          new RoundedBoxGeometry(p.halfW * 2 + 1.15, 0.34, 1.75, 2, 0.08),
          0,
          4.68,
          0,
        ),
      );

      // Closed smooth earth dome embankment sealing portal headwall into ground without open seams
      const berm = new THREE.SphereGeometry(1, 20, 14);
      berm.scale(p.halfW + 2.8, 4.95, 5.4);
      earthGeos.push(placeGeo(berm, 0, 0.35, -5.2));

      // Yellow warning trim bar along lintel front face
      accentGeos.push(
        placeGeo(
          new RoundedBoxGeometry(p.aspHalfW * 2 + 0.25, 0.22, 0.16, 2, 0.04),
          0,
          3.42,
          0.76,
        ),
      );

      // Dark recessed tunnel mouth throat sealed completely inside headwall & earth dome (-Z)
      for (const side of [-1, 1] as const) {
        interiorGeos.push(
          placeGeo(
            new THREE.BoxGeometry(0.24, 3.35, 3.8),
            side * (p.aspHalfW + 0.06),
            1.68,
            -1.75,
          ),
        );
      }
      interiorGeos.push(
        placeGeo(
          new THREE.BoxGeometry(p.aspHalfW * 2 + 0.36, 0.26, 3.8),
          0,
          3.32,
          -1.75,
        ),
      );
      interiorGeos.push(
        placeGeo(
          new THREE.PlaneGeometry(p.aspHalfW * 2 + 0.12, 3.32),
          0,
          1.66,
          -3.4,
        ),
      );

      // Twin warm portal ceiling lights
      for (const lx of [-1.4, 1.4]) {
        bulbGeos.push(placeGeo(new THREE.SphereGeometry(0.18, 12, 10), lx, 3.15, 0.55));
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

  private buildTwoWayTransition(
    node: { x: number; z: number },
    baseY: number,
    armA: JunctionArm,
    armB: JunctionArm,
    isMetro: boolean,
    sidewalkVerts: number[],
    asphaltVerts: number[],
    metroDeckVerts: number[],
  ): void {
    const deckVerts = isMetro ? metroDeckVerts : asphaltVerts;
    const ctrlSide0 = new THREE.Vector3(
      node.x + ((armA.sideRight.x + armB.sideLeft.x) * 0.5 - node.x) * 0.85,
      baseY,
      node.z + ((armA.sideRight.z + armB.sideLeft.z) * 0.5 - node.z) * 0.85,
    );
    const ctrlAsp0 = new THREE.Vector3(ctrlSide0.x, baseY + 0.04, ctrlSide0.z);

    const ctrlSide1 = new THREE.Vector3(
      node.x + ((armA.sideLeft.x + armB.sideRight.x) * 0.5 - node.x) * 0.85,
      baseY,
      node.z + ((armA.sideLeft.z + armB.sideRight.z) * 0.5 - node.z) * 0.85,
    );
    const ctrlAsp1 = new THREE.Vector3(ctrlSide1.x, baseY + 0.04, ctrlSide1.z);

    const steps = 8;
    let prevSL = armA.sideLeft;
    let prevAL = armA.aspLeft;
    let prevAR = armA.aspRight;
    let prevSR = armA.sideRight;

    for (let i = 1; i <= steps; i++) {
      const t = i / steps;
      const curSL = evalQuadVec3(armA.sideLeft, ctrlSide1, armB.sideRight, t);
      const curAL = evalQuadVec3(armA.aspLeft, ctrlAsp1, armB.aspRight, t);
      const curAR = evalQuadVec3(armA.aspRight, ctrlAsp0, armB.aspLeft, t);
      const curSR = evalQuadVec3(armA.sideRight, ctrlSide0, armB.sideLeft, t);

      pushQuadUp(sidewalkVerts, prevSL, prevAL, curAL, curSL);
      pushQuadUp(deckVerts, prevAL, prevAR, curAR, curAL);
      pushQuadUp(sidewalkVerts, prevAR, prevSR, curSR, curAR);

      const nLx = (prevSL.x + curSL.x) * 0.5 - node.x;
      const nLz = (prevSL.z + curSL.z) * 0.5 - node.z;
      pushSideWall(sidewalkVerts, prevSL, curSL, nLx, nLz);

      const nRx = (prevSR.x + curSR.x) * 0.5 - node.x;
      const nRz = (prevSR.z + curSR.z) * 0.5 - node.z;
      pushSideWall(sidewalkVerts, prevSR, curSR, nRx, nRz);

      prevSL = curSL;
      prevAL = curAL;
      prevAR = curAR;
      prevSR = curSR;
    }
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
    sidewalkVerts: number[],
    asphaltVerts: number[],
    metroDeckVerts: number[],
    whiteVerts: number[],
  ): void {
    // Sort arms counter-clockwise around node center in XZ
    const sorted = [...arms].sort((a, b) => a.angle - b.angle);
    const centerSide = new THREE.Vector3(node.x, baseY, node.z);
    const centerAsp = new THREE.Vector3(node.x, baseY + 0.04, node.z);
    const deckVerts = isMetro ? metroDeckVerts : asphaltVerts;

    for (let i = 0; i < sorted.length; i++) {
      const curr = sorted[i];
      const next = sorted[(i + 1) % sorted.length];

      // 1. Arm's own mouth triangle (asphalt + sidewalk shoulders)
      pushTriUp(sidewalkVerts, centerSide, curr.sideLeft, curr.aspLeft);
      pushTriUp(deckVerts, centerAsp, curr.aspLeft, curr.aspRight);
      pushTriUp(sidewalkVerts, centerSide, curr.aspRight, curr.sideRight);

      // 2. Corner fillet bridging curr.Right -> next.Left
      let gap = next.angle - curr.angle;
      if (gap <= 0) gap += Math.PI * 2;

      if (Math.abs(gap - Math.PI) < 0.28) {
        // Straight-through side of a T-junction: flush straight curb + sidewalk shoulder (no bulge)
        pushQuadUp(sidewalkVerts, curr.aspRight, curr.sideRight, next.sideLeft, next.aspLeft);
        pushTriUp(deckVerts, centerAsp, curr.aspRight, next.aspLeft);
        pushSideWall(
          sidewalkVerts,
          curr.sideRight,
          next.sideLeft,
          (curr.sideRight.x + next.sideLeft.x) * 0.5 - node.x,
          (curr.sideRight.z + next.sideLeft.z) * 0.5 - node.z,
        );
      } else {
        // Intersect curb tangents inward for crisp 2-lane <-> 4-lane corner fillets
        const inDirA = { x: -curr.dirX, z: -curr.dirZ };
        const inDirB = { x: -next.dirX, z: -next.dirZ };
        const rawSideHit = intersectLines2D(
          { x: curr.sideRight.x, z: curr.sideRight.z },
          inDirA,
          { x: next.sideLeft.x, z: next.sideLeft.z },
          inDirB,
        );
        const rawAspHit = intersectLines2D(
          { x: curr.aspRight.x, z: curr.aspRight.z },
          inDirA,
          { x: next.aspLeft.x, z: next.aspLeft.z },
          inDirB,
        );

        const ctrlSide = rawSideHit
          ? new THREE.Vector3(rawSideHit.x, baseY, rawSideHit.z)
          : new THREE.Vector3(
              (curr.sideRight.x + next.sideLeft.x) * 0.5,
              baseY,
              (curr.sideRight.z + next.sideLeft.z) * 0.5,
            );
        const ctrlAsp = rawAspHit
          ? new THREE.Vector3(rawAspHit.x, baseY + 0.04, rawAspHit.z)
          : new THREE.Vector3(
              (curr.aspRight.x + next.aspLeft.x) * 0.5,
              baseY + 0.04,
              (curr.aspRight.z + next.aspLeft.z) * 0.5,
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
          );

          prevS = nextS;
          prevA = nextA;
        }
      }

      // 3. Crosswalk zebra bars at ground 3+ way intersections
      if (!isMetro && !isPureElevated && sorted.length >= 3) {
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

  private clearMeshes(): void {
    for (const obj of this.meshes) {
      this.group.remove(obj);
      if (obj instanceof THREE.Mesh || obj instanceof THREE.InstancedMesh) {
        obj.geometry.dispose();
      }
    }
    this.meshes = [];
  }

  public dispose(): void {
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
    this.tunnelConcreteMat.dispose();
    this.tunnelInteriorMat.dispose();
    this.tunnelAccentMat.dispose();
    this.tunnelEarthMat.dispose();
  }
}
