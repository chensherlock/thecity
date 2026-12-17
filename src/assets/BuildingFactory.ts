import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/examples/jsm/geometries/RoundedBoxGeometry.js';
import {
  BUILDING_VARIANTS_PER_LEVEL,
  type ActiveZoneType,
  type BuildingLevel,
} from '../sim/zoning/ZoneTypes';
import { PALETTE } from './Palette';
import { getProceduralTextures } from './ProceduralTextures';
import { applySnowShader, setGlobalSnowUniform } from './SnowMaterial';
import type { SmokeEmitterSpec } from './SmokeTypes';

type SurfaceKind =
  | 'plain'
  | 'wall'
  | 'roof'
  | 'metal'
  | 'windowRes'
  | 'windowCom'
  | 'stone'
  | 'lamp';

const matCache = new Map<string, THREE.MeshStandardMaterial>();
const windowMaterials = new Set<THREE.MeshStandardMaterial>();
const roofBaseColors = new Map<THREE.MeshStandardMaterial, { color: THREE.Color; roughness: number }>();
let currentBuildingZone: ActiveZoneType = 'residential';

const WALL_SET = new Set<number>([
  ...PALETTE.resWalls,
  ...PALETTE.comWalls,
  ...PALETTE.indWalls,
  0xf4f0e8,
  0xede7dd,
  0xe8edf2,
  0xd4dde6,
  0xd9dfe5,
  0xd8cfc2,
  0xd9d2c5,
  0xa85848,
]);

const ROOF_SET = new Set<number>([
  ...PALETTE.resRoofs,
  0x525861,
  0x5c646d,
  0x67635e,
  0x706962,
  0x4d555e,
  0x5c738a,
  0x4c5863,
]);

const METAL_SET = new Set<number>([
  ...PALETTE.indRoofs,
  0xd95f52,
  0x3b9694,
  0xe0a43b,
  0xd8d2c6,
  0xd4cec2,
  0xcac4b8,
  0xcac3b6,
]);

function inferSurfaceKind(hex: number, zone: ActiveZoneType): SurfaceKind {
  if (hex === PALETTE.shopGlass) return 'windowCom';
  if (hex === PALETTE.windowGlass) {
    return zone === 'residential' ? 'windowRes' : 'windowCom';
  }
  if (hex === PALETTE.plinthStone) return 'stone';
  if (zone === 'industrial' && (WALL_SET.has(hex) || METAL_SET.has(hex) || ROOF_SET.has(hex))) {
    return hex === 0xa85848 || hex === 0xede7dd ? 'wall' : 'metal';
  }
  if (ROOF_SET.has(hex)) return 'roof';
  if (WALL_SET.has(hex)) return 'wall';
  return 'plain';
}

function getMat(
  hex: number,
  roughness = 0.86,
  metalness = 0.03,
  kind: SurfaceKind = inferSurfaceKind(hex, currentBuildingZone),
): THREE.MeshStandardMaterial {
  const key = `${hex}_${roughness}_${metalness}_${kind}`;
  let mat = matCache.get(key);
  if (!mat) {
    const tex = getProceduralTextures();
    const opts: THREE.MeshStandardMaterialParameters = {
      color: hex,
      roughness,
      metalness,
      flatShading: false,
    };

    if (tex) {
      if (kind === 'wall') {
        opts.map = tex.wallStucco;
        opts.bumpMap = tex.wallStucco;
        opts.bumpScale = 0.035;
      } else if (kind === 'roof') {
        opts.map = tex.roofTile;
        opts.bumpMap = tex.roofTile;
        opts.bumpScale = 0.06;
      } else if (kind === 'metal') {
        opts.map = tex.metalCorrugated;
        opts.bumpMap = tex.metalCorrugated;
        opts.bumpScale = 0.06;
      } else if (kind === 'stone') {
        opts.map = tex.sidewalk;
        opts.bumpMap = tex.sidewalk;
        opts.bumpScale = 0.03;
      } else if (kind === 'windowRes') {
        opts.color = 0xffffff;
        opts.map = tex.windowResDay;
        opts.emissiveMap = tex.windowResEmissive;
        opts.emissive = new THREE.Color(0xffffff);
        opts.emissiveIntensity = 0;
        opts.roughness = 0.25;
        opts.metalness = 0.12;
      } else if (kind === 'windowCom') {
        opts.color = 0xffffff;
        opts.map = tex.windowComDay;
        opts.emissiveMap = tex.windowComEmissive;
        opts.emissive = new THREE.Color(0xffffff);
        opts.emissiveIntensity = 0;
        opts.roughness = 0.2;
        opts.metalness = 0.16;
      } else if (kind === 'lamp') {
        opts.emissive = new THREE.Color(0xffd27d);
        opts.emissiveIntensity = 0;
        opts.roughness = 0.3;
      }
    }

    mat = new THREE.MeshStandardMaterial(opts);
    matCache.set(key, mat);
    if (kind === 'windowRes' || kind === 'windowCom' || kind === 'lamp') {
      windowMaterials.add(mat);
    } else {
      applySnowShader(mat);
    }
    if (kind === 'roof') {
      roofBaseColors.set(mat, { color: new THREE.Color(hex), roughness });
    }
  }
  return mat;
}

const SNOW_ROOF_COLOR = new THREE.Color(0xeef5fc);

export function setBuildingSnowLevel(snow: number): void {
  const s = Math.max(0, Math.min(1, snow));
  setGlobalSnowUniform(s);
  for (const [mat, base] of roofBaseColors) {
    mat.color.copy(base.color).lerp(SNOW_ROOF_COLOR, s * 0.92);
    mat.roughness = base.roughness + (0.95 - base.roughness) * s;
  }
}

export function setBuildingWindowGlow(nightFactor: number): void {
  const intensity = nightFactor > 0.05 ? nightFactor * 1.55 : 0;
  for (const mat of windowMaterials) {
    if (!mat.emissiveMap) {
      mat.emissive.setHex(0xffd27d);
    }
    mat.emissiveIntensity = intensity;
  }
}

function addBox(
  parent: THREE.Group,
  w: number,
  h: number,
  d: number,
  x: number,
  y: number,
  z: number,
  hex: number,
  roughness = 0.86,
  kind?: SurfaceKind,
): THREE.Mesh {
  const minDim = Math.min(w, h, d);
  const geo =
    minDim >= 0.35
      ? new RoundedBoxGeometry(w, h, d, 2, Math.min(0.08, minDim * 0.16))
      : new THREE.BoxGeometry(w, h, d);
  const mesh = new THREE.Mesh(
    geo,
    getMat(hex, roughness, kind === 'metal' ? 0.14 : 0.03, kind),
  );
  mesh.position.set(x, y, z);
  mesh.castShadow = true;
  mesh.receiveShadow = true;
  parent.add(mesh);
  return mesh;
}

function addCylinder(
  parent: THREE.Group,
  rTop: number,
  rBot: number,
  h: number,
  x: number,
  y: number,
  z: number,
  hex: number,
  sides = 24,
  roughness = 0.84,
  kind?: SurfaceKind,
): THREE.Mesh {
  const resolvedSides = sides >= 6 ? Math.max(sides, 20) : sides;
  const mesh = new THREE.Mesh(
    new THREE.CylinderGeometry(rTop, rBot, h, resolvedSides),
    getMat(hex, roughness, kind === 'metal' ? 0.15 : 0.04, kind),
  );
  mesh.position.set(x, y, z);
  mesh.castShadow = true;
  mesh.receiveShadow = true;
  parent.add(mesh);
  return mesh;
}

function addPyramidRoof(
  parent: THREE.Group,
  radius: number,
  height: number,
  x: number,
  y: number,
  z: number,
  hex: number,
  sides = 4,
): void {
  const geo = new THREE.ConeGeometry(radius, height, sides);
  if (sides === 4) {
    geo.rotateY(Math.PI / 4);
  }
  const mesh = new THREE.Mesh(geo, getMat(hex, 0.88, 0.03, 'roof'));
  mesh.position.set(x, y, z);
  mesh.castShadow = true;
  mesh.receiveShadow = true;
  parent.add(mesh);
}

/** Triangular prism gable roof spanning width along X and depth along Z */
function addGableRoof(
  parent: THREE.Group,
  width: number,
  height: number,
  depth: number,
  x: number,
  baseY: number,
  z: number,
  hex: number,
): void {
  const hw = width * 0.5;
  const hd = depth * 0.5;
  const verts = new Float32Array([
    -hw, 0, hd, hw, 0, hd, 0, height, hd,
    hw, 0, -hd, -hw, 0, -hd, 0, height, -hd,
    -hw, 0, -hd, -hw, 0, hd, 0, height, hd,
    -hw, 0, -hd, 0, height, hd, 0, height, -hd,
    hw, 0, hd, hw, 0, -hd, 0, height, -hd,
    hw, 0, hd, 0, height, -hd, 0, height, hd,
  ]);
  const uvs = new Float32Array([
    0, 0, 1, 0, 0.5, 1,
    0, 0, 1, 0, 0.5, 1,
    0, 0, 1, 0, 1, 1,
    0, 0, 1, 1, 0, 1,
    0, 0, 1, 0, 1, 1,
    0, 0, 1, 1, 0, 1,
  ]);
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(verts, 3));
  geo.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
  geo.computeVertexNormals();
  const mesh = new THREE.Mesh(
    geo,
    getMat(hex, 0.88, 0.03, currentBuildingZone === 'industrial' ? 'metal' : 'roof'),
  );
  mesh.position.set(x, baseY, z);
  mesh.castShadow = true;
  mesh.receiveShadow = true;
  parent.add(mesh);
}

/** Slanted wedge prism with hFront at +Z and hBack at -Z */
function addSlantedPrism(
  parent: THREE.Group,
  width: number,
  depth: number,
  hFront: number,
  hBack: number,
  x: number,
  baseY: number,
  z: number,
  hex: number,
  roughness = 0.72,
): void {
  const hw = width * 0.5;
  const hd = depth * 0.5;
  const verts = new Float32Array([
    // Slanted top
    -hw, hFront, hd, hw, hFront, hd, hw, hBack, -hd,
    -hw, hFront, hd, hw, hBack, -hd, -hw, hBack, -hd,
    // Front (+Z)
    -hw, 0, hd, hw, 0, hd, hw, hFront, hd,
    -hw, 0, hd, hw, hFront, hd, -hw, hFront, hd,
    // Back (-Z)
    hw, 0, -hd, -hw, 0, -hd, -hw, hBack, -hd,
    hw, 0, -hd, -hw, hBack, -hd, hw, hBack, -hd,
    // Left (-X)
    -hw, 0, -hd, -hw, 0, hd, -hw, hFront, hd,
    -hw, 0, -hd, -hw, hFront, hd, -hw, hBack, -hd,
    // Right (+X)
    hw, 0, hd, hw, 0, -hd, hw, hBack, -hd,
    hw, 0, hd, hw, hBack, -hd, hw, hFront, hd,
  ]);
  const uvs = new Float32Array([
    0, 0, 1, 0, 1, 1, 0, 0, 1, 1, 0, 1,
    0, 0, 1, 0, 1, 1, 0, 0, 1, 1, 0, 1,
    0, 0, 1, 0, 1, 1, 0, 0, 1, 1, 0, 1,
    0, 0, 1, 0, 1, 1, 0, 0, 1, 1, 0, 1,
    0, 0, 1, 0, 1, 1, 0, 0, 1, 1, 0, 1,
  ]);
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(verts, 3));
  geo.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
  geo.computeVertexNormals();
  const mesh = new THREE.Mesh(geo, getMat(hex, roughness));
  mesh.position.set(x, baseY, z);
  mesh.castShadow = true;
  mesh.receiveShadow = true;
  parent.add(mesh);
}

/** Horizontal half-cylinder barrel roof oriented along Z */
function addHalfCylinderRoof(
  parent: THREE.Group,
  radius: number,
  length: number,
  x: number,
  y: number,
  z: number,
  hex: number,
  roughness = 0.78,
): void {
  const geo = new THREE.CylinderGeometry(radius, radius, length, 24, 1, false, -Math.PI / 2, Math.PI);
  geo.rotateX(-Math.PI / 2);
  const mesh = new THREE.Mesh(geo, getMat(hex, roughness, 0.12, 'metal'));
  mesh.position.set(x, y, z);
  mesh.castShadow = true;
  mesh.receiveShadow = true;
  parent.add(mesh);
}

function addPlinth(parent: THREE.Group, w = 6.2, d = 6.2, hex: number = PALETTE.plinthStone): void {
  // Deep earth-retaining foundation skirt + upper paved stone terrace + front walkway step
  addBox(parent, w + 0.14, 1.8, d + 0.14, 0, -1.02, 0, 0x787166, 0.95, 'plain');
  addBox(parent, w, 0.24, d, 0, -0.04, 0, hex, 0.92, 'stone');
  addBox(parent, 1.9, 0.12, 0.75, 0, 0.09, d * 0.5 - 0.32, 0xbab2a4, 0.9, 'stone');
}

