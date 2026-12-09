import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/examples/jsm/geometries/RoundedBoxGeometry.js';
import { mergeGeometriesSimple } from '../assets/GeoUtils';
import {
  sampleCableLinePoint,
  type CableCarCabin,
  type CableCarSystem,
} from '../sim/traffic/CableCarSystem';

const CABIN_COLORS = [0xe11d48, 0x0284c7, 0xf59e0b, 0x10b981, 0x7c3aed, 0xf97316];
const LATERAL_OFFSET = 1.25;

function lerpAngle(a: number, b: number, t: number): number {
  let diff = b - a;
  while (diff > Math.PI) diff -= Math.PI * 2;
  while (diff < -Math.PI) diff += Math.PI * 2;
  return a + diff * t;
}

/**
 * 3D renderer for aerial cableway pylons, twin sagging steel haul cables,
 * and smooth panoramic glass gondola cabins.
 */
export class CableCarRenderer {
  public readonly group = new THREE.Group();
  private readonly infraGroup = new THREE.Group();
  private readonly capacity = 48;

  private readonly cabinBodyGeo: THREE.BufferGeometry;
  private readonly cabinGlassGeo: THREE.BufferGeometry;
  private readonly cabinHangerGeo: THREE.BufferGeometry;

  private readonly cabinBodyMat: THREE.MeshStandardMaterial;
  private readonly cabinGlassMat: THREE.MeshStandardMaterial;
  private readonly cabinHangerMat: THREE.MeshStandardMaterial;
  private readonly pylonMat: THREE.MeshStandardMaterial;
  private readonly cableMat: THREE.MeshStandardMaterial;

  private readonly cabinBodyMesh: THREE.InstancedMesh;
  private readonly cabinGlassMesh: THREE.InstancedMesh;
  private readonly cabinHangerMesh: THREE.InstancedMesh;

  private builtVersion = -1;
  private readonly dummy = new THREE.Object3D();
  private readonly tmpCol = new THREE.Color();

