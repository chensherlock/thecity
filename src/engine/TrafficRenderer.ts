import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/examples/jsm/geometries/RoundedBoxGeometry.js';
import { externalModels } from '../assets/ExternalModelLibrary';
import { mergeGeometriesSimple } from '../assets/GeoUtils';
import { PALETTE } from '../assets/Palette';
import type { TerrainData } from '../sim/TerrainData';
import type { TrafficSystem, Vehicle, VehicleKind } from '../sim/traffic/TrafficSystem';
import { getRoadDeckY } from './RoadMeshBuilder';

function lerpAngle(a: number, b: number, t: number): number {
  let diff = b - a;
  while (diff > Math.PI) diff -= Math.PI * 2;
  while (diff < -Math.PI) diff += Math.PI * 2;
  return a + diff * t;
}

function makeBoxGeo(
  w: number,
  h: number,
  d: number,
  x: number,
  y: number,
  z: number,
): THREE.BufferGeometry {
  const minDim = Math.min(w, h, d);
  const geo =
    minDim >= 0.12
      ? new RoundedBoxGeometry(w, h, d, 3, Math.min(0.14, minDim * 0.24))
      : new THREE.BoxGeometry(w, h, d);
  geo.translate(x, y, z);
  return geo;
}

function makeWheelPairGeo(zOffset: number, radius = 0.28, halfTrack = 0.78): THREE.BufferGeometry[] {
  const makeOne = (xPos: number) => {
    const tire = new THREE.CylinderGeometry(radius, radius, 0.22, 20);
    tire.rotateZ(Math.PI / 2);
    tire.translate(xPos, radius, zOffset);
    return tire;
  };
  return [makeOne(-halfTrack), makeOne(halfTrack)];
}

function createHeadlightBeamTexture(): THREE.CanvasTexture | null {
  if (typeof document === 'undefined') return null;
  const w = 128;
  const h = 256;
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;

  const img = ctx.createImageData(w, h);
  const data = img.data;
  for (let py = 0; py < h; py++) {
    // py = h - 1 -> v = 0 (at headlamp), py = 0 -> v = 1 (far forward tip)
    const v = 1 - py / (h - 1);
    const axial = Math.pow(Math.max(0, 1 - v), 1.45) * (0.28 + 0.72 * Math.min(1, v * 10));
    for (let px = 0; px < w; px++) {
      const u = (px / (w - 1)) * 2 - 1; // -1..1 across beam width
      const lateral = Math.pow(Math.max(0, 1 - Math.abs(u)), 1.85);
      const alpha = Math.max(0, Math.min(1, axial * lateral));
      const idx = (py * w + px) * 4;
      data[idx] = 255;
      data[idx + 1] = 247;
      data[idx + 2] = 205;
      data[idx + 3] = Math.round(alpha * 255);
    }
  }
  ctx.putImageData(img, 0, 0);

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.needsUpdate = true;
  return tex;
}