function addBush(parent: THREE.Group, x: number, y: number, z: number, scale = 0.55): void {
  const offsets: Array<[number, number, number, number, number]> = [
    [0, scale * 0.58, 0, scale, PALETTE.pineLeaves[1]],
    [-scale * 0.55, scale * 0.42, scale * 0.18, scale * 0.72, PALETTE.roundLeaves[0]],
    [scale * 0.5, scale * 0.4, -scale * 0.15, scale * 0.68, PALETTE.pineLeaves[0]],
  ];
  for (const [ox, oy, oz, r, col] of offsets) {
    const mesh = new THREE.Mesh(
      new THREE.SphereGeometry(r, 14, 10),
      getMat(col, 0.9, 0.02, 'plain'),
    );
    mesh.position.set(x + ox, y + oy, z + oz);
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    parent.add(mesh);
  }
  // Tiny colorful flower accent
  const bud = new THREE.Mesh(
    new THREE.SphereGeometry(scale * 0.22, 10, 8),
    getMat(0xf4b942, 0.75, 0.02, 'plain'),
  );
  bud.position.set(x - scale * 0.18, y + scale * 0.96, z + scale * 0.28);
  parent.add(bud);
}

function addZoneMicroDetails(
  g: THREE.Group,
  zone: ActiveZoneType,
  level: BuildingLevel,
  variant: number,
): void {
  if (zone === 'residential') {
    // Low front garden curb & tiny mailbox/post
    addBox(g, 0.14, 0.55, 0.14, 1.45, 0.35, 2.72, 0x5c554e, 0.85, 'plain');
    addBox(g, 0.24, 0.18, 0.32, 1.45, 0.65, 2.72, PALETTE.resRoofs[variant % PALETTE.resRoofs.length], 0.7, 'plain');
    if (level === 2 || level === 3) {
      // Side exterior AC unit + rooftop water tank
      addBox(g, 0.28, 0.44, 0.55, -2.52, 1.6, 0.5, 0xe5e0d5, 0.65, 'metal');
      addCylinder(
        g,
        0.38,
        0.38,
        0.75,
        1.25,
        level === 3 ? 8.3 : 5.45,
        -1.25,
        0xc8ced4,
        10,
        0.5,
        'metal',
      );
    }
    return;
  }

  if (zone === 'commercial') {
    // Sidewalk planter boxes flanking front entrance
    for (const px of [-2.35, 2.35]) {
      addBox(g, 0.72, 0.32, 0.52, px, 0.24, 2.65, 0x8d6346, 0.88, 'plain');
      addBox(g, 0.58, 0.26, 0.38, px, 0.48, 2.65, PALETTE.roundLeaves[1], 0.9, 'plain');
    }
    if (level >= 2) {
      // Rooftop HVAC unit & parapet accent bar
      addBox(g, 1.15, 0.52, 0.85, 1.35, level === 3 ? 10.75 : 5.75, -1.1, 0x8f969e, 0.58, 'metal');
    }
    return;
  }

  // Industrial: yellow safety bollards & stacked pallets/drums near loading bay
  for (const bx of [-2.45, 2.45]) {
    addCylinder(g, 0.09, 0.1, 0.62, bx, 0.39, 2.78, 0xe0a43b, 8, 0.55, 'plain');
  }
  addBox(g, 0.95, 0.16, 0.85, 2.1, 0.16, 2.35, 0x9c7248, 0.9, 'plain');
  addBox(g, 0.72, 0.58, 0.68, 2.1, 0.53, 2.35, 0xc49562, 0.88, 'plain');
  if (level >= 2) {
    // Exterior steel service pipe along right wall
    addCylinder(g, 0.12, 0.12, 3.2, 2.85, 1.75, -0.4, 0x6f767e, 8, 0.5, 'metal');
  }
}

// ---------------------------------------------------------------------------
// RESIDENTIAL (3 levels x 4 unique silhouettes = 12 designs)
// ---------------------------------------------------------------------------