  constructor() {
    this.group.add(this.infraGroup);

    // 1) Smooth rounded Swiss-style panoramic gondola cabin (hung beneath cable grip y = 0)
    const lowerShell = new RoundedBoxGeometry(1.52, 0.92, 2.04, 3, 0.24);
    lowerShell.translate(0, -2.55, 0);
    const roofCap = new RoundedBoxGeometry(1.42, 0.28, 1.94, 3, 0.12);
    roofCap.translate(0, -1.42, 0);
    this.cabinBodyGeo = mergeGeometriesSimple([lowerShell, roofCap]);

    const glassBand = new RoundedBoxGeometry(1.46, 0.78, 1.96, 3, 0.14);
    glassBand.translate(0, -1.9, 0);
    this.cabinGlassGeo = glassBand;

    const gripClamp = new RoundedBoxGeometry(0.24, 0.22, 0.48, 2, 0.06);
    gripClamp.translate(0, 0.0, 0);
    const armVertical = new THREE.CylinderGeometry(0.05, 0.065, 1.38, 12);
    armVertical.translate(0, -0.68, 0);
    this.cabinHangerGeo = mergeGeometriesSimple([gripClamp, armVertical]);

    this.cabinBodyMat = new THREE.MeshStandardMaterial({
      color: 0xffffff,
      roughness: 0.32,
      metalness: 0.18,
      flatShading: false,
    });
    this.cabinGlassMat = new THREE.MeshStandardMaterial({
      color: 0x334155,
      emissive: 0xffd580,
      emissiveIntensity: 0.08,
      roughness: 0.18,
      metalness: 0.3,
      flatShading: false,
    });
    this.cabinHangerMat = new THREE.MeshStandardMaterial({
      color: 0x475569,
      roughness: 0.45,
      metalness: 0.55,
      flatShading: false,
    });
    this.pylonMat = new THREE.MeshStandardMaterial({
      color: 0x64748b,
      roughness: 0.48,
      metalness: 0.52,
      flatShading: false,
    });
    this.cableMat = new THREE.MeshStandardMaterial({
      color: 0x1e293b,
      roughness: 0.35,
      metalness: 0.65,
      flatShading: false,
    });

    this.cabinBodyMesh = this.makeInstanced(this.cabinBodyGeo, this.cabinBodyMat, true);
    this.cabinGlassMesh = this.makeInstanced(this.cabinGlassGeo, this.cabinGlassMat, false);
    this.cabinHangerMesh = this.makeInstanced(this.cabinHangerGeo, this.cabinHangerMat, true);

    this.group.add(this.cabinBodyMesh, this.cabinGlassMesh, this.cabinHangerMesh);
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

  private rebuildInfrastructure(cableCars: CableCarSystem): void {
    this.disposeInfra();

    for (const line of cableCars.lines.values()) {
      // Build steel support pylons along the line
      for (const p of line.pylons) {
        const baseY = p.groundY - 2.6;
        const height = Math.max(6, p.topY - baseY);

        const pylonGroup = new THREE.Group();
        pylonGroup.position.set(p.x, baseY, p.z);
        pylonGroup.rotation.y = p.angle;

        const mast = new THREE.Mesh(
          new THREE.CylinderGeometry(0.28, 0.52, height, 16),
          this.pylonMat,
        );
        mast.position.y = height * 0.5;
        mast.castShadow = true;
        mast.receiveShadow = true;
        pylonGroup.add(mast);

        const crossarm = new THREE.Mesh(
          new RoundedBoxGeometry(LATERAL_OFFSET * 2.55, 0.28, 0.38, 2, 0.06),
          this.pylonMat,
        );
        crossarm.position.y = height;
        crossarm.castShadow = true;
        pylonGroup.add(crossarm);

        for (const lx of [-LATERAL_OFFSET, LATERAL_OFFSET]) {
          const sheave = new THREE.Mesh(
            new THREE.CylinderGeometry(0.32, 0.32, 0.14, 16),
            this.cableMat,
          );
          sheave.rotation.z = Math.PI / 2;
          sheave.position.set(lx, height, 0);
          pylonGroup.add(sheave);
        }

        this.infraGroup.add(pylonGroup);
      }

      // Build dual sagging steel haul cables
      const steps = Math.max(16, Math.round(line.length / 6));
      for (const lateral of [-LATERAL_OFFSET, LATERAL_OFFSET]) {
        const pts: THREE.Vector3[] = [];
        for (let i = 0; i <= steps; i++) {
          const t = i / steps;
          const pt = sampleCableLinePoint(line, t, lateral);
          pts.push(new THREE.Vector3(pt.x, pt.y, pt.z));
        }
        const curve = new THREE.CatmullRomCurve3(pts);
        const tubeGeo = new THREE.TubeGeometry(curve, Math.max(20, steps), 0.075, 8, false);
        const cableMesh = new THREE.Mesh(tubeGeo, this.cableMat);
        cableMesh.castShadow = true;
        this.infraGroup.add(cableMesh);
      }
    }
  }

  public getInterpolatedPose(
    c: CableCarCabin,
    alpha: number,
  ): { x: number; y: number; z: number; angle: number } {
    return {
      x: c.prevX + (c.x - c.prevX) * alpha,
      y: c.prevY + (c.y - c.prevY) * alpha,
      z: c.prevZ + (c.z - c.prevZ) * alpha,
      angle: lerpAngle(c.prevAngle, c.angle, alpha),
    };
  }

  public update(
    cableCars: CableCarSystem,
    alpha: number,
    elapsedSeconds: number,
    nightFactor = 0,
    windStrength = 0.25,
  ): void {
    if (this.builtVersion !== cableCars.structureVersion) {
      this.builtVersion = cableCars.structureVersion;
      this.rebuildInfrastructure(cableCars);
    }

    this.cabinGlassMat.emissiveIntensity = 0.08 + nightFactor * 1.15;

    let count = 0;
    const dummy = this.dummy;
    const col = this.tmpCol;
    const swayScale = 0.02 + windStrength * 0.055;

    for (const c of cableCars.cabins.values()) {
      if (count >= this.capacity) break;
      const pose = this.getInterpolatedPose(c, alpha);
      const sway = Math.sin(elapsedSeconds * 1.9 + c.swayPhase) * swayScale;

      dummy.position.set(pose.x, pose.y, pose.z);
      dummy.rotation.set(0, pose.angle, sway);
      dummy.scale.setScalar(1);
      dummy.updateMatrix();

      this.cabinBodyMesh.setMatrixAt(count, dummy.matrix);
      this.cabinGlassMesh.setMatrixAt(count, dummy.matrix);
      this.cabinHangerMesh.setMatrixAt(count, dummy.matrix);
      col.setHex(CABIN_COLORS[c.colorIndex % CABIN_COLORS.length]);
      this.cabinBodyMesh.setColorAt(count, col);
      count += 1;
    }

    this.cabinBodyMesh.count = count;
    this.cabinGlassMesh.count = count;
    this.cabinHangerMesh.count = count;

    if (count > 0) {
      this.cabinBodyMesh.instanceMatrix.needsUpdate = true;
      this.cabinGlassMesh.instanceMatrix.needsUpdate = true;
      this.cabinHangerMesh.instanceMatrix.needsUpdate = true;
      if (this.cabinBodyMesh.instanceColor) this.cabinBodyMesh.instanceColor.needsUpdate = true;
    }
  }

  private disposeInfra(): void {
    this.infraGroup.traverse((obj) => {
      if (obj instanceof THREE.Mesh) {
        obj.geometry.dispose();
      }
    });
    this.infraGroup.clear();
  }

  public dispose(): void {
    this.disposeInfra();
    this.cabinBodyGeo.dispose();
    this.cabinGlassGeo.dispose();
    this.cabinHangerGeo.dispose();
    this.cabinBodyMat.dispose();
    this.cabinGlassMat.dispose();
    this.cabinHangerMat.dispose();
    this.pylonMat.dispose();
    this.cableMat.dispose();
    this.cabinBodyMesh.dispose();
    this.cabinGlassMesh.dispose();
    this.cabinHangerMesh.dispose();
  }
}
