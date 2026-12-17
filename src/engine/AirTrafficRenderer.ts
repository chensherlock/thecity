import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/examples/jsm/geometries/RoundedBoxGeometry.js';
import { externalModels } from '../assets/ExternalModelLibrary';
import { mergeGeometriesSimple } from '../assets/GeoUtils';
import type { AirTrafficSystem, Aircraft } from '../sim/traffic/AirTrafficSystem';

const HELI_COLORS = [0xf59e0b, 0x1d4ed8, 0xef4444, 0x0ea5e9];
const AIRLINE_COLORS = [0xf8fafc, 0x0ea5e9, 0xe11d48, 0x2563eb];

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
      ? new RoundedBoxGeometry(w, h, d, 2, Math.min(0.1, minDim * 0.22))
      : new THREE.BoxGeometry(w, h, d);
  geo.translate(x, y, z);
  return geo;
}

/**
 * Instanced 3D renderer for helicopters (spinning main + tail rotors) and commercial airplanes.
 */
export class AirTrafficRenderer {
  public readonly group = new THREE.Group();
  private readonly capacity = 32;

  private readonly heliBodyGeo: THREE.BufferGeometry;
  private readonly heliGlassGeo: THREE.BufferGeometry;
  private readonly heliMainRotorGeo: THREE.BufferGeometry;
  private readonly heliTailRotorGeo: THREE.BufferGeometry;
  private readonly planeBodyGeo: THREE.BufferGeometry;
  private readonly planeAccentGeo: THREE.BufferGeometry;

  private readonly bodyMat: THREE.MeshStandardMaterial;
  private readonly glassMat: THREE.MeshStandardMaterial;
  private readonly rotorMat: THREE.MeshStandardMaterial;
  private readonly accentMat: THREE.MeshStandardMaterial;

  private readonly heliBodyMesh: THREE.InstancedMesh;
  private readonly heliGlassMesh: THREE.InstancedMesh;
  private readonly heliMainRotorMesh: THREE.InstancedMesh;
  private readonly heliTailRotorMesh: THREE.InstancedMesh;
  private readonly planeBodyMesh: THREE.InstancedMesh;
  private readonly planeAccentMesh: THREE.InstancedMesh;

  private readonly dummy = new THREE.Object3D();
  private readonly rotorDummy = new THREE.Object3D();
  private readonly tmpColor = new THREE.Color();
  private readonly externalAircraftMeshes = new Map<
    string,
    {
      kind: 'helicopter' | 'airplane';
      group: THREE.Group;
      mainRotor?: THREE.Object3D;
      tailRotor?: THREE.Object3D;
    }
  >();