function buildResidential(level: BuildingLevel, variant: number): THREE.Group {
  const g = new THREE.Group();
  const style =
    ((variant % BUILDING_VARIANTS_PER_LEVEL) + BUILDING_VARIANTS_PER_LEVEL) %
    BUILDING_VARIANTS_PER_LEVEL;
  const wall = PALETTE.resWalls[variant % PALETTE.resWalls.length];
  const wallAlt = PALETTE.resWalls[(variant + 2) % PALETTE.resWalls.length];
  const roof = PALETTE.resRoofs[(variant + 1) % PALETTE.resRoofs.length];
  const roofAlt = PALETTE.resRoofs[(variant + 3) % PALETTE.resRoofs.length];
  addPlinth(g, 6.2, 6.2);

  if (level === 1) {
    if (style === 0) {
      // 0: 經典山牆農舍 (Gable cottage)
      const w = 4.2;
      const h = 2.4;
      const d = 4.0;
      addBox(g, w, h, d, 0, 0.08 + h * 0.5, -0.2, wall);
      addGableRoof(g, w + 0.5, 1.65, d + 0.4, 0, 0.08 + h, -0.2, roof);
      addBox(g, 0.55, 1.3, 0.55, 1.1, 0.08 + h + 0.85, -0.9, 0x8b6254);
      addBox(g, 0.75, 1.35, 0.14, -0.7, 0.08 + 0.68, d * 0.5 - 0.18, PALETTE.doorWood);
      addBox(g, 0.95, 0.85, 0.14, 0.85, 0.08 + 1.3, d * 0.5 - 0.18, PALETTE.windowGlass, 0.32);
      addBox(g, 0.14, 0.85, 1.1, -w * 0.5 - 0.02, 0.08 + 1.3, -0.2, PALETTE.windowGlass, 0.32);
      addBox(g, 0.14, 0.85, 1.1, w * 0.5 + 0.02, 0.08 + 1.3, -0.2, PALETTE.windowGlass, 0.32);
      addBush(g, 1.9, 0.08, 2.2, 0.45);
      addBush(g, -2.0, 0.08, 2.1, 0.38);
      return g;
    }

    if (style === 1) {
      // 1: L 型庭院洋房 (L-shaped courtyard villa with pergola)
      addBox(g, 4.8, 2.3, 2.3, 0, 0.08 + 1.15, -1.2, wall);
      addBox(g, 2.2, 2.3, 2.3, -1.3, 0.08 + 1.15, 0.95, wall);
      addBox(g, 5.1, 0.25, 2.55, 0, 0.08 + 2.4, -1.2, roof);
      addBox(g, 2.45, 0.25, 2.55, -1.3, 0.08 + 2.4, 0.95, roof);
      // Courtyard wood deck & pergola beams
      addBox(g, 2.3, 0.14, 2.1, 1.15, 0.15, 0.95, 0xb88b62);
      addBox(g, 0.72, 1.3, 0.14, -1.3, 0.08 + 0.65, 2.12, PALETTE.doorWood);
      addBox(g, 1.3, 1.0, 0.14, 1.1, 0.08 + 1.15, -0.02, PALETTE.windowGlass, 0.32);
      addBox(g, 0.14, 0.9, 1.1, -0.18, 0.08 + 1.15, 1.0, PALETTE.windowGlass, 0.32);
      addBush(g, 1.75, 0.22, 1.45, 0.55);
      return g;
    }

    if (style === 2) {
      // 2: 現代平頂日光宅 (Modernist flat-roof bungalow with solar panels)
      addBox(g, 4.6, 2.2, 3.6, -0.2, 0.08 + 1.1, -0.2, wall);
      addBox(g, 5.3, 0.24, 4.4, 0, 0.08 + 2.32, 0.1, 0x525861);
      // Warm timber accent column & wrap-around corner glass
      addBox(g, 0.35, 2.2, 0.35, 2.2, 0.08 + 1.1, 1.9, 0x9c6b43);
      addBox(g, 2.2, 1.4, 0.16, 0.7, 0.08 + 0.95, 1.62, PALETTE.shopGlass, 0.28);
      addBox(g, 0.72, 1.4, 0.16, -1.3, 0.08 + 0.72, 1.62, PALETTE.doorWood);
      // Rooftop solar panel tilted slightly
      const solar = addBox(g, 2.0, 0.12, 1.2, -0.6, 0.08 + 2.6, -0.4, 0x11223b, 0.22);
      solar.rotation.x = 0.24;
      addBush(g, -2.2, 0.08, 2.1, 0.42);
      return g;
    }

    if (style === 3) {
      // 3: A 字斜頂木屋 (A-frame alpine chalet)
      addGableRoof(g, 4.4, 3.85, 4.6, 0, 0.08, 0, roof);
      addBox(g, 3.2, 1.4, 4.1, 0, 0.08 + 0.7, 0, wall);
      addBox(g, 0.75, 1.25, 0.16, 0, 0.08 + 0.65, 2.08, PALETTE.doorWood);
      addBox(g, 1.25, 0.85, 0.16, 0, 0.08 + 2.1, 1.95, PALETTE.windowGlass, 0.3);
      addBox(g, 0.5, 1.4, 0.5, 1.2, 0.08 + 2.6, -1.1, 0x8b6254);
      addBush(g, -2.0, 0.08, 2.1, 0.46);
      addBush(g, 2.0, 0.08, 2.1, 0.42);
      return g;
    }

    if (style === 4) {
      // 4: 都會磚造聯排別墅 (SimCity brick duplex rowhouse)
      addBox(g, 2.4, 3.0, 4.3, -1.28, 0.08 + 1.5, -0.1, 0xb86652);
      addBox(g, 2.4, 3.0, 4.3, 1.28, 0.08 + 1.5, -0.1, 0xc7775f);
      addBox(g, 5.2, 0.28, 4.5, 0, 0.08 + 3.12, -0.1, 0x4d555e);
      addBox(g, 0.75, 1.35, 0.14, -1.28, 0.08 + 0.7, 2.08, PALETTE.doorWood);
      addBox(g, 0.75, 1.35, 0.14, 1.28, 0.08 + 0.7, 2.08, PALETTE.doorWood);
      addBox(g, 1.0, 0.85, 0.14, -1.28, 0.08 + 2.05, 2.08, PALETTE.windowGlass, 0.3);
      addBox(g, 1.0, 0.85, 0.14, 1.28, 0.08 + 2.05, 2.08, PALETTE.windowGlass, 0.3);
      return g;
    }

    // 5: 鄉村車庫庭園宅 (Suburban ranch house with attached garage & pitched roof)
    addBox(g, 3.3, 2.4, 4.2, -1.0, 0.08 + 1.2, -0.1, wall);
    addBox(g, 2.2, 2.1, 3.6, 1.65, 0.08 + 1.05, 0.2, wallAlt);
    addGableRoof(g, 3.55, 1.15, 4.4, -1.0, 0.08 + 2.4, -0.1, roof);
    addBox(g, 2.35, 0.22, 3.8, 1.65, 0.08 + 2.18, 0.2, roof);
    addBox(g, 1.6, 1.5, 0.16, 1.65, 0.08 + 0.8, 2.02, 0xe2e8f0);
    addBox(g, 0.7, 1.35, 0.16, -1.5, 0.08 + 0.7, 2.02, PALETTE.doorWood);
    addBox(g, 1.05, 0.9, 0.14, -0.3, 0.08 + 1.3, 2.02, PALETTE.windowGlass, 0.32);
    addBush(g, -2.2, 0.08, 2.25, 0.44);
    return g;
  }

  if (level === 2) {
    if (style === 0) {
      // 0: 歐風四角頂透天 (Hip-roof townhouse)
      const w = 4.8;
      const h = 4.8;
      const d = 4.6;
      addBox(g, w, h, d, 0, 0.08 + h * 0.5, -0.1, wall);
      addPyramidRoof(g, 3.6, 1.75, 0, 0.08 + h + 0.85, -0.1, roof);
      addBox(g, 0.9, 1.45, 0.16, 0, 0.08 + 0.72, d * 0.5 - 0.08, PALETTE.doorWood);
      addBox(g, 2.8, 0.22, 0.85, 0, 0.08 + 2.35, d * 0.5 + 0.28, 0xe7dfd3);
      for (const wx of [-1.25, 1.25]) {
        addBox(g, 0.85, 0.95, 0.14, wx, 0.08 + 1.4, d * 0.5 - 0.08, PALETTE.windowGlass, 0.32);
        addBox(g, 0.85, 0.95, 0.14, wx, 0.08 + 3.45, d * 0.5 - 0.08, PALETTE.windowGlass, 0.32);
      }
      addBush(g, -2.1, 0.08, 2.45, 0.48);
      addBush(g, 2.1, 0.08, 2.45, 0.44);
      return g;
    }

    if (style === 1) {
      // 1: 雙拼彩色連棟屋 (Twin colorful rowhouses)
      addBox(g, 2.45, 4.5, 4.4, -1.32, 0.08 + 2.25, -0.1, wall);
      addBox(g, 2.45, 5.1, 4.4, 1.32, 0.08 + 2.55, -0.1, wallAlt);
      addGableRoof(g, 2.65, 1.35, 4.6, -1.32, 0.08 + 4.5, -0.1, roof);
      addGableRoof(g, 2.65, 1.45, 4.6, 1.32, 0.08 + 5.1, -0.1, roofAlt);
      addBox(g, 0.68, 1.35, 0.14, -1.32, 0.08 + 0.68, 2.12, PALETTE.doorWood);
      addBox(g, 0.68, 1.35, 0.14, 1.32, 0.08 + 0.68, 2.12, PALETTE.doorWood);
      for (const wy of [2.4, 3.7]) {
        addBox(g, 0.9, 0.8, 0.14, -1.32, 0.08 + wy, 2.12, PALETTE.windowGlass, 0.32);
        addBox(g, 0.9, 0.8, 0.14, 1.32, 0.08 + wy + 0.3, 2.12, PALETTE.windowGlass, 0.32);
      }
      return g;
    }

    if (style === 2) {
      // 2: 階梯露台公寓 (Terraced step-back Mediterranean flats)
      addBox(g, 5.2, 2.6, 5.0, 0, 0.08 + 1.3, 0, wall);
      addBox(g, 5.2, 2.4, 3.2, 0, 0.08 + 2.6 + 1.2, -0.9, wall);
      addBox(g, 5.4, 0.25, 3.4, 0, 0.08 + 5.1, -0.9, roof);
      // Terrace railing & planters on step
      addBox(g, 4.8, 0.32, 0.18, 0, 0.08 + 2.75, 2.38, 0xe7dfd3);
      addBush(g, -1.6, 0.08 + 2.6, 1.6, 0.42);
      addBush(g, 1.6, 0.08 + 2.6, 1.6, 0.42);
      addBox(g, 1.1, 1.45, 0.16, 0, 0.08 + 0.72, 2.52, PALETTE.doorWood);
      for (const wx of [-1.5, 1.5]) {
        addBox(g, 0.95, 1.0, 0.14, wx, 0.08 + 1.35, 2.52, PALETTE.windowGlass, 0.32);
        addBox(g, 0.95, 0.95, 0.14, wx, 0.08 + 3.85, 0.72, PALETTE.windowGlass, 0.32);
      }
      return g;
    }

    if (style === 3) {
      // 3: 木格柵日系集合宅 (Timber-trimmed modern walk-up)
      addBox(g, 4.8, 5.1, 4.4, 0, 0.08 + 2.55, -0.1, wall);
      addBox(g, 5.2, 0.26, 4.8, 0, 0.08 + 5.2, -0.1, 0x4d555e);
      // Vertical timber fins along +Z
      for (const tx of [-1.95, -0.65, 0.65, 1.95]) {
        addBox(g, 0.18, 4.9, 0.32, tx, 0.08 + 2.45, 2.15, 0x8a5e3f);
      }
      addBox(g, 1.0, 1.4, 0.16, 0, 0.08 + 0.7, 2.12, PALETTE.doorWood);
      for (const fy of [1.85, 3.65]) {
        addBox(g, 3.2, 0.85, 0.14, 0, 0.08 + fy, 2.12, PALETTE.windowGlass, 0.32);
      }
      addBush(g, -2.0, 0.08, 2.45, 0.42);
      return g;
    }

    if (style === 4) {
      // 4: SimCity 褐石街屋 (Classic SimCity brownstone walk-up with bay windows)
      addBox(g, 4.8, 5.4, 4.4, 0, 0.08 + 2.7, -0.1, 0xa86452);
      addBox(g, 5.1, 0.34, 4.7, 0, 0.08 + 5.52, -0.1, 0x5c3e36);
      // Protruding front bay window stack & raised stoop stairs
      addBox(g, 1.8, 4.3, 0.65, 1.15, 0.08 + 2.75, 2.35, 0x9c5a49);
      addBox(g, 1.25, 3.8, 0.14, 1.15, 0.08 + 2.8, 2.7, PALETTE.windowGlass, 0.3);
      addBox(g, 1.35, 0.7, 0.9, -1.25, 0.08 + 0.35, 2.4, 0x8f8373);
      addBox(g, 0.85, 1.45, 0.16, -1.25, 0.08 + 1.15, 2.12, PALETTE.doorWood);
      for (const fy of [2.5, 4.0]) {
        addBox(g, 1.0, 0.9, 0.14, -1.25, 0.08 + fy, 2.12, PALETTE.windowGlass, 0.32);
      }
      return g;
    }

    // 5: 中庭天井花園宅 (U-shaped courtyard apartment)
    addBox(g, 5.2, 4.8, 2.2, 0, 0.08 + 2.4, -1.4, wall);
    addBox(g, 1.7, 4.4, 2.8, -1.75, 0.08 + 2.2, 1.0, wallAlt);
    addBox(g, 1.7, 4.4, 2.8, 1.75, 0.08 + 2.2, 1.0, wallAlt);
    addBox(g, 5.4, 0.25, 2.4, 0, 0.08 + 4.9, -1.4, roof);
    addBox(g, 1.9, 0.24, 3.0, -1.75, 0.08 + 4.5, 1.0, roofAlt);
    addBox(g, 1.9, 0.24, 3.0, 1.75, 0.08 + 4.5, 1.0, roofAlt);
    addBox(g, 3.4, 1.2, 0.14, 0, 0.08 + 2.6, -0.28, PALETTE.windowGlass, 0.3);
    addBush(g, 0, 0.08, 1.4, 0.52);
    return g;
  }

  if (level === 3) {
    if (style === 0) {
      // 0: 空中花園公寓 (Garden setback apartment tower)
      const h1 = 7.4;
      addBox(g, 5.2, h1, 5.0, 0, 0.08 + h1 * 0.5, 0, wall);
      addBox(g, 3.8, 2.2, 3.8, 0, 0.08 + h1 + 1.1, -0.2, wall);
      addBox(g, 5.45, 0.28, 5.25, 0, 0.08 + h1 + 0.08, 0, roof);
      addBox(g, 4.0, 0.24, 4.0, 0, 0.08 + h1 + 2.28, -0.2, roof);
      addBox(g, 1.8, 0.22, 0.9, 0, 0.08 + 1.65, 2.85, PALETTE.comAwnings[variant % PALETTE.comAwnings.length]);
      addBox(g, 1.1, 1.5, 0.16, 0, 0.08 + 0.75, 2.52, PALETTE.shopGlass, 0.3);
      for (let floor = 1; floor <= 3; floor++) {
        const fy = 0.08 + floor * 1.85;
        addBox(g, 3.4, 0.18, 0.55, 0, fy - 0.38, 2.68, 0xe7dfd3);
        for (const wx of [-1.45, 0, 1.45]) {
          addBox(g, 0.8, 0.95, 0.14, wx, fy + 0.15, 2.52, PALETTE.windowGlass, 0.32);
          addBox(g, 0.8, 0.95, 0.14, wx, fy + 0.15, -2.52, PALETTE.windowGlass, 0.32);
        }
      }
      addBush(g, -1.6, 0.08 + h1 + 0.22, 1.75, 0.42);
      addBush(g, 1.6, 0.08 + h1 + 0.22, 1.75, 0.42);
      return g;
    }

    if (style === 1) {
      // 1: 雙塔天橋公寓 (Twin-wing skybridge residence)
      addBox(g, 5.2, 1.8, 4.8, 0, 0.08 + 0.9, 0, 0xd8cfc2);
      addBox(g, 2.15, 7.6, 4.2, -1.55, 0.08 + 1.8 + 3.8, 0, wall);
      addBox(g, 2.15, 8.2, 4.2, 1.55, 0.08 + 1.8 + 4.1, 0, wall);
      addBox(g, 2.3, 0.26, 4.4, -1.55, 0.08 + 9.5, 0, roof);
      addBox(g, 2.3, 0.26, 4.4, 1.55, 0.08 + 10.1, 0, roof);
      // Elevated glass skybridge connecting twin towers
      addBox(g, 1.4, 1.45, 2.2, 0, 0.08 + 6.4, 0, PALETTE.shopGlass, 0.28);
      addBox(g, 1.5, 0.22, 2.35, 0, 0.08 + 5.6, 0, roof);
      addBox(g, 1.4, 1.4, 0.16, 0, 0.08 + 0.8, 2.42, PALETTE.shopGlass, 0.3);
      for (let floor = 1; floor <= 3; floor++) {
        const fy = 0.08 + 1.8 + floor * 1.9;
        addBox(g, 1.2, 0.9, 0.14, -1.55, fy, 2.12, PALETTE.windowGlass, 0.32);
        addBox(g, 1.2, 0.9, 0.14, 1.55, fy, 2.12, PALETTE.windowGlass, 0.32);
      }
      return g;
    }

    if (style === 2) {
      // 2: 圓角現代住宅塔 (Octagonal chamfered point tower)
      addBox(g, 5.2, 1.5, 5.2, 0, 0.08 + 0.75, 0, 0xd9d2c5);
      addCylinder(g, 2.55, 2.55, 7.6, 0, 0.08 + 1.5 + 3.8, 0, wall, 8);
      addCylinder(g, 1.8, 1.8, 1.4, 0, 0.08 + 9.1 + 0.7, 0, roof, 8);
      for (let floor = 1; floor <= 3; floor++) {
        const fy = 0.08 + 1.5 + floor * 1.9;
        addCylinder(g, 2.78, 2.78, 0.2, 0, fy - 0.5, 0, 0xe7dfd3, 8);
        addBox(g, 1.7, 0.85, 0.2, 0, fy + 0.15, 2.38, PALETTE.windowGlass, 0.32);
        addBox(g, 1.7, 0.85, 0.2, 0, fy + 0.15, -2.38, PALETTE.windowGlass, 0.32);
      }
      addBox(g, 1.6, 1.35, 0.18, 0, 0.08 + 0.72, 2.62, PALETTE.shopGlass, 0.3);
      return g;
    }

    if (style === 3) {
      // 3: 錯層陽台綠建築 (Staggered cantilever eco-tower)
      addBox(g, 5.0, 2.6, 4.6, -0.15, 0.08 + 1.3, 0, wall);
      addBox(g, 4.8, 2.6, 4.6, 0.25, 0.08 + 2.6 + 1.3, -0.1, wallAlt);
      addBox(g, 4.6, 2.8, 4.4, -0.2, 0.08 + 5.2 + 1.4, 0.1, wall);
      addBox(g, 4.85, 0.26, 4.65, -0.2, 0.08 + 8.12, 0.1, roof);
      // Green balcony bushes on stepped overhangs
      addBush(g, -2.0, 0.08 + 5.2, 1.8, 0.45);
      addBush(g, 2.1, 0.08 + 2.6, 1.8, 0.45);
      for (const [fx, fy, fz] of [
        [-0.15, 1.4, 2.32],
        [0.25, 4.0, 2.22],
        [-0.2, 6.6, 2.32],
      ] as const) {
        addBox(g, 3.2, 0.95, 0.15, fx, 0.08 + fy, fz, PALETTE.windowGlass, 0.3);
      }
      return g;
    }

    if (style === 4) {
      // 4: 新古典星級豪宅 (Beaux-Arts luxury high-rise with gilded mansard dome)
      addBox(g, 5.3, 2.0, 5.1, 0, 0.08 + 1.0, 0, 0xd8cfc2);
      addBox(g, 4.6, 7.2, 4.4, 0, 0.08 + 2.0 + 3.6, 0, wall);
      addPyramidRoof(g, 3.5, 1.9, 0, 0.08 + 9.2 + 0.95, 0, 0x3b6e6c);
      addBox(g, 1.8, 1.4, 0.18, 0, 0.08 + 0.85, 2.57, PALETTE.shopGlass, 0.26);
      for (let floor = 1; floor <= 3; floor++) {
        const fy = 0.08 + 2.0 + floor * 1.9;
        addBox(g, 4.8, 0.16, 4.6, 0, fy - 0.55, 0, 0xe7dfd3);
        addBox(g, 2.8, 0.95, 0.16, 0, fy, 2.22, PALETTE.windowGlass, 0.3);
      }
      return g;
    }

    // 5: 未來膠囊生態大廈 (Stacked radial eco-capsule apartment tower)
    addCylinder(g, 1.25, 1.55, 10.6, 0, 0.08 + 5.3, 0, 0xd4dde6, 10);
    for (const [py, r, colHex] of [
      [2.4, 2.6, wall],
      [5.1, 2.4, wallAlt],
      [7.8, 2.2, wall],
      [10.2, 1.8, 0x3b9694],
    ] as const) {
      addCylinder(g, r, r, 1.55, 0, 0.08 + py, 0, colHex, 10);
      addCylinder(g, r + 0.12, r + 0.12, 0.55, 0, 0.08 + py, 0, PALETTE.shopGlass, 10, 0.25);
    }
    addBush(g, 1.5, 0.08 + 3.2, 1.3, 0.42);
    addBush(g, -1.4, 0.08 + 5.9, 1.2, 0.4);
    return g;
  }

  if (level === 5) {
    // Level 5 Supertall Residential Skyscrapers (28–40m tall)
    if (style === 0) {
      // 0: 星際雲霄超級住宅塔
      addBox(g, 5.4, 8.0, 5.2, 0, 0.08 + 4.0, 0, wall);
      addBox(g, 4.6, 10.5, 4.4, 0, 0.08 + 8.0 + 5.25, 0, PALETTE.shopGlass, 0.2);
      addBox(g, 3.6, 10.0, 3.5, 0, 0.08 + 18.5 + 5.0, 0, wallAlt);
      addBox(g, 2.5, 6.2, 2.5, 0, 0.08 + 28.5 + 3.1, 0, PALETTE.shopGlass, 0.2);
      addCylinder(g, 0.08, 0.26, 5.5, 0, 0.08 + 37.2, 0, 0xe2e8f0, 8);
      addBox(g, 0.35, 0.35, 0.35, 0, 0.08 + 40.1, 0, 0xf43f5e, 0.3);
      return g;
    }
    if (style === 1) {
      // 1: 雙峰天際空中官邸
      addBox(g, 5.5, 3.2, 5.2, 0, 0.08 + 1.6, 0, 0x334155);
      for (const tx of [-1.55, 1.55]) {
        addBox(g, 2.1, 25.5, 4.2, tx, 0.08 + 3.2 + 12.75, 0, PALETTE.shopGlass, 0.2);
        addBox(g, 1.6, 4.5, 3.2, tx, 0.08 + 28.7 + 2.25, 0, wall);
        addCylinder(g, 0.06, 0.18, 3.6, tx, 0.08 + 34.8, 0, 0xf8fafc, 8);
      }
      addBox(g, 1.4, 2.0, 2.6, 0, 0.08 + 15.0, 0, 0x38bdf8, 0.25);
      addBox(g, 1.4, 2.0, 2.6, 0, 0.08 + 24.5, 0, 0xfbbf24, 0.25);
      return g;
    }
    if (style === 2) {
      // 2: 翡翠天空生態巨塔
      addBox(g, 5.4, 9.0, 5.0, 0, 0.08 + 4.5, 0, wall);
      addBox(g, 4.7, 9.5, 4.3, -0.2, 0.08 + 9.0 + 4.75, 0, PALETTE.shopGlass, 0.22);
      addBox(g, 3.9, 9.0, 3.6, 0.2, 0.08 + 18.5 + 4.5, 0, wallAlt);
      addBox(g, 3.0, 6.0, 2.8, 0, 0.08 + 27.5 + 3.0, 0, PALETTE.shopGlass, 0.2);
      addBush(g, 1.7, 0.08 + 9.0, 1.7, 0.55);
      addBush(g, -1.5, 0.08 + 18.5, 1.5, 0.55);
      addBush(g, 0, 0.08 + 33.5, 0.5, 0.65);
      return g;
    }
    if (style === 3) {
      // 3: 黃金皇冠百層地標宅
      addBox(g, 5.4, 11.0, 5.2, 0, 0.08 + 5.5, 0, wall);
      addBox(g, 4.4, 11.0, 4.2, 0, 0.08 + 11.0 + 5.5, 0, PALETTE.shopGlass, 0.2);
      addBox(g, 3.3, 8.5, 3.2, 0, 0.08 + 22.0 + 4.25, 0, wallAlt);
      addPyramidRoof(g, 2.4, 4.8, 0, 0.08 + 30.5 + 2.4, 0, 0xe9bf5a);
      addCylinder(g, 0.06, 0.16, 4.0, 0, 0.08 + 37.0, 0, 0xfef08a, 8);
      return g;
    }
    if (style === 4) {
      // 4: 鑽石螺旋全景超高塔
      addCylinder(g, 2.6, 2.9, 10.0, 0, 0.08 + 5.0, 0, wall, 8);
      addCylinder(g, 2.25, 2.6, 11.0, 0, 0.08 + 15.5, 0, PALETTE.shopGlass, 8, 0.18);
      addCylinder(g, 1.75, 2.2, 10.0, 0, 0.08 + 26.0, 0, PALETTE.shopGlass, 8, 0.18);
      addPyramidRoof(g, 1.75, 4.2, 0, 0.08 + 33.1, 0, 0x38bdf8, 8);
      return g;
    }
    // 5: 極光玻璃巨型雲端城
    addBox(g, 5.4, 3.0, 5.2, 0, 0.08 + 1.5, 0, 0x334155);
    addBox(g, 4.6, 28.0, 4.4, 0, 0.08 + 3.0 + 14.0, 0, PALETTE.shopGlass, 0.18);
    for (const fy of [9.0, 16.0, 23.0, 30.0]) {
      addBox(g, 4.85, 0.34, 4.65, 0, fy, 0, 0x38bdf8);
    }
    addBox(g, 3.2, 3.8, 3.0, 0, 0.08 + 32.9, 0, 0xe2e8f0);
    return g;
  }

  // Level 4 Residential Skyscrapers (16–20m luxury vertical living towers)
  if (style === 0) {
    // 0: 雲端天際住宅塔
    addBox(g, 5.2, 2.2, 5.0, 0, 0.08 + 1.1, 0, 0xd8cfc2);
    addBox(g, 4.3, 12.8, 4.1, 0, 0.08 + 2.2 + 6.4, 0, wall);
    addBox(g, 3.1, 2.6, 3.1, 0, 0.08 + 15.0 + 1.3, 0, wallAlt);
    addCylinder(g, 0.06, 0.14, 2.4, 0, 0.08 + 18.8, 0, 0xf8fafc, 6);
    for (let floor = 1; floor <= 5; floor++) {
      const fy = 0.08 + 2.2 + floor * 2.15;
      addBox(g, 4.5, 0.16, 4.3, 0, fy - 0.6, 0, 0xe7dfd3);
      addBox(g, 3.2, 0.95, 0.16, 0, fy, 2.08, PALETTE.windowGlass, 0.28);
      addBox(g, 3.2, 0.95, 0.16, 0, fy, -2.08, PALETTE.windowGlass, 0.28);
    }
    return g;
  }
  if (style === 1) {
    // 1: 百層玻璃全景宅邸
    addBox(g, 5.4, 1.8, 5.2, 0, 0.08 + 0.9, 0, 0x525861);
    addBox(g, 4.4, 15.4, 4.2, 0, 0.08 + 1.8 + 7.7, 0, PALETTE.shopGlass, 0.22);
    for (const fy of [6.0, 10.2, 14.4]) {
      addBox(g, 4.65, 0.28, 4.45, 0, fy, 0, 0xe7dfd3);
    }
    addBox(g, 3.0, 1.4, 2.8, 0, 0.08 + 17.9, 0, wall);
    return g;
  }
  if (style === 2) {
    // 2: 垂直森林摩天公寓
    addBox(g, 5.2, 4.2, 4.8, 0, 0.08 + 2.1, 0, wall);
    addBox(g, 4.6, 5.4, 4.2, -0.15, 0.08 + 4.2 + 2.7, 0, wallAlt);
    addBox(g, 3.9, 5.8, 3.6, 0.15, 0.08 + 9.6 + 2.9, 0, wall);
    addBush(g, -1.7, 0.08 + 9.6, 1.6, 0.45);
    addBush(g, 1.8, 0.08 + 4.2, 1.7, 0.45);
    addBush(g, 0, 0.08 + 15.4, 0.8, 0.5);
    for (const fy of [2.5, 6.8, 12.2]) {
      addBox(g, 3.2, 1.15, 0.16, 0, 0.08 + fy, 2.12, PALETTE.windowGlass, 0.28);
    }
    return g;
  }
  if (style === 3) {
    // 3: 雙子天橋雲邸
    addBox(g, 5.3, 2.0, 5.0, 0, 0.08 + 1.0, 0, 0xd8cfc2);
    for (const tx of [-1.5, 1.5]) {
      addBox(g, 1.95, 14.2, 4.0, tx, 0.08 + 2.0 + 7.1, 0, wall);
      addBox(g, 1.4, 1.1, 0.16, tx, 0.08 + 13.8, 2.02, PALETTE.windowGlass, 0.28);
      addBox(g, 1.4, 1.1, 0.16, tx, 0.08 + 8.6, 2.02, PALETTE.windowGlass, 0.28);
    }
    addBox(g, 1.3, 1.6, 2.4, 0, 0.08 + 11.4, 0, PALETTE.shopGlass, 0.24);
    return g;
  }
  if (style === 4) {
    // 4: 新裝飾皇冠摩天樓
    addBox(g, 5.2, 6.2, 5.0, 0, 0.08 + 3.1, 0, wall);
    addBox(g, 4.1, 6.2, 3.9, 0, 0.08 + 6.2 + 3.1, 0, wallAlt);
    addBox(g, 2.8, 3.6, 2.8, 0, 0.08 + 12.4 + 1.8, 0, wall);
    addPyramidRoof(g, 1.95, 2.4, 0, 0.08 + 16.0 + 1.2, 0, 0xe9bf5a);
    addBox(g, 2.8, 2.6, 0.16, 0, 0.08 + 9.2, 1.97, PALETTE.windowGlass, 0.28);
    return g;
  }

  // 5: 未來螺旋生態高塔
  addCylinder(g, 1.15, 1.55, 17.0, 0, 0.08 + 8.5, 0, 0xd4dde6, 10);
  for (let t = 0; t < 5; t++) {
    const py = 2.8 + t * 3.0;
    const rad = 2.65 - t * 0.22;
    addCylinder(g, rad, rad, 1.65, 0, 0.08 + py, 0, t % 2 === 0 ? wall : PALETTE.shopGlass, 10);
  }
  addCylinder(g, 0.06, 0.15, 2.5, 0, 0.08 + 18.2, 0, 0x38bdf8, 6);
  return g;
}