function buildBeamFanGeo(
  centerXStart: number,
  centerXEnd: number,
  halfWStart: number,
  halfWEnd: number,
  zStart: number,
  zEnd: number,
  yStart: number,
  yEnd: number,
): THREE.BufferGeometry {
  const segZ = 4;
  const positions: number[] = [];
  const uvs: number[] = [];
  const indices: number[] = [];

  for (let iz = 0; iz <= segZ; iz++) {
    const v = iz / segZ;
    const cx = centerXStart + (centerXEnd - centerXStart) * v;
    const hw = halfWStart + (halfWEnd - halfWStart) * v;
    const z = zStart + (zEnd - zStart) * v;
    const y = yStart + (yEnd - yStart) * v;

    positions.push(cx - hw, y, z, cx + hw, y, z);
    uvs.push(0, v, 1, v);
  }

  for (let iz = 0; iz < segZ; iz++) {
    const a = iz * 2;
    const b = a + 1;
    const c = a + 2;
    const d = a + 3;
    indices.push(a, c, b, b, c, d);
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geo.setIndex(indices);
  geo.computeVertexNormals();
  return geo;
}

function buildDualHeadlightBeamGeometry(): THREE.BufferGeometry {
  // Distinct left & right diverging beams with a clean dark gap in the center
  const left = buildBeamFanGeo(-0.52, -0.76, 0.14, 0.54, 1.66, 5.75, 0.34, 0.08);
  const right = buildBeamFanGeo(0.52, 0.76, 0.14, 0.54, 1.66, 5.75, 0.34, 0.08);
  return mergeGeometriesSimple([left, right]);
}

function buildSingleHeadlightBeamGeometry(): THREE.BufferGeometry {
  return buildBeamFanGeo(0, 0, 0.11, 0.44, 0.95, 3.85, 0.36, 0.08);
}

/**
 * Instanced 3D renderer for detailed low-poly vehicles (sedans, hatchbacks, SUVs, taxis,
 * motorcycles, bicycles, tanker trucks, garbage trucks, buses, metro trains, emergency fleet)
 * with cylindrical tires, bumpers, cabin glass, taillights, dual-beam headlights, and
 * cantilevered intersection traffic lights.
 */
export class TrafficRenderer {
  public readonly group = new THREE.Group();

  private readonly carBodyGeo: THREE.BufferGeometry;
  private readonly carCabinGeo: THREE.BufferGeometry;
  private readonly carWheelGeo: THREE.BufferGeometry;
  private readonly suvBodyGeo: THREE.BufferGeometry;
  private readonly suvCabinGeo: THREE.BufferGeometry;
  private readonly taxiSignGeo: THREE.BufferGeometry;
  private readonly truckCabGeo: THREE.BufferGeometry;
  private readonly truckCargoGeo: THREE.BufferGeometry;
  private readonly tankerBarrelGeo: THREE.BufferGeometry;
  private readonly garbageHopperGeo: THREE.BufferGeometry;
  private readonly truckWheelGeo: THREE.BufferGeometry;
  private readonly motoBodyGeo: THREE.BufferGeometry;
  private readonly motoWheelGeo: THREE.BufferGeometry;
  private readonly motoRiderGeo: THREE.BufferGeometry;
  private readonly bikeFrameGeo: THREE.BufferGeometry;
  private readonly bikeWheelGeo: THREE.BufferGeometry;
  private readonly bikeRiderGeo: THREE.BufferGeometry;
  private readonly fireBodyGeo: THREE.BufferGeometry;
  private readonly fireDetailGeo: THREE.BufferGeometry;
  private readonly fireBeaconGeo: THREE.BufferGeometry;
  private readonly policeBaseGeo: THREE.BufferGeometry;
  private readonly policeTopGeo: THREE.BufferGeometry;
  private readonly policeGlassGeo: THREE.BufferGeometry;
  private readonly policeBeaconLGeo: THREE.BufferGeometry;
  private readonly policeBeaconRGeo: THREE.BufferGeometry;
  private readonly ambBodyGeo: THREE.BufferGeometry;
  private readonly ambGlassGeo: THREE.BufferGeometry;
  private readonly ambCrossGeo: THREE.BufferGeometry;
  private readonly ambBeaconGeo: THREE.BufferGeometry;
  private readonly busBodyGeo: THREE.BufferGeometry;
  private readonly busGlassGeo: THREE.BufferGeometry;
  private readonly busWheelGeo: THREE.BufferGeometry;
  private readonly metroBodyGeo: THREE.BufferGeometry;
  private readonly metroGlassGeo: THREE.BufferGeometry;
  private readonly metroStripeGeo: THREE.BufferGeometry;
  private readonly tailLightGeo: THREE.BufferGeometry;
  private readonly headlightGeo: THREE.BufferGeometry;
  private readonly singleHeadlightGeo: THREE.BufferGeometry;
  private readonly headlampGeo: THREE.BufferGeometry;
  private readonly headlightTex: THREE.CanvasTexture | null;
  private readonly poleGeo: THREE.BufferGeometry;
  private readonly lightGeo: THREE.SphereGeometry;
  private readonly externalVehicleMeshes = new Map<
    string,
    { kind: VehicleKind; group: THREE.Group }
  >();

  private readonly vehicleMat: THREE.MeshStandardMaterial;
  private readonly cabinMat: THREE.MeshStandardMaterial;
  private readonly darkMat: THREE.MeshStandardMaterial;
  private readonly cargoMat: THREE.MeshStandardMaterial;
  private readonly tankerMat: THREE.MeshStandardMaterial;
  private readonly taxiSignMat: THREE.MeshStandardMaterial;
  private readonly svcTopMat: THREE.MeshStandardMaterial;
  private readonly policeGlossMat: THREE.MeshStandardMaterial;
  private readonly policeWhiteMat: THREE.MeshStandardMaterial;
  private readonly ambWhiteMat: THREE.MeshStandardMaterial;
  private readonly ambRedMat: THREE.MeshStandardMaterial;
  private readonly metroStripeMat: THREE.MeshStandardMaterial;
  private readonly signalLightMat: THREE.MeshBasicMaterial;
  private readonly tailLightMat: THREE.MeshBasicMaterial;
  private readonly headlightMat: THREE.MeshBasicMaterial;
  private readonly headlampMat: THREE.MeshBasicMaterial;

  private carBodyMesh: THREE.InstancedMesh;
  private carCabinMesh: THREE.InstancedMesh;
  private carWheelMesh: THREE.InstancedMesh;
  private suvBodyMesh: THREE.InstancedMesh;
  private suvCabinMesh: THREE.InstancedMesh;
  private suvWheelMesh: THREE.InstancedMesh;
  private taxiSignMesh: THREE.InstancedMesh;
  private truckCabMesh: THREE.InstancedMesh;
  private truckCargoMesh: THREE.InstancedMesh;
  private tankerBarrelMesh: THREE.InstancedMesh;
  private garbageHopperMesh: THREE.InstancedMesh;
  private truckWheelMesh: THREE.InstancedMesh;
  private motoBodyMesh: THREE.InstancedMesh;
  private motoWheelMesh: THREE.InstancedMesh;
  private motoRiderMesh: THREE.InstancedMesh;
  private bikeFrameMesh: THREE.InstancedMesh;
  private bikeWheelMesh: THREE.InstancedMesh;
  private bikeRiderMesh: THREE.InstancedMesh;
  private fireBodyMesh: THREE.InstancedMesh;
  private fireDetailMesh: THREE.InstancedMesh;
  private fireBeaconMesh: THREE.InstancedMesh;
  private fireWheelMesh: THREE.InstancedMesh;
  private policeBaseMesh: THREE.InstancedMesh;
  private policeTopMesh: THREE.InstancedMesh;
  private policeGlassMesh: THREE.InstancedMesh;
  private policeBeaconLMesh: THREE.InstancedMesh;
  private policeBeaconRMesh: THREE.InstancedMesh;
  private policeWheelMesh: THREE.InstancedMesh;
  private ambBodyMesh: THREE.InstancedMesh;
  private ambGlassMesh: THREE.InstancedMesh;
  private ambCrossMesh: THREE.InstancedMesh;
  private ambBeaconMesh: THREE.InstancedMesh;
  private ambWheelMesh: THREE.InstancedMesh;
  private busBodyMesh: THREE.InstancedMesh;
  private busGlassMesh: THREE.InstancedMesh;
  private busWheelMesh: THREE.InstancedMesh;
  private metroBodyMesh: THREE.InstancedMesh;
  private metroGlassMesh: THREE.InstancedMesh;
  private metroStripeMesh: THREE.InstancedMesh;
  private tailLightMesh: THREE.InstancedMesh;
  private headlightMesh: THREE.InstancedMesh;
  private singleHeadlightMesh: THREE.InstancedMesh;
  private headlampMesh: THREE.InstancedMesh;
  private signalPoleMesh: THREE.InstancedMesh;
  private signalLightMesh: THREE.InstancedMesh;

  private vehicleCapacity = 256;
  private svcCapacity = 64;
  private transitCapacity = 48;
  private signalCapacity = 128;

  private readonly dummy = new THREE.Object3D();
  private readonly tmpColor = new THREE.Color();

  constructor() {
    // 1) Sculpted sedan/hatchback body (chassis + hood + trunk + roof cap)
    this.carBodyGeo = mergeGeometriesSimple([
      makeBoxGeo(1.74, 0.44, 3.22, 0, 0.48, 0),
      makeBoxGeo(1.66, 0.16, 1.05, 0, 0.72, 1.02),
      makeBoxGeo(1.64, 0.14, 0.78, 0, 0.7, -1.16),
      makeBoxGeo(1.28, 0.08, 1.38, 0, 1.24, -0.18),
    ]);

    // Tapered glass greenhouse + front grille trim
    this.carCabinGeo = mergeGeometriesSimple([
      makeBoxGeo(1.42, 0.46, 1.64, 0, 0.98, -0.16),
      makeBoxGeo(1.18, 0.18, 0.08, 0, 0.48, 1.62),
    ]);

    // 4 cylindrical wheels + bumpers
    this.carWheelGeo = mergeGeometriesSimple([
      ...makeWheelPairGeo(1.02, 0.27, 0.8),
      ...makeWheelPairGeo(-1.02, 0.27, 0.8),
      makeBoxGeo(1.78, 0.16, 0.14, 0, 0.32, 1.63),
      makeBoxGeo(1.78, 0.16, 0.14, 0, 0.32, -1.63),
    ]);

    // 1b) SUV (taller 2-box body + full rear cabin + twin roof rack rails)
    this.suvBodyGeo = mergeGeometriesSimple([
      makeBoxGeo(1.86, 0.56, 3.52, 0, 0.58, 0),
      makeBoxGeo(1.76, 0.22, 1.06, 0, 0.88, 1.12),
      makeBoxGeo(1.66, 0.1, 2.26, 0, 1.46, -0.42),
    ]);
    this.suvCabinGeo = mergeGeometriesSimple([
      makeBoxGeo(1.62, 0.54, 2.18, 0, 1.16, -0.42),
      makeBoxGeo(1.24, 0.2, 0.08, 0, 0.56, 1.77),
      makeBoxGeo(0.08, 0.09, 1.85, -0.62, 1.54, -0.45),
      makeBoxGeo(0.08, 0.09, 1.85, 0.62, 1.54, -0.45),
    ]);

    // 1c) Rooftop TAXI illuminated sign
    this.taxiSignGeo = makeBoxGeo(0.58, 0.2, 0.28, 0, 1.38, 0.05);

    // 2) Detailed truck cab (cab + windshield visor + grille + flatbed frame)
    this.truckCabGeo = mergeGeometriesSimple([
      makeBoxGeo(1.86, 1.08, 1.36, 0, 0.86, 1.34),
      makeBoxGeo(1.74, 0.36, 0.12, 0, 1.12, 2.02),
      makeBoxGeo(1.52, 0.22, 4.45, 0, 0.36, -0.15),
    ]);

    // Ribbed cargo container + side rails
    this.truckCargoGeo = mergeGeometriesSimple([
      makeBoxGeo(1.98, 1.54, 3.05, 0, 1.18, -0.86),
      makeBoxGeo(2.04, 0.12, 3.1, 0, 1.94, -0.86),
      makeBoxGeo(2.04, 0.12, 3.1, 0, 0.46, -0.86),
    ]);

    // 2b) Smooth Cylindrical Fuel Tanker Barrel + top hatches
    const tankMain = new THREE.CapsuleGeometry(0.84, 2.15, 10, 22);
    tankMain.rotateX(Math.PI / 2);
    tankMain.scale(1.04, 0.94, 1.0);
    tankMain.translate(0, 1.24, -0.92);
    const hatch1 = new THREE.CylinderGeometry(0.22, 0.24, 0.16, 14);
    hatch1.translate(0, 2.06, -0.2);
    const hatch2 = new THREE.CylinderGeometry(0.22, 0.24, 0.16, 14);
    hatch2.translate(0, 2.06, -1.5);
    this.tankerBarrelGeo = mergeGeometriesSimple([
      tankMain,
      hatch1,
      hatch2,
      makeBoxGeo(1.38, 0.18, 2.9, 0, 0.54, -0.9),
    ]);

    // 2c) Dedicated Hydraulic Garbage Compactor Hopper + sloped rear loader
    const loaderSlope = makeBoxGeo(1.92, 0.92, 0.85, 0, 1.02, -2.08);
    loaderSlope.rotateX(0.38);
    loaderSlope.translate(0, 0.32, 0);
    this.garbageHopperGeo = mergeGeometriesSimple([
      makeBoxGeo(1.96, 1.46, 2.45, 0, 1.16, -0.62),
      loaderSlope,
      makeBoxGeo(0.28, 0.22, 0.28, 0, 1.5, 1.35),
    ]);

    // 6 truck tires (front axle + dual rear axles) + front bumper
    this.truckWheelGeo = mergeGeometriesSimple([
      ...makeWheelPairGeo(1.45, 0.32, 0.86),
      ...makeWheelPairGeo(-0.52, 0.32, 0.88),
      ...makeWheelPairGeo(-1.42, 0.32, 0.88),
      makeBoxGeo(1.92, 0.18, 0.16, 0, 0.36, 2.08),
    ]);

    // 2d) Motorcycle (fairing + tank + seat) + inline wheels + helmeted rider
    this.motoBodyGeo = mergeGeometriesSimple([
      makeBoxGeo(0.34, 0.38, 1.42, 0, 0.58, 0),
      makeBoxGeo(0.42, 0.42, 0.45, 0, 0.78, 0.56),
      makeBoxGeo(0.56, 0.08, 0.1, 0, 0.96, 0.46),
    ]);
    const motoFW = new THREE.CylinderGeometry(0.28, 0.28, 0.14, 16);
    motoFW.rotateZ(Math.PI / 2);
    motoFW.translate(0, 0.28, 0.64);
    const motoRW = new THREE.CylinderGeometry(0.28, 0.28, 0.16, 16);
    motoRW.rotateZ(Math.PI / 2);
    motoRW.translate(0, 0.28, -0.62);
    this.motoWheelGeo = mergeGeometriesSimple([motoFW, motoRW]);
    const motoTorso = new THREE.CapsuleGeometry(0.18, 0.36, 6, 10);
    motoTorso.rotateX(0.35);
    motoTorso.translate(0, 1.05, -0.05);
    const motoHelmet = new THREE.SphereGeometry(0.18, 12, 10);
    motoHelmet.translate(0, 1.42, 0.08);
    this.motoRiderGeo = mergeGeometriesSimple([motoTorso, motoHelmet]);

    // 2e) Bicycle (slim frame + handlebars + thin torus tires + cyclist)
    const downTube = new THREE.CylinderGeometry(0.035, 0.035, 0.72, 8);
    downTube.rotateX(Math.PI / 3);
    downTube.translate(0, 0.56, 0.25);
    const seatTube = new THREE.CylinderGeometry(0.035, 0.035, 0.58, 8);
    seatTube.rotateX(-0.2);
    seatTube.translate(0, 0.62, -0.15);
    const fork = new THREE.CylinderGeometry(0.03, 0.03, 0.68, 8);
    fork.rotateX(-0.22);
    fork.translate(0, 0.62, 0.46);
    this.bikeFrameGeo = mergeGeometriesSimple([
      downTube,
      seatTube,
      fork,
      makeBoxGeo(0.46, 0.05, 0.06, 0, 0.94, 0.38),
      makeBoxGeo(0.16, 0.06, 0.22, 0, 0.9, -0.2),
    ]);
    const bikeFW = new THREE.TorusGeometry(0.29, 0.035, 8, 18);
    bikeFW.rotateY(Math.PI / 2);
    bikeFW.translate(0, 0.29, 0.54);
    const bikeRW = new THREE.TorusGeometry(0.29, 0.035, 8, 18);
    bikeRW.rotateY(Math.PI / 2);
    bikeRW.translate(0, 0.29, -0.52);
    this.bikeWheelGeo = mergeGeometriesSimple([bikeFW, bikeRW]);
    const bikeTorso = new THREE.CapsuleGeometry(0.14, 0.32, 6, 10);
    bikeTorso.rotateX(0.42);
    bikeTorso.translate(0, 1.12, -0.05);
    const bikeHelmet = new THREE.SphereGeometry(0.14, 12, 10);
    bikeHelmet.translate(0, 1.44, 0.1);
    this.bikeRiderGeo = mergeGeometriesSimple([bikeTorso, bikeHelmet]);

    // 3) Dedicated Emergency Vehicles: Fire Truck, Police Cruiser, Ambulance
    // 3a) Fire Truck: long bright red cab + equipment body + silver aerial ladder + red lightbar
    this.fireBodyGeo = mergeGeometriesSimple([
      makeBoxGeo(2.02, 1.24, 1.5, 0, 0.96, 1.48), // front cab
      makeBoxGeo(2.06, 1.22, 3.1, 0, 0.95, -0.78), // rear pump/hose body
      makeBoxGeo(1.88, 0.24, 0.14, 0, 0.44, 2.26), // heavy bumper
    ]);
    const ladderRailL = makeBoxGeo(0.11, 0.14, 3.4, -0.34, 1.88, -0.55);
    const ladderRailR = makeBoxGeo(0.11, 0.14, 3.4, 0.34, 1.88, -0.55);
    const ladderRungs: THREE.BufferGeometry[] = [];
    for (let r = -1.95; r <= 0.95; r += 0.48) {
      ladderRungs.push(makeBoxGeo(0.66, 0.08, 0.08, 0, 1.88, r));
    }
    this.fireDetailGeo = mergeGeometriesSimple([
      makeBoxGeo(2.1, 0.2, 4.45, 0, 0.72, -0.02), // white side livery stripe
      makeBoxGeo(1.78, 0.48, 0.12, 0, 1.22, 2.24), // windshield
      ladderRailL,
      ladderRailR,
      ...ladderRungs,
    ]);
    this.fireBeaconGeo = mergeGeometriesSimple([
      makeBoxGeo(0.45, 0.24, 0.34, -0.45, 1.72, 1.55),
      makeBoxGeo(0.45, 0.24, 0.34, 0.45, 1.72, 1.55),
    ]);

    // 3b) Police Cruiser: sculpted glossy black/white interceptor + tinted windows + push bar + spoiler + split LED lightbar
    this.policeBaseGeo = mergeGeometriesSimple([
      makeBoxGeo(1.82, 0.44, 1.24, 0, 0.5, 1.12), // sculpted black front hood & fenders
      makeBoxGeo(1.72, 0.16, 0.88, 0, 0.74, 1.08), // raised hood contour
      makeBoxGeo(1.82, 0.46, 1.12, 0, 0.5, -1.16), // black rear trunk & fenders
      makeBoxGeo(1.68, 0.14, 0.72, 0, 0.74, -1.2), // rear decklid
      makeBoxGeo(1.52, 0.08, 0.22, 0, 0.9, -1.58), // pursuit rear spoiler
      makeBoxGeo(1.06, 0.34, 0.18, 0, 0.48, 1.78), // heavy front push bar
      makeBoxGeo(0.08, 0.28, 0.14, -0.44, 0.48, 1.84), // push bar upright L
      makeBoxGeo(0.08, 0.28, 0.14, 0.44, 0.48, 1.84), // push bar upright R
      makeBoxGeo(0.22, 0.12, 0.14, -0.96, 0.86, 0.45), // side mirror L
      makeBoxGeo(0.22, 0.12, 0.14, 0.96, 0.86, 0.45), // side mirror R
    ]);
    this.policeGlassGeo = mergeGeometriesSimple([
      makeBoxGeo(1.5, 0.44, 1.62, 0, 0.98, -0.14), // tinted wraparound cabin greenhouse
      makeBoxGeo(1.26, 0.18, 0.08, 0, 0.52, 1.75), // front radiator grille
    ]);
    this.policeTopGeo = mergeGeometriesSimple([
      makeBoxGeo(1.86, 0.48, 1.38, 0, 0.52, -0.06), // glossy white middle doors
      makeBoxGeo(1.4, 0.12, 1.44, 0, 1.25, -0.14), // glossy white roof cap
      makeBoxGeo(1.06, 0.07, 0.22, 0, 1.34, -0.06), // lightbar mount rail
    ]);
    this.policeBeaconLGeo = mergeGeometriesSimple([
      makeBoxGeo(0.48, 0.19, 0.28, -0.28, 1.44, -0.06),
      makeBoxGeo(0.24, 0.1, 0.1, -0.46, 0.96, -1.04), // rear deck flasher L
    ]);
    this.policeBeaconRGeo = mergeGeometriesSimple([
      makeBoxGeo(0.48, 0.19, 0.28, 0.28, 1.44, -0.06),
      makeBoxGeo(0.24, 0.1, 0.1, 0.46, 0.96, -1.04), // rear deck flasher R
    ]);

    // 3c) Ambulance: detailed glossy medical van + tinted cab/rear windows + AC unit + step bumper + 3D crosses + LED lightbars
    this.ambBodyGeo = mergeGeometriesSimple([
      makeBoxGeo(1.94, 0.72, 1.36, 0, 0.68, 1.38), // front cab lower body
      makeBoxGeo(1.82, 0.34, 0.72, 0, 0.94, 1.64), // sloped hood
      makeBoxGeo(1.82, 0.14, 0.92, 0, 1.54, 1.18), // cab roof
      makeBoxGeo(2.08, 1.52, 2.84, 0, 1.12, -0.66), // tall medical box compartment
      makeBoxGeo(1.24, 0.22, 1.05, 0, 1.98, -0.95), // rooftop medical AC unit
      makeBoxGeo(2.06, 0.16, 0.28, 0, 0.34, -2.14), // rear diamond-plate step bumper
      makeBoxGeo(0.22, 0.18, 0.14, -1.04, 1.06, 1.48), // side mirror L
      makeBoxGeo(0.22, 0.18, 0.14, 1.04, 1.06, 1.48), // side mirror R
    ]);
    this.ambGlassGeo = mergeGeometriesSimple([
      makeBoxGeo(1.74, 0.46, 0.88, 0, 1.28, 1.24), // cab tinted windshield & side windows
      makeBoxGeo(0.56, 0.44, 0.08, -0.44, 1.42, -2.09), // rear left door window
      makeBoxGeo(0.56, 0.44, 0.08, 0.44, 1.42, -2.09), // rear right door window
      makeBoxGeo(1.32, 0.22, 0.08, 0, 0.56, 2.08), // front grille
    ]);
    this.ambCrossGeo = mergeGeometriesSimple([
      makeBoxGeo(2.12, 0.22, 2.86, 0, 0.74, -0.66), // wraparound reflective red stripe
      makeBoxGeo(1.98, 0.14, 1.38, 0, 0.7, 1.38), // front cab red stripe
      // Side 3D red crosses (both left/right faces)
      makeBoxGeo(2.14, 0.64, 0.22, 0, 1.34, -0.66),
      makeBoxGeo(2.14, 0.22, 0.64, 0, 1.34, -0.66),
      // Rear door medical cross
      makeBoxGeo(0.42, 0.14, 0.08, 0, 0.98, -2.1),
      makeBoxGeo(0.14, 0.42, 0.08, 0, 0.98, -2.1),
      // Roof medical cross
      makeBoxGeo(0.78, 0.08, 0.24, 0, 1.9, -0.18),
      makeBoxGeo(0.24, 0.08, 0.78, 0, 1.9, -0.18),
    ]);
    this.ambBeaconGeo = mergeGeometriesSimple([
      makeBoxGeo(1.36, 0.2, 0.3, 0, 1.96, 0.58), // front roof LED lightbar
      makeBoxGeo(0.32, 0.16, 0.18, -0.82, 1.88, -2.02), // rear corner flasher L
      makeBoxGeo(0.32, 0.16, 0.18, 0.82, 1.88, -2.02), // rear corner flasher R
    ]);

    // 3b) City Bus (elongated body + panoramic windows + rooftop AC + 4 wheels)
    this.busBodyGeo = mergeGeometriesSimple([
      makeBoxGeo(1.98, 1.44, 5.4, 0, 1.04, 0),
      makeBoxGeo(1.3, 0.22, 2.2, 0, 1.86, -0.3),
    ]);
    this.busGlassGeo = mergeGeometriesSimple([
      makeBoxGeo(2.02, 0.56, 4.6, 0, 1.32, 0.1),
      makeBoxGeo(1.78, 0.62, 0.12, 0, 1.3, 2.72),
    ]);
    this.busWheelGeo = mergeGeometriesSimple([
      ...makeWheelPairGeo(1.65, 0.34, 0.9),
      ...makeWheelPairGeo(-1.65, 0.34, 0.9),
    ]);

    // 3c) 3-car Streamlined Metro Trainset
    this.metroBodyGeo = mergeGeometriesSimple([
      makeBoxGeo(2.08, 1.52, 3.45, 0, 0.96, 3.8),
      makeBoxGeo(2.08, 1.52, 3.55, 0, 0.96, 0),
      makeBoxGeo(2.08, 1.52, 3.45, 0, 0.96, -3.8),
      makeBoxGeo(1.45, 0.24, 9.8, 0, 1.82, 0),
    ]);
    this.metroGlassGeo = mergeGeometriesSimple([
      makeBoxGeo(2.12, 0.54, 2.9, 0, 1.18, 3.8),
      makeBoxGeo(2.12, 0.54, 3.0, 0, 1.18, 0),
      makeBoxGeo(2.12, 0.54, 2.9, 0, 1.18, -3.8),
      makeBoxGeo(1.76, 0.65, 0.14, 0, 1.15, 5.54),
      makeBoxGeo(1.76, 0.65, 0.14, 0, 1.15, -5.54),
    ]);
    this.metroStripeGeo = mergeGeometriesSimple([
      makeBoxGeo(2.13, 0.2, 11.06, 0, 0.66, 0),
    ]);

    // Compact rear brake light bar for all vehicles
    this.tailLightGeo = mergeGeometriesSimple([
      makeBoxGeo(0.32, 0.14, 0.08, -0.58, 0.56, -1.62),
      makeBoxGeo(0.32, 0.14, 0.08, 0.58, 0.56, -1.62),
    ]);

    this.headlightGeo = buildDualHeadlightBeamGeometry();
    this.singleHeadlightGeo = buildSingleHeadlightBeamGeometry();
    const lampL = new THREE.SphereGeometry(0.11, 10, 8);
    lampL.translate(-0.52, 0.48, 1.66);
    const lampR = new THREE.SphereGeometry(0.11, 10, 8);
    lampR.translate(0.52, 0.48, 1.66);
    this.headlampGeo = mergeGeometriesSimple([lampL, lampR]);
    this.headlightTex = createHeadlightBeamTexture();

    // 4) Cantilevered intersection traffic signal mast + 3-aspect hood box
    // Pole stands on the right-hand sidewalk; arm cantilevers laterally (+X = left) over incoming lanes,
    // with visors and lights facing -Z (toward approaching drivers).
    const mastPole = new THREE.CylinderGeometry(0.11, 0.15, 3.9, 18);
    mastPole.translate(0, 1.95, 0);
    const mastBase = new THREE.CylinderGeometry(0.24, 0.28, 0.32, 18);
    mastBase.translate(0, 0.16, 0);
    const armBeam = makeBoxGeo(1.65, 0.14, 0.14, 0.78, 3.72, 0);
    const signalBox = makeBoxGeo(0.42, 0.96, 0.36, 1.48, 3.65, 0);
    const visorTop = makeBoxGeo(0.44, 0.06, 0.22, 1.48, 4.02, -0.2);
    const visorMid = makeBoxGeo(0.44, 0.06, 0.22, 1.48, 3.7, -0.2);
    const visorBot = makeBoxGeo(0.44, 0.06, 0.22, 1.48, 3.38, -0.2);
    this.poleGeo = mergeGeometriesSimple([
      mastBase,
      mastPole,
      armBeam,
      signalBox,
      visorTop,
      visorMid,
      visorBot,
    ]);

    this.lightGeo = new THREE.SphereGeometry(0.22, 18, 14);

    this.vehicleMat = new THREE.MeshStandardMaterial({
      color: 0xffffff,
      roughness: 0.44,
      metalness: 0.12,
      flatShading: false,
    });
    this.cabinMat = new THREE.MeshStandardMaterial({
      color: 0x354859,
      roughness: 0.24,
      metalness: 0.18,
      flatShading: false,
    });
    this.darkMat = new THREE.MeshStandardMaterial({
      color: 0x2b2f35,
      roughness: 0.88,
      metalness: 0.08,
      flatShading: false,
    });
    this.cargoMat = new THREE.MeshStandardMaterial({
      color: 0xffffff,
      roughness: 0.78,
      flatShading: false,
    });
    this.tankerMat = new THREE.MeshStandardMaterial({
      color: 0xe2e8f0,
      roughness: 0.22,
      metalness: 0.62,
      flatShading: false,
    });
    this.taxiSignMat = new THREE.MeshStandardMaterial({
      color: 0xfef08a,
      emissive: 0xfbbf24,
      emissiveIntensity: 0.45,
      roughness: 0.3,
      flatShading: false,
    });
    this.svcTopMat = new THREE.MeshStandardMaterial({
      color: 0xffffff,
      roughness: 0.55,
      flatShading: false,
    });
    this.policeGlossMat = new THREE.MeshStandardMaterial({
      color: 0xffffff,
      roughness: 0.22,
      metalness: 0.42,
      flatShading: false,
    });
    this.policeWhiteMat = new THREE.MeshStandardMaterial({
      color: 0xffffff,
      roughness: 0.26,
      metalness: 0.16,
      flatShading: false,
    });
    this.ambWhiteMat = new THREE.MeshStandardMaterial({
      color: 0xffffff,
      roughness: 0.24,
      metalness: 0.16,
      flatShading: false,
    });
    this.ambRedMat = new THREE.MeshStandardMaterial({
      color: 0xffffff,
      emissive: 0x7f1d1d,
      emissiveIntensity: 0.2,
      roughness: 0.3,
      metalness: 0.14,
      flatShading: false,
    });
    this.metroStripeMat = new THREE.MeshStandardMaterial({
      color: 0x0ea5e9,
      roughness: 0.42,
      metalness: 0.15,
      flatShading: false,
    });
    this.signalLightMat = new THREE.MeshBasicMaterial({
      color: 0xffffff,
    });
    this.tailLightMat = new THREE.MeshBasicMaterial({
      color: 0xef4444,
    });
    this.headlightMat = new THREE.MeshBasicMaterial({
      color: 0xfff5cc,
      map: this.headlightTex ?? undefined,
      transparent: true,
      opacity: 0,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      side: THREE.DoubleSide,
    });
    this.headlampMat = new THREE.MeshBasicMaterial({
      color: 0xfffbeb,
      transparent: true,
      opacity: 0,
    });

    this.carBodyMesh = this.makeInstanced(this.carBodyGeo, this.vehicleMat, this.vehicleCapacity, true);
    this.carCabinMesh = this.makeInstanced(this.carCabinGeo, this.cabinMat, this.vehicleCapacity, true);
    this.carWheelMesh = this.makeInstanced(this.carWheelGeo, this.darkMat, this.vehicleCapacity, false);
    this.suvBodyMesh = this.makeInstanced(this.suvBodyGeo, this.vehicleMat, this.vehicleCapacity, true);
    this.suvCabinMesh = this.makeInstanced(this.suvCabinGeo, this.cabinMat, this.vehicleCapacity, true);
    this.suvWheelMesh = this.makeInstanced(this.carWheelGeo, this.darkMat, this.vehicleCapacity, false);
    this.taxiSignMesh = this.makeInstanced(this.taxiSignGeo, this.taxiSignMat, this.vehicleCapacity, false);
    this.truckCabMesh = this.makeInstanced(this.truckCabGeo, this.vehicleMat, this.vehicleCapacity, true);
    this.truckCargoMesh = this.makeInstanced(this.truckCargoGeo, this.cargoMat, this.vehicleCapacity, true);
    this.tankerBarrelMesh = this.makeInstanced(this.tankerBarrelGeo, this.tankerMat, this.vehicleCapacity, true);
    this.garbageHopperMesh = this.makeInstanced(this.garbageHopperGeo, this.cargoMat, this.vehicleCapacity, true);
    this.truckWheelMesh = this.makeInstanced(this.truckWheelGeo, this.darkMat, this.vehicleCapacity, false);
    this.motoBodyMesh = this.makeInstanced(this.motoBodyGeo, this.vehicleMat, this.vehicleCapacity, true);
    this.motoWheelMesh = this.makeInstanced(this.motoWheelGeo, this.darkMat, this.vehicleCapacity, false);
    this.motoRiderMesh = this.makeInstanced(this.motoRiderGeo, this.svcTopMat, this.vehicleCapacity, true);
    this.bikeFrameMesh = this.makeInstanced(this.bikeFrameGeo, this.vehicleMat, this.vehicleCapacity, true);
    this.bikeWheelMesh = this.makeInstanced(this.bikeWheelGeo, this.darkMat, this.vehicleCapacity, false);
    this.bikeRiderMesh = this.makeInstanced(this.bikeRiderGeo, this.svcTopMat, this.vehicleCapacity, true);
    this.fireBodyMesh = this.makeInstanced(this.fireBodyGeo, this.vehicleMat, this.svcCapacity, true);
    this.fireDetailMesh = this.makeInstanced(this.fireDetailGeo, this.svcTopMat, this.svcCapacity, true);
    this.fireBeaconMesh = this.makeInstanced(this.fireBeaconGeo, this.signalLightMat, this.svcCapacity, false);
    this.fireWheelMesh = this.makeInstanced(this.truckWheelGeo, this.darkMat, this.svcCapacity, false);
    this.policeBaseMesh = this.makeInstanced(this.policeBaseGeo, this.policeGlossMat, this.svcCapacity, true);
    this.policeTopMesh = this.makeInstanced(this.policeTopGeo, this.policeWhiteMat, this.svcCapacity, true);
    this.policeGlassMesh = this.makeInstanced(this.policeGlassGeo, this.cabinMat, this.svcCapacity, false);
    this.policeBeaconLMesh = this.makeInstanced(this.policeBeaconLGeo, this.signalLightMat, this.svcCapacity, false);
    this.policeBeaconRMesh = this.makeInstanced(this.policeBeaconRGeo, this.signalLightMat, this.svcCapacity, false);
    this.policeWheelMesh = this.makeInstanced(this.carWheelGeo, this.darkMat, this.svcCapacity, false);
    this.ambBodyMesh = this.makeInstanced(this.ambBodyGeo, this.ambWhiteMat, this.svcCapacity, true);
    this.ambGlassMesh = this.makeInstanced(this.ambGlassGeo, this.cabinMat, this.svcCapacity, false);
    this.ambCrossMesh = this.makeInstanced(this.ambCrossGeo, this.ambRedMat, this.svcCapacity, false);
    this.ambBeaconMesh = this.makeInstanced(this.ambBeaconGeo, this.signalLightMat, this.svcCapacity, false);
    this.ambWheelMesh = this.makeInstanced(this.carWheelGeo, this.darkMat, this.svcCapacity, false);
    this.busBodyMesh = this.makeInstanced(this.busBodyGeo, this.vehicleMat, this.transitCapacity, true);
    this.busGlassMesh = this.makeInstanced(this.busGlassGeo, this.cabinMat, this.transitCapacity, false);
    this.busWheelMesh = this.makeInstanced(this.busWheelGeo, this.darkMat, this.transitCapacity, false);
    this.metroBodyMesh = this.makeInstanced(this.metroBodyGeo, this.svcTopMat, this.transitCapacity, true);
    this.metroGlassMesh = this.makeInstanced(this.metroGlassGeo, this.cabinMat, this.transitCapacity, false);
    this.metroStripeMesh = this.makeInstanced(this.metroStripeGeo, this.metroStripeMat, this.transitCapacity, false);
    this.tailLightMesh = this.makeInstanced(
      this.tailLightGeo,
      this.tailLightMat,
      this.vehicleCapacity * 2 + this.svcCapacity,
      false,
    );
    this.headlightMesh = this.makeInstanced(
      this.headlightGeo,
      this.headlightMat,
      this.vehicleCapacity + this.svcCapacity + this.transitCapacity,
      false,
    );
    this.headlightMesh.receiveShadow = false;
    this.singleHeadlightMesh = this.makeInstanced(
      this.singleHeadlightGeo,
      this.headlightMat,
      this.vehicleCapacity,
      false,
    );
    this.singleHeadlightMesh.receiveShadow = false;
    this.headlampMesh = this.makeInstanced(
      this.headlampGeo,
      this.headlampMat,
      this.vehicleCapacity + this.svcCapacity + this.transitCapacity,
      false,
    );
    this.headlampMesh.receiveShadow = false;

    this.signalPoleMesh = this.makeInstanced(this.poleGeo, this.darkMat, this.signalCapacity, true);
    this.signalLightMesh = this.makeInstanced(this.lightGeo, this.signalLightMat, this.signalCapacity, false);

    this.group.add(
      this.carBodyMesh,
      this.carCabinMesh,
      this.carWheelMesh,
      this.suvBodyMesh,
      this.suvCabinMesh,
      this.suvWheelMesh,
      this.taxiSignMesh,
      this.truckCabMesh,
      this.truckCargoMesh,
      this.tankerBarrelMesh,
      this.garbageHopperMesh,
      this.truckWheelMesh,
      this.motoBodyMesh,
      this.motoWheelMesh,
      this.motoRiderMesh,
      this.bikeFrameMesh,
      this.bikeWheelMesh,
      this.bikeRiderMesh,
      this.fireBodyMesh,
      this.fireDetailMesh,
      this.fireBeaconMesh,
      this.fireWheelMesh,
      this.policeBaseMesh,
      this.policeTopMesh,
      this.policeGlassMesh,
      this.policeBeaconLMesh,
      this.policeBeaconRMesh,
      this.policeWheelMesh,
      this.ambBodyMesh,
      this.ambGlassMesh,
      this.ambCrossMesh,
      this.ambBeaconMesh,
      this.ambWheelMesh,
      this.busBodyMesh,
      this.busGlassMesh,
      this.busWheelMesh,
      this.metroBodyMesh,
      this.metroGlassMesh,
      this.metroStripeMesh,
      this.tailLightMesh,
      this.headlightMesh,
      this.singleHeadlightMesh,
      this.headlampMesh,
      this.signalPoleMesh,
      this.signalLightMesh,
    );
  }

  private makeInstanced(
    geo: THREE.BufferGeometry,
    mat: THREE.Material,
    cap: number,
    castShadow: boolean,
  ): THREE.InstancedMesh {
    const inst = new THREE.InstancedMesh(geo, mat, cap);
    inst.count = 0;
    inst.frustumCulled = false;
    inst.castShadow = castShadow;
    inst.receiveShadow = true;
    const white = new THREE.Color(0xffffff);
    for (let i = 0; i < cap; i++) {
      inst.setColorAt(i, white);
    }
    if (inst.instanceColor) inst.instanceColor.needsUpdate = true;
    return inst;
  }

  public getInterpolatedPose(
    v: Vehicle,
    terrain: TerrainData,
    alpha: number,
  ): { x: number; y: number; z: number; angle: number; pitch: number } {
    const x = v.prevX + (v.x - v.prevX) * alpha;
    const z = v.prevZ + (v.z - v.prevZ) * alpha;
    const angle = lerpAngle(v.prevAngle, v.angle, alpha);
    const prevPitch = Number.isFinite(v.prevPitch) ? (v.prevPitch as number) : 0;
    const curPitch = Number.isFinite(v.pitch) ? (v.pitch as number) : 0;
    const pitch = prevPitch + (curPitch - prevPitch) * alpha;
    const rawY = v.prevY + (v.y - v.prevY) * alpha;
    const y = (Number.isFinite(rawY) ? rawY : getRoadDeckY(x, z, terrain)) + 0.085;
    return { x, y, z, angle, pitch };
  }

  public update(
    traffic: TrafficSystem,
    terrain: TerrainData,
    alpha: number,
    nightFactor = 0,
    elapsedSeconds = 0,
  ): void {
    const dummy = this.dummy;
    dummy.rotation.order = 'YXZ';
    const color = this.tmpColor;
    const showHeadlights = nightFactor > 0.08;
    this.headlightMat.opacity = showHeadlights ? Math.min(0.85, nightFactor * (this.headlightTex ? 0.72 : 0.35)) : 0;
    this.headlampMat.opacity = showHeadlights ? Math.min(1, 0.4 + nightFactor * 0.6) : 0;
    this.taxiSignMat.emissiveIntensity = 0.3 + nightFactor * 1.15;

    let carCount = 0;
    let suvCount = 0;
    let taxiSignCount = 0;
    let truckCabCount = 0;
    let truckCargoCount = 0;
    let tankerCount = 0;
    let garbageCount = 0;
    let motoCount = 0;
    let bikeCount = 0;
    let fireCount = 0;
    let policeCount = 0;
    let ambCount = 0;
    let busCount = 0;
    let metroCount = 0;
    let hlCount = 0;
    let singleHlCount = 0;
    let lampCount = 0;
    let tailCount = 0;
    const busPalette = [0xf59e0b, 0x10b981, 0x0ea5e9];
    const bikePalette = [0xef4444, 0x0ea5e9, 0x22c55e, 0xf59e0b, 0xa855f7, 0xec4899];
    const activeExternalIds = new Set<string>();

    for (const v of traffic.vehicles.values()) {
      const pose = this.getInterpolatedPose(v, terrain, alpha);
      const spawnScale = Math.min(1, 0.25 + v.ageSeconds * 2.5);
      const hex = PALETTE.vehicleColors[v.colorIndex % PALETTE.vehicleColors.length];
      color.setHex(hex);

      // Lateral curb offset for bicycles/motorcycles so cyclists ride closer to the right edge
      const curbOffset = v.kind === 'bicycle' ? 0.56 : v.kind === 'motorcycle' ? 0.2 : 0;
      const rightX = Math.cos(pose.angle);
      const rightZ = -Math.sin(pose.angle);
      const drawX = pose.x - rightX * curbOffset;
      const drawZ = pose.z - rightZ * curbOffset;

      if (showHeadlights && v.kind !== 'metro_train') {
        const isSingleBeam = v.kind === 'motorcycle' || v.kind === 'bicycle';
        if (isSingleBeam) {
          dummy.position.set(drawX, pose.y, drawZ);
          dummy.rotation.set(pose.pitch, pose.angle, 0);
          dummy.scale.setScalar(v.kind === 'bicycle' ? spawnScale * 0.72 : spawnScale);
          dummy.updateMatrix();
          if (singleHlCount < this.singleHeadlightMesh.instanceMatrix.count) {
            this.singleHeadlightMesh.setMatrixAt(singleHlCount++, dummy.matrix);
          }
        } else {
          const frontShift =
            v.kind === 'bus'
              ? 1.05
              : v.kind === 'truck' || v.kind === 'tanker_truck' || v.kind === 'garbage_truck'
                ? 0.42
                : v.kind === 'suv'
                  ? 0.14
                  : 0;
          const cosP = Math.cos(pose.pitch);
          dummy.position.set(
            drawX + Math.sin(pose.angle) * frontShift * cosP,
            pose.y - Math.sin(pose.pitch) * frontShift,
            drawZ + Math.cos(pose.angle) * frontShift * cosP,
          );
          dummy.rotation.set(pose.pitch, pose.angle, 0);
          dummy.scale.setScalar(spawnScale);
          dummy.updateMatrix();
          if (hlCount < this.headlightMesh.instanceMatrix.count) {
            this.headlightMesh.setMatrixAt(hlCount++, dummy.matrix);
          }
          if (lampCount < this.headlampMesh.instanceMatrix.count) {
            this.headlampMesh.setMatrixAt(lampCount++, dummy.matrix);
          }
        }
      }

      // Use downloaded CC0 GLB/GLTF 3D vehicle models when loaded (falls back to instanced meshes otherwise)
      if (externalModels.hasVehicleModel(v.kind)) {
        let entry = this.externalVehicleMeshes.get(v.id);
        if (!entry || entry.kind !== v.kind) {
          if (entry) {
            this.group.remove(entry.group);
          }
          const cloned = externalModels.cloneVehicleModel(v.kind);
          if (cloned) {
            cloned.rotation.order = 'YXZ';
            this.group.add(cloned);
            entry = { kind: v.kind, group: cloned };
            this.externalVehicleMeshes.set(v.id, entry);
          }
        }
        if (entry) {
          entry.group.rotation.order = 'YXZ';
          entry.group.position.set(drawX, pose.y, drawZ);
          entry.group.rotation.set(pose.pitch, pose.angle, 0);
          entry.group.scale.setScalar(spawnScale);
          activeExternalIds.add(v.id);
          continue;
        }
      }

      if (v.kind === 'metro_train') {
        if (metroCount >= this.transitCapacity) continue;
        dummy.position.set(pose.x, pose.y + 0.08, pose.z);
        dummy.rotation.set(pose.pitch, pose.angle, 0);
        dummy.scale.setScalar(spawnScale);
        dummy.updateMatrix();
        this.metroBodyMesh.setMatrixAt(metroCount, dummy.matrix);
        this.metroGlassMesh.setMatrixAt(metroCount, dummy.matrix);
        this.metroStripeMesh.setMatrixAt(metroCount, dummy.matrix);
        this.metroBodyMesh.setColorAt(metroCount, color.setHex(0xf1f5f9));
        metroCount += 1;
      } else if (v.kind === 'bus') {
        if (busCount >= this.transitCapacity) continue;
        dummy.position.set(pose.x, pose.y, pose.z);
        dummy.rotation.set(pose.pitch, pose.angle, 0);
        dummy.scale.setScalar(spawnScale);
        dummy.updateMatrix();
        this.busBodyMesh.setMatrixAt(busCount, dummy.matrix);
        this.busGlassMesh.setMatrixAt(busCount, dummy.matrix);
        this.busWheelMesh.setMatrixAt(busCount, dummy.matrix);
        this.busBodyMesh.setColorAt(busCount, color.setHex(busPalette[v.colorIndex % busPalette.length]));
        busCount += 1;
      } else if (v.kind === 'fire_truck') {
        if (fireCount >= this.svcCapacity) continue;
        dummy.position.set(pose.x, pose.y, pose.z);
        dummy.rotation.set(pose.pitch, pose.angle, 0);
        dummy.scale.setScalar(spawnScale);
        dummy.updateMatrix();
        this.fireBodyMesh.setMatrixAt(fireCount, dummy.matrix);
        this.fireDetailMesh.setMatrixAt(fireCount, dummy.matrix);
        this.fireBeaconMesh.setMatrixAt(fireCount, dummy.matrix);
        this.fireWheelMesh.setMatrixAt(fireCount, dummy.matrix);
        this.fireBodyMesh.setColorAt(fireCount, color.setHex(0xdc2626));
        this.fireDetailMesh.setColorAt(fireCount, color.setHex(0xe2e8f0));
        const flash = v.emergencyIncidentId
          ? Math.sin(elapsedSeconds * 16 + fireCount) > 0
            ? 0xff2222
            : 0xfef08a
          : 0xef4444;
        this.fireBeaconMesh.setColorAt(fireCount, color.setHex(flash));
        if (tailCount < this.vehicleCapacity * 2 + this.svcCapacity) {
          this.tailLightMesh.setMatrixAt(tailCount++, dummy.matrix);
        }
        fireCount += 1;
      } else if (v.kind === 'police_car') {
        if (policeCount >= this.svcCapacity) continue;
        dummy.position.set(pose.x, pose.y, pose.z);
        dummy.rotation.set(pose.pitch, pose.angle, 0);
        dummy.scale.setScalar(spawnScale);
        dummy.updateMatrix();
        this.policeBaseMesh.setMatrixAt(policeCount, dummy.matrix);
        this.policeTopMesh.setMatrixAt(policeCount, dummy.matrix);
        this.policeGlassMesh.setMatrixAt(policeCount, dummy.matrix);
        this.policeBeaconLMesh.setMatrixAt(policeCount, dummy.matrix);
        this.policeBeaconRMesh.setMatrixAt(policeCount, dummy.matrix);
        this.policeWheelMesh.setMatrixAt(policeCount, dummy.matrix);
        this.policeBaseMesh.setColorAt(policeCount, color.setHex(0x0f172a));
        this.policeTopMesh.setColorAt(policeCount, color.setHex(0xf8fafc));
        const flip = Math.sin(elapsedSeconds * 18 + policeCount) > 0;
        const active = Boolean(v.emergencyIncidentId);
        this.policeBeaconLMesh.setColorAt(policeCount, color.setHex(active && !flip ? 0xef4444 : 0x2563eb));
        this.policeBeaconRMesh.setColorAt(policeCount, color.setHex(active && flip ? 0x2563eb : 0xef4444));
        if (tailCount < this.vehicleCapacity * 2 + this.svcCapacity) {
          this.tailLightMesh.setMatrixAt(tailCount++, dummy.matrix);
        }
        policeCount += 1;
      } else if (v.kind === 'ambulance') {
        if (ambCount >= this.svcCapacity) continue;
        dummy.position.set(pose.x, pose.y, pose.z);
        dummy.rotation.set(pose.pitch, pose.angle, 0);
        dummy.scale.setScalar(spawnScale);
        dummy.updateMatrix();
        this.ambBodyMesh.setMatrixAt(ambCount, dummy.matrix);
        this.ambGlassMesh.setMatrixAt(ambCount, dummy.matrix);
        this.ambCrossMesh.setMatrixAt(ambCount, dummy.matrix);
        this.ambBeaconMesh.setMatrixAt(ambCount, dummy.matrix);
        this.ambWheelMesh.setMatrixAt(ambCount, dummy.matrix);
        this.ambBodyMesh.setColorAt(ambCount, color.setHex(0xf8fafc));
        this.ambCrossMesh.setColorAt(ambCount, color.setHex(0xe11d48));
        const flash = v.emergencyIncidentId
          ? Math.sin(elapsedSeconds * 15 + ambCount) > 0
            ? 0xef4444
            : 0xffffff
          : 0xef4444;
        this.ambBeaconMesh.setColorAt(ambCount, color.setHex(flash));
        if (tailCount < this.vehicleCapacity * 2 + this.svcCapacity) {
          this.tailLightMesh.setMatrixAt(tailCount++, dummy.matrix);
        }
        ambCount += 1;
      } else if (v.kind === 'truck' || v.kind === 'tanker_truck' || v.kind === 'garbage_truck') {
        if (truckCabCount >= this.vehicleCapacity) continue;
        dummy.position.set(drawX, pose.y, drawZ);
        dummy.rotation.set(pose.pitch, pose.angle, 0);
        dummy.scale.setScalar(spawnScale);
        dummy.updateMatrix();
        this.truckCabMesh.setMatrixAt(truckCabCount, dummy.matrix);
        this.truckWheelMesh.setMatrixAt(truckCabCount, dummy.matrix);

        if (v.kind === 'garbage_truck') {
          this.truckCabMesh.setColorAt(truckCabCount, color.setHex(0x16a34a));
          this.garbageHopperMesh.setMatrixAt(garbageCount, dummy.matrix);
          this.garbageHopperMesh.setColorAt(garbageCount, color.setHex(0xd9f99d));
          garbageCount += 1;
        } else if (v.kind === 'tanker_truck') {
          const tankerCabCols = [0xdc2626, 0x0284c7, 0xf97316, 0xe2e8f0];
          this.truckCabMesh.setColorAt(
            truckCabCount,
            color.setHex(tankerCabCols[v.colorIndex % tankerCabCols.length]),
          );
          this.tankerBarrelMesh.setMatrixAt(tankerCount, dummy.matrix);
          this.tankerBarrelMesh.setColorAt(tankerCount, color.setHex(0xf1f5f9));
          tankerCount += 1;
        } else {
          this.truckCabMesh.setColorAt(truckCabCount, color);
          this.truckCargoMesh.setMatrixAt(truckCargoCount, dummy.matrix);
          this.truckCargoMesh.setColorAt(truckCargoCount, color.setHex(PALETTE.truckCargo));
          truckCargoCount += 1;
        }
        truckCabCount += 1;
      } else if (v.kind === 'suv') {
        if (suvCount >= this.vehicleCapacity) continue;
        dummy.position.set(drawX, pose.y, drawZ);
        dummy.rotation.set(pose.pitch, pose.angle, 0);
        dummy.scale.set(spawnScale, spawnScale * 1.06, spawnScale);
        dummy.updateMatrix();
        this.suvBodyMesh.setMatrixAt(suvCount, dummy.matrix);
        this.suvCabinMesh.setMatrixAt(suvCount, dummy.matrix);
        this.suvWheelMesh.setMatrixAt(suvCount, dummy.matrix);
        this.suvBodyMesh.setColorAt(suvCount, color);
        if (tailCount < this.vehicleCapacity * 2 + this.svcCapacity) {
          this.tailLightMesh.setMatrixAt(tailCount++, dummy.matrix);
        }
        suvCount += 1;
      } else if (v.kind === 'motorcycle') {
        if (motoCount >= this.vehicleCapacity) continue;
        dummy.position.set(drawX, pose.y, drawZ);
        dummy.rotation.set(pose.pitch, pose.angle, 0);
        dummy.scale.setScalar(spawnScale);
        dummy.updateMatrix();
        this.motoBodyMesh.setMatrixAt(motoCount, dummy.matrix);
        this.motoWheelMesh.setMatrixAt(motoCount, dummy.matrix);
        this.motoRiderMesh.setMatrixAt(motoCount, dummy.matrix);
        this.motoBodyMesh.setColorAt(motoCount, color.setHex(bikePalette[v.colorIndex % bikePalette.length]));
        this.motoRiderMesh.setColorAt(motoCount, color.setHex(0x1e293b));
        motoCount += 1;
      } else if (v.kind === 'bicycle') {
        if (bikeCount >= this.vehicleCapacity) continue;
        dummy.position.set(drawX, pose.y, drawZ);
        dummy.rotation.set(pose.pitch, pose.angle, 0);
        dummy.scale.setScalar(spawnScale);
        dummy.updateMatrix();
        this.bikeFrameMesh.setMatrixAt(bikeCount, dummy.matrix);
        this.bikeWheelMesh.setMatrixAt(bikeCount, dummy.matrix);
        this.bikeRiderMesh.setMatrixAt(bikeCount, dummy.matrix);
        this.bikeFrameMesh.setColorAt(bikeCount, color.setHex(bikePalette[v.colorIndex % bikePalette.length]));
        this.bikeRiderMesh.setColorAt(bikeCount, color.setHex(bikePalette[(v.colorIndex + 2) % bikePalette.length]));
        bikeCount += 1;
      } else {
        if (carCount >= this.vehicleCapacity) continue;
        dummy.position.set(drawX, pose.y, drawZ);
        dummy.rotation.set(pose.pitch, pose.angle, 0);
        const zScale = v.kind === 'hatchback' ? 0.88 : 1.0;
        dummy.scale.set(spawnScale, spawnScale, spawnScale * zScale);
        dummy.updateMatrix();
        this.carBodyMesh.setMatrixAt(carCount, dummy.matrix);
        this.carCabinMesh.setMatrixAt(carCount, dummy.matrix);
        this.carWheelMesh.setMatrixAt(carCount, dummy.matrix);
        if (v.kind === 'taxi') {
          this.carBodyMesh.setColorAt(carCount, color.setHex(0xfacc15));
          this.taxiSignMesh.setMatrixAt(taxiSignCount++, dummy.matrix);
        } else {
          this.carBodyMesh.setColorAt(carCount, color);
        }
        if (tailCount < this.vehicleCapacity * 2 + this.svcCapacity) {
          this.tailLightMesh.setMatrixAt(tailCount++, dummy.matrix);
        }
        carCount += 1;
      }
    }

    // Remove external 3D vehicle meshes for despawned vehicles
    for (const [id, entry] of this.externalVehicleMeshes) {
      if (!activeExternalIds.has(id)) {
        this.group.remove(entry.group);
        this.externalVehicleMeshes.delete(id);
      }
    }

    this.carBodyMesh.count = carCount;
    this.carCabinMesh.count = carCount;
    this.carWheelMesh.count = carCount;
    this.suvBodyMesh.count = suvCount;
    this.suvCabinMesh.count = suvCount;
    this.suvWheelMesh.count = suvCount;
    this.taxiSignMesh.count = taxiSignCount;
    this.truckCabMesh.count = truckCabCount;
    this.truckCargoMesh.count = truckCargoCount;
    this.tankerBarrelMesh.count = tankerCount;
    this.garbageHopperMesh.count = garbageCount;
    this.truckWheelMesh.count = truckCabCount;
    this.motoBodyMesh.count = motoCount;
    this.motoWheelMesh.count = motoCount;
    this.motoRiderMesh.count = motoCount;
    this.bikeFrameMesh.count = bikeCount;
    this.bikeWheelMesh.count = bikeCount;
    this.bikeRiderMesh.count = bikeCount;
    this.fireBodyMesh.count = fireCount;
    this.fireDetailMesh.count = fireCount;
    this.fireBeaconMesh.count = fireCount;
    this.fireWheelMesh.count = fireCount;
    this.policeBaseMesh.count = policeCount;
    this.policeTopMesh.count = policeCount;
    this.policeGlassMesh.count = policeCount;
    this.policeBeaconLMesh.count = policeCount;
    this.policeBeaconRMesh.count = policeCount;
    this.policeWheelMesh.count = policeCount;
    this.ambBodyMesh.count = ambCount;
    this.ambGlassMesh.count = ambCount;
    this.ambCrossMesh.count = ambCount;
    this.ambBeaconMesh.count = ambCount;
    this.ambWheelMesh.count = ambCount;
    this.busBodyMesh.count = busCount;
    this.busGlassMesh.count = busCount;
    this.busWheelMesh.count = busCount;
    this.metroBodyMesh.count = metroCount;
    this.metroGlassMesh.count = metroCount;
    this.metroStripeMesh.count = metroCount;
    this.tailLightMesh.count = tailCount;
    this.headlightMesh.count = hlCount;
    this.singleHeadlightMesh.count = singleHlCount;
    this.headlampMesh.count = lampCount;

    if (hlCount > 0) this.headlightMesh.instanceMatrix.needsUpdate = true;
    if (singleHlCount > 0) this.singleHeadlightMesh.instanceMatrix.needsUpdate = true;
    if (lampCount > 0) this.headlampMesh.instanceMatrix.needsUpdate = true;
    if (tailCount > 0) this.tailLightMesh.instanceMatrix.needsUpdate = true;
    if (taxiSignCount > 0) this.taxiSignMesh.instanceMatrix.needsUpdate = true;

    if (carCount > 0) {
      this.carBodyMesh.instanceMatrix.needsUpdate = true;
      this.carCabinMesh.instanceMatrix.needsUpdate = true;
      this.carWheelMesh.instanceMatrix.needsUpdate = true;
      if (this.carBodyMesh.instanceColor) this.carBodyMesh.instanceColor.needsUpdate = true;
    }
    if (suvCount > 0) {
      this.suvBodyMesh.instanceMatrix.needsUpdate = true;
      this.suvCabinMesh.instanceMatrix.needsUpdate = true;
      this.suvWheelMesh.instanceMatrix.needsUpdate = true;
      if (this.suvBodyMesh.instanceColor) this.suvBodyMesh.instanceColor.needsUpdate = true;
    }
    if (truckCabCount > 0) {
      this.truckCabMesh.instanceMatrix.needsUpdate = true;
      this.truckWheelMesh.instanceMatrix.needsUpdate = true;
      if (this.truckCabMesh.instanceColor) this.truckCabMesh.instanceColor.needsUpdate = true;
    }
    if (truckCargoCount > 0) {
      this.truckCargoMesh.instanceMatrix.needsUpdate = true;
      if (this.truckCargoMesh.instanceColor) this.truckCargoMesh.instanceColor.needsUpdate = true;
    }
    if (tankerCount > 0) {
      this.tankerBarrelMesh.instanceMatrix.needsUpdate = true;
      if (this.tankerBarrelMesh.instanceColor) this.tankerBarrelMesh.instanceColor.needsUpdate = true;
    }
    if (garbageCount > 0) {
      this.garbageHopperMesh.instanceMatrix.needsUpdate = true;
      if (this.garbageHopperMesh.instanceColor) this.garbageHopperMesh.instanceColor.needsUpdate = true;
    }
    if (motoCount > 0) {
      this.motoBodyMesh.instanceMatrix.needsUpdate = true;
      this.motoWheelMesh.instanceMatrix.needsUpdate = true;
      this.motoRiderMesh.instanceMatrix.needsUpdate = true;
      if (this.motoBodyMesh.instanceColor) this.motoBodyMesh.instanceColor.needsUpdate = true;
      if (this.motoRiderMesh.instanceColor) this.motoRiderMesh.instanceColor.needsUpdate = true;
    }
    if (bikeCount > 0) {
      this.bikeFrameMesh.instanceMatrix.needsUpdate = true;
      this.bikeWheelMesh.instanceMatrix.needsUpdate = true;
      this.bikeRiderMesh.instanceMatrix.needsUpdate = true;
      if (this.bikeFrameMesh.instanceColor) this.bikeFrameMesh.instanceColor.needsUpdate = true;
      if (this.bikeRiderMesh.instanceColor) this.bikeRiderMesh.instanceColor.needsUpdate = true;
    }
    if (fireCount > 0) {
      this.fireBodyMesh.instanceMatrix.needsUpdate = true;
      this.fireDetailMesh.instanceMatrix.needsUpdate = true;
      this.fireBeaconMesh.instanceMatrix.needsUpdate = true;
      this.fireWheelMesh.instanceMatrix.needsUpdate = true;
      if (this.fireBodyMesh.instanceColor) this.fireBodyMesh.instanceColor.needsUpdate = true;
      if (this.fireDetailMesh.instanceColor) this.fireDetailMesh.instanceColor.needsUpdate = true;
      if (this.fireBeaconMesh.instanceColor) this.fireBeaconMesh.instanceColor.needsUpdate = true;
    }
    if (policeCount > 0) {
      this.policeBaseMesh.instanceMatrix.needsUpdate = true;
      this.policeTopMesh.instanceMatrix.needsUpdate = true;
      this.policeGlassMesh.instanceMatrix.needsUpdate = true;
      this.policeBeaconLMesh.instanceMatrix.needsUpdate = true;
      this.policeBeaconRMesh.instanceMatrix.needsUpdate = true;
      this.policeWheelMesh.instanceMatrix.needsUpdate = true;
      if (this.policeBaseMesh.instanceColor) this.policeBaseMesh.instanceColor.needsUpdate = true;
      if (this.policeTopMesh.instanceColor) this.policeTopMesh.instanceColor.needsUpdate = true;
      if (this.policeBeaconLMesh.instanceColor) this.policeBeaconLMesh.instanceColor.needsUpdate = true;
      if (this.policeBeaconRMesh.instanceColor) this.policeBeaconRMesh.instanceColor.needsUpdate = true;
    }
    if (ambCount > 0) {
      this.ambBodyMesh.instanceMatrix.needsUpdate = true;
      this.ambGlassMesh.instanceMatrix.needsUpdate = true;
      this.ambCrossMesh.instanceMatrix.needsUpdate = true;
      this.ambBeaconMesh.instanceMatrix.needsUpdate = true;
      this.ambWheelMesh.instanceMatrix.needsUpdate = true;
      if (this.ambBodyMesh.instanceColor) this.ambBodyMesh.instanceColor.needsUpdate = true;
      if (this.ambCrossMesh.instanceColor) this.ambCrossMesh.instanceColor.needsUpdate = true;
      if (this.ambBeaconMesh.instanceColor) this.ambBeaconMesh.instanceColor.needsUpdate = true;
    }
    if (busCount > 0) {
      this.busBodyMesh.instanceMatrix.needsUpdate = true;
      this.busGlassMesh.instanceMatrix.needsUpdate = true;
      this.busWheelMesh.instanceMatrix.needsUpdate = true;
      if (this.busBodyMesh.instanceColor) this.busBodyMesh.instanceColor.needsUpdate = true;
    }
    if (metroCount > 0) {
      this.metroBodyMesh.instanceMatrix.needsUpdate = true;
      this.metroGlassMesh.instanceMatrix.needsUpdate = true;
      this.metroStripeMesh.instanceMatrix.needsUpdate = true;
      if (this.metroBodyMesh.instanceColor) this.metroBodyMesh.instanceColor.needsUpdate = true;
    }

    // Update cantilevered traffic signals
    let sigCount = 0;
    for (const sig of traffic.signals.values()) {
      for (const arm of sig.armPositions) {
        if (sigCount >= this.signalCapacity) break;
        const groundY = Number.isFinite(arm.y) ? arm.y : getRoadDeckY(arm.x, arm.z, terrain);
        dummy.position.set(arm.x, groundY, arm.z);
        dummy.rotation.set(0, arm.angle, 0);
        dummy.scale.set(1, 1, 1);
        dummy.updateMatrix();
        this.signalPoleMesh.setMatrixAt(sigCount, dummy.matrix);

        // Position light bulb right on the driver-facing side of the cantilevered signal housing
        const sinA = Math.sin(arm.angle);
        const cosA = Math.cos(arm.angle);
        dummy.position.set(
          arm.x + cosA * 1.48 - sinA * 0.2,
          groundY + 3.68,
          arm.z - sinA * 1.48 - cosA * 0.2,
        );
        dummy.updateMatrix();
        this.signalLightMesh.setMatrixAt(sigCount, dummy.matrix);

        const state = traffic.getSignalState(sig.nodeId, arm.segmentId);
        color.setHex(
          state === 'green'
            ? PALETTE.signalGreen
            : state === 'yellow'
              ? PALETTE.signalYellow
              : PALETTE.signalRed,
        );
        this.signalLightMesh.setColorAt(sigCount, color);
        sigCount += 1;
      }
    }

    this.signalPoleMesh.count = sigCount;
    this.signalLightMesh.count = sigCount;
    if (sigCount > 0) {
      this.signalPoleMesh.instanceMatrix.needsUpdate = true;
      this.signalLightMesh.instanceMatrix.needsUpdate = true;
      if (this.signalLightMesh.instanceColor) this.signalLightMesh.instanceColor.needsUpdate = true;
    }
  }

  public dispose(): void {
    this.carBodyGeo.dispose();
    this.carCabinGeo.dispose();
    this.carWheelGeo.dispose();
    this.suvBodyGeo.dispose();
    this.suvCabinGeo.dispose();
    this.taxiSignGeo.dispose();
    this.truckCabGeo.dispose();
    this.truckCargoGeo.dispose();
    this.tankerBarrelGeo.dispose();
    this.garbageHopperGeo.dispose();
    this.truckWheelGeo.dispose();
    this.motoBodyGeo.dispose();
    this.motoWheelGeo.dispose();
    this.motoRiderGeo.dispose();
    this.bikeFrameGeo.dispose();
    this.bikeWheelGeo.dispose();
    this.bikeRiderGeo.dispose();
    this.fireBodyGeo.dispose();
    this.fireDetailGeo.dispose();
    this.fireBeaconGeo.dispose();
    this.policeBaseGeo.dispose();
    this.policeTopGeo.dispose();
    this.policeGlassGeo.dispose();
    this.policeBeaconLGeo.dispose();
    this.policeBeaconRGeo.dispose();
    this.ambBodyGeo.dispose();
    this.ambGlassGeo.dispose();
    this.ambCrossGeo.dispose();
    this.ambBeaconGeo.dispose();
    this.busBodyGeo.dispose();
    this.busGlassGeo.dispose();
    this.busWheelGeo.dispose();
    this.metroBodyGeo.dispose();
    this.metroGlassGeo.dispose();
    this.metroStripeGeo.dispose();
    this.tailLightGeo.dispose();
    this.headlightGeo.dispose();
    this.singleHeadlightGeo.dispose();
    this.headlampGeo.dispose();
    this.headlightTex?.dispose();
    this.poleGeo.dispose();
    this.lightGeo.dispose();
    this.vehicleMat.dispose();
    this.cabinMat.dispose();
    this.darkMat.dispose();
    this.cargoMat.dispose();
    this.tankerMat.dispose();
    this.taxiSignMat.dispose();
    this.svcTopMat.dispose();
    this.policeGlossMat.dispose();
    this.policeWhiteMat.dispose();
    this.ambWhiteMat.dispose();
    this.ambRedMat.dispose();
    this.metroStripeMat.dispose();
    this.signalLightMat.dispose();
    this.tailLightMat.dispose();
    this.headlightMat.dispose();
    this.headlampMat.dispose();
    this.carBodyMesh.dispose();
    this.carCabinMesh.dispose();
    this.carWheelMesh.dispose();
    this.suvBodyMesh.dispose();
    this.suvCabinMesh.dispose();
    this.suvWheelMesh.dispose();
    this.taxiSignMesh.dispose();
    this.truckCabMesh.dispose();
    this.truckCargoMesh.dispose();
    this.tankerBarrelMesh.dispose();
    this.garbageHopperMesh.dispose();
    this.truckWheelMesh.dispose();
    this.motoBodyMesh.dispose();
    this.motoWheelMesh.dispose();
    this.motoRiderMesh.dispose();
    this.bikeFrameMesh.dispose();
    this.bikeWheelMesh.dispose();
    this.bikeRiderMesh.dispose();
    this.singleHeadlightMesh.dispose();
    this.headlampMesh.dispose();
    this.fireBodyGeo.dispose();
    this.fireDetailGeo.dispose();
    this.fireBeaconGeo.dispose();
    this.policeBaseGeo.dispose();
    this.policeTopGeo.dispose();
    this.policeGlassGeo.dispose();
    this.policeBeaconLGeo.dispose();
    this.policeBeaconRGeo.dispose();
    this.ambBodyGeo.dispose();
    this.ambGlassGeo.dispose();
    this.ambCrossGeo.dispose();
    this.ambBeaconGeo.dispose();
    this.fireBodyMesh.dispose();
    this.fireDetailMesh.dispose();
    this.fireBeaconMesh.dispose();
    this.fireWheelMesh.dispose();
    this.policeBaseMesh.dispose();
    this.policeTopMesh.dispose();
    this.policeGlassMesh.dispose();
    this.policeBeaconLMesh.dispose();
    this.policeBeaconRMesh.dispose();
    this.policeWheelMesh.dispose();
    this.ambBodyMesh.dispose();
    this.ambGlassMesh.dispose();
    this.ambCrossMesh.dispose();
    this.ambBeaconMesh.dispose();
    this.ambWheelMesh.dispose();
    this.busBodyMesh.dispose();
    this.busGlassMesh.dispose();
    this.busWheelMesh.dispose();
    this.metroBodyMesh.dispose();
    this.metroGlassMesh.dispose();
    this.metroStripeMesh.dispose();
    this.tailLightMesh.dispose();
    this.headlightMesh.dispose();
    for (const entry of this.externalVehicleMeshes.values()) {
      this.group.remove(entry.group);
    }
    this.externalVehicleMeshes.clear();
    this.signalPoleMesh.dispose();
    this.signalLightMesh.dispose();
  }
}
