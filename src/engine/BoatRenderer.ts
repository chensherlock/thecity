import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/examples/jsm/geometries/RoundedBoxGeometry.js';
import { buildPassengerFerry } from '../assets/PassengerFerry';
import { externalModels } from '../assets/ExternalModelLibrary';
import { mergeGeometriesSimple } from '../assets/GeoUtils';
import type { Boat, BoatKind, BoatSystem } from '../sim/traffic/BoatSystem';

const HULL_COLORS = [0xf8fafc, 0x0ea5e9, 0xef4444, 0x10b981, 0xf59e0b, 0x6366f1];

function lerpAngle(a: number, b: number, t: number): number {
  let diff = b - a;
  while (diff > Math.PI) diff -= Math.PI * 2;
  while (diff < -Math.PI) diff += Math.PI * 2;
  return a + diff * t;
}

function makeBox(
  w: number,
  h: number,
  d: number,
  x: number,
  y: number,
  z: number,
): THREE.BufferGeometry {
  const minDim = Math.min(w, h, d);
  const geo =
    minDim >= 0.14
      ? new RoundedBoxGeometry(w, h, d, 2, Math.min(0.1, minDim * 0.2))
      : new THREE.BoxGeometry(w, h, d);
  geo.translate(x, y, z);
  return geo;
}

function createWakeWaveTexture(): THREE.CanvasTexture | null {
  if (typeof document === 'undefined') return null;
  const size = 256;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;

  ctx.clearRect(0, 0, size, size);

  // Soft frothy stern plume near top-center (v = 0 maps to stern, v = 1 fades aft)
  const sternGlow = ctx.createRadialGradient(size * 0.5, size * 0.08, 4, size * 0.5, size * 0.24, size * 0.36);
  sternGlow.addColorStop(0, 'rgba(255, 255, 255, 0.92)');
  sternGlow.addColorStop(0.45, 'rgba(224, 247, 255, 0.45)');
  sternGlow.addColorStop(1, 'rgba(224, 247, 255, 0)');
  ctx.fillStyle = sternGlow;
  ctx.fillRect(0, 0, size, size);

  // Layered curved V-wake ripple arcs flaring aft so no rectangular silhouette ever appears
  for (let i = 0; i < 6; i++) {
    const t = i / 5;
    const yTop = size * (0.08 + t * 0.55);
    const yEnd = Math.min(size * 0.96, yTop + size * 0.34);
    const xSpread = size * (0.18 + t * 0.27);
    const alpha = (1 - t * 0.72) * 0.65;

    ctx.strokeStyle = `rgba(245, 252, 255, ${alpha.toFixed(3)})`;
    ctx.lineWidth = 7 - t * 3.5;
    ctx.lineCap = 'round';

    // Left wake wave arm
    ctx.beginPath();
    ctx.moveTo(size * 0.5 - 8 - t * 6, yTop);
    ctx.quadraticCurveTo(
      size * 0.5 - xSpread * 0.65,
      yTop + (yEnd - yTop) * 0.48,
      size * 0.5 - xSpread,
      yEnd,
    );
    ctx.stroke();

    // Right wake wave arm
    ctx.beginPath();
    ctx.moveTo(size * 0.5 + 8 + t * 6, yTop);
    ctx.quadraticCurveTo(
      size * 0.5 + xSpread * 0.65,
      yTop + (yEnd - yTop) * 0.48,
      size * 0.5 + xSpread,
      yEnd,
    );
    ctx.stroke();

    // Curved transverse stern wave crest connecting left & right arms
    ctx.strokeStyle = `rgba(224, 245, 255, ${(alpha * 0.72).toFixed(3)})`;
    ctx.lineWidth = 5 - t * 2.2;
    ctx.beginPath();
    ctx.moveTo(size * 0.5 - xSpread * 0.58, yTop + 10);
    ctx.quadraticCurveTo(size * 0.5, yTop + 26, size * 0.5 + xSpread * 0.58, yTop + 10);
    ctx.stroke();
  }

  // Smooth fade-out mask along bottom and side borders so edges are always 100% feathered
  ctx.globalCompositeOperation = 'destination-in';
  const mask = ctx.createRadialGradient(size * 0.5, size * 0.32, size * 0.1, size * 0.5, size * 0.48, size * 0.49);
  mask.addColorStop(0, 'rgba(255,255,255,1)');
  mask.addColorStop(0.68, 'rgba(255,255,255,0.65)');
  mask.addColorStop(1, 'rgba(255,255,255,0)');
  ctx.fillStyle = mask;
  ctx.fillRect(0, 0, size, size);
  ctx.globalCompositeOperation = 'source-over';

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.needsUpdate = true;
  return tex;
}

