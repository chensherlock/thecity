import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/examples/jsm/geometries/RoundedBoxGeometry.js';
import { PALETTE } from './Palette';
import { getProceduralTextures } from './ProceduralTextures';
import { applySnowShader, setGlobalSnowUniform } from './SnowMaterial';
import type { ServiceType } from '../sim/services/ServiceTypes';
import type { SmokeEmitterSpec } from './SmokeTypes';

type CivicSurfaceKind = 'plain' | 'wall' | 'roof' | 'metal' | 'windowCom' | 'stone' | 'lamp';

const matCache = new Map<string, THREE.MeshStandardMaterial>();
const civicWindowMaterials = new Set<THREE.MeshStandardMaterial>();
const civicRoofBaseColors = new Map<THREE.MeshStandardMaterial, { color: THREE.Color; roughness: number }>();

function getMat(
  hex: number,
  roughness = 0.85,
  metalness = 0.04,
  kind: CivicSurfaceKind = 'plain',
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
        opts.bumpScale = 0.05;
      } else if (kind === 'metal') {
        opts.map = tex.metalCorrugated;
        opts.bumpMap = tex.metalCorrugated;
        opts.bumpScale = 0.05;
      } else if (kind === 'stone') {
        opts.map = tex.sidewalk;
        opts.bumpMap = tex.sidewalk;
        opts.bumpScale = 0.03;
      } else if (kind === 'windowCom') {
        opts.color = 0xffffff;
        opts.map = tex.windowComDay;
        opts.emissiveMap = tex.windowComEmissive;
        opts.emissive = new THREE.Color(0xffffff);
        opts.emissiveIntensity = 0;
        opts.roughness = 0.22;
        opts.metalness = 0.14;
      } else if (kind === 'lamp') {
        opts.emissive = new THREE.Color(0xffd27d);
        opts.emissiveIntensity = 0;
        opts.roughness = 0.3;
      }
    }

    mat = new THREE.MeshStandardMaterial(opts);
    matCache.set(key, mat);
    if (
      kind === 'windowCom' ||
      kind === 'lamp' ||
      hex === PALETTE.windowGlass ||
      hex === PALETTE.shopGlass
    ) {
      civicWindowMaterials.add(mat);
    } else {
      applySnowShader(mat);
    }
    if (kind === 'roof') {
      civicRoofBaseColors.set(mat, { color: new THREE.Color(hex), roughness });
    }
  }
  return mat;
}

const CIVIC_SNOW_ROOF_COLOR = new THREE.Color(0xeef5fc);

export function setCivicSnowLevel(snow: number): void {
  const s = Math.max(0, Math.min(1, snow));
  setGlobalSnowUniform(s);
  for (const [mat, base] of civicRoofBaseColors) {
    mat.color.copy(base.color).lerp(CIVIC_SNOW_ROOF_COLOR, s * 0.9);
    mat.roughness = base.roughness + (0.95 - base.roughness) * s;
  }
}