  constructor() {
    // 1) Helicopter geometry
    const cabin = makeBox(1.45, 1.1, 2.6, 0, 0.72, 0.2);
    const tailBoom = makeBox(0.34, 0.34, 2.35, 0, 0.85, -1.9);
    const tailFin = makeBox(0.14, 0.85, 0.55, 0, 1.15, -2.95);
    const leftSkid = makeBox(0.12, 0.12, 2.6, -0.75, 0.1, 0.15);
    const rightSkid = makeBox(0.12, 0.12, 2.6, 0.75, 0.1, 0.15);
    const strutL = makeBox(0.1, 0.42, 0.12, -0.68, 0.32, 0.3);
    const strutR = makeBox(0.1, 0.42, 0.12, 0.68, 0.32, 0.3);
    const mast = makeBox(0.22, 0.32, 0.22, 0, 1.42, 0.15);
    this.heliBodyGeo = mergeGeometriesSimple([
      cabin,
      tailBoom,
      tailFin,
      leftSkid,
      rightSkid,
      strutL,
      strutR,
      mast,
    ]);

    this.heliGlassGeo = makeBox(1.36, 0.62, 1.25, 0, 0.85, 1.15);

    const blade1 = makeBox(0.22, 0.05, 4.6, 0, 0, 0);
    const blade2 = makeBox(4.6, 0.05, 0.22, 0, 0, 0);
    const rotorHub = makeBox(0.28, 0.12, 0.28, 0, 0, 0);
    this.heliMainRotorGeo = mergeGeometriesSimple([blade1, blade2, rotorHub]);

    const tailBlade1 = makeBox(0.06, 0.95, 0.14, 0, 0, 0);
    const tailBlade2 = makeBox(0.06, 0.14, 0.95, 0, 0, 0);
    this.heliTailRotorGeo = mergeGeometriesSimple([tailBlade1, tailBlade2]);

    // 2) Airplane geometry
    const fuselage = new THREE.CylinderGeometry(0.75, 0.68, 7.6, 20);
    fuselage.rotateX(Math.PI / 2);
    fuselage.translate(0, 0.9, 0);
    const nose = new THREE.ConeGeometry(0.75, 1.9, 20);
    nose.rotateX(Math.PI / 2);
    nose.translate(0, 0.85, 4.75);
    const mainWingL = makeBox(4.6, 0.16, 1.7, -2.5, 0.75, 0.1);
    mainWingL.rotateY(0.24);
    const mainWingR = makeBox(4.6, 0.16, 1.7, 2.5, 0.75, 0.1);
    mainWingR.rotateY(-0.24);
    const hStab = makeBox(3.1, 0.14, 1.0, 0, 1.05, -3.35);
    const gear = makeBox(0.24, 0.4, 0.24, 0, 0.2, 2.5);
    this.planeBodyGeo = mergeGeometriesSimple([fuselage, nose, mainWingL, mainWingR, hStab, gear]);

    const vTail = makeBox(0.22, 1.65, 1.35, 0, 2.2, -3.25);
    const engL = new THREE.CylinderGeometry(0.32, 0.32, 1.25, 16);
    engL.rotateX(Math.PI / 2);
    engL.translate(-2.1, 0.45, 0.55);
    const engR = new THREE.CylinderGeometry(0.32, 0.32, 1.25, 16);
    engR.rotateX(Math.PI / 2);
    engR.translate(2.1, 0.45, 0.55);
    const cockpit = makeBox(1.22, 0.45, 1.15, 0, 1.32, 3.35);
    this.planeAccentGeo = mergeGeometriesSimple([vTail, engL, engR, cockpit]);

    this.bodyMat = new THREE.MeshStandardMaterial({
      color: 0xffffff,
      roughness: 0.44,
      metalness: 0.14,
      flatShading: false,
    });
    this.glassMat = new THREE.MeshStandardMaterial({
      color: 0x38bdf8,
      roughness: 0.22,
      metalness: 0.25,
      flatShading: false,
    });
    this.rotorMat = new THREE.MeshStandardMaterial({
      color: 0x1e293b,
      roughness: 0.45,
      metalness: 0.3,
      flatShading: false,
    });
    this.accentMat = new THREE.MeshStandardMaterial({
      color: 0x1d4ed8,
      roughness: 0.45,
      metalness: 0.2,
      flatShading: false,
    });

    this.heliBodyMesh = this.makeInstanced(this.heliBodyGeo, this.bodyMat);
    this.heliGlassMesh = this.makeInstanced(this.heliGlassGeo, this.glassMat);
    this.heliMainRotorMesh = this.makeInstanced(this.heliMainRotorGeo, this.rotorMat);
    this.heliTailRotorMesh = this.makeInstanced(this.heliTailRotorGeo, this.rotorMat);
    this.planeBodyMesh = this.makeInstanced(this.planeBodyGeo, this.bodyMat);
    this.planeAccentMesh = this.makeInstanced(this.planeAccentGeo, this.accentMat);

    this.group.add(
      this.heliBodyMesh,
      this.heliGlassMesh,
      this.heliMainRotorMesh,
      this.heliTailRotorMesh,
      this.planeBodyMesh,
      this.planeAccentMesh,
    );
  }

  private makeInstanced(geo: THREE.BufferGeometry, mat: THREE.Material): THREE.InstancedMesh {
    const inst = new THREE.InstancedMesh(geo, mat, this.capacity);
    inst.count = 0;
    inst.frustumCulled = false;
    inst.castShadow = true;
    inst.receiveShadow = true;
    const white = new THREE.Color(0xffffff);
    for (let i = 0; i < this.capacity; i++) {
      inst.setColorAt(i, white);
    }
    if (inst.instanceColor) inst.instanceColor.needsUpdate = true;
    return inst;
  }

  public getInterpolatedPose(
    ac: Aircraft,
    alpha: number,
  ): { x: number; y: number; z: number; angle: number; pitch: number; bank: number } {
    return {
      x: ac.prevX + (ac.x - ac.prevX) * alpha,
      y: ac.prevY + (ac.y - ac.prevY) * alpha,
      z: ac.prevZ + (ac.z - ac.prevZ) * alpha,
      angle: lerpAngle(ac.prevAngle, ac.angle, alpha),
      pitch: ac.prevPitch + (ac.pitch - ac.prevPitch) * alpha,
      bank: ac.prevBank + (ac.bank - ac.prevBank) * alpha,
    };
  }