/**
 * Curved V-shaped Kelvin wave mesh flaring aft behind the stern with raised side crests.
 */
function buildWakeWaveGeometry(): THREE.BufferGeometry {
  const segU = 14;
  const segV = 10;
  const positions: number[] = [];
  const uvs: number[] = [];
  const indices: number[] = [];

  for (let iv = 0; iv <= segV; iv++) {
    const v = iv / segV; // 0 = stern, 1 = far aft
    const z = -1.25 - v * 7.2;
    const halfWidth = 0.62 + Math.pow(v, 0.88) * 2.65;
    const fadeTail = Math.sin(v * Math.PI);

    for (let iu = 0; iu <= segU; iu++) {
      const u = iu / segU; // 0..1 across width
      const s = u * 2 - 1; // -1..1
      const x = s * halfWidth;
      // Crest lift along the two diverging V-arms (|s| ~ 0.65) + soft stern swell
      const armRidge = Math.exp(-Math.pow((Math.abs(s) - 0.66) / 0.28, 2));
      const y = 0.03 + (armRidge * 0.09 + (1 - v) * 0.03) * Math.max(0.15, fadeTail);
      positions.push(x, y, z);
      uvs.push(u, 1 - v);
    }
  }

  for (let iv = 0; iv < segV; iv++) {
    for (let iu = 0; iu < segU; iu++) {
      const a = iv * (segU + 1) + iu;
      const b = a + 1;
      const c = a + (segU + 1);
      const d = c + 1;
      indices.push(a, c, b, b, c, d);
    }
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geo.setIndex(indices);
  geo.computeVertexNormals();
  return geo;
}

/**
 * Instanced 3D renderer for sailboats, passenger ferries, cargo ships, cruise ships, and wave wakes.
 */
export class BoatRenderer {
  public readonly group = new THREE.Group();
  private readonly capacity = 36;

  private readonly sailHullGeo: THREE.BufferGeometry;
  private readonly sailRigGeo: THREE.BufferGeometry;
  private readonly ferryHullGeo: THREE.BufferGeometry;
  private readonly ferryCabinGeo: THREE.BufferGeometry;
  private readonly cargoHullGeo: THREE.BufferGeometry;
  private readonly cargoStackGeo: THREE.BufferGeometry;
  private readonly cruiseHullGeo: THREE.BufferGeometry;
  private readonly cruiseDecksGeo: THREE.BufferGeometry;
  private readonly cruiseGlassGeo: THREE.BufferGeometry;
  private readonly cruiseAccentGeo: THREE.BufferGeometry;
  private readonly cruisePoolGeo: THREE.BufferGeometry;
  private readonly wakeGeo: THREE.BufferGeometry;
  private readonly wakeTex: THREE.CanvasTexture | null;

  private readonly hullMat: THREE.MeshStandardMaterial;
  private readonly sailMat: THREE.MeshStandardMaterial;
  private readonly ferryCabinMat: THREE.MeshStandardMaterial;
  private readonly cargoMat: THREE.MeshStandardMaterial;
  private readonly cruiseDeckMat: THREE.MeshStandardMaterial;
  private readonly cruiseWindowMat: THREE.MeshStandardMaterial;
  private readonly cruiseAccentMat: THREE.MeshStandardMaterial;
  private readonly cruisePoolMat: THREE.MeshStandardMaterial;
  private readonly wakeMat: THREE.MeshBasicMaterial;
  private readonly wakeRippleMat: THREE.MeshBasicMaterial;

  private readonly sailHullMesh: THREE.InstancedMesh;
  private readonly sailRigMesh: THREE.InstancedMesh;
  private readonly ferryHullMesh: THREE.InstancedMesh;
  private readonly ferryCabinMesh: THREE.InstancedMesh;
  private readonly cargoHullMesh: THREE.InstancedMesh;
  private readonly cargoStackMesh: THREE.InstancedMesh;
  private readonly cruiseHullMesh: THREE.InstancedMesh;
  private readonly cruiseDecksMesh: THREE.InstancedMesh;
  private readonly externalBoatMeshes = new Map<string, { kind: BoatKind; group: THREE.Group }>();
  private readonly cruiseGlassMesh: THREE.InstancedMesh;
  private readonly cruiseAccentMesh: THREE.InstancedMesh;
  private readonly cruisePoolMesh: THREE.InstancedMesh;
  private readonly wakeMesh: THREE.InstancedMesh;
  private readonly wakeRippleMesh: THREE.InstancedMesh;

  private readonly dummy = new THREE.Object3D();
  private readonly tmpColor = new THREE.Color();

  constructor() {
    // 1) Sailboat (tapered hull + tall mast + triangular main & jib sails)
    const bow = new THREE.ConeGeometry(0.95, 1.5, 16);
    bow.rotateY(Math.PI / 4);
    bow.rotateX(Math.PI / 2);
    bow.scale(1.0, 0.55, 1.0);
    bow.translate(0, 0.28, 2.05);
    this.sailHullGeo = mergeGeometriesSimple([
      makeBox(1.35, 0.55, 3.0, 0, 0.25, -0.1),
      bow,
      makeBox(1.05, 0.14, 2.5, 0, 0.56, -0.15),
    ]);

    const mast = new THREE.CylinderGeometry(0.06, 0.08, 4.4, 16);
    mast.translate(0, 2.6, 0.15);
    const mainSail = new THREE.ConeGeometry(1.15, 3.3, 3);
    mainSail.scale(0.14, 1.0, 1.25);
    mainSail.translate(0, 2.65, -0.55);
    const jibSail = new THREE.ConeGeometry(0.7, 2.4, 3);
    jibSail.scale(0.12, 1.0, 0.95);
    jibSail.translate(0, 2.1, 1.15);
    this.sailRigGeo = mergeGeometriesSimple([mast, mainSail, jibSail]);

    const ferry = buildPassengerFerry();
    this.ferryHullGeo = ferry.hull;
    this.ferryCabinGeo = ferry.cabin;

    // 3) Cargo Ship (long freighter hull + rear bridge + stacked cargo containers)
    const cargoBow = new THREE.ConeGeometry(1.75, 2.6, 16);
    cargoBow.rotateY(Math.PI / 4);
    cargoBow.rotateX(Math.PI / 2);
    cargoBow.scale(1.1, 0.6, 1.0);
    cargoBow.translate(0, 0.55, 5.3);
    this.cargoHullGeo = mergeGeometriesSimple([
      makeBox(2.85, 1.1, 8.2, 0, 0.48, 0),
      cargoBow,
      makeBox(2.4, 1.6, 1.7, 0, 1.8, -2.95),
    ]);
    this.cargoStackGeo = mergeGeometriesSimple([
      makeBox(2.15, 0.85, 2.2, 0, 1.45, 1.9),
      makeBox(2.15, 0.85, 2.2, 0, 1.45, -0.5),
      makeBox(2.05, 0.8, 1.9, 0, 2.28, 0.7),
    ]);

    // 4) Luxury Cruise Ship (sleek tapered hull + multi-tier decks + panoramic windows + twin funnels + lido pool)
    const cruiseBow = new THREE.ConeGeometry(1.48, 3.1, 20);
    cruiseBow.rotateY(Math.PI / 4);
    cruiseBow.rotateX(Math.PI / 2);
    cruiseBow.scale(1.06, 0.72, 1.0);
    cruiseBow.translate(0, 0.74, 5.45);
    const cruiseStern = new THREE.CylinderGeometry(1.32, 1.24, 1.15, 20);
    cruiseStern.scale(1.05, 1.0, 0.92);
    cruiseStern.translate(0, 0.65, -4.15);
    this.cruiseHullGeo = mergeGeometriesSimple([
      makeBox(2.75, 1.2, 8.2, 0, 0.62, -0.05),
      cruiseBow,
      cruiseStern,
    ]);

    const funnel1 = new THREE.CylinderGeometry(0.28, 0.36, 1.15, 16);
    funnel1.translate(0, 3.85, -1.65);
    const funnel2 = new THREE.CylinderGeometry(0.26, 0.34, 1.05, 16);
    funnel2.translate(0, 3.8, -2.95);
    const radarMast = new THREE.CylinderGeometry(0.06, 0.1, 1.1, 12);
    radarMast.translate(0, 3.9, 1.85);
    const radarDome = new THREE.SphereGeometry(0.22, 14, 10);
    radarDome.translate(0, 4.35, 1.85);
    this.cruiseDecksGeo = mergeGeometriesSimple([
      makeBox(2.55, 0.62, 7.6, 0, 1.5, -0.35),
      makeBox(2.3, 0.58, 6.4, 0, 2.08, -0.4),
      makeBox(1.98, 0.56, 5.1, 0, 2.64, -0.25),
      makeBox(1.55, 0.44, 3.2, 0, 3.12, 0.2),
      radarMast,
      radarDome,
    ]);

    this.cruiseGlassGeo = mergeGeometriesSimple([
      makeBox(2.6, 0.24, 7.25, 0, 1.55, -0.32),
      makeBox(2.35, 0.24, 6.05, 0, 2.13, -0.38),
      makeBox(2.03, 0.24, 4.75, 0, 2.68, -0.22),
      makeBox(1.6, 0.22, 1.4, 0, 3.15, 1.15),
    ]);

    this.cruiseAccentGeo = mergeGeometriesSimple([
      makeBox(2.8, 0.16, 8.1, 0, 1.16, -0.05),
      funnel1,
      funnel2,
    ]);

    this.cruisePoolGeo = mergeGeometriesSimple([
      makeBox(0.95, 0.12, 1.55, 0, 3.35, -0.95),
    ]);

    // 5) Curved Kelvin V-wave foam wake (replaces flat rectangle)
    this.wakeGeo = buildWakeWaveGeometry();
    this.wakeTex = createWakeWaveTexture();

    this.hullMat = new THREE.MeshStandardMaterial({
      color: 0xffffff,
      roughness: 0.48,
      metalness: 0.08,
      flatShading: false,
    });
    this.sailMat = new THREE.MeshStandardMaterial({
      color: 0xfefce8,
      roughness: 0.72,
      flatShading: false,
    });
    this.ferryCabinMat = new THREE.MeshStandardMaterial({
      vertexColors: true,
      roughness: 0.5,
      flatShading: false,
    });
    this.cargoMat = new THREE.MeshStandardMaterial({
      color: 0xd97706,
      roughness: 0.7,
      flatShading: false,
    });
    this.cruiseDeckMat = new THREE.MeshStandardMaterial({
      color: 0xf8fafc,
      roughness: 0.36,
      metalness: 0.06,
      flatShading: false,
    });
    this.cruiseWindowMat = new THREE.MeshStandardMaterial({
      color: 0x1e293b,
      emissive: 0xffd580,
      emissiveIntensity: 0.05,
      roughness: 0.22,
      metalness: 0.35,
      flatShading: false,
    });
    this.cruiseAccentMat = new THREE.MeshStandardMaterial({
      color: 0xe11d48,
      roughness: 0.42,
      metalness: 0.12,
      flatShading: false,
    });
    this.cruisePoolMat = new THREE.MeshStandardMaterial({
      color: 0x22d3ee,
      emissive: 0x06b6d4,
      emissiveIntensity: 0.18,
      roughness: 0.18,
      flatShading: false,
    });
    this.wakeMat = new THREE.MeshBasicMaterial({
      color: 0xf0f9ff,
      map: this.wakeTex ?? undefined,
      transparent: true,
      opacity: this.wakeTex ? 0.76 : 0.34,
      depthWrite: false,
      side: THREE.DoubleSide,
    });
    this.wakeRippleMat = new THREE.MeshBasicMaterial({
      color: 0xe0f2fe,
      map: this.wakeTex ?? undefined,
      transparent: true,
      opacity: this.wakeTex ? 0.48 : 0.22,
      depthWrite: false,
      side: THREE.DoubleSide,
    });

    this.sailHullMesh = this.makeInstanced(this.sailHullGeo, this.hullMat, true);
    this.sailRigMesh = this.makeInstanced(this.sailRigGeo, this.sailMat, true);
    this.ferryHullMesh = this.makeInstanced(this.ferryHullGeo, this.hullMat, true);
    this.ferryCabinMesh = this.makeInstanced(this.ferryCabinGeo, this.ferryCabinMat, true);
    this.cargoHullMesh = this.makeInstanced(this.cargoHullGeo, this.hullMat, true);
    this.cargoStackMesh = this.makeInstanced(this.cargoStackGeo, this.cargoMat, true);
    this.cruiseHullMesh = this.makeInstanced(this.cruiseHullGeo, this.hullMat, true);
    this.cruiseDecksMesh = this.makeInstanced(this.cruiseDecksGeo, this.cruiseDeckMat, true);
    this.cruiseGlassMesh = this.makeInstanced(this.cruiseGlassGeo, this.cruiseWindowMat, false);
    this.cruiseAccentMesh = this.makeInstanced(this.cruiseAccentGeo, this.cruiseAccentMat, true);
    this.cruisePoolMesh = this.makeInstanced(this.cruisePoolGeo, this.cruisePoolMat, false);
    this.wakeMesh = this.makeInstanced(this.wakeGeo, this.wakeMat, false);
    this.wakeRippleMesh = this.makeInstanced(this.wakeGeo, this.wakeRippleMat, false);

    this.group.add(
      this.sailHullMesh,
      this.sailRigMesh,
      this.ferryHullMesh,
      this.ferryCabinMesh,
      this.cargoHullMesh,
      this.cargoStackMesh,
      this.cruiseHullMesh,
      this.cruiseDecksMesh,
      this.cruiseGlassMesh,
      this.cruiseAccentMesh,
      this.cruisePoolMesh,
      this.wakeMesh,
      this.wakeRippleMesh,
    );
  }

  private makeInstanced(
    geo: THREE.BufferGeometry,
    mat: THREE.Material,
    castShadow: boolean,
  ): THREE.InstancedMesh {
    const inst = new THREE.InstancedMesh(geo, mat, this.capacity);
    inst.count = 0;
    inst.frustumCulled = false;
    inst.castShadow = castShadow;
    inst.receiveShadow = true;
    const white = new THREE.Color(0xffffff);
    for (let i = 0; i < this.capacity; i++) {
      inst.setColorAt(i, white);
    }
    if (inst.instanceColor) inst.instanceColor.needsUpdate = true;
    return inst;
  }

  public getInterpolatedPose(
    b: Boat,
    alpha: number,
    elapsedSeconds: number,
    tideOffset = 0,
  ): { x: number; y: number; z: number; angle: number } {
    const x = b.prevX + (b.x - b.prevX) * alpha;
    const z = b.prevZ + (b.z - b.prevZ) * alpha;
    const angle = lerpAngle(b.prevAngle, b.angle, alpha);
    const bob = Math.sin(elapsedSeconds * 1.35 + b.bobPhase) * 0.045;
    return { x, y: b.y + tideOffset + bob, z, angle };
  }

  public update(
    boats: BoatSystem,
    alpha: number,
    elapsedSeconds: number,
    nightFactor = 0,
    tideOffset = 0,
  ): void {
    this.cruiseWindowMat.emissiveIntensity = 0.06 + nightFactor * 1.15;
    this.cruisePoolMat.emissiveIntensity = 0.15 + nightFactor * 0.65;

    let sailCount = 0;
    let ferryCount = 0;
    let cargoCount = 0;
    let cruiseCount = 0;
    let wakeCount = 0;
    let rippleCount = 0;
    const activeExternalBoatIds = new Set<string>();

    const dummy = this.dummy;
    dummy.rotation.order = 'YXZ';
    const col = this.tmpColor;

    for (const b of boats.boats.values()) {
      const pose = this.getInterpolatedPose(b, alpha, elapsedSeconds, tideOffset);
      const rollMag = b.kind === 'cruise_ship' ? 0.015 : 0.03;
      const roll = Math.sin(elapsedSeconds * 1.15 + b.bobPhase) * rollMag;

      if (b.state !== 'boarding' && b.speed > 0.3 && wakeCount < this.capacity) {
        const s =
          b.kind === 'cruise_ship'
            ? 1.85
            : b.kind === 'cargo_ship'
              ? 1.45
              : b.kind === 'ferry'
                ? 1.15
                : 0.85;
        const speedWave = 0.92 + Math.sin(elapsedSeconds * 3.8 + b.bobPhase) * 0.08;
        dummy.position.set(pose.x, b.y + tideOffset + 0.03, pose.z);
        dummy.rotation.set(0, pose.angle, 0);
        dummy.scale.set(s * speedWave, 1, s * (0.96 + Math.cos(elapsedSeconds * 3.1 + b.bobPhase) * 0.06));
        dummy.updateMatrix();
        this.wakeMesh.setMatrixAt(wakeCount++, dummy.matrix);

        if (rippleCount < this.capacity) {
          const cycle = (elapsedSeconds * 0.75 + b.bobPhase * 0.16) % 1;
          const trailDist = (1.6 + cycle * 2.8) * s;
          dummy.position.set(
            pose.x - Math.sin(pose.angle) * trailDist,
            b.y + tideOffset + 0.02,
            pose.z - Math.cos(pose.angle) * trailDist,
          );
          dummy.rotation.set(0, pose.angle, 0);
          const spread = 1 + cycle * 0.38;
          dummy.scale.set(s * spread, 1, s * (0.9 + cycle * 0.25));
          dummy.updateMatrix();
          this.wakeRippleMesh.setMatrixAt(rippleCount++, dummy.matrix);
        }
      }

      dummy.position.set(pose.x, pose.y, pose.z);
      dummy.rotation.set(0, pose.angle, roll);
      dummy.scale.set(1, 1, 1);
      dummy.updateMatrix();

      // Use downloaded Kenney CC0 Watercraft 3D models when loaded
      if (!b.rescueId && externalModels.hasBoatModel(b.kind)) {
        let entry = this.externalBoatMeshes.get(b.id);
        if (!entry || entry.kind !== b.kind) {
          if (entry) {
            this.group.remove(entry.group);
          }
          const cloned = externalModels.cloneBoatModel(b.kind);
          if (cloned) {
            cloned.rotation.order = 'YXZ';
            this.group.add(cloned);
            entry = { kind: b.kind, group: cloned };
            this.externalBoatMeshes.set(b.id, entry);
          }
        }
        if (entry) {
          entry.group.rotation.order = 'YXZ';
          entry.group.position.set(pose.x, pose.y - 0.12, pose.z);
          entry.group.rotation.set(0, pose.angle, roll);
          entry.group.scale.setScalar(1);
          activeExternalBoatIds.add(b.id);
          continue;
        }
      }

      if (b.kind === 'sailboat') {
        if (sailCount >= this.capacity) continue;
        this.sailHullMesh.setMatrixAt(sailCount, dummy.matrix);
        this.sailRigMesh.setMatrixAt(sailCount, dummy.matrix);
        col.setHex(HULL_COLORS[b.colorIndex % HULL_COLORS.length]);
        this.sailHullMesh.setColorAt(sailCount, col);
        sailCount += 1;
      } else if (b.kind === 'ferry') {
        if (ferryCount >= this.capacity) continue;
        this.ferryHullMesh.setMatrixAt(ferryCount, dummy.matrix);
        this.ferryCabinMesh.setMatrixAt(ferryCount, dummy.matrix);
        this.ferryHullMesh.setColorAt(ferryCount, col.setHex(b.rescueId ? 0xff5015 : 0x1d4ed8));
        ferryCount += 1;
      } else if (b.kind === 'cruise_ship') {
        if (cruiseCount >= this.capacity) continue;
        this.cruiseHullMesh.setMatrixAt(cruiseCount, dummy.matrix);
        this.cruiseDecksMesh.setMatrixAt(cruiseCount, dummy.matrix);
        this.cruiseGlassMesh.setMatrixAt(cruiseCount, dummy.matrix);
        this.cruiseAccentMesh.setMatrixAt(cruiseCount, dummy.matrix);
        this.cruisePoolMesh.setMatrixAt(cruiseCount, dummy.matrix);
        this.cruiseHullMesh.setColorAt(cruiseCount, col.setHex(0xf1f5f9));
        cruiseCount += 1;
      } else {
        if (cargoCount >= this.capacity) continue;
        this.cargoHullMesh.setMatrixAt(cargoCount, dummy.matrix);
        this.cargoStackMesh.setMatrixAt(cargoCount, dummy.matrix);
        this.cargoHullMesh.setColorAt(cargoCount, col.setHex(0x334155));
        cargoCount += 1;
      }
    }

    for (const [id, entry] of this.externalBoatMeshes) {
      if (!activeExternalBoatIds.has(id)) {
        this.group.remove(entry.group);
        this.externalBoatMeshes.delete(id);
      }
    }

    this.sailHullMesh.count = sailCount;
    this.sailRigMesh.count = sailCount;
    this.ferryHullMesh.count = ferryCount;
    this.ferryCabinMesh.count = ferryCount;
    this.cargoHullMesh.count = cargoCount;
    this.cargoStackMesh.count = cargoCount;
    this.cruiseHullMesh.count = cruiseCount;
    this.cruiseDecksMesh.count = cruiseCount;
    this.cruiseGlassMesh.count = cruiseCount;
    this.cruiseAccentMesh.count = cruiseCount;
    this.cruisePoolMesh.count = cruiseCount;
    this.wakeMesh.count = wakeCount;
    this.wakeRippleMesh.count = rippleCount;

    if (wakeCount > 0) this.wakeMesh.instanceMatrix.needsUpdate = true;
    if (rippleCount > 0) this.wakeRippleMesh.instanceMatrix.needsUpdate = true;
    if (sailCount > 0) {
      this.sailHullMesh.instanceMatrix.needsUpdate = true;
      this.sailRigMesh.instanceMatrix.needsUpdate = true;
      if (this.sailHullMesh.instanceColor) this.sailHullMesh.instanceColor.needsUpdate = true;
    }
    if (ferryCount > 0) {
      this.ferryHullMesh.instanceMatrix.needsUpdate = true;
      this.ferryCabinMesh.instanceMatrix.needsUpdate = true;
      if (this.ferryHullMesh.instanceColor) this.ferryHullMesh.instanceColor.needsUpdate = true;
    }
    if (cargoCount > 0) {
      this.cargoHullMesh.instanceMatrix.needsUpdate = true;
      this.cargoStackMesh.instanceMatrix.needsUpdate = true;
      if (this.cargoHullMesh.instanceColor) this.cargoHullMesh.instanceColor.needsUpdate = true;
    }
    if (cruiseCount > 0) {
      this.cruiseHullMesh.instanceMatrix.needsUpdate = true;
      this.cruiseDecksMesh.instanceMatrix.needsUpdate = true;
      this.cruiseGlassMesh.instanceMatrix.needsUpdate = true;
      this.cruiseAccentMesh.instanceMatrix.needsUpdate = true;
      this.cruisePoolMesh.instanceMatrix.needsUpdate = true;
      if (this.cruiseHullMesh.instanceColor) this.cruiseHullMesh.instanceColor.needsUpdate = true;
    }
  }

  public dispose(): void {
    this.sailHullGeo.dispose();
    this.sailRigGeo.dispose();
    this.ferryHullGeo.dispose();
    this.ferryCabinGeo.dispose();
    this.cargoHullGeo.dispose();
    this.cargoStackGeo.dispose();
    this.cruiseHullGeo.dispose();
    this.cruiseDecksGeo.dispose();
    this.cruiseGlassGeo.dispose();
    this.cruiseAccentGeo.dispose();
    this.cruisePoolGeo.dispose();
    this.wakeGeo.dispose();
    this.wakeTex?.dispose();
    this.hullMat.dispose();
    this.sailMat.dispose();
    this.ferryCabinMat.dispose();
    this.cargoMat.dispose();
    this.cruiseDeckMat.dispose();
    this.cruiseWindowMat.dispose();
    this.cruiseAccentMat.dispose();
    this.cruisePoolMat.dispose();
    this.wakeMat.dispose();
    this.wakeRippleMat.dispose();
    this.sailHullMesh.dispose();
    this.sailRigMesh.dispose();
    this.ferryHullMesh.dispose();
    this.ferryCabinMesh.dispose();
    this.cargoHullMesh.dispose();
    this.cargoStackMesh.dispose();
    this.cruiseHullMesh.dispose();
    this.cruiseDecksMesh.dispose();
    this.cruiseGlassMesh.dispose();
    this.cruiseAccentMesh.dispose();
    this.cruisePoolMesh.dispose();
    for (const entry of this.externalBoatMeshes.values()) {
      this.group.remove(entry.group);
    }
    this.externalBoatMeshes.clear();
    this.wakeMesh.dispose();
    this.wakeRippleMesh.dispose();
  }
}