// ---------------------------------------------------------------------------
// COMMERCIAL (3 levels x 4 unique silhouettes = 12 designs)
// ---------------------------------------------------------------------------

function buildCommercial(level: BuildingLevel, variant: number): THREE.Group {
  const g = new THREE.Group();
  const style =
    ((variant % BUILDING_VARIANTS_PER_LEVEL) + BUILDING_VARIANTS_PER_LEVEL) %
    BUILDING_VARIANTS_PER_LEVEL;
  const wall = PALETTE.comWalls[variant % PALETTE.comWalls.length];
  const wallAlt = PALETTE.comWalls[(variant + 3) % PALETTE.comWalls.length];
  const awning = PALETTE.comAwnings[(variant + 2) % PALETTE.comAwnings.length];
  const awningAlt = PALETTE.comAwnings[(variant + 4) % PALETTE.comAwnings.length];
  addPlinth(g, 6.4, 6.4);

  if (level === 1) {
    if (style === 0) {
      // 0: 轉角精品店 (Boutique corner shop)
      const h = 3.0;
      addBox(g, 4.8, h, 4.6, 0, 0.08 + h * 0.5, -0.1, wall);
      addBox(g, 5.1, 0.34, 4.9, 0, 0.08 + h + 0.15, -0.1, 0x706962);
      addBox(g, 3.5, 1.65, 0.16, 0, 0.08 + 0.95, 2.22, PALETTE.shopGlass, 0.28);
      for (const [idx, ax] of [-1.2, 0, 1.2].entries()) {
        const awMesh = addBox(
          g,
          1.22,
          0.18,
          1.05,
          ax,
          0.08 + 2.05,
          2.55,
          idx % 2 === 0 ? awning : 0xfaf4e8,
        );
        awMesh.rotation.x = 0.26;
      }
      addBox(g, 2.2, 0.75, 0.22, 0, 0.08 + h + 0.65, 1.6, 0xfb923c, 0.3, 'lamp');
      return g;
    }

    if (style === 1) {
      // 1: 露天咖啡館 (Sidewalk café with timber deck & parasols)
      addBox(g, 4.8, 2.7, 3.2, 0, 0.08 + 1.35, -1.1, wall);
      addBox(g, 5.1, 0.28, 3.5, 0, 0.08 + 2.8, -1.1, 0x5c646d);
      addBox(g, 3.4, 1.7, 0.16, 0, 0.08 + 1.0, 0.52, PALETTE.shopGlass, 0.26);
      // Timber outdoor patio deck & two café umbrellas
      addBox(g, 5.2, 0.16, 2.3, 0, 0.16, 1.75, 0xb88b62);
      for (const px of [-1.4, 1.4]) {
        addCylinder(g, 0.06, 0.06, 1.7, px, 1.05, 1.85, 0x6b5645, 6);
        addPyramidRoof(g, 0.95, 0.45, px, 2.0, 1.85, px < 0 ? awning : awningAlt, 6);
      }
      return g;
    }

    if (style === 2) {
      // 2: 歐風烘焙坊 (Arched bakery & bistro)
      addBox(g, 4.6, 3.0, 4.2, 0, 0.08 + 1.5, -0.2, wall);
      addGableRoof(g, 4.9, 1.55, 4.4, 0, 0.08 + 3.0, -0.2, 0xc76444);
      addBox(g, 1.5, 1.6, 0.16, -1.0, 0.08 + 0.9, 1.92, PALETTE.shopGlass, 0.28);
      addBox(g, 1.5, 1.6, 0.16, 1.0, 0.08 + 0.9, 1.92, PALETTE.shopGlass, 0.28);
      const aw1 = addBox(g, 1.8, 0.16, 0.85, -1.0, 0.08 + 1.95, 2.25, awning);
      const aw2 = addBox(g, 1.8, 0.16, 0.85, 1.0, 0.08 + 1.95, 2.25, awningAlt);
      aw1.rotation.x = 0.26;
      aw2.rotation.x = 0.26;
      addBox(g, 0.5, 1.1, 0.5, 1.4, 0.08 + 3.8, -0.8, 0x8b6254);
      return g;
    }

    if (style === 3) {
      // 3: 街角便利商店 (Modern convenience mart with vibrant tri-color fascia band)
      addBox(g, 5.2, 2.8, 4.4, 0, 0.08 + 1.4, -0.1, 0xf4f0e8);
      addBox(g, 5.4, 0.28, 4.6, 0, 0.08 + 2.65, -0.1, 0xf97316);
      addBox(g, 5.4, 0.28, 4.6, 0, 0.08 + 2.93, -0.1, 0x10b981);
      addBox(g, 5.4, 0.22, 4.6, 0, 0.08 + 3.18, -0.1, 0xef4444);
      addBox(g, 4.2, 1.85, 0.16, 0, 0.08 + 1.0, 2.12, PALETTE.shopGlass, 0.24);
      addBox(g, 0.16, 1.85, 2.4, 2.62, 0.08 + 1.0, 0.5, PALETTE.shopGlass, 0.24);
      addBox(g, 2.2, 0.65, 0.24, 0.3, 0.08 + 3.62, 1.65, 0xfef08a, 0.25, 'lamp');
      addBox(g, 1.4, 0.55, 0.75, -1.2, 0.08 + 3.55, -0.8, 0x9aa0a6, 0.6, 'metal');
      addBox(g, 0.72, 1.35, 0.5, 2.1, 0.08 + 0.68, 2.35, 0x0ea5e9, 0.45, 'metal');
      addBox(g, 0.52, 0.7, 0.08, 2.1, 0.08 + 0.86, 2.61, 0xe0f2fe, 0.25, 'lamp');
      return g;
    }

    if (style === 4) {
      // 4: 復古霓虹小戲院 (Retro neighborhood cinema with marquee canopy)
      addBox(g, 4.6, 3.6, 4.8, 0, 0.08 + 1.8, -0.2, 0xa85848);
      addBox(g, 4.8, 0.3, 5.0, 0, 0.08 + 3.72, -0.2, 0x475569);
      addBox(g, 2.4, 0.75, 1.3, 0, 0.08 + 2.15, 2.55, 0xe0a43b);
      addBox(g, 2.2, 0.22, 1.2, 0, 0.08 + 2.62, 2.55, 0xfef08a, 0.25);
      addBox(g, 1.8, 1.45, 0.16, 0, 0.08 + 0.78, 2.22, PALETTE.shopGlass, 0.26);
      addBox(g, 0.9, 2.4, 0.24, 0, 0.08 + 3.9, 2.22, awning);
      return g;
    }

    // 5: 街區加油補給站 (Fuel & EV service station with wide canopy)
    addBox(g, 4.8, 2.2, 2.2, 0, 0.08 + 1.1, -1.55, 0xf4f0e8);
    addBox(g, 3.2, 1.3, 0.16, 0, 0.08 + 0.9, -0.42, PALETTE.shopGlass, 0.24);
    addBox(g, 5.0, 0.34, 2.7, 0, 0.08 + 2.55, 1.15, awning);
    for (const px of [-1.8, 1.8]) {
      addBox(g, 0.24, 2.45, 0.24, px, 0.08 + 1.22, 1.15, 0x94a3b8);
      addBox(g, 0.45, 1.05, 0.45, px, 0.08 + 0.55, 1.85, awningAlt);
    }
    return g;
  }

  if (level === 2) {
    if (style === 0) {
      // 0: 復古騎樓商辦 (Mixed-use shophouse)
      const h = 5.4;
      addBox(g, 5.2, h, 5.0, 0, 0.08 + h * 0.5, 0, wall);
      addBox(g, 5.45, 0.3, 5.25, 0, 0.08 + h + 0.12, 0, 0x67635e);
      addBox(g, 4.0, 1.8, 0.16, 0, 0.08 + 1.0, 2.52, PALETTE.shopGlass, 0.28);
      const awMesh = addBox(g, 4.4, 0.2, 1.1, 0, 0.08 + 2.1, 2.85, awning);
      awMesh.rotation.x = 0.24;
      for (const wx of [-1.45, 0, 1.45]) {
        addBox(g, 0.9, 1.15, 0.14, wx, 0.08 + 3.65, 2.52, PALETTE.windowGlass, 0.3);
      }
      addBox(g, 1.2, 0.7, 1.1, -1.2, 0.08 + h + 0.5, -0.8, 0x9aa0a6);
      return g;
    }

    if (style === 1) {
      // 1: 玻璃中庭藝廊 (Glass atrium gallery)
      addBox(g, 5.4, 2.4, 5.0, 0, 0.08 + 1.2, 0, wall);
      addBox(g, 4.2, 3.0, 3.8, 0, 0.08 + 2.4 + 1.5, -0.1, PALETTE.shopGlass, 0.22);
      addBox(g, 4.5, 0.26, 4.1, 0, 0.08 + 5.5, -0.1, 0x4c5863);
      addSlantedPrism(g, 3.6, 3.0, 0.3, 1.2, 0, 0.08 + 5.62, -0.1, PALETTE.shopGlass, 0.25);
      addBox(g, 3.8, 1.8, 0.18, 0, 0.08 + 0.95, 2.52, PALETTE.shopGlass, 0.25);
      addBox(g, 3.4, 0.22, 0.9, 0, 0.08 + 2.15, 2.8, awning);
      return g;
    }

    if (style === 2) {
      // 2: 裝飾藝術百貨 (Art Deco boutique mall with stepped golden crown)
      addBox(g, 5.0, 5.2, 4.8, 0, 0.08 + 2.6, 0, wallAlt);
      addBox(g, 3.6, 1.1, 3.6, 0, 0.08 + 5.2 + 0.55, 0, wall);
      addBox(g, 2.2, 0.85, 2.2, 0, 0.08 + 6.3 + 0.42, 0, 0xe0a43b);
      for (const px of [-2.0, -0.75, 0.75, 2.0]) {
        addBox(g, 0.35, 5.1, 0.24, px, 0.08 + 2.55, 2.42, 0xe7dfd3);
      }
      addBox(g, 2.6, 1.75, 0.16, 0, 0.08 + 0.9, 2.42, PALETTE.shopGlass, 0.28);
      addBox(g, 2.6, 1.25, 0.16, 0, 0.08 + 3.5, 2.42, PALETTE.windowGlass, 0.28);
      return g;
    }

    if (style === 3) {
      // 3: 街角餐酒館大樓 (Corner pub & upper timber studio)
      addBox(g, 5.2, 2.5, 4.8, 0, 0.08 + 1.25, 0, 0xa85848);
      addBox(g, 4.4, 2.7, 4.0, -0.2, 0.08 + 2.5 + 1.35, -0.3, wall);
      addBox(g, 4.7, 0.26, 4.3, -0.2, 0.08 + 5.32, -0.3, 0x4d555e);
      addBox(g, 3.6, 1.6, 0.16, 0, 0.08 + 0.9, 2.42, PALETTE.shopGlass, 0.28);
      const aw = addBox(g, 4.0, 0.2, 0.9, 0, 0.08 + 2.0, 2.75, awningAlt);
      aw.rotation.x = 0.22;
      addBox(g, 2.8, 1.15, 0.16, -0.2, 0.08 + 3.85, 1.72, PALETTE.windowGlass, 0.3);
      addBush(g, 1.8, 0.08 + 2.5, 1.75, 0.42);
      return g;
    }

    if (style === 4) {
      // 4: 星級商務旅店 (Boutique business hotel with porte-cochere & rooftop sign)
      addBox(g, 5.0, 5.9, 4.5, 0, 0.08 + 2.95, -0.15, wall);
      addBox(g, 5.25, 0.28, 4.75, 0, 0.08 + 6.02, -0.15, 0x3b6e6c);
      addBox(g, 2.8, 0.24, 1.5, 0, 0.08 + 1.85, 2.55, awning);
      addBox(g, 2.2, 1.5, 0.16, 0, 0.08 + 0.85, 2.12, PALETTE.shopGlass, 0.25);
      for (const fy of [2.9, 4.5]) {
        addBox(g, 3.8, 1.0, 0.16, 0, 0.08 + fy, 2.12, PALETTE.shopGlass, 0.26);
      }
      addBox(g, 2.4, 0.65, 0.25, 0, 0.08 + 6.5, 1.6, 0xfbbf24);
      return g;
    }

    // 5: 都會銀行與證券行 (Classical stone-columned city bank)
    addBox(g, 5.2, 4.8, 4.8, 0, 0.08 + 2.4, 0, 0xe7dfd3);
    addBox(g, 5.4, 0.45, 5.0, 0, 0.08 + 5.0, 0, 0x5c646d);
    addGableRoof(g, 5.1, 1.25, 4.7, 0, 0.08 + 5.2, 0, 0x5c646d);
    for (const cx of [-1.75, -0.6, 0.6, 1.75]) {
      addCylinder(g, 0.2, 0.24, 3.8, cx, 0.08 + 1.9, 2.42, 0xf8fafc, 8);
    }
    addBox(g, 2.4, 1.8, 0.18, 0, 0.08 + 1.0, 2.42, PALETTE.shopGlass, 0.25);
    return g;
  }

  if (level === 3) {
    if (style === 0) {
      // 0: 階梯玻璃百貨 (Mid-rise department store)
      const h = 9.2;
      addBox(g, 5.4, h, 5.2, 0, 0.08 + h * 0.5, 0, wall);
      addBox(g, 3.8, 1.8, 3.6, 0, 0.08 + h + 0.9, 0, wall);
      addBox(g, 5.65, 0.28, 5.45, 0, 0.08 + h + 0.12, 0, 0x5c646d);
      for (let floor = 1; floor <= 3; floor++) {
        addBox(g, 4.3, 1.35, 0.16, 0, 0.08 + floor * 2.15 + 0.5, 2.62, PALETTE.shopGlass, 0.26);
        addBox(g, 0.16, 1.35, 3.8, -2.72, 0.08 + floor * 2.15 + 0.5, 0, PALETTE.shopGlass, 0.26);
        addBox(g, 0.16, 1.35, 3.8, 2.72, 0.08 + floor * 2.15 + 0.5, 0, PALETTE.shopGlass, 0.26);
      }
      addBox(g, 2.6, 0.24, 1.2, 0, 0.08 + 1.9, 3.1, awning);
      addBox(g, 2.2, 1.7, 0.18, 0, 0.08 + 0.9, 2.62, PALETTE.shopGlass, 0.24);
      return g;
    }

    if (style === 1) {
      // 1: 斜頂現代摩天樓 (Slanted-crown glass skyscraper)
      addBox(g, 5.4, 2.0, 5.2, 0, 0.08 + 1.0, 0, 0x626b75);
      addBox(g, 4.4, 8.6, 4.2, 0, 0.08 + 2.0 + 4.3, 0, PALETTE.shopGlass, 0.22);
      addSlantedPrism(g, 4.4, 4.2, 0.3, 2.4, 0, 0.08 + 10.6, 0, PALETTE.shopGlass, 0.22);
      // Exterior structural mullions
      for (const mx of [-2.22, 0, 2.22]) {
        addBox(g, 0.22, 8.7, 4.36, mx, 0.08 + 6.35, 0, wallAlt);
      }
      addBox(g, 2.4, 1.6, 0.2, 0, 0.08 + 0.85, 2.62, PALETTE.shopGlass, 0.24);
      addBox(g, 2.8, 0.22, 1.0, 0, 0.08 + 1.85, 2.95, awning);
      return g;
    }

    if (style === 2) {
      // 2: 尖頂金融大廈 (Stepped financial spire tower)
      addBox(g, 5.4, 4.4, 5.2, 0, 0.08 + 2.2, 0, wall);
      addBox(g, 4.2, 4.2, 4.0, 0, 0.08 + 4.4 + 2.1, 0, wallAlt);
      addBox(g, 2.8, 2.6, 2.8, 0, 0.08 + 8.6 + 1.3, 0, wall);
      addPyramidRoof(g, 1.85, 2.6, 0, 0.08 + 11.2 + 1.3, 0, 0x5c738a);
      addCylinder(g, 0.06, 0.12, 1.8, 0, 0.08 + 14.3, 0, 0xe7dfd3, 6);
      addBox(g, 3.6, 2.8, 0.16, 0, 0.08 + 2.3, 2.62, PALETTE.windowGlass, 0.28);
      addBox(g, 2.8, 2.8, 0.16, 0, 0.08 + 6.4, 2.02, PALETTE.shopGlass, 0.26);
      addBox(g, 1.8, 1.8, 0.16, 0, 0.08 + 9.8, 1.42, PALETTE.shopGlass, 0.26);
      return g;
    }

    if (style === 3) {
      // 3: 露台科技總部 (Interlocking cantilever tech HQ with sky garden)
      addBox(g, 5.2, 3.4, 4.8, 0, 0.08 + 1.7, 0, wall);
      addBox(g, 4.6, 3.4, 4.0, -0.3, 0.08 + 3.4 + 1.7, -0.35, PALETTE.shopGlass, 0.24);
      addBox(g, 4.6, 3.6, 4.2, 0.3, 0.08 + 6.8 + 1.8, 0.2, wallAlt);
      addBox(g, 4.8, 0.28, 4.4, 0.3, 0.08 + 10.52, 0.2, 0x4c5863);
      addBox(g, 3.2, 1.6, 0.16, 0.3, 0.08 + 8.6, 2.32, PALETTE.shopGlass, 0.24);
      addBox(g, 3.4, 1.8, 0.16, 0, 0.08 + 1.1, 2.42, PALETTE.shopGlass, 0.25);
      addBush(g, -1.75, 0.08 + 6.8, 1.6, 0.45);
      addBush(g, 1.85, 0.08 + 3.4, 1.75, 0.45);
      return g;
    }

    if (style === 4) {
      // 4: 帝國雙尖頂摩天塔 (SimCity Empire Art-Deco Twin-Spire Skyscraper)
      addBox(g, 5.4, 5.4, 5.2, 0, 0.08 + 2.7, 0, wall);
      addBox(g, 4.2, 4.8, 4.0, 0, 0.08 + 5.4 + 2.4, 0, wallAlt);
      addBox(g, 2.8, 2.8, 2.6, 0, 0.08 + 10.2 + 1.4, 0, 0xf1ece1);
      for (const sx of [-0.75, 0.75]) {
        addPyramidRoof(g, 0.75, 1.4, sx, 0.08 + 13.7, 0, 0xe9bf5a);
        addCylinder(g, 0.05, 0.09, 2.2, sx, 0.08 + 15.2, 0, 0xf8fafc, 6);
      }
      addBox(g, 3.8, 3.2, 0.16, 0, 0.08 + 2.8, 2.62, PALETTE.shopGlass, 0.26);
      addBox(g, 3.0, 3.2, 0.16, 0, 0.08 + 7.6, 2.02, PALETTE.shopGlass, 0.24);
      return g;
    }

    // 5: 環球媒體中心大廈 (Global Broadcast & Media Glass Tower)
    addCylinder(g, 2.6, 2.6, 10.8, 0, 0.08 + 5.4, 0, PALETTE.shopGlass, 12, 0.22);
    addCylinder(g, 2.72, 2.72, 0.3, 0, 0.08 + 3.4, 0, 0x334155, 12);
    addCylinder(g, 2.72, 2.72, 0.3, 0, 0.08 + 7.2, 0, 0x334155, 12);
    addCylinder(g, 2.72, 2.72, 0.38, 0, 0.08 + 10.9, 0, 0x0ea5e9, 12);
    // Rooftop telecom spire & satellite dish
    addCylinder(g, 0.14, 0.35, 3.6, 0, 0.08 + 12.8, 0, 0xe2e8f0, 8);
    addBox(g, 1.6, 0.45, 0.22, 0, 0.08 + 11.4, 1.9, 0xfbbf24);
    return g;
  }

  if (level === 5) {
    // Level 5 Supertall Commercial Megatowers (32–44m tall)
    if (style === 0) {
      // 0: 雲端哈里發超級摩天塔 (Iconic Burj Khalifa Y-shaped spiral-stepped supertall spire)
      const baseY = 0.08;
      // Stepped podium collar
      addCylinder(g, 2.85, 3.05, 2.0, 0, baseY + 1.0, 0, 0x334155, 6, 0.5);

      // Central slender hexagonal core rising to 36.5m in tapered tiers
      const coreTiers = [
        { r1: 1.32, r2: 1.48, h: 12.0, y: 8.0, col: PALETTE.shopGlass },
        { r1: 1.05, r2: 1.24, h: 11.0, y: 19.5, col: PALETTE.shopGlass },
        { r1: 0.78, r2: 0.96, h: 8.5, y: 29.25, col: 0x38bdf8 },
        { r1: 0.48, r2: 0.68, h: 4.5, y: 35.75, col: 0x7dd3fc },
      ];
      for (const ct of coreTiers) {
        addCylinder(g, ct.r1, ct.r2, ct.h, 0, baseY + ct.y, 0, ct.col, 6, 0.16);
      }

      // 3 radial Y-plan wings at 0°, 120°, 240° with asymmetric Burj-style spiral setbacks
      const wingSetbacks: Array<Array<{ dist: number; r: number; h: number }>> = [
        [
          { dist: 1.85, r: 0.82, h: 10.5 },
          { dist: 1.22, r: 0.76, h: 18.5 },
          { dist: 0.76, r: 0.62, h: 27.0 },
        ],
        [
          { dist: 1.85, r: 0.82, h: 13.0 },
          { dist: 1.22, r: 0.76, h: 21.5 },
          { dist: 0.76, r: 0.62, h: 29.8 },
        ],
        [
          { dist: 1.85, r: 0.82, h: 15.8 },
          { dist: 1.22, r: 0.76, h: 24.2 },
          { dist: 0.76, r: 0.62, h: 32.5 },
        ],
      ];
      for (let w = 0; w < 3; w++) {
        const ang = (w * Math.PI * 2) / 3;
        const cosA = Math.cos(ang);
        const sinA = Math.sin(ang);
        for (const sb of wingSetbacks[w]) {
          const wx = cosA * sb.dist;
          const wz = sinA * sb.dist;
          addCylinder(g, sb.r * 0.88, sb.r, sb.h, wx, baseY + 2.0 + sb.h * 0.5, wz, PALETTE.shopGlass, 8, 0.16);
          // Crisp silver sky-terrace cap at each setback step
          addCylinder(g, sb.r * 0.92, sb.r * 0.94, 0.34, wx, baseY + 2.0 + sb.h + 0.17, wz, 0xe2e8f0, 8, 0.35);
        }
      }

      // Silver-white horizontal mechanical rings around the central core
      for (const ring of [
        { y: 14.0, r: 1.52 },
        { y: 25.0, r: 1.22 },
        { y: 33.5, r: 0.86 },
        { y: 38.0, r: 0.54 },
      ]) {
        addCylinder(g, ring.r, ring.r, 0.32, 0, baseY + ring.y, 0, 0xe2e8f0, 6, 0.35);
      }

      // Iconic needle-thin telescoping metallic spire + red aviation warning beacon
      addCylinder(g, 0.16, 0.34, 4.2, 0, baseY + 40.1, 0, 0xe2e8f0, 8, 0.25);
      addCylinder(g, 0.04, 0.15, 5.5, 0, baseY + 44.95, 0, 0xf8fafc, 8, 0.2);
      addBox(g, 0.28, 0.28, 0.28, 0, baseY + 47.85, 0, 0xf43f5e, 0.3);
      return g;
    }
    if (style === 1) {
      // 1: 雙子星天橋金融巨塔
      addBox(g, 5.5, 3.4, 5.2, 0, 0.08 + 1.7, 0, 0x1e293b);
      for (const tx of [-1.55, 1.55]) {
        addBox(g, 2.1, 29.0, 4.2, tx, 0.08 + 3.4 + 14.5, 0, PALETTE.shopGlass, 0.18);
        addPyramidRoof(g, 1.5, 3.8, tx, 0.08 + 34.3, 0, 0x38bdf8, 4);
        addCylinder(g, 0.06, 0.18, 5.0, tx, 0.08 + 38.5, 0, 0xf8fafc, 8);
      }
      addBox(g, 1.4, 2.2, 2.4, 0, 0.08 + 18.5, 0, 0xe9bf5a, 0.25);
      addBox(g, 1.4, 1.8, 2.2, 0, 0.08 + 27.0, 0, PALETTE.shopGlass, 0.2);
      return g;
    }
    if (style === 2) {
      // 2: 千禧鑽石尖頂世貿中心
      addBox(g, 5.4, 4.2, 5.2, 0, 0.08 + 2.1, 0, 0x334155);
      addCylinder(g, 2.15, 2.85, 27.5, 0, 0.08 + 4.2 + 13.75, 0, PALETTE.shopGlass, 6, 0.16);
      addPyramidRoof(g, 2.15, 5.8, 0, 0.08 + 34.6, 0, 0x0ea5e9, 6);
      addCylinder(g, 0.06, 0.22, 6.2, 0, 0.08 + 40.5, 0, 0xf8fafc, 8);
      return g;
    }
    if (style === 3) {
      // 3: 環球天際觀景總部大廈
      addBox(g, 5.4, 12.0, 5.0, 0, 0.08 + 6.0, 0, wall);
      addBox(g, 4.5, 16.0, 4.3, 0, 0.08 + 12.0 + 8.0, 0, PALETTE.shopGlass, 0.18);
      addCylinder(g, 3.3, 2.8, 2.6, 0, 0.08 + 29.3, 0, 0x0284c7, 12);
      addBox(g, 3.4, 5.0, 3.2, 0, 0.08 + 33.1, 0, PALETTE.shopGlass, 0.18);
      addCylinder(g, 0.08, 0.25, 5.5, 0, 0.08 + 38.3, 0, 0xe9bf5a, 8);
      return g;
    }
    if (style === 4) {
      // 4: 黃金帝國超高層總部
      addBox(g, 5.4, 12.5, 5.2, 0, 0.08 + 6.25, 0, wall);
      addBox(g, 4.3, 12.0, 4.1, 0, 0.08 + 12.5 + 6.0, 0, wallAlt);
      addBox(g, 3.2, 9.0, 3.0, 0, 0.08 + 24.5 + 4.5, 0, PALETTE.shopGlass, 0.2);
      addBox(g, 2.2, 4.5, 2.1, 0, 0.08 + 33.5 + 2.25, 0, 0xe9bf5a);
      addCylinder(g, 0.07, 0.24, 5.8, 0, 0.08 + 40.8, 0, 0xfef08a, 8);
      return g;
    }
    // 5: 天穹極光國際地標巨塔
    const stages = [
      { w: 5.2, h: 6.5, y: 3.25 },
      { w: 4.5, h: 6.5, y: 9.75 },
      { w: 3.9, h: 6.5, y: 16.25 },
      { w: 3.3, h: 6.5, y: 22.75 },
      { w: 2.7, h: 6.5, y: 29.25 },
    ];
    for (const st of stages) {
      addBox(g, st.w, st.h, st.w, 0, 0.08 + st.y, 0, PALETTE.shopGlass, 0.18);
      addBox(g, st.w + 0.42, 0.36, st.w + 0.42, 0, 0.08 + st.y + st.h * 0.5, 0, 0x38bdf8);
    }
    addCylinder(g, 0.07, 0.28, 7.2, 0, 0.08 + 36.1, 0, 0xf8fafc, 8);
    return g;
  }

  // Level 4 Commercial Skyscrapers (18–24m iconic financial & tech skyscrapers)
  if (style === 0) {
    // 0: 國際金融雲頂中心
    addBox(g, 5.4, 2.4, 5.2, 0, 0.08 + 1.2, 0, 0x475569);
    addBox(g, 4.4, 16.5, 4.2, 0, 0.08 + 2.4 + 8.25, 0, PALETTE.shopGlass, 0.2);
    for (const sx of [-2.22, 2.22]) {
      addBox(g, 0.28, 16.6, 4.35, sx, 0.08 + 10.65, 0, wallAlt);
    }
    addSlantedPrism(g, 4.4, 4.2, 0.25, 3.2, 0, 0.08 + 18.9, 0, PALETTE.shopGlass, 0.2);
    addCylinder(g, 0.06, 0.14, 3.0, -1.2, 0.08 + 22.8, 0, 0xe2e8f0, 6);
    return g;
  }
  if (style === 1) {
    // 1: 101 節節高升摩天塔
    addBox(g, 5.2, 2.4, 5.0, 0, 0.08 + 1.2, 0, 0xd8cfc2);
    const stages = [
      { w: 4.4, h: 4.2, y: 4.5 },
      { w: 3.8, h: 4.2, y: 8.7 },
      { w: 3.2, h: 4.2, y: 12.9 },
      { w: 2.6, h: 3.8, y: 16.9 },
    ];
    for (const st of stages) {
      addBox(g, st.w, st.h, st.w, 0, 0.08 + st.y, 0, PALETTE.shopGlass, 0.22);
      addBox(g, st.w + 0.35, 0.32, st.w + 0.35, 0, 0.08 + st.y + st.h * 0.5, 0, 0x38bdf8);
    }
    addCylinder(g, 0.06, 0.2, 4.2, 0, 0.08 + 21.0, 0, 0xf8fafc, 8);
    return g;
  }
  if (style === 2) {
    // 2: 鑽石切面超高商辦
    addBox(g, 5.2, 3.2, 5.0, 0, 0.08 + 1.6, 0, wall);
    addCylinder(g, 2.1, 2.75, 14.5, 0, 0.08 + 3.2 + 7.25, 0, PALETTE.shopGlass, 6, 0.2);
    addPyramidRoof(g, 1.5, 3.2, 0, 0.08 + 17.7 + 1.6, 0, 0x0ea5e9, 6);
    addCylinder(g, 0.05, 0.12, 2.6, 0, 0.08 + 22.0, 0, 0xf8fafc, 6);
    return g;
  }
  if (style === 3) {
    // 3: 雙翼空中走廊總部
    addBox(g, 5.4, 2.2, 5.0, 0, 0.08 + 1.1, 0, 0x334155);
    for (const tx of [-1.55, 1.55]) {
      addBox(g, 2.0, 16.2, 4.2, tx, 0.08 + 2.2 + 8.1, 0, PALETTE.shopGlass, 0.2);
      addBox(g, 2.15, 0.3, 4.35, tx, 0.08 + 18.5, 0, wallAlt);
    }
    addBox(g, 1.3, 1.8, 2.2, 0, 0.08 + 13.5, 0, 0xfbbf24, 0.3);
    addBox(g, 1.3, 1.4, 2.2, 0, 0.08 + 7.8, 0, PALETTE.shopGlass, 0.22);
    return g;
  }
  if (style === 4) {
    // 4: 環球企業總部巨塔
    addBox(g, 5.4, 7.0, 5.2, 0, 0.08 + 3.5, 0, wall);
    addBox(g, 4.2, 6.8, 4.0, 0, 0.08 + 7.0 + 3.4, 0, wallAlt);
    addBox(g, 2.9, 4.4, 2.8, 0, 0.08 + 13.8 + 2.2, 0, PALETTE.shopGlass, 0.22);
    addCylinder(g, 0.08, 0.22, 4.6, 0, 0.08 + 20.5, 0, 0xe9bf5a, 8);
    addBox(g, 3.8, 4.2, 0.16, 0, 0.08 + 3.8, 2.62, PALETTE.shopGlass, 0.24);
    addBox(g, 3.0, 4.2, 0.16, 0, 0.08 + 10.4, 2.02, PALETTE.shopGlass, 0.24);
    return g;
  }

  // 5: 天穹觀景訊號摩天樓
  addCylinder(g, 2.55, 2.75, 15.8, 0, 0.08 + 7.9, 0, PALETTE.shopGlass, 12, 0.2);
  addCylinder(g, 3.15, 2.6, 1.6, 0, 0.08 + 16.5, 0, 0x0284c7, 12);
  addCylinder(g, 1.5, 2.2, 1.8, 0, 0.08 + 18.2, 0, 0xe2e8f0, 12);
  addCylinder(g, 0.08, 0.28, 4.8, 0, 0.08 + 21.4, 0, 0xf8fafc, 8);
  return g;
}