export function setCivicWindowGlow(nightFactor: number): void {
  const intensity = nightFactor > 0.05 ? nightFactor * 1.55 : 0;
  for (const mat of civicWindowMaterials) {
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
  roughness = 0.85,
  kind: CivicSurfaceKind = 'plain',
): THREE.Mesh {
  const minDim = Math.min(w, h, d);
  const geo =
    minDim >= 0.35
      ? new RoundedBoxGeometry(w, h, d, 2, Math.min(0.08, minDim * 0.16))
      : new THREE.BoxGeometry(w, h, d);
  const mesh = new THREE.Mesh(
    geo,
    getMat(hex, roughness, kind === 'metal' ? 0.16 : 0.04, kind),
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
  roughness = 0.82,
  kind: CivicSurfaceKind = 'plain',
): THREE.Mesh {
  const resolvedSides = sides >= 6 ? Math.max(sides, 20) : sides;
  const mesh = new THREE.Mesh(
    new THREE.CylinderGeometry(rTop, rBot, h, resolvedSides),
    getMat(hex, roughness, kind === 'metal' ? 0.18 : 0.04, kind),
  );
  mesh.position.set(x, y, z);
  mesh.castShadow = true;
  mesh.receiveShadow = true;
  parent.add(mesh);
  return mesh;
}

function addPlinth(parent: THREE.Group, w: number, d: number, hex: number = PALETTE.plinthStone): void {
  addBox(parent, w + 0.14, 0.52, d + 0.14, 0, -0.4, 0, 0x787166, 0.95, 'plain');
  addBox(parent, w, 0.24, d, 0, -0.04, 0, hex, 0.92, hex === PALETTE.plinthStone ? 'stone' : 'plain');
}

function addCivicBush(parent: THREE.Group, x: number, y: number, z: number, scale = 0.45): void {
  const m1 = new THREE.Mesh(
    new THREE.SphereGeometry(scale, 16, 12),
    getMat(PALETTE.pineLeaves[1], 0.9),
  );
  m1.position.set(x, y + scale * 0.65, z);
  m1.castShadow = true;
  m1.receiveShadow = true;
  const m2 = new THREE.Mesh(
    new THREE.SphereGeometry(scale * 0.72, 16, 12),
    getMat(PALETTE.roundLeaves[0], 0.9),
  );
  m2.position.set(x + scale * 0.45, y + scale * 0.48, z + scale * 0.2);
  m2.castShadow = true;
  parent.add(m1, m2);
}

function buildWindPower(): THREE.Group {
  const g = new THREE.Group();
  addPlinth(g, 7.6, 7.6);

  // Brick transformer shed +散热fins + door + warning insulators
  addBox(g, 2.5, 1.85, 2.1, -2.0, 1.0, 1.75, 0xb86d57, 0.86, 'wall');
  addBox(g, 2.75, 0.26, 2.35, -2.0, 2.02, 1.75, 0x5c646d, 0.78, 'metal');
  addBox(g, 0.65, 1.25, 0.14, -2.0, 0.7, 2.82, 0x565d66, 0.7, 'metal');
  for (const ix of [-2.55, -2.0, -1.45]) {
    addCylinder(g, 0.1, 0.14, 0.55, ix, 2.4, 1.75, 0xcad6e0, 8, 0.35);
  }
  // Transformer yard safety fence
  addBox(g, 3.1, 0.55, 0.08, -2.0, 0.35, 3.15, 0x8d949c, 0.7, 'metal');

  // Stepped concrete foundation pad & tapered white tower with flange rings
  addCylinder(g, 1.15, 1.35, 0.55, 0.5, 0.35, -0.4, 0xb5aea2, 12, 0.9, 'stone');
  addCylinder(g, 0.42, 0.84, 11.5, 0.5, 6.1, -0.4, 0xf4f1ea, 14, 0.6);
  for (const ry of [3.2, 6.6, 9.8]) {
    const r = 0.84 - (ry / 11.5) * 0.38;
    addCylinder(g, r + 0.07, r + 0.07, 0.16, 0.5, ry, -0.4, 0xcbd0d6, 14, 0.55, 'metal');
  }
  // Base inspection door
  addBox(g, 0.55, 1.15, 0.2, 0.5, 1.15, 0.42, 0x525861, 0.65, 'metal');

  // Nacelle with cooling cowling & aviation beacon
  addBox(g, 1.25, 1.1, 2.35, 0.5, 11.95, -0.1, 0xe8e4dc, 0.55, 'metal');
  addBox(g, 0.9, 0.28, 1.1, 0.5, 12.6, -0.5, 0x9aa2ab, 0.5, 'metal');
  addCylinder(g, 0.12, 0.12, 0.24, 0.5, 12.84, -0.8, 0xf43f5e, 8, 0.3);

  // Rotating 3-blade aerodynamic rotor facing +Z
  const rotor = new THREE.Group();
  rotor.position.set(0.5, 11.95, 1.15);
  const hub = new THREE.Mesh(
    new THREE.ConeGeometry(0.48, 0.95, 24),
    getMat(0xd95f52, 0.55),
  );
  hub.rotation.x = Math.PI / 2;
  rotor.add(hub);

  for (let i = 0; i < 3; i++) {
    const arm = new THREE.Group();
    arm.rotation.z = (i * Math.PI * 2) / 3;
    const bladeRoot = new THREE.Mesh(
      new THREE.BoxGeometry(0.52, 2.4, 0.16),
      getMat(0xfaf8f3, 0.5),
    );
    bladeRoot.position.y = 1.45;
    bladeRoot.castShadow = true;

    const bladeTip = new THREE.Mesh(
      new THREE.BoxGeometry(0.32, 2.6, 0.1),
      getMat(0xf4f0e8, 0.48),
    );
    bladeTip.position.set(0.06, 3.8, 0);
    bladeTip.rotation.z = -0.04;
    bladeTip.castShadow = true;

    const tipRed = new THREE.Mesh(
      new THREE.BoxGeometry(0.28, 0.42, 0.11),
      getMat(0xd95f52, 0.5),
    );
    tipRed.position.set(0.11, 5.0, 0);
    arm.add(bladeRoot, bladeTip, tipRed);
    rotor.add(arm);
  }
  g.add(rotor);
  g.userData.rotor = rotor;
  return g;
}

function buildWaterTower(): THREE.Group {
  const g = new THREE.Group();
  addPlinth(g, 6.8, 6.8);

  // Pump house with tiled roof, door & lit window
  addBox(g, 2.55, 1.85, 2.4, 1.55, 1.0, 1.5, 0xd9d2c5, 0.86, 'wall');
  addBox(g, 2.8, 0.28, 2.65, 1.55, 2.02, 1.5, 0x5d8299, 0.78, 'roof');
  addBox(g, 0.65, 1.25, 0.14, 1.55, 0.7, 2.72, PALETTE.doorWood);
  addBox(g, 0.85, 0.65, 0.14, 1.55, 1.25, 0.28, PALETTE.windowGlass, 0.3, 'windowCom');

  // 4 angled support legs + concrete footings
  const legMat = getMat(0x7c6958, 0.82, 0.15, 'metal');
  for (const lx of [-1.25, 1.25]) {
    for (const lz of [-1.25, 1.25]) {
      addCylinder(g, 0.28, 0.36, 0.42, lx * 1.0, 0.28, lz * 1.0, 0xb5aea2, 8, 0.9, 'stone');
      const leg = new THREE.Mesh(new THREE.CylinderGeometry(0.17, 0.24, 5.8, 8), legMat);
      leg.position.set(lx * 0.85, 2.95, lz * 0.85);
      leg.rotation.z = lx > 0 ? 0.1 : -0.1;
      leg.rotation.x = lz > 0 ? -0.1 : 0.1;
      leg.castShadow = true;
      g.add(leg);
    }
  }

  // Horizontal steel tie-beams & central riser supply pipe
  addBox(g, 2.45, 0.16, 0.16, 0, 2.8, 1.15, 0x6f6053, 0.78, 'metal');
  addBox(g, 2.45, 0.16, 0.16, 0, 2.8, -1.15, 0x6f6053, 0.78, 'metal');
  addBox(g, 0.16, 0.16, 2.45, 1.15, 2.8, 0, 0x6f6053, 0.78, 'metal');
  addBox(g, 0.16, 0.16, 2.45, -1.15, 2.8, 0, 0x6f6053, 0.78, 'metal');
  addCylinder(g, 0.36, 0.4, 5.7, 0, 2.9, 0, 0x4b6b82, 10, 0.6, 'metal');

  // Vertical access ladder on +Z face
  addBox(g, 0.08, 6.8, 0.08, 0.45, 3.5, 1.38, 0x5c646d, 0.65, 'metal');
  addBox(g, 0.08, 6.8, 0.08, 0.85, 3.5, 1.38, 0x5c646d, 0.65, 'metal');
  for (let ry = 0.6; ry <= 6.6; ry += 0.6) {
    addBox(g, 0.45, 0.06, 0.06, 0.65, ry, 1.38, 0x8f969e, 0.6, 'metal');
  }

  // Elevated water tank + inspection catwalk ring + double tension bands + conical roof & spire
  addCylinder(g, 2.58, 2.58, 0.18, 0, 5.65, 0, 0x697078, 16, 0.7, 'metal');
  addCylinder(g, 2.18, 2.18, 3.05, 0, 7.15, 0, 0x7cc0d4, 16, 0.52);
  addCylinder(g, 2.25, 2.25, 0.24, 0, 6.25, 0, 0x4b6b82, 16, 0.6, 'metal');
  addCylinder(g, 2.25, 2.25, 0.24, 0, 7.85, 0, 0x4b6b82, 16, 0.6, 'metal');

  const roof = new THREE.Mesh(
    new THREE.ConeGeometry(2.48, 1.55, 28),
    getMat(0x4b6b82, 0.68, 0.1, 'metal'),
  );
  roof.position.set(0, 9.42, 0);
  roof.castShadow = true;
  g.add(roof);
  addCylinder(g, 0.04, 0.08, 0.9, 0, 10.4, 0, 0xd8d2c6, 6, 0.4);

  return g;
}

function buildFireStation(): THREE.Group {
  const g = new THREE.Group();
  addPlinth(g, 8.2, 8.2);

  // Main brick apparatus bay with roof parapet & cornice
  addBox(g, 7.2, 3.6, 5.6, 0, 1.88, -0.3, 0xc95547, 0.84, 'wall');
  addBox(g, 7.55, 0.32, 5.95, 0, 3.78, -0.3, 0xe8dfd1, 0.85, 'stone');
  addBox(g, 7.35, 0.25, 5.75, 0, 3.98, -0.3, 0xb5483b, 0.85, 'wall');

  // Front concrete apron pad + yellow safety line
  addBox(g, 6.6, 0.08, 1.7, 0, 0.1, 3.1, 0xc4bdb1, 0.9, 'stone');
  addBox(g, 6.4, 0.09, 0.14, 0, 0.11, 3.85, 0xe0a43b, 0.65);

  // Twin garage shutters with horizontal ribs, transom glass & canopies facing +Z
  for (const gx of [-1.75, 1.75]) {
    addBox(g, 2.4, 2.45, 0.22, gx, 1.3, 2.52, 0xe8e4dc, 0.72, 'metal');
    for (const ry of [0.55, 1.0, 1.45]) {
      addBox(g, 2.25, 0.06, 0.26, gx, ry, 2.53, 0xb0aba2, 0.7, 'metal');
    }
    addBox(g, 2.0, 0.38, 0.25, gx, 2.1, 2.53, PALETTE.windowGlass, 0.28, 'windowCom');
    addBox(g, 2.65, 0.22, 0.72, gx, 2.7, 2.78, 0xedb847, 0.65, 'metal');
    addCylinder(g, 0.08, 0.08, 0.2, gx, 2.92, 2.68, 0xf43f5e, 8, 0.3);
  }

  // Hose drying tower with corner quoins, brass emblem, roof cap & radio mast
  addBox(g, 2.15, 7.4, 2.15, -2.3, 3.78, -1.7, 0xb5483b, 0.84, 'wall');
  addBox(g, 2.35, 0.32, 2.35, -2.3, 7.55, -1.7, 0xe8dfd1, 0.85, 'stone');
  addBox(g, 0.85, 0.85, 0.22, -2.3, 5.4, -0.62, PALETTE.windowGlass, 0.28, 'windowCom');
  addCylinder(g, 0.42, 0.42, 0.14, 0, 3.1, 2.55, 0xe9bf5a, 12, 0.4);

  const top = new THREE.Mesh(
    new THREE.ConeGeometry(1.78, 1.35, 4),
    getMat(0x525861, 0.82, 0.06, 'roof'),
  );
  top.rotation.y = Math.PI / 4;
  top.position.set(-2.3, 8.28, -1.7);
  top.castShadow = true;
  g.add(top);
  addCylinder(g, 0.03, 0.05, 1.5, -2.3, 9.25, -1.7, 0xd4dde6, 6, 0.45);

  // Cute mini fire hydrant outside bay
  addCylinder(g, 0.14, 0.16, 0.55, 3.35, 0.36, 3.25, 0xe14b4b, 8, 0.5);
  addCylinder(g, 0.18, 0.18, 0.12, 3.35, 0.66, 3.25, 0xd8d2c6, 8, 0.4);

  return g;
}

function buildPoliceStation(): THREE.Group {
  const g = new THREE.Group();
  addPlinth(g, 8.2, 8.2);

  // Limestone & navy civic hall
  addBox(g, 7.2, 4.2, 5.6, 0, 2.18, -0.3, 0xe6dfd3, 0.85, 'wall');
  addBox(g, 7.45, 0.78, 5.85, 0, 0.46, -0.3, 0x3b5878, 0.84, 'stone');
  addBox(g, 7.55, 0.36, 5.95, 0, 4.42, -0.3, 0x3b5878, 0.82, 'stone');
  // Rooftop mechanical penthouse
  addBox(g, 3.2, 0.75, 2.6, -1.2, 4.92, -0.6, 0xc7bfb2, 0.86, 'wall');

  // Stepped limestone portico, twin civic pillars & glass doors on +Z
  addBox(g, 3.2, 0.32, 1.25, 0, 0.24, 2.95, 0xc7bfb2, 0.88, 'stone');
  addBox(g, 2.6, 0.18, 0.95, 0, 0.46, 2.9, 0xd9d1c5, 0.88, 'stone');
  addBox(g, 1.85, 2.3, 0.2, 0, 1.28, 2.55, PALETTE.shopGlass, 0.28, 'windowCom');
  for (const cx of [-1.15, 1.15]) {
    addCylinder(g, 0.18, 0.22, 2.25, cx, 1.55, 3.25, 0xf2ece1, 10, 0.82);
  }
  addBox(g, 2.85, 0.32, 1.15, 0, 2.78, 2.98, 0x3b5878, 0.82, 'stone');

  // Upper windows with stone sills & blue-white twin roof beacon
  for (const wx of [-2.25, -0.8, 0.8, 2.25]) {
    addBox(g, 0.85, 1.15, 0.16, wx, 3.3, 2.52, PALETTE.windowGlass, 0.28, 'windowCom');
    addBox(g, 1.0, 0.12, 0.24, wx, 2.68, 2.55, 0xc7bfb2, 0.88, 'stone');
  }
  addBox(g, 1.65, 0.42, 0.5, 0, 4.82, 2.25, 0x38bdf8, 0.25);
  addBox(g, 0.45, 0.46, 0.54, -0.5, 4.84, 2.25, 0x2563eb, 0.25);
  addBox(g, 0.45, 0.46, 0.54, 0.5, 4.84, 2.25, 0xe14b4b, 0.25);

  // Flagpole on front-right plaza + bollards
  addCylinder(g, 0.05, 0.07, 4.6, 3.1, 2.38, 3.1, 0xe5e0d5, 8, 0.45);
  addBox(g, 0.95, 0.58, 0.06, 3.55, 4.25, 3.1, 0x3b82f6, 0.75);
  addCivicBush(g, -3.1, 0.08, 3.1, 0.44);

  return g;
}

function buildClinic(): THREE.Group {
  const g = new THREE.Group();
  addPlinth(g, 8.0, 8.0);

  // Clean cream & mint-teal building
  addBox(g, 6.8, 4.4, 5.4, 0, 2.28, -0.2, 0xf5f1e8, 0.84, 'wall');
  addBox(g, 7.15, 0.34, 5.75, 0, 4.62, -0.2, 0x5ab0a2, 0.78, 'metal');

  // Column-supported ambulance canopy + glass sliding doors on +Z
  addBox(g, 3.2, 0.28, 1.65, 0, 2.22, 3.1, 0x5ab0a2, 0.76, 'metal');
  for (const cx of [-1.35, 1.35]) {
    addCylinder(g, 0.14, 0.16, 2.15, cx, 1.15, 3.7, 0xe8e4dc, 8, 0.65);
  }
  addBox(g, 2.1, 2.0, 0.18, 0, 1.1, 2.52, PALETTE.shopGlass, 0.26, 'windowCom');

  // Side ward windows
  for (const wx of [-2.25, 2.25]) {
    addBox(g, 1.15, 1.2, 0.16, wx, 1.35, 2.52, PALETTE.windowGlass, 0.28, 'windowCom');
    addBox(g, 1.15, 1.15, 0.16, wx, 3.25, 2.52, PALETTE.windowGlass, 0.28, 'windowCom');
  }

  // Crisp white medallion & red cross emblem on facade
  addCylinder(g, 0.92, 0.92, 0.16, 0, 3.55, 2.52, 0xffffff, 16, 0.6);
  // Rotate medallion flat against +Z wall
  const med = g.children[g.children.length - 1];
  med.rotation.x = Math.PI / 2;
  addBox(g, 1.28, 0.38, 0.18, 0, 3.55, 2.6, 0xe14b4b, 0.55);
  addBox(g, 0.38, 1.28, 0.18, 0, 3.55, 2.6, 0xe14b4b, 0.55);

  // Rooftop skylight & helipad landing circle
  addBox(g, 2.2, 0.55, 1.8, -1.5, 4.95, -0.3, PALETTE.shopGlass, 0.24, 'windowCom');
  addCylinder(g, 1.35, 1.35, 0.08, 1.45, 4.82, -0.2, 0x5c646d, 16, 0.8);
  addBox(g, 0.24, 0.1, 1.1, 1.1, 4.86, -0.2, 0xfaf8f3, 0.7);
  addBox(g, 0.24, 0.1, 1.1, 1.8, 4.86, -0.2, 0xfaf8f3, 0.7);
  addBox(g, 0.7, 0.1, 0.24, 1.45, 4.86, -0.2, 0xfaf8f3, 0.7);

  addCivicBush(g, -2.95, 0.08, 3.1, 0.42);
  addCivicBush(g, 2.95, 0.08, 3.1, 0.42);

  return g;
}

function buildPark(): THREE.Group {
  const g = new THREE.Group();
  addPlinth(g, 8.2, 8.2, 0x76a858);

  // Stone-paved cross pathways with low border curbs
  addBox(g, 1.9, 0.12, 7.9, 0, 0.12, 0, 0xd9d0c1, 0.9, 'stone');
  addBox(g, 7.9, 0.12, 1.9, 0, 0.12, 0, 0xd9d0c1, 0.9, 'stone');

  // Two-tier carved stone fountain + turquoise basin + water spray column
  const rim = new THREE.Mesh(
    new THREE.CylinderGeometry(1.92, 2.15, 0.52, 28),
    getMat(0xcac2b4, 0.88, 0.02, 'stone'),
  );
  rim.position.set(0, 0.34, 0);
  rim.castShadow = true;
  rim.receiveShadow = true;
  g.add(rim);

  const water = new THREE.Mesh(
    new THREE.CylinderGeometry(1.64, 1.64, 0.48, 28),
    getMat(PALETTE.waterSurface, 0.22),
  );
  water.position.set(0, 0.42, 0);
  g.add(water);

  addCylinder(g, 0.36, 0.52, 0.95, 0, 0.8, 0, 0xd9d0c1, 24, 0.82, 'stone');
  addCylinder(g, 0.82, 0.32, 0.22, 0, 1.28, 0, 0xd9d0c1, 24, 0.82, 'stone');
  const spout = new THREE.Mesh(
    new THREE.ConeGeometry(0.26, 0.95, 20),
    getMat(0xbbe8f2, 0.2),
  );
  spout.position.set(0, 1.75, 0);
  g.add(spout);

  // 4 corner multi-clustered trees & colorful flowerbeds
  const trunkMat = getMat(PALETTE.treeTrunk, 0.9);
  const flowerColors = [0xf472b6, 0xfbbf24, 0xfb7185, 0xa78bfa];
  for (let i = 0; i < 4; i++) {
    const cx = i % 2 === 0 ? -2.75 : 2.75;
    const cz = i < 2 ? -2.75 : 2.75;
    const trunk = new THREE.Mesh(new THREE.CylinderGeometry(0.14, 0.22, 1.35, 16), trunkMat);
    trunk.position.set(cx, 0.74, cz);
    trunk.castShadow = true;
    g.add(trunk);

    const leafCol = PALETTE.roundLeaves[i % PALETTE.roundLeaves.length];
    const crownOffsets: Array<[number, number, number, number]> = [
      [0, 2.1, 0, 0.98],
      [-0.45, 1.85, 0.32, 0.68],
      [0.42, 1.9, -0.28, 0.72],
    ];
    for (const [ox, oy, oz, r] of crownOffsets) {
      const crown = new THREE.Mesh(
        new THREE.SphereGeometry(r, 16, 12),
        getMat(leafCol, 0.86),
      );
      crown.position.set(cx + ox, oy, cz + oz);
      crown.castShadow = true;
      crown.receiveShadow = true;
      g.add(crown);
    }

    // Corner flower cluster near fountain path
    const fx = cx * 0.68;
    const fz = cz * 0.68;
    addBox(g, 0.85, 0.16, 0.85, fx, 0.16, fz, 0x7c5a40, 0.9);
    addBox(g, 0.68, 0.18, 0.68, fx, 0.26, fz, PALETTE.pineLeaves[1], 0.9);
    addBox(g, 0.24, 0.22, 0.24, fx - 0.15, 0.34, fz + 0.12, flowerColors[i], 0.7);
    addBox(g, 0.2, 0.22, 0.2, fx + 0.18, 0.34, fz - 0.1, flowerColors[(i + 1) % 4], 0.7);
  }

  // Park benches with dark cast-iron legs + wooden slats
  for (const bx of [-1.75, 1.75]) {
    addBox(g, 1.25, 0.12, 0.44, bx, 0.38, 2.75, 0x9c6b43, 0.85);
    addBox(g, 1.25, 0.34, 0.1, bx, 0.58, 2.94, 0x9c6b43, 0.85);
    addBox(g, 0.12, 0.32, 0.42, bx - 0.5, 0.22, 2.75, 0x3b4048, 0.75, 'metal');
    addBox(g, 0.12, 0.32, 0.42, bx + 0.5, 0.22, 2.75, 0x3b4048, 0.75, 'metal');
  }

  // Two vintage park lanterns that glow warmly at night
  for (const [lx, lz] of [
    [-1.25, -2.35],
    [1.25, 2.35],
  ] as const) {
    addCylinder(g, 0.06, 0.1, 2.05, lx, 1.1, lz, 0x363b42, 6, 0.7, 'metal');
    const globe = new THREE.Mesh(
      new THREE.SphereGeometry(0.22, 16, 12),
      getMat(0xfff0c8, 0.3, 0, 'lamp'),
    );
    globe.position.set(lx, 2.22, lz);
    g.add(globe);
  }

  return g;
}

function buildSolarPower(): THREE.Group {
  const g = new THREE.Group();
  addPlinth(g, 9.2, 9.2);

  // Control inverter shed
  addBox(g, 2.4, 1.8, 2.2, -3.0, 0.98, 2.8, 0xe8edf2, 0.8, 'wall');
  addBox(g, 2.6, 0.22, 2.4, -3.0, 1.98, 2.8, 0x3b9694, 0.7, 'metal');
  addBox(g, 0.75, 1.2, 0.14, -3.0, 0.68, 3.92, 0x525861, 0.65, 'metal');

  // 3 rows of tilted blue photovoltaic solar arrays
  for (const rz of [-2.7, 0.1, 2.9]) {
    for (const rx of [-2.4, 0.8, 2.8]) {
      if (rz > 2 && rx < 0) continue;
      addCylinder(g, 0.1, 0.14, 0.85, rx, 0.48, rz, 0x7c848d, 6, 0.6, 'metal');
      const panel = addBox(g, 1.85, 0.12, 1.65, rx, 0.98, rz, 0x1e40af, 0.24);
      panel.rotation.x = 0.38;
      const frame = addBox(g, 1.96, 0.08, 1.76, rx, 0.93, rz, 0xd4dde6, 0.5, 'metal');
      frame.rotation.x = 0.38;
    }
  }

  return g;
}

function buildCoalPower(): THREE.Group {
  const g = new THREE.Group();
  addPlinth(g, 10.0, 10.0);

  // Main turbine & boiler hall
  addBox(g, 6.2, 4.4, 5.2, 0.8, 2.28, 0.6, 0x7f766e, 0.88, 'wall');
  addBox(g, 6.5, 0.3, 5.5, 0.8, 4.6, 0.6, 0x4c5863, 0.78, 'metal');
  addBox(g, 2.4, 1.8, 0.18, 1.2, 0.98, 3.22, 0x4b5563, 0.7, 'metal');
  addBox(g, 4.0, 1.1, 0.16, 0.8, 3.1, 3.22, PALETTE.windowGlass, 0.3, 'windowCom');

  // Coal bunker silo & conveyor bridge
  addCylinder(g, 1.35, 1.5, 4.2, -3.4, 2.18, 2.2, 0x3b4048, 10, 0.85, 'metal');
  addBox(g, 2.6, 0.35, 0.48, -1.8, 3.1, 1.4, 0x5c646d, 0.78, 'metal');

  // Twin tall striped industrial smokestacks
  const emitters: SmokeEmitterSpec[] = [];
  for (const sx of [-1.4, 1.6]) {
    addCylinder(g, 0.56, 0.85, 8.6, sx, 4.4, -2.8, 0x8b6254, 12, 0.86);
    addCylinder(g, 0.62, 0.65, 0.9, sx, 7.6, -2.8, 0xd95f52, 12, 0.7);
    addCylinder(g, 0.66, 0.66, 0.45, sx, 8.45, -2.8, 0xf4f0e8, 12, 0.7);
    emitters.push({ x: sx, y: 8.95, z: -2.8, scale: 1.25, color: 0x6b7280, rate: 2.8 });
  }
  g.userData.smokeEmitters = emitters;

  return g;
}

function buildHydroPower(): THREE.Group {
  const g = new THREE.Group();
  addPlinth(g, 9.2, 9.2);

  // Concrete dam wall & sloped buttresses
  addBox(g, 8.6, 4.8, 2.2, 0, 2.48, -2.2, 0xcac2b4, 0.9, 'stone');
  addBox(g, 8.8, 0.35, 2.5, 0, 4.98, -2.2, 0xb5aea2, 0.88, 'stone');
  for (const bx of [-3.2, -1.1, 1.1, 3.2]) {
    addBox(g, 0.7, 4.2, 1.4, bx, 2.18, -0.7, 0xb5aea2, 0.9, 'stone');
  }

  // Spillway water chutes
  for (const wx of [-2.15, 0, 2.15]) {
    const chute = addBox(g, 1.35, 0.25, 3.4, wx, 2.2, 0.4, PALETTE.waterSurface, 0.2);
    chute.rotation.x = 0.78;
    addBox(g, 1.55, 0.22, 2.4, wx, 0.2, 2.6, 0x93d9e6, 0.25);
  }

  // Turbine powerhouse on right flank + insulators
  addBox(g, 3.4, 2.8, 3.2, 2.4, 1.48, 2.1, 0xe8e4dc, 0.84, 'wall');
  addBox(g, 3.65, 0.3, 3.45, 2.4, 2.98, 2.1, 0x4b6b82, 0.72, 'metal');
  addBox(g, 2.0, 1.0, 0.16, 2.4, 1.65, 3.72, PALETTE.windowGlass, 0.3, 'windowCom');
  for (const ix of [1.7, 2.4, 3.1]) {
    addCylinder(g, 0.12, 0.16, 0.7, ix, 3.45, 2.1, 0xcad6e0, 8, 0.35);
  }

  return g;
}

function buildNuclearPower(): THREE.Group {
  const g = new THREE.Group();
  addPlinth(g, 11.4, 11.4);

  // Domed concrete containment reactor + turbine hall
  addCylinder(g, 2.35, 2.45, 3.8, -2.5, 1.98, 2.1, 0xe6dfd3, 16, 0.84, 'stone');
  const dome = new THREE.Mesh(
    new THREE.SphereGeometry(2.35, 28, 18, 0, Math.PI * 2, 0, Math.PI * 0.5),
    getMat(0xd9d2c5, 0.82, 0.04, 'stone'),
  );
  dome.position.set(-2.5, 3.88, 2.1);
  dome.castShadow = true;
  g.add(dome);

  addBox(g, 4.4, 3.2, 4.0, 2.4, 1.68, 2.4, 0xd9dfe5, 0.8, 'wall');
  addBox(g, 4.6, 0.3, 4.2, 2.4, 3.38, 2.4, 0x4c5863, 0.75, 'metal');
  addBox(g, 2.8, 1.1, 0.18, 2.4, 1.85, 4.42, PALETTE.shopGlass, 0.25, 'windowCom');

  // Twin hyperbolic cooling towers with upper steam emitters
  const emitters: SmokeEmitterSpec[] = [];
  for (const cx of [-2.4, 2.4]) {
    addCylinder(g, 1.45, 2.25, 5.2, cx, 2.68, -2.3, 0xe8e4dc, 16, 0.86, 'stone');
    addCylinder(g, 1.78, 1.45, 3.1, cx, 6.83, -2.3, 0xf2eee6, 16, 0.84, 'stone');
    addCylinder(g, 1.88, 1.88, 0.36, cx, 8.45, -2.3, 0xb5aea2, 16, 0.85, 'stone');
    emitters.push({ x: cx, y: 8.75, z: -2.3, scale: 1.85, color: 0xf8fafc, rate: 3.4 });
  }
  g.userData.smokeEmitters = emitters;

  return g;
}

function buildIncinerator(): THREE.Group {
  const g = new THREE.Group();
  addPlinth(g, 9.0, 9.0);

  // Main furnace & waste bunker hall
  addBox(g, 5.6, 3.8, 4.8, 0.6, 1.98, 0.2, 0x8f887f, 0.86, 'wall');
  addBox(g, 5.9, 0.3, 5.1, 0.6, 3.98, 0.2, 0x4c5863, 0.76, 'metal');

  // Sloped truck tipping ramp + bay door
  const ramp = addBox(g, 2.8, 0.4, 3.2, -2.6, 0.9, 2.2, 0xb5aea2, 0.9, 'stone');
  ramp.rotation.x = -0.28;
  addBox(g, 2.3, 1.9, 0.2, 1.2, 1.02, 2.62, 0x3b4048, 0.7, 'metal');

  // Flue gas scrubber cylinder + glowing furnace viewport
  addCylinder(g, 1.0, 1.0, 4.4, -2.4, 2.28, -1.3, 0xd8d2c6, 12, 0.65, 'metal');
  addBox(g, 0.9, 0.7, 0.2, 1.2, 2.6, 2.62, 0xf97316, 0.3);

  // Tall red-white smokestack
  addCylinder(g, 0.52, 0.76, 8.2, -0.4, 4.18, -2.6, 0x73554b, 12, 0.84);
  addCylinder(g, 0.58, 0.6, 0.85, -0.4, 7.35, -2.6, 0xe14b4b, 12, 0.7);
  addCylinder(g, 0.62, 0.62, 0.45, -0.4, 8.15, -2.6, 0xf4f0e8, 12, 0.7);

  g.userData.smokeEmitters = [
    { x: -0.4, y: 8.55, z: -2.6, scale: 1.2, color: 0x78716c, rate: 2.5 },
  ] satisfies SmokeEmitterSpec[];

  return g;
}

function buildBusStop(): THREE.Group {
  const g = new THREE.Group();
  addPlinth(g, 5.2, 4.6, 0xcac2b4);

  // Yellow curb strip along +Z road edge
  addBox(g, 4.8, 0.14, 0.35, 0, 0.14, 2.1, 0xeab308, 0.7);

  // Glass & teal transit shelter
  addBox(g, 3.2, 0.16, 1.5, -0.2, 2.25, -0.2, 0x38bdf8, 0.4, 'metal');
  addBox(g, 3.0, 1.9, 0.12, -0.2, 1.15, -0.88, PALETTE.shopGlass, 0.22, 'windowCom');
  for (const px of [-1.6, 1.2]) {
    addCylinder(g, 0.08, 0.08, 2.15, px, 1.15, -0.85, 0x3b4048, 8, 0.6, 'metal');
    addCylinder(g, 0.08, 0.08, 2.15, px, 1.15, 0.45, 0x3b4048, 8, 0.6, 'metal');
  }
  // Wooden bench + timetable totem
  addBox(g, 2.0, 0.12, 0.5, -0.2, 0.55, -0.35, 0xa16207, 0.85);
  addCylinder(g, 0.07, 0.09, 2.6, 1.95, 1.38, 1.2, 0x3b4048, 8, 0.6, 'metal');
  addBox(g, 0.55, 0.68, 0.14, 1.95, 2.55, 1.2, 0xfacc15, 0.45);

  return g;
}

function buildMetroStation(): THREE.Group {
  const g = new THREE.Group();
  addPlinth(g, 9.2, 9.2);

  // Station concourse hall + glass atrium barrel roof
  addBox(g, 7.6, 3.4, 5.4, 0, 1.78, -0.2, 0xe8edf2, 0.8, 'wall');
  addBox(g, 8.0, 0.42, 5.8, 0, 3.65, -0.2, 0x0284c7, 0.55, 'metal');
  const vault = new THREE.Mesh(
    new THREE.CylinderGeometry(2.3, 2.3, 7.0, 24, 1, false, 0, Math.PI),
    getMat(PALETTE.shopGlass, 0.22, 0.14, 'windowCom'),
  );
  vault.rotation.z = Math.PI / 2;
  vault.position.set(0, 3.85, -0.2);
  vault.castShadow = true;
  g.add(vault);

  // Entrance glass portico facing +Z
  addBox(g, 3.8, 2.4, 1.5, 0, 1.28, 3.0, PALETTE.shopGlass, 0.22, 'windowCom');
  addBox(g, 4.2, 0.34, 1.8, 0, 2.58, 3.05, 0x0ea5e9, 0.5, 'metal');

  // Illuminated M transit pylon
  addBox(g, 0.65, 4.4, 0.45, -3.4, 2.28, 3.3, 0x1e293b, 0.6, 'metal');
  addBox(g, 0.85, 0.85, 0.52, -3.4, 4.35, 3.3, 0x38bdf8, 0.25, 'lamp');

  return g;
}

function buildWaterTreatment(): THREE.Group {
  const g = new THREE.Group();
  addPlinth(g, 10.6, 10.6);

  // Filter pump building with skylights
  addBox(g, 4.2, 3.2, 7.6, -2.5, 1.72, 0, 0xe8edf2, 0.72, 'wall');
  addBox(g, 4.5, 0.28, 7.9, -2.5, 3.44, 0, 0x0284c7, 0.62, 'metal');
  addBox(g, 2.8, 1.35, 0.16, -2.5, 2.0, 3.82, PALETTE.shopGlass, 0.25, 'windowCom');
  addBox(g, 1.6, 1.8, 0.16, -2.5, 0.96, 3.82, 0x475569, 0.6, 'metal');

  // Intake & pressurized trunk pipes connecting to clarifiers
  addBox(g, 1.8, 0.45, 0.45, 0.1, 1.1, -2.0, 0x38bdf8, 0.45, 'metal');
  addBox(g, 1.8, 0.45, 0.45, 0.1, 1.1, 2.0, 0x38bdf8, 0.45, 'metal');

  // Twin circular sedimentation / clarifier basins with rotating scraper bridges
  const yRotors: THREE.Object3D[] = [];
  for (const cz of [-2.2, 2.2]) {
    addCylinder(g, 2.4, 2.55, 1.35, 2.2, 0.76, cz, 0xcbd5e1, 16, 0.82, 'stone');
    addCylinder(g, 2.15, 2.15, 0.18, 2.2, 1.38, cz, 0x38bdf8, 16, 0.25);
    addCylinder(g, 0.36, 0.42, 0.55, 2.2, 1.56, cz, 0x475569, 10, 0.6, 'metal');

    const bridge = new THREE.Group();
    bridge.position.set(2.2, 1.66, cz);
    addBox(bridge, 4.3, 0.16, 0.38, 0, 0, 0, 0xf8fafc, 0.5, 'metal');
    addBox(bridge, 0.35, 0.4, 0.45, 0, 0.2, 0, 0x0ea5e9, 0.45, 'metal');
    g.add(bridge);
    yRotors.push(bridge);
  }
  g.userData.yRotors = yRotors;

  return g;
}

function buildDesalinationPlant(): THREE.Group {
  const g = new THREE.Group();
  addPlinth(g, 10.8, 10.8);

  // Main RO membrane hall
  addBox(g, 6.2, 3.4, 5.0, -1.6, 1.78, -0.8, 0xe8f1f8, 0.72, 'wall');
  addBox(g, 6.5, 0.28, 5.3, -1.6, 3.62, -0.8, 0x0284c7, 0.55, 'metal');
  addBox(g, 4.0, 1.2, 0.16, -1.6, 2.1, 1.78, PALETTE.shopGlass, 0.25, 'windowCom');

  // Pressurized horizontal Reverse-Osmosis vessels
  for (const rz of [-2.4, -0.6, 1.2]) {
    const vessel = new THREE.Mesh(
      new THREE.CylinderGeometry(0.46, 0.46, 3.2, 16),
      getMat(0xdbeafe, 0.35, 0.35, 'metal'),
    );
    vessel.rotation.z = Math.PI / 2;
    vessel.position.set(3.0, 1.05, rz);
    vessel.castShadow = true;
    g.add(vessel);
    addBox(g, 0.28, 0.75, 0.4, 2.0, 0.45, rz, 0x475569, 0.7, 'metal');
    addBox(g, 0.28, 0.75, 0.4, 4.0, 0.45, rz, 0x475569, 0.7, 'metal');
  }

  // Clearwater reservoir dome + seawater intake pipelines extending +Z
  addCylinder(g, 2.0, 2.1, 1.5, -2.5, 0.85, 3.1, 0xcbd5e1, 18, 0.75, 'stone');
  const dome = new THREE.Mesh(
    new THREE.SphereGeometry(2.0, 20, 14, 0, Math.PI * 2, 0, Math.PI * 0.5),
    getMat(0x38bdf8, 0.3, 0.2, 'metal'),
  );
  dome.position.set(-2.5, 1.6, 3.1);
  dome.castShadow = true;
  g.add(dome);

  for (const px of [1.8, 3.2]) {
    const pipe = new THREE.Mesh(
      new THREE.CylinderGeometry(0.24, 0.24, 4.2, 12),
      getMat(0x0369a1, 0.4, 0.3, 'metal'),
    );
    pipe.rotation.x = Math.PI / 2;
    pipe.position.set(px, 0.55, 3.8);
    g.add(pipe);
  }

  return g;
}

function buildWaterWell(): THREE.Group {
  const g = new THREE.Group();
  addPlinth(g, 4.8, 4.8);

  // Circular stone wellhead + deep water interior
  addCylinder(g, 1.15, 1.25, 1.05, -0.35, 0.62, 0, 0x94a3b8, 16, 0.9, 'stone');
  addCylinder(g, 0.82, 0.82, 0.2, -0.35, 0.96, 0, 0x0ea5e9, 16, 0.2);

  // Timber A-frame posts + pitched roof canopy
  for (const px of [-1.18, 0.48]) {
    addBox(g, 0.18, 2.15, 0.18, px, 1.6, 0, 0x78350f, 0.85);
  }
  addBox(g, 1.8, 0.14, 0.14, -0.35, 2.05, 0, 0x57534e, 0.8, 'metal');
  const roofL = addBox(g, 1.45, 0.14, 2.2, -0.9, 2.75, 0, 0xb45309, 0.8);
  roofL.rotation.z = 0.45;
  const roofR = addBox(g, 1.45, 0.14, 2.2, 0.2, 2.75, 0, 0xb45309, 0.8);
  roofR.rotation.z = -0.45;

  // Small galvanized pump pressure tank beside the well
  addCylinder(g, 0.45, 0.45, 1.25, 1.45, 0.72, 0.8, 0x38bdf8, 14, 0.4, 'metal');
  addBox(g, 0.9, 0.18, 0.18, 0.9, 0.55, 0.4, 0x475569, 0.6, 'metal');

  return g;
}

function buildFerryPier(): THREE.Group {
  const g = new THREE.Group();
  addPlinth(g, 8.0, 6.0);

  // Waterfront promenade apron + ticket hall on land (-Z side)
  addBox(g, 6.2, 2.5, 3.0, 0, 1.35, -1.3, 0xf4ece0, 0.84, 'wall');
  addBox(g, 6.8, 0.34, 3.6, 0, 2.75, -1.2, 0x0e7490, 0.55, 'metal');
  addBox(g, 4.4, 1.5, 0.16, 0, 1.15, 0.22, PALETTE.shopGlass, 0.24, 'windowCom');

  // Timber pier deck extending out over water (+Z side) supported by pilings
  addBox(g, 4.6, 0.32, 9.5, 0, 0.68, 4.4, 0x9c6b43, 0.86, 'plain');
  for (const pz of [2.5, 5.2, 8.0]) {
    for (const px of [-1.9, 1.9]) {
      addCylinder(g, 0.22, 0.26, 3.2, px, -0.75, pz, 0x5c4232, 8, 0.9);
      addCylinder(g, 0.16, 0.16, 0.65, px, 1.1, pz, 0x334155, 8, 0.5, 'metal');
    }
  }
  // Pier end canopy & warning beacon lamp
  addBox(g, 3.6, 0.2, 1.8, 0, 2.6, 7.6, 0x0ea5e9, 0.5, 'metal');
  addBox(g, 0.2, 1.8, 0.2, -1.6, 1.65, 7.6, 0x334155, 0.5, 'metal');
  addBox(g, 0.2, 1.8, 0.2, 1.6, 1.65, 7.6, 0x334155, 0.5, 'metal');
  addBox(g, 0.35, 0.35, 0.35, 0, 2.85, 8.6, 0xfbbf24, 0.25, 'lamp');

  return g;
}

function buildHelipad(): THREE.Group {
  const g = new THREE.Group();
  addPlinth(g, 8.4, 8.4);

  // Raised octagonal helipad deck with crisp yellow H marking
  addCylinder(g, 3.65, 3.85, 0.32, 0, 0.22, 0, 0x3f4650, 8, 0.88, 'stone');
  addCylinder(g, 3.2, 3.2, 0.04, 0, 0.39, 0, 0xfbbf24, 16, 0.7);
  addCylinder(g, 2.85, 2.85, 0.05, 0, 0.395, 0, 0x3f4650, 16, 0.88);
  // H letter bars
  addBox(g, 0.38, 0.06, 2.2, -0.85, 0.42, 0, 0xfbbf24, 0.7);
  addBox(g, 0.38, 0.06, 2.2, 0.85, 0.42, 0, 0xfbbf24, 0.7);
  addBox(g, 1.7, 0.06, 0.38, 0, 0.42, 0, 0xfbbf24, 0.7);

  // Corner approach beacons
  for (const [bx, bz] of [
    [-3.1, -3.1],
    [3.1, -3.1],
    [-3.1, 3.1],
    [3.1, 3.1],
  ] as const) {
    addCylinder(g, 0.14, 0.16, 0.28, bx, 0.36, bz, 0x38bdf8, 8, 0.3, 'lamp');
  }

  // Dispatch booth + windsock mast
  addBox(g, 1.8, 1.75, 1.6, -2.9, 0.95, -2.9, 0xf4f0e8, 0.8, 'wall');
  addBox(g, 2.05, 0.22, 1.85, -2.9, 1.9, -2.9, 0x0ea5e9, 0.55, 'metal');
  addCylinder(g, 0.06, 0.08, 3.2, 3.2, 1.7, -3.0, 0xe2e8f0, 6, 0.5, 'metal');
  addCylinder(g, 0.14, 0.24, 0.75, 3.6, 3.1, -3.0, 0xf97316, 8, 0.6).rotation.z = Math.PI / 2;

  return g;
}

function buildAirport(): THREE.Group {
  const g = new THREE.Group();
  addPlinth(g, 17.0, 17.0);

  // Asphalt runway & center dashed markings along Z axis
  addBox(g, 6.2, 0.24, 15.8, -3.8, 0.18, 0, 0x333840, 0.92, 'plain');
  for (let rz = -6.0; rz <= 6.0; rz += 2.4) {
    addBox(g, 0.32, 0.05, 1.25, -3.8, 0.31, rz, 0xf8fafc, 0.7);
  }
  // Runway edge approach lights
  for (let rz = -7.0; rz <= 7.0; rz += 3.5) {
    addCylinder(g, 0.12, 0.14, 0.24, -6.65, 0.24, rz, 0x38bdf8, 6, 0.3, 'lamp');
    addCylinder(g, 0.12, 0.14, 0.24, -0.95, 0.24, rz, 0xfbbf24, 6, 0.3, 'lamp');
  }

  // Apron helipad next to terminal
  addCylinder(g, 2.4, 2.4, 0.18, 5.2, 0.16, 5.2, 0x475569, 8, 0.85, 'stone');
  addBox(g, 0.28, 0.05, 1.4, 4.65, 0.27, 5.2, 0xfbbf24, 0.7);
  addBox(g, 0.28, 0.05, 1.4, 5.75, 0.27, 5.2, 0xfbbf24, 0.7);
  addBox(g, 1.1, 0.05, 0.28, 5.2, 0.27, 5.2, 0xfbbf24, 0.7);

  // Modern terminal hall + concourse glass + boarding jetway
  addBox(g, 5.8, 3.2, 8.8, 3.6, 1.72, -1.2, 0xf1f5f9, 0.72, 'wall');
  addBox(g, 6.4, 0.36, 9.4, 3.6, 3.45, -1.2, 0x0284c7, 0.45, 'metal');
  addBox(g, 0.2, 2.1, 7.6, 0.65, 1.5, -1.2, PALETTE.shopGlass, 0.22, 'windowCom');
  addBox(g, 1.6, 0.85, 0.75, 0.2, 1.65, -2.5, 0xe2e8f0, 0.55, 'metal');
  addBox(g, 1.6, 0.85, 0.75, 0.2, 1.65, 0.8, 0xe2e8f0, 0.55, 'metal');

  // Air traffic control tower + rotating radar dish
  addCylinder(g, 0.85, 1.25, 7.4, 5.6, 3.8, -5.6, 0xe2e8f0, 10, 0.65, 'wall');
  addCylinder(g, 1.55, 1.25, 1.2, 5.6, 7.9, -5.6, PALETTE.shopGlass, 10, 0.2, 'windowCom');
  addCylinder(g, 1.68, 1.55, 0.32, 5.6, 8.65, -5.6, 0x334155, 10, 0.55, 'metal');

  const radar = new THREE.Group();
  radar.position.set(5.6, 9.2, -5.6);
  addCylinder(radar, 0.1, 0.14, 0.75, 0, -0.15, 0, 0x94a3b8, 6, 0.5, 'metal');
  addBox(radar, 1.55, 0.42, 0.18, 0, 0.22, 0, 0xf8fafc, 0.45, 'metal');
  addBox(radar, 0.24, 0.24, 0.24, 0, 0.52, 0, 0xf43f5e, 0.3, 'lamp');
  g.add(radar);
  g.userData.yRotors = [radar];

  return g;
}

function buildSchool(): THREE.Group {
  const g = new THREE.Group();
  addPlinth(g, 9.2, 9.2);

  // Brick U-shaped school building + pitched roofs + clock gable
  addBox(g, 7.4, 3.4, 3.2, 0, 1.82, -1.6, 0xc9684d, 0.82, 'wall');
  addBox(g, 2.2, 3.2, 3.2, -2.6, 1.72, 1.4, 0xc9684d, 0.82, 'wall');
  addBox(g, 2.2, 3.2, 3.2, 2.6, 1.72, 1.4, 0xc9684d, 0.82, 'wall');
  addBox(g, 7.8, 0.32, 3.6, 0, 3.65, -1.6, 0x475569, 0.78, 'roof');
  addBox(g, 2.5, 0.28, 3.5, -2.6, 3.42, 1.4, 0x475569, 0.78, 'roof');
  addBox(g, 2.5, 0.28, 3.5, 2.6, 3.42, 1.4, 0x475569, 0.78, 'roof');

  // Entrance clock tower + bell cupola
  addBox(g, 1.55, 5.2, 1.55, 0, 2.7, -0.35, 0xe7dfd3, 0.78, 'wall');
  addCylinder(g, 0.12, 0.95, 1.35, 0, 5.95, -0.35, 0x475569, 4, 0.75);
  addCylinder(g, 0.38, 0.38, 0.12, 0, 4.45, 0.45, 0xfef9c3, 12, 0.3, 'lamp').rotation.x = Math.PI / 2;

  // Front courtyard basketball court
  addBox(g, 2.8, 0.08, 3.2, 0, 0.12, 1.9, 0x3b82f6, 0.85, 'plain');
  addBox(g, 4.6, 0.95, 0.16, 0, 2.1, -0.02, PALETTE.windowGlass, 0.28);

  return g;
}

function buildUniversity(): THREE.Group {
  const g = new THREE.Group();
  addPlinth(g, 12.6, 12.6);

  // Grand collegiate quad: main library hall + side academic wings
  addBox(g, 9.6, 4.8, 4.2, 0, 2.52, -2.4, 0xe8dfd1, 0.82, 'wall');
  addBox(g, 2.8, 4.0, 5.2, -3.6, 2.12, 2.1, 0xd8cfc2, 0.82, 'wall');
  addBox(g, 2.8, 4.0, 5.2, 3.6, 2.12, 2.1, 0xd8cfc2, 0.82, 'wall');
  addBox(g, 10.0, 0.36, 4.6, 0, 5.05, -2.4, 0x5c3a32, 0.75, 'roof');
  addBox(g, 3.1, 0.32, 5.5, -3.6, 4.25, 2.1, 0x5c3a32, 0.75, 'roof');
  addBox(g, 3.1, 0.32, 5.5, 3.6, 4.25, 2.1, 0x5c3a32, 0.75, 'roof');

  // Copper central rotunda dome & classical colonnade
  addCylinder(g, 1.9, 2.0, 1.35, 0, 5.8, -2.2, 0xf1ece1, 14, 0.75, 'wall');
  const dome = new THREE.Mesh(
    new THREE.SphereGeometry(1.9, 28, 18, 0, Math.PI * 2, 0, Math.PI / 2),
    getMat(0x2a9d8f, 0.45, 0.25, 'metal'),
  );
  dome.position.set(0, 6.45, -2.2);
  dome.castShadow = true;
  g.add(dome);
  addCylinder(g, 0.1, 0.14, 1.1, 0, 8.65, -2.2, 0xe9bf5a, 8, 0.35, 'metal');

  for (const cx of [-1.4, -0.5, 0.5, 1.4]) {
    addCylinder(g, 0.18, 0.22, 3.2, cx, 1.72, -0.05, 0xf5efe2, 8, 0.8);
  }
  addBox(g, 4.2, 0.08, 4.2, 0, 0.12, 2.4, 0x86efac, 0.9);
  addCivicBush(g, -1.6, 0.12, 3.2, 0.52);
  addCivicBush(g, 1.6, 0.12, 3.2, 0.52);

  return g;
}

function buildHospital(): THREE.Group {
  const g = new THREE.Group();
  addPlinth(g, 10.8, 10.8);

  // Main medical tower + emergency ambulance wing
  addBox(g, 6.4, 6.4, 5.8, -1.5, 3.32, -0.8, 0xf8fafc, 0.7, 'wall');
  addBox(g, 3.8, 2.8, 6.8, 3.1, 1.52, 0.4, 0xe2e8f0, 0.75, 'wall');
  addBox(g, 6.7, 0.3, 6.1, -1.5, 6.62, -0.8, 0x94a3b8, 0.65, 'metal');
  addBox(g, 4.1, 0.28, 7.1, 3.1, 3.0, 0.4, 0x0284c7, 0.6, 'metal');

  // Glass ER canopy & ribbon windows
  addBox(g, 3.4, 0.22, 1.4, 3.1, 1.85, 4.2, 0xef4444, 0.6);
  addBox(g, 2.4, 1.5, 0.16, 3.1, 0.85, 3.82, PALETTE.shopGlass, 0.24, 'windowCom');
  for (const wy of [2.0, 3.7, 5.3]) {
    addBox(g, 4.8, 0.95, 0.16, -1.5, wy, 2.12, PALETTE.shopGlass, 0.24, 'windowCom');
  }

  // Glowing Red Cross facade emblem + rooftop medical helipad
  addBox(g, 1.15, 0.32, 0.16, -1.5, 5.2, 2.18, 0xef4444, 0.3, 'lamp');
  addBox(g, 0.32, 1.15, 0.16, -1.5, 5.2, 2.18, 0xef4444, 0.3, 'lamp');
  addCylinder(g, 1.85, 1.85, 0.12, -1.5, 6.82, 0, 0x334155, 12, 0.85, 'stone');
  addBox(g, 0.22, 0.04, 1.1, -1.9, 6.9, 0, 0xfbbf24, 0.6);
  addBox(g, 0.22, 0.04, 1.1, -1.1, 6.9, 0, 0xfbbf24, 0.6);
  addBox(g, 0.85, 0.04, 0.22, -1.5, 6.9, 0, 0xfbbf24, 0.6);

  return g;
}

function buildStadium(): THREE.Group {
  const g = new THREE.Group();
  addPlinth(g, 14.2, 14.2);

  // Outer stepped arena bowl + lush green pitch + white field lines
  addCylinder(g, 6.6, 5.8, 3.2, 0, 1.72, 0, 0xd8d2c5, 16, 0.82, 'wall');
  addCylinder(g, 6.9, 6.6, 0.45, 0, 3.45, 0, 0x0ea5e9, 16, 0.55, 'metal');
  addCylinder(g, 4.9, 4.9, 0.4, 0, 0.3, 0, 0x4ca854, 16, 0.9);
  addBox(g, 4.4, 0.05, 6.2, 0, 0.52, 0, 0x62be63, 0.9);
  addBox(g, 4.6, 0.06, 0.14, 0, 0.55, 0, 0xf8fafc, 0.7);
  addCylinder(g, 1.0, 1.0, 0.06, 0, 0.55, 0, 0xf8fafc, 16, 0.7);

  // Four glowing stadium floodlight towers
  for (const [fx, fz] of [
    [-4.8, -4.8],
    [4.8, -4.8],
    [-4.8, 4.8],
    [4.8, 4.8],
  ] as const) {
    addCylinder(g, 0.16, 0.22, 6.2, fx, 3.2, fz, 0x475569, 8, 0.55, 'metal');
    addBox(g, 1.1, 0.55, 0.35, fx, 6.35, fz, 0xfef08a, 0.2, 'lamp').lookAt(0, 1, 0);
  }

  return g;
}

function buildCityHall(): THREE.Group {
  const g = new THREE.Group();
  addPlinth(g, 11.6, 11.6);

  // Monumental stone civic palace + flanking wings + stepped entrance stairs
  addBox(g, 9.6, 4.2, 5.2, 0, 2.22, -0.6, 0xf1ece1, 0.78, 'wall');
  addBox(g, 4.6, 2.1, 3.6, 0, 5.25, -0.6, 0xe8e0d2, 0.78, 'wall');
  addBox(g, 9.9, 0.32, 5.5, 0, 4.42, -0.6, 0x5c646d, 0.72, 'roof');

  // Grand portico columns + stairs facing +Z
  addBox(g, 4.8, 0.45, 1.6, 0, 0.32, 2.5, 0xd6cfc2, 0.88, 'stone');
  for (const px of [-1.8, -0.9, 0.9, 1.8]) {
    addCylinder(g, 0.2, 0.24, 3.8, px, 2.25, 2.2, 0xfaf6ee, 8, 0.8);
  }
  addBox(g, 4.4, 0.42, 1.3, 0, 4.25, 2.2, 0xe2dacb, 0.8, 'wall');

  // Golden civic dome + cupola spire
  addCylinder(g, 1.55, 1.65, 1.5, 0, 6.95, -0.6, 0xf5efe2, 14, 0.75, 'wall');
  const dome = new THREE.Mesh(
    new THREE.SphereGeometry(1.55, 28, 18, 0, Math.PI * 2, 0, Math.PI / 2),
    getMat(0xe9bf5a, 0.35, 0.4, 'metal'),
  );
  dome.position.set(0, 7.65, -0.6);
  dome.castShadow = true;
  g.add(dome);
  addCylinder(g, 0.08, 0.14, 1.5, 0, 9.8, -0.6, 0xfef08a, 8, 0.3, 'lamp');

  // Flagpoles flanking entrance
  for (const fx of [-3.6, 3.6]) {
    addCylinder(g, 0.06, 0.08, 3.6, fx, 1.9, 3.4, 0xe2e8f0, 6, 0.5, 'metal');
    addBox(g, 0.75, 0.48, 0.08, fx + 0.38, 3.35, 3.4, 0xd95f52, 0.7);
  }

  return g;
}

function buildSkyscraper(): THREE.Group {
  const g = new THREE.Group();
  addPlinth(g, 11.2, 11.2);

  // Grand marble atrium podium
  addBox(g, 9.8, 3.6, 9.8, 0, 1.92, 0, 0xd8d2c5, 0.78, 'stone');
  addBox(g, 6.4, 2.5, 0.2, 0, 1.35, 4.92, PALETTE.shopGlass, 0.2, 'windowCom');
  addBox(g, 7.2, 0.3, 1.6, 0, 2.85, 5.4, 0x334155, 0.5, 'metal');

  // Four stacked Taipei-101 inspired tiered curtain-wall glass modules
  const tiers = [
    { w: 7.4, h: 4.8, y: 6.1 },
    { w: 6.2, h: 4.6, y: 10.8 },
    { w: 5.0, h: 4.4, y: 15.3 },
    { w: 3.9, h: 4.2, y: 19.6 },
  ];
  for (const tier of tiers) {
    addBox(g, tier.w, tier.h, tier.w, 0, tier.y, 0, PALETTE.shopGlass, 0.22, 'windowCom');
    // Structural chamfer mullions & glowing sky-lobby belt
    addBox(g, tier.w + 0.45, 0.42, tier.w + 0.45, 0, tier.y + tier.h * 0.5, 0, 0x38bdf8, 0.35, 'lamp');
    for (const sx of [-1, 1]) {
      for (const sz of [-1, 1]) {
        addBox(
          g,
          0.35,
          tier.h + 0.1,
          0.35,
          sx * (tier.w * 0.5 - 0.1),
          tier.y,
          sz * (tier.w * 0.5 - 0.1),
          0xcbd5e1,
          0.4,
          'metal',
        );
      }
    }
  }

  // Rooftop observation deck + spire + red aviation beacon
  addCylinder(g, 1.45, 1.85, 1.2, 0, 22.3, 0, 0xe2e8f0, 8, 0.5, 'metal');
  addCylinder(g, 0.08, 0.28, 5.4, 0, 25.6, 0, 0xf8fafc, 8, 0.4, 'metal');
  addBox(g, 0.28, 0.28, 0.28, 0, 28.4, 0, 0xf43f5e, 0.2, 'lamp');

  return g;
}

function buildTwinSkyscrapers(): THREE.Group {
  const g = new THREE.Group();
  addPlinth(g, 13.0, 11.4);

  // Shared plaza podium
  addBox(g, 12.0, 2.4, 9.6, 0, 1.32, 0, 0xe2e8f0, 0.72, 'wall');
  addBox(g, 8.6, 1.7, 0.18, 0, 0.95, 4.82, PALETTE.shopGlass, 0.22, 'windowCom');

  // Twin slender towers
  for (const tx of [-3.4, 3.4]) {
    addBox(g, 4.4, 18.6, 4.4, tx, 2.5 + 9.3, 0, PALETTE.shopGlass, 0.2, 'windowCom');
    for (const sx of [-2.22, 2.22]) {
      addBox(g, 0.26, 18.8, 4.55, tx + sx, 2.5 + 9.3, 0, 0xd8dee6, 0.45, 'metal');
    }
    for (const fy of [6.5, 11.0, 15.5, 20.0]) {
      addBox(g, 4.6, 0.24, 4.6, tx, fy, 0, 0x334155, 0.5, 'metal');
    }
    addCylinder(g, 1.4, 1.85, 1.6, tx, 21.8, 0, 0xcbd5e1, 8, 0.4, 'metal');
    addCylinder(g, 0.06, 0.18, 4.2, tx, 24.6, 0, 0xf8fafc, 8, 0.35, 'metal');
    addBox(g, 0.24, 0.24, 0.24, tx, 26.8, 0, 0x38bdf8, 0.25, 'lamp');
  }

  // Dramatic high-altitude illuminated skybridge linking the twin towers
  addBox(g, 3.0, 1.8, 2.4, 0, 14.8, 0, PALETTE.shopGlass, 0.22, 'windowCom');
  addBox(g, 3.2, 0.28, 2.6, 0, 13.85, 0, 0xfbbf24, 0.3, 'lamp');
  addBox(g, 3.2, 0.28, 2.6, 0, 15.8, 0, 0x334155, 0.5, 'metal');

  return g;
}

function buildShop(): THREE.Group {
  const g = new THREE.Group();
  addPlinth(g, 6.8, 6.8);

  // Main boutique storefront building & terracotta parapet
  addBox(g, 6.0, 3.2, 4.6, 0, 1.68, -0.3, 0xf6efe4, 0.84, 'wall');
  addBox(g, 6.3, 0.34, 4.9, 0, 3.4, -0.3, 0xc85a48, 0.78, 'roof');
  addBox(g, 6.4, 0.16, 5.0, 0, 3.62, -0.3, 0x475569, 0.7, 'metal');

  // Wide glowing display window + wooden entrance door
  addBox(g, 4.6, 1.75, 0.18, 0, 1.05, 2.02, PALETTE.shopGlass, 0.24, 'windowCom');
  addBox(g, 1.05, 1.75, 0.22, -1.45, 0.98, 2.04, PALETTE.doorWood, 0.8);

  // Coral-and-cream striped angled awning
  for (let i = 0; i < 5; i++) {
    const ax = -2.0 + i * 1.0;
    const stripeColor = i % 2 === 0 ? 0xe05a47 : 0xfaf4e8;
    const aw = addBox(g, 0.98, 0.16, 1.1, ax, 2.25, 2.45, stripeColor, 0.65);
    aw.rotation.x = 0.28;
  }

  // Sidewalk planter boxes & outdoor display stand
  for (const px of [-2.45, 2.45]) {
    addBox(g, 0.75, 0.34, 0.55, px, 0.25, 2.65, 0x8d6346, 0.88);
    addCivicBush(g, px, 0.42, 2.65, 0.3);
  }
  addBox(g, 1.5, 0.58, 0.75, 1.45, 0.37, 2.55, 0xb88b62, 0.85);
  addBox(g, 0.55, 0.22, 0.55, 1.15, 0.74, 2.55, 0xf97316, 0.65);
  addBox(g, 0.55, 0.22, 0.55, 1.75, 0.74, 2.55, 0x22c55e, 0.65);

  // Glowing rooftop boutique signboard & side blade sign
  addBox(g, 2.6, 0.72, 0.24, 0, 4.05, 1.55, 0xfb923c, 0.3, 'lamp');
  addBox(g, 0.18, 1.35, 0.55, -3.15, 2.5, 1.4, 0xfbbf24, 0.3, 'lamp');

  return g;
}

function buildConvenienceStore(): THREE.Group {
  const g = new THREE.Group();
  addPlinth(g, 7.0, 7.0);

  // Crisp modern white convenience mart body
  addBox(g, 6.2, 3.1, 4.8, 0, 1.63, -0.35, 0xf8fafc, 0.76, 'wall');
  addBox(g, 6.35, 0.22, 4.95, 0, 3.45, -0.35, 0x475569, 0.68, 'metal');
  // Rooftop HVAC unit
  addBox(g, 1.5, 0.58, 1.0, -1.5, 3.85, -1.0, 0x94a3b8, 0.58, 'metal');

  // Iconic tri-color horizontal fascia bands (orange / emerald / red)
  addBox(g, 6.45, 0.28, 4.95, 0, 2.75, -0.35, 0xf97316, 0.5);
  addBox(g, 6.45, 0.28, 4.95, 0, 3.03, -0.35, 0x10b981, 0.5);
  addBox(g, 6.45, 0.22, 4.95, 0, 3.28, -0.35, 0xef4444, 0.5);

  // Wrap-around illuminated floor-to-ceiling glass storefront
  addBox(g, 4.8, 1.95, 0.16, 0.2, 1.08, 2.08, PALETTE.shopGlass, 0.2, 'windowCom');
  addBox(g, 0.16, 1.95, 2.8, 3.12, 1.08, 0.2, PALETTE.shopGlass, 0.2, 'windowCom');

  // Automatic door canopy & illuminated entrance frame
  addBox(g, 2.1, 0.22, 0.9, -1.35, 2.28, 2.42, 0x10b981, 0.45, 'metal');
  addBox(g, 1.55, 1.95, 0.2, -1.35, 1.08, 2.1, 0xe0f2fe, 0.22, 'windowCom');

  // Glowing 24H rooftop lightbox & roadside illuminated pylon
  addBox(g, 2.8, 0.78, 0.28, 0, 3.92, 1.85, 0xfef08a, 0.25, 'lamp');
  addBox(g, 0.55, 4.2, 0.45, -3.1, 2.18, 2.75, 0x334155, 0.55, 'metal');
  addBox(g, 0.65, 1.15, 0.52, -3.1, 3.85, 2.75, 0x10b981, 0.28, 'lamp');

  // Sidewalk vending machine, ATM kiosk & bench
  addBox(g, 0.78, 1.55, 0.55, 2.45, 0.86, 2.38, 0x0ea5e9, 0.45, 'metal');
  addBox(g, 0.56, 0.85, 0.08, 2.45, 1.05, 2.66, 0xe0f2fe, 0.25, 'lamp');
  addBox(g, 0.65, 1.45, 0.5, 1.55, 0.81, 2.38, 0x334155, 0.55, 'metal');
  addBox(g, 1.3, 0.36, 0.44, -1.3, 0.26, 2.85, 0x9c6b43, 0.85);

  return g;
}

function buildCableCarStation(): THREE.Group {
  const g = new THREE.Group();
  // Deep stone foundation pier so stations placed on mountain slopes sit firmly in terrain
  addBox(g, 8.2, 3.0, 7.8, 0, -1.5, 0, 0x787166, 0.94, 'stone');
  addPlinth(g, 8.0, 7.6);

  // Alpine timber-and-stone passenger hall
  addBox(g, 6.2, 3.0, 4.4, 0, 1.6, -1.1, 0xf5efe2, 0.8, 'wall');
  addBox(g, 6.5, 0.32, 4.7, 0, 3.22, -1.1, 0x3b4d5e, 0.65, 'metal');
  // Panoramic lobby glass & glowing entrance lights
  addBox(g, 4.8, 1.9, 0.2, 0, 1.35, 1.12, PALETTE.shopGlass, 0.22, 'windowCom');
  addBox(g, 2.2, 0.28, 0.9, 0, 2.6, 1.45, 0xe11d48, 0.45, 'metal');
  addBox(g, 0.35, 1.6, 0.25, -2.5, 1.1, 1.2, 0xffd27d, 0.3, 'lamp');
  addBox(g, 0.35, 1.6, 0.25, 2.5, 1.1, 1.2, 0xffd27d, 0.3, 'lamp');

  // Elevated boarding platform & steel cableway portal gantry
  addBox(g, 5.4, 0.35, 4.2, 0, 3.55, 0.6, 0x94a3b8, 0.72, 'metal');
  for (const sx of [-2.2, 2.2]) {
    addCylinder(g, 0.22, 0.28, 7.2, sx, 3.6, 0.8, 0x475569, 16, 0.5, 'metal');
    addCylinder(g, 0.18, 0.24, 4.2, sx, 5.4, -0.8, 0x64748b, 16, 0.5, 'metal');
  }
  // Overhead drive wheelhouse canopy & red/orange bullwheel
  addBox(g, 5.2, 0.68, 4.4, 0, 7.8, 0.2, 0x334155, 0.5, 'metal');
  addBox(g, 5.4, 0.18, 4.6, 0, 8.22, 0.2, 0xe11d48, 0.42, 'metal');
  addCylinder(g, 1.45, 1.45, 0.22, 0, 7.4, 0.6, 0xd97706, 24, 0.4, 'metal');
  addCylinder(g, 0.32, 0.32, 0.5, 0, 7.4, 0.6, 0x1e293b, 16, 0.4, 'metal');
  // Station beacon
  addBox(g, 0.45, 0.32, 0.45, 0, 8.48, 0.2, 0x38bdf8, 0.25, 'lamp');

  return g;
}

export function createCivicMesh(type: ServiceType): THREE.Group {
  switch (type) {
    case 'power':
      return buildWindPower();
    case 'power_solar':
      return buildSolarPower();
    case 'power_coal':
      return buildCoalPower();
    case 'power_hydro':
      return buildHydroPower();
    case 'power_nuclear':
      return buildNuclearPower();
    case 'water':
      return buildWaterTower();
    case 'water_treatment':
      return buildWaterTreatment();
    case 'desalination_plant':
      return buildDesalinationPlant();
    case 'water_well':
      return buildWaterWell();
    case 'incinerator':
      return buildIncinerator();
    case 'bus_stop':
      return buildBusStop();
    case 'metro_station':
      return buildMetroStation();
    case 'ferry_pier':
      return buildFerryPier();
    case 'cable_car_station':
      return buildCableCarStation();
    case 'helipad':
      return buildHelipad();
    case 'airport':
      return buildAirport();
    case 'fire':
      return buildFireStation();
    case 'police':
      return buildPoliceStation();
    case 'clinic':
      return buildClinic();
    case 'hospital':
      return buildHospital();
    case 'school':
      return buildSchool();
    case 'university':
      return buildUniversity();
    case 'stadium':
      return buildStadium();
    case 'city_hall':
      return buildCityHall();
    case 'skyscraper':
      return buildSkyscraper();
    case 'skyscraper_twin':
      return buildTwinSkyscrapers();
    case 'shop':
      return buildShop();
    case 'convenience_store':
      return buildConvenienceStore();
    case 'park':
      return buildPark();
  }
}