  public update(air: AirTrafficSystem, alpha: number, elapsedSeconds: number): void {
    let heliCount = 0;
    let planeCount = 0;

    const dummy = this.dummy;
    const rDummy = this.rotorDummy;
    const col = this.tmpColor;
    const activeExternalIds = new Set<string>();

    for (const ac of air.aircraft.values()) {
      const pose = this.getInterpolatedPose(ac, alpha);

      dummy.position.set(pose.x, pose.y, pose.z);
      dummy.rotation.set(pose.pitch, pose.angle, pose.bank, 'YXZ');
      dummy.scale.set(1, 1, 1);
      dummy.updateMatrix();

      const spinSpeed = ac.phase === 'parked' ? 3.5 : 22;
      // Use downloaded GLB helicopter / commercial airliner models when loaded
      if (externalModels.hasAircraftModel(ac.kind)) {
        let entry = this.externalAircraftMeshes.get(ac.id);
        if (!entry || entry.kind !== ac.kind) {
          if (entry) this.group.remove(entry.group);
          const cloned = externalModels.cloneAircraftModel(ac.kind, ac.colorIndex);
          if (cloned) {
            this.group.add(cloned);
            entry = { kind: ac.kind, group: cloned };
            if (ac.kind === 'helicopter') {
              // The AW101 file spells the main rotor pivot "propellar".
              entry.mainRotor = cloned.getObjectByName('AW101_propellar');
              entry.tailRotor = cloned.getObjectByName('AW101_backrotor');
            }
            this.externalAircraftMeshes.set(ac.id, entry);
          }
        }
        if (entry) {
          entry.group.position.set(pose.x, pose.y, pose.z);
          entry.group.rotation.set(pose.pitch, pose.angle, pose.bank, 'YXZ');
          if (entry.mainRotor) entry.mainRotor.rotation.y = elapsedSeconds * spinSpeed;
          if (entry.tailRotor) entry.tailRotor.rotation.x = elapsedSeconds * spinSpeed * 1.4;
          activeExternalIds.add(ac.id);
          continue;
        }
      }

      if (ac.kind === 'helicopter') {
        if (heliCount >= this.capacity) continue;
        this.heliBodyMesh.setMatrixAt(heliCount, dummy.matrix);
        this.heliGlassMesh.setMatrixAt(heliCount, dummy.matrix);
        col.setHex(HELI_COLORS[ac.colorIndex % HELI_COLORS.length]);
        this.heliBodyMesh.setColorAt(heliCount, col);

        // Main rotor positioned atop cabin mast in helicopter local space
        rDummy.position.set(0, 1.56, 0.15);
        rDummy.rotation.set(0, elapsedSeconds * spinSpeed, 0);
        rDummy.scale.set(1, 1, 1);
        rDummy.updateMatrix();
        rDummy.matrix.premultiply(dummy.matrix);
        this.heliMainRotorMesh.setMatrixAt(heliCount, rDummy.matrix);

        // Tail rotor positioned at rear fin in helicopter local space
        rDummy.position.set(0.18, 1.25, -2.95);
        rDummy.rotation.set(elapsedSeconds * spinSpeed * 1.4, 0, 0);
        rDummy.updateMatrix();
        rDummy.matrix.premultiply(dummy.matrix);
        this.heliTailRotorMesh.setMatrixAt(heliCount, rDummy.matrix);

        heliCount += 1;
      } else {
        if (planeCount >= this.capacity) continue;
        this.planeBodyMesh.setMatrixAt(planeCount, dummy.matrix);
        this.planeAccentMesh.setMatrixAt(planeCount, dummy.matrix);
        this.planeBodyMesh.setColorAt(planeCount, col.setHex(0xf8fafc));
        this.planeAccentMesh.setColorAt(
          planeCount,
          col.setHex(AIRLINE_COLORS[ac.colorIndex % AIRLINE_COLORS.length]),
        );
        planeCount += 1;
      }
    }

    for (const [id, entry] of this.externalAircraftMeshes) {
      if (!activeExternalIds.has(id)) {
        this.group.remove(entry.group);
        this.externalAircraftMeshes.delete(id);
      }
    }

    this.heliBodyMesh.count = heliCount;
    this.heliGlassMesh.count = heliCount;
    this.heliMainRotorMesh.count = heliCount;
    this.heliTailRotorMesh.count = heliCount;
    this.planeBodyMesh.count = planeCount;
    this.planeAccentMesh.count = planeCount;

    if (heliCount > 0) {
      this.heliBodyMesh.instanceMatrix.needsUpdate = true;
      this.heliGlassMesh.instanceMatrix.needsUpdate = true;
      this.heliMainRotorMesh.instanceMatrix.needsUpdate = true;
      this.heliTailRotorMesh.instanceMatrix.needsUpdate = true;
      if (this.heliBodyMesh.instanceColor) this.heliBodyMesh.instanceColor.needsUpdate = true;
    }
    if (planeCount > 0) {
      this.planeBodyMesh.instanceMatrix.needsUpdate = true;
      this.planeAccentMesh.instanceMatrix.needsUpdate = true;
      if (this.planeBodyMesh.instanceColor) this.planeBodyMesh.instanceColor.needsUpdate = true;
      if (this.planeAccentMesh.instanceColor) this.planeAccentMesh.instanceColor.needsUpdate = true;
    }
  }

  public dispose(): void {
    this.heliBodyGeo.dispose();
    this.heliGlassGeo.dispose();
    this.heliMainRotorGeo.dispose();
    this.heliTailRotorGeo.dispose();
    this.planeBodyGeo.dispose();
    this.planeAccentGeo.dispose();
    this.bodyMat.dispose();
    this.glassMat.dispose();
    this.rotorMat.dispose();
    this.accentMat.dispose();
    this.heliBodyMesh.dispose();
    this.heliGlassMesh.dispose();
    this.heliMainRotorMesh.dispose();
    this.heliTailRotorMesh.dispose();
    for (const entry of this.externalAircraftMeshes.values()) {
      this.group.remove(entry.group);
    }
    this.externalAircraftMeshes.clear();
    this.planeBodyMesh.dispose();
    this.planeAccentMesh.dispose();
  }
}