// ---------------------------------------------------------------------------
// INDUSTRIAL (3 levels x 4 unique silhouettes = 12 designs)
// ---------------------------------------------------------------------------

function buildIndustrial(level: BuildingLevel, variant: number): THREE.Group {
  const g = new THREE.Group();
  const style =
    ((variant % BUILDING_VARIANTS_PER_LEVEL) + BUILDING_VARIANTS_PER_LEVEL) %
    BUILDING_VARIANTS_PER_LEVEL;
  const wall = PALETTE.indWalls[variant % PALETTE.indWalls.length];
  const roof = PALETTE.indRoofs[(variant + 1) % PALETTE.indRoofs.length];
  addPlinth(g, 6.4, 6.4);

  if (level === 1) {
    if (style === 0) {
      // 0: 斜頂倉儲工坊 (Gable workshop)
      const h = 2.8;
      addBox(g, 5.0, h, 4.6, 0, 0.08 + h * 0.5, -0.2, wall);
      addGableRoof(g, 5.3, 1.25, 4.8, 0, 0.08 + h, -0.2, roof);
      addBox(g, 2.2, 1.9, 0.18, -0.6, 0.08 + 0.95, 2.12, 0x6c727a);
      addBox(g, 0.75, 0.75, 0.75, 1.65, 0.08 + 0.38, 2.25, 0xb88655);
      addBox(g, 0.65, 0.65, 0.65, 2.25, 0.08 + 0.32, 1.85, 0x9c6e44);
      addCylinder(g, 0.2, 0.26, 1.8, -1.65, 0.08 + h + 0.9, -1.45, 0x6c727a, 8);
      g.userData.smokeEmitters = [
        { x: -1.65, y: 0.08 + h + 1.85, z: -1.45, scale: 0.65, color: 0xd1d5db, rate: 1.5 },
      ] satisfies SmokeEmitterSpec[];
      return g;
    }

    if (style === 1) {
      // 1: 圓拱機庫倉庫 (Quonset barrel hangar)
      addBox(g, 5.2, 1.1, 4.8, 0, 0.08 + 0.55, -0.1, wall);
      addHalfCylinderRoof(g, 2.6, 4.8, 0, 0.08 + 1.1, -0.1, roof);
      addBox(g, 2.6, 1.9, 0.2, 0, 0.08 + 0.95, 2.34, 0x5c636b);
      addCylinder(g, 0.34, 0.34, 0.95, 2.0, 0.08 + 0.48, 2.2, 0xd95f52, 8);
      addCylinder(g, 0.34, 0.34, 0.95, -2.0, 0.08 + 0.48, 2.2, 0xe0a43b, 8);
      return g;
    }

    if (style === 2) {
      // 2: 貨櫃轉運場 (Shipping container yard)
      // Small office cabin + stacked colorful steel containers
      addBox(g, 2.2, 2.3, 2.4, -1.6, 0.08 + 1.15, 1.2, 0xede7dd);
      addBox(g, 1.4, 0.9, 0.16, -1.6, 0.08 + 1.35, 2.42, PALETTE.windowGlass, 0.3);
      addBox(g, 4.8, 1.45, 2.0, 0.2, 0.08 + 0.72, -1.2, 0xd95f52);
      addBox(g, 2.3, 1.45, 2.0, 1.4, 0.08 + 0.72, 1.15, 0x3b9694);
      addBox(g, 4.6, 1.45, 1.9, 0.2, 0.08 + 2.18, -1.2, 0xe0a43b);
      return g;
    }

    if (style === 3) {
      // 3: 紅磚手工作坊 (Brick craft mill with clerestory roof monitor)
      addBox(g, 5.0, 3.0, 4.6, 0, 0.08 + 1.5, -0.1, 0xa85848);
      addBox(g, 5.2, 0.25, 4.8, 0, 0.08 + 3.12, -0.1, roof);
      addBox(g, 2.4, 0.95, 3.4, 0, 0.08 + 3.65, -0.1, PALETTE.windowGlass, 0.3);
      addBox(g, 2.6, 0.22, 3.6, 0, 0.08 + 4.2, -0.1, roof);
      addCylinder(g, 0.28, 0.36, 2.4, -1.7, 0.08 + 4.0, -1.5, 0x7a594d, 8);
      addBox(g, 1.9, 1.8, 0.18, 0.5, 0.08 + 0.9, 2.22, 0x6f4c39);
      g.userData.smokeEmitters = [
        { x: -1.7, y: 0.08 + 5.25, z: -1.5, scale: 0.78, color: 0xcbd5e1, rate: 1.8 },
      ] satisfies SmokeEmitterSpec[];
      return g;
    }

    if (style === 4) {
      // 4: 精密機械維修廠 (Precision machine shop with crane bay & exhaust vent)
      addBox(g, 5.2, 3.1, 4.4, 0, 0.08 + 1.55, -0.2, wall);
      addBox(g, 5.4, 0.26, 4.6, 0, 0.08 + 3.22, -0.2, 0x3b6e6c);
      addBox(g, 2.2, 2.2, 0.18, -0.8, 0.08 + 1.1, 2.02, 0x5c646d);
      addBox(g, 1.8, 1.2, 0.16, 1.5, 0.08 + 1.6, 2.02, PALETTE.windowGlass, 0.3);
      addCylinder(g, 0.24, 0.3, 1.8, 1.6, 0.08 + 4.1, -1.2, 0x6c727a, 8);
      g.userData.smokeEmitters = [
        { x: 1.6, y: 0.08 + 5.05, z: -1.2, scale: 0.65, color: 0xd1d5db, rate: 1.5 },
      ] satisfies SmokeEmitterSpec[];
      return g;
    }

    // 5: 穀倉與食品加工坊 (Agri grain silos & processing barn)
    addBox(g, 3.4, 2.9, 4.4, 0.9, 0.08 + 1.45, -0.1, 0xb86d57);
    addGableRoof(g, 3.6, 1.3, 4.6, 0.9, 0.08 + 2.9, -0.1, roof);
    for (const sz of [-1.05, 1.05]) {
      addCylinder(g, 0.85, 0.85, 4.2, -1.65, 0.08 + 2.1, sz, 0xd8d2c6, 12);
      addCylinder(g, 0.15, 0.9, 0.75, -1.65, 0.08 + 4.55, sz, 0x94a3b8, 12);
    }
    return g;
  }

  if (level === 2) {
    if (style === 0) {
      // 0: 鋸齒屋頂工廠 (Sawtooth factory hall)
      const h = 3.8;
      addBox(g, 5.4, h, 4.8, 0, 0.08 + h * 0.5, -0.2, wall);
      addGableRoof(g, 2.65, 1.15, 4.9, -1.35, 0.08 + h, -0.2, roof);
      addGableRoof(g, 2.65, 1.15, 4.9, 1.35, 0.08 + h, -0.2, roof);
      addBox(g, 2.4, 2.1, 0.18, 0.5, 0.08 + 1.05, 2.22, 0x5c636b);
      addCylinder(g, 0.36, 0.48, 3.4, -1.9, 0.08 + h + 1.5, -1.6, 0x7c5b4f, 8);
      addCylinder(g, 0.75, 0.75, 3.2, -1.95, 0.08 + 1.6, 1.1, 0xcac4b8, 10, 0.7);
      g.userData.smokeEmitters = [
        { x: -1.9, y: 0.08 + h + 3.25, z: -1.6, scale: 0.92, color: 0x9ca3af, rate: 2.2 },
      ] satisfies SmokeEmitterSpec[];
      return g;
    }

    if (style === 1) {
      // 1: 儲槽能源廠 (Tank farm & refinery)
      addBox(g, 2.6, 3.6, 4.6, 1.4, 0.08 + 1.8, -0.2, wall);
      addBox(g, 2.8, 0.25, 4.8, 1.4, 0.08 + 3.7, -0.2, roof);
      addBox(g, 1.8, 1.1, 0.16, 1.4, 0.08 + 2.3, 2.12, PALETTE.windowGlass, 0.3);
      for (const tz of [-1.45, 0.1, 1.65]) {
        addCylinder(g, 0.85, 0.85, 3.4, -1.45, 0.08 + 1.7, tz, 0xd8d2c6, 10, 0.62);
        addCylinder(g, 0.9, 0.9, 0.24, -1.45, 0.08 + 2.4, tz, 0xd95f52, 10);
      }
      // Overhead pipe bridge & exhaust flare stack
      addBox(g, 2.4, 0.28, 0.32, 0, 0.08 + 2.8, 0.1, 0x7c848d);
      addCylinder(g, 0.24, 0.34, 2.8, 1.7, 0.08 + 5.1, -1.4, 0x6c727a, 8);
      g.userData.smokeEmitters = [
        { x: 1.7, y: 0.08 + 6.55, z: -1.4, scale: 0.82, color: 0xb0b8c1, rate: 2.0 },
      ] satisfies SmokeEmitterSpec[];
      return g;
    }

    if (style === 2) {
      // 2: 冷鏈物流中心 (Logistics distribution hub)
      addBox(g, 5.6, 3.5, 4.6, 0, 0.08 + 1.75, -0.3, 0xd9dfe5);
      addBox(g, 5.8, 0.28, 4.8, 0, 0.08 + 3.6, -0.3, 0x4c6173);
      // Twin recessed loading bays + canopy
      for (const bx of [-1.4, 1.4]) {
        addBox(g, 1.8, 2.0, 0.2, bx, 0.08 + 1.0, 2.02, 0x525a63);
        addBox(g, 2.1, 0.2, 0.95, bx, 0.08 + 2.25, 2.45, 0xe0a43b);
      }
      addBox(g, 1.1, 0.65, 1.1, -1.3, 0.08 + 4.05, -0.6, 0x9aa0a6);
      addBox(g, 1.1, 0.65, 1.1, 1.3, 0.08 + 4.05, -0.6, 0x9aa0a6);
      return g;
    }

    if (style === 3) {
      // 3: 溫室農科園區 (Agri-tech glowing greenhouse bays)
      addBox(g, 5.2, 1.1, 2.2, 0, 0.08 + 0.55, 1.45, 0x9c6b43);
      addBox(g, 5.4, 0.22, 2.4, 0, 0.08 + 1.2, 1.45, roof);
      addBox(g, 1.4, 1.6, 0.16, 0, 0.08 + 0.8, 2.57, PALETTE.doorWood);
      for (const gx of [-1.4, 1.4]) {
        addBox(g, 2.2, 1.7, 3.0, gx, 0.08 + 0.85, -1.1, PALETTE.shopGlass, 0.22);
        addGableRoof(g, 2.35, 0.9, 3.1, gx, 0.08 + 1.7, -1.1, PALETTE.shopGlass);
      }
      return g;
    }

    if (style === 4) {
      // 4: 汽車裝配線廠房 (Automotive assembly plant with triple bays & twin stacks)
      addBox(g, 5.6, 3.6, 5.0, 0, 0.08 + 1.8, 0, 0xd8dfe6);
      addBox(g, 5.8, 0.28, 5.2, 0, 0.08 + 3.72, 0, 0x2563eb);
      for (const bx of [-1.6, 0, 1.6]) {
        addBox(g, 1.1, 1.8, 0.18, bx, 0.08 + 0.9, 2.52, 0x475569);
      }
      addCylinder(g, 0.28, 0.36, 2.8, -1.8, 0.08 + 5.1, -1.5, 0x64748b, 8);
      addCylinder(g, 0.28, 0.36, 2.8, 1.8, 0.08 + 5.1, -1.5, 0x64748b, 8);
      g.userData.smokeEmitters = [
        { x: -1.8, y: 0.08 + 6.55, z: -1.5, scale: 0.8, color: 0x9ca3af, rate: 2.0 },
        { x: 1.8, y: 0.08 + 6.55, z: -1.5, scale: 0.8, color: 0x9ca3af, rate: 2.0 },
      ] satisfies SmokeEmitterSpec[];
      return g;
    }

    // 5: 都市電力印刷廠 (Newspaper printing hall with loading dock)
    addBox(g, 5.2, 4.4, 4.6, 0, 0.08 + 2.2, -0.1, 0xa85848);
    addBox(g, 5.45, 0.28, 4.85, 0, 0.08 + 4.52, -0.1, 0x475569);
    addBox(g, 3.8, 1.25, 0.16, 0, 0.08 + 3.1, 2.22, PALETTE.windowGlass, 0.3);
    addBox(g, 2.2, 1.7, 0.18, 0, 0.08 + 0.85, 2.22, 0x334155);
    addBox(g, 2.6, 0.22, 0.9, 0, 0.08 + 1.9, 2.55, 0xe0a43b);
    return g;
  }

  if (level === 3) {
    if (style === 0) {
      // 0: 雙煙囪重工廠 (Twin-stack heavy manufacturing complex)
      const h = 4.9;
      addBox(g, 5.6, h, 5.2, 0, 0.08 + h * 0.5, 0, wall);
      addBox(g, 5.8, 0.3, 5.4, 0, 0.08 + h + 0.1, 0, roof);
      addBox(g, 2.8, 2.3, 0.2, 0.6, 0.08 + 1.15, 2.62, 0x565d66);
      addBox(g, 3.2, 0.22, 1.05, 0.6, 0.08 + 2.45, 3.05, PALETTE.comAwnings[2]);
      const emitters: SmokeEmitterSpec[] = [];
      for (const sx of [-1.85, -0.65]) {
        addCylinder(g, 0.38, 0.52, 4.6, sx, 0.08 + h + 2.1, -1.65, 0x73554b, 8);
        emitters.push({ x: sx, y: 0.08 + h + 4.45, z: -1.65, scale: 1.05, color: 0x6b7280, rate: 2.5 });
      }
      g.userData.smokeEmitters = emitters;
      for (const sz of [0.85, -0.65]) {
        addCylinder(g, 0.78, 0.78, 4.2, -2.0, 0.08 + 2.1, sz, 0xd4cec2, 10, 0.65);
      }
      return g;
    }

    if (style === 1) {
      // 1: 冷卻塔工業園區 (Cooling tower power/industrial complex)
      addBox(g, 3.2, 4.2, 4.8, 1.1, 0.08 + 2.1, 0, wall);
      addBox(g, 3.4, 0.28, 5.0, 1.1, 0.08 + 4.3, 0, roof);
      // Tapered cooling tower + top rim
      addCylinder(g, 1.25, 1.85, 6.2, -1.35, 0.08 + 3.1, -0.4, 0xd8d2c6, 12);
      addCylinder(g, 1.38, 1.25, 1.1, -1.35, 0.08 + 6.65, -0.4, 0xcac3b6, 12);
      addBox(g, 1.8, 0.45, 0.45, 0, 0.08 + 3.2, -0.4, 0x7c848d);
      addCylinder(g, 0.32, 0.42, 4.2, 1.8, 0.08 + 6.2, -1.4, 0x73554b, 8);
      addBox(g, 1.8, 1.8, 0.18, 1.1, 0.08 + 0.9, 2.42, 0x565d66);
      g.userData.smokeEmitters = [
        { x: -1.35, y: 0.08 + 7.25, z: -0.4, scale: 1.35, color: 0xf1f5f9, rate: 2.8 },
        { x: 1.8, y: 0.08 + 8.35, z: -1.4, scale: 0.9, color: 0x9ca3af, rate: 2.2 },
      ] satisfies SmokeEmitterSpec[];
      return g;
    }

    if (style === 2) {
      // 2: 科技無塵室廠區 (Clean-tech semiconductor fab)
      addBox(g, 5.6, 3.8, 5.0, 0, 0.08 + 1.9, 0, 0xe8edf2);
      addBox(g, 4.0, 2.2, 3.8, -0.3, 0.08 + 3.8 + 1.1, -0.2, 0xd4dde6);
      addBox(g, 5.8, 0.26, 5.2, 0, 0.08 + 3.9, 0, 0x3b9694);
      addBox(g, 3.6, 1.8, 0.18, 0, 0.08 + 1.0, 2.52, PALETTE.shopGlass, 0.22);
      addBox(g, 2.6, 1.2, 0.18, -0.3, 0.08 + 4.9, 1.72, PALETTE.shopGlass, 0.22);
      // Rooftop solar array
      const solar = addBox(g, 2.8, 0.14, 1.8, -0.3, 0.08 + 6.2, -0.2, 0x11223b, 0.22);
      solar.rotation.x = 0.2;
      return g;
    }

    if (style === 3) {
      // 3: 高架自動化倉儲 (Automated high-bay warehouse + yellow gantry frame)
      addBox(g, 5.2, 6.8, 4.2, 0, 0.08 + 3.4, -0.4, 0x9aa3ab);
      addBox(g, 5.4, 0.3, 4.4, 0, 0.08 + 6.9, -0.4, 0x4c5863);
      addBox(g, 4.2, 2.2, 1.6, 0, 0.08 + 1.1, 1.9, 0xd8d2c6);
      addBox(g, 2.8, 1.7, 0.18, 0, 0.08 + 0.85, 2.72, 0x525a63);
      // Yellow gantry frame pillars & crossbeam
      addBox(g, 0.35, 3.4, 0.35, -2.3, 0.08 + 1.7, 2.4, 0xe0a43b);
      addBox(g, 0.35, 3.4, 0.35, 2.3, 0.08 + 1.7, 2.4, 0xe0a43b);
      addBox(g, 5.0, 0.4, 0.45, 0, 0.08 + 3.55, 2.4, 0xe0a43b);
      return g;
    }

    if (style === 4) {
      // 4: 高爐鋼鐵鑄造廠 (SimCity Steel Foundry with twin blast furnaces & heavy stacks)
      addBox(g, 5.4, 4.2, 4.8, 0, 0.08 + 2.1, 0.2, 0x525861);
      addBox(g, 5.6, 0.28, 5.0, 0, 0.08 + 4.3, 0.2, 0xd95f52);
      for (const fx of [-1.45, 1.45]) {
        addCylinder(g, 0.95, 1.15, 6.2, fx, 0.08 + 3.1, -1.35, 0x787166, 10);
        addCylinder(g, 0.35, 0.45, 3.4, fx, 0.08 + 7.7, -1.35, 0x475569, 8);
      }
      g.userData.smokeEmitters = [
        { x: -1.45, y: 0.08 + 9.45, z: -1.35, scale: 1.25, color: 0x6b7280, rate: 2.8 },
        { x: 1.45, y: 0.08 + 9.45, z: -1.35, scale: 1.25, color: 0x6b7280, rate: 2.8 },
      ] satisfies SmokeEmitterSpec[];
      return g;
    }

    // 5: 石化裂解精煉園區 (Petrochemical Cracking Complex with silver distillation towers & flare)
    addBox(g, 2.8, 3.2, 4.6, -1.4, 0.08 + 1.6, 0.2, 0xd8d2c6);
    addCylinder(g, 0.9, 0.9, 3.0, 1.4, 0.08 + 1.5, 1.3, 0xe2e8f0, 12);
    addCylinder(g, 0.55, 0.65, 7.6, 1.5, 0.08 + 3.8, -1.1, 0xcbd5e1, 10);
    addCylinder(g, 0.22, 0.32, 6.4, 0.1, 0.08 + 6.4, -1.5, 0x475569, 8);
    addBox(g, 2.4, 0.26, 0.32, 0, 0.08 + 2.6, -1.1, 0x94a3b8);
    g.userData.smokeEmitters = [
      { x: 0.1, y: 0.08 + 9.65, z: -1.5, scale: 1.15, color: 0x9ca3af, rate: 2.5 },
    ] satisfies SmokeEmitterSpec[];
    return g;
  }

  if (level === 5) {
    // Level 5 Vertical Megafactory / Arcology Towers (24–33m tall)
    addBox(g, 5.4, 9.0, 5.2, 0, 0.08 + 4.5, 0, 0x475569);
    addBox(g, 4.6, 11.0, 4.4, 0, 0.08 + 9.0 + 5.5, 0, style % 2 === 0 ? 0xd4dde6 : PALETTE.shopGlass, 0.22);
    addBox(g, 3.6, 7.5, 3.4, 0, 0.08 + 20.0 + 3.75, 0, style % 2 === 0 ? 0x3b9694 : 0x0ea5e9);
    for (const fy of [9.0, 14.5, 20.0]) {
      addBox(g, 4.9, 0.32, 4.7, 0, fy, 0, 0xe0a43b);
    }
    addCylinder(g, 0.36, 0.5, 5.5, -1.3, 0.08 + 30.2, -1.0, 0x64748b, 8);
    addCylinder(g, 0.36, 0.5, 5.5, 1.3, 0.08 + 30.2, -1.0, 0x64748b, 8);
    g.userData.smokeEmitters = [
      { x: -1.3, y: 0.08 + 33.0, z: -1.0, scale: 1.25, color: 0xe2e8f0, rate: 2.2 },
      { x: 1.3, y: 0.08 + 33.0, z: -1.0, scale: 1.25, color: 0xe2e8f0, rate: 2.2 },
    ] satisfies SmokeEmitterSpec[];
    return g;
  }

  // Level 4 Industrial Arcology / Gigafactory Towers (14–18m tall)
  if (style === 0) {
    // 0: 垂直智慧超級工廠
    addBox(g, 5.4, 6.2, 5.0, 0, 0.08 + 3.1, 0, wall);
    addBox(g, 4.4, 8.2, 4.2, 0, 0.08 + 6.2 + 4.1, 0, 0xd4dde6);
    addCylinder(g, 0.32, 0.42, 3.6, -1.6, 0.08 + 16.0, -1.3, 0x475569, 8);
    addBox(g, 3.6, 2.2, 0.16, 0, 0.08 + 10.6, 2.12, PALETTE.shopGlass, 0.24);
    g.userData.smokeEmitters = [
      { x: -1.6, y: 0.08 + 17.85, z: -1.3, scale: 1.0, color: 0xcbd5e1, rate: 2.2 },
    ] satisfies SmokeEmitterSpec[];
    return g;
  }
  if (style === 1) {
    // 1: 聚變能源研發巨塔
    addBox(g, 5.2, 3.4, 5.0, 0, 0.08 + 1.7, 0, 0x475569);
    addCylinder(g, 1.85, 2.45, 11.4, 0, 0.08 + 3.4 + 5.7, 0, 0xd8d2c6, 12);
    addCylinder(g, 2.15, 1.85, 1.8, 0, 0.08 + 15.7, 0, 0x38bdf8, 12);
    g.userData.smokeEmitters = [
      { x: 0, y: 0.08 + 16.8, z: 0, scale: 1.4, color: 0xf1f5f9, rate: 2.6 },
    ] satisfies SmokeEmitterSpec[];
    return g;
  }
  if (style === 2) {
    // 2: 超高自動化物流塔
    addBox(g, 5.0, 15.2, 4.6, 0, 0.08 + 7.6, 0, 0x9aa3ab);
    addBox(g, 5.2, 0.34, 4.8, 0, 0.08 + 15.35, 0, 0xe0a43b);
    for (const fy of [4.2, 8.4, 12.6]) {
      addBox(g, 5.2, 0.28, 4.8, 0, fy, 0, 0x475569);
    }
    return g;
  }
  if (style === 3) {
    // 3: 跨區能源冶煉複合體
    addBox(g, 5.4, 11.2, 4.8, 0, 0.08 + 5.6, 0, 0x525861);
    for (const fx of [-1.5, 1.5]) {
      addCylinder(g, 0.48, 0.65, 6.2, fx, 0.08 + 14.3, -1.1, 0x73554b, 8);
    }
    g.userData.smokeEmitters = [
      { x: -1.5, y: 0.08 + 17.45, z: -1.1, scale: 1.35, color: 0x6b7280, rate: 2.8 },
      { x: 1.5, y: 0.08 + 17.45, z: -1.1, scale: 1.35, color: 0x6b7280, rate: 2.8 },
    ] satisfies SmokeEmitterSpec[];
    return g;
  }
  if (style === 4) {
    // 4: 晶圓奈米無塵摩天廠
    addBox(g, 5.4, 7.2, 5.0, 0, 0.08 + 3.6, 0, 0xe8edf2);
    addBox(g, 4.2, 7.2, 4.0, 0, 0.08 + 7.2 + 3.6, 0, PALETTE.shopGlass, 0.22);
    addBox(g, 4.4, 0.3, 4.2, 0, 0.08 + 14.55, 0, 0x0ea5e9);
    return g;
  }

  // 5: 生態循環工業生態塔
  addBox(g, 5.2, 5.0, 4.8, 0, 0.08 + 2.5, 0, wall);
  addBox(g, 4.4, 5.0, 4.2, 0, 0.08 + 5.0 + 2.5, 0, 0xd4dde6);
  addBox(g, 3.6, 4.8, 3.4, 0, 0.08 + 10.0 + 2.4, 0, 0x3b9694);
  addBush(g, -1.6, 0.08 + 5.0, 1.7, 0.42);
  addBush(g, 1.5, 0.08 + 10.0, 1.4, 0.42);
  return g;
}

export function createBuildingMesh(
  zone: ActiveZoneType,
  level: BuildingLevel,
  variant: number,
): THREE.Group {
  currentBuildingZone = zone;
  const g =
    zone === 'residential'
      ? buildResidential(level, variant)
      : zone === 'commercial'
        ? buildCommercial(level, variant)
        : buildIndustrial(level, variant);
  addZoneMicroDetails(g, zone, level, variant);
  return g;
}
