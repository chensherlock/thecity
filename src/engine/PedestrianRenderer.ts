import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/examples/jsm/geometries/RoundedBoxGeometry.js';
import { mergeGeometriesSimple } from '../assets/GeoUtils';
import type { PedestrianSystem } from '../sim/traffic/PedestrianSystem';

const JACKET_COLORS = [
  0x2b4c7e,
  0x475569,
  0x9a3412,
  0x1e3a5f,
  0x15803d,
  0xb91c1c,
  0x7c2d12,
  0xd97706,
  0x334155,
  0xe2e8f0,
];

const PANTS_COLORS = [0x1e293b, 0x334155, 0x1d4ed8, 0x4b5563, 0x786852, 0x292524];

const SKIN_COLORS = [0xf6d2b5, 0xe8b896, 0xd49c73, 0xa86b42];

const HAIR_COLORS = [0x1c1917, 0x3f2a1d, 0x6b4423, 0xa67c52, 0x475569, 0x27272a];

const PACK_COLORS = [0xe11d48, 0x0284c7, 0x0f766e, 0xd97706, 0x334155];

function lerpAngle(a: number, b: number, t: number): number {
  let diff = b - a;
  while (diff > Math.PI) diff -= Math.PI * 2;
  while (diff < -Math.PI) diff += Math.PI * 2;
  return a + diff * t;
}

/**
 * Instanced 3D articulated human pedestrians with head, hair, torso,
 * swinging arms, alternating stride legs with shoes, and occasional backpacks.
 */
export class PedestrianRenderer {
  public readonly group = new THREE.Group();

  private readonly capacity = 200;
  private readonly headGeo: THREE.BufferGeometry;
  private readonly hairGeo: THREE.BufferGeometry;
  private readonly torsoGeo: THREE.BufferGeometry;
  private readonly armGeo: THREE.BufferGeometry;
  private readonly legGeo: THREE.BufferGeometry;
  private readonly packGeo: THREE.BufferGeometry;

  private readonly skinMat: THREE.MeshStandardMaterial;
  private readonly hairMat: THREE.MeshStandardMaterial;
  private readonly torsoMat: THREE.MeshStandardMaterial;
  private readonly pantsMat: THREE.MeshStandardMaterial;
  private readonly packMat: THREE.MeshStandardMaterial;

  private readonly headMesh: THREE.InstancedMesh;
  private readonly hairMesh: THREE.InstancedMesh;
  private readonly torsoMesh: THREE.InstancedMesh;
  private readonly leftArmMesh: THREE.InstancedMesh;
  private readonly rightArmMesh: THREE.InstancedMesh;
  private readonly leftLegMesh: THREE.InstancedMesh;
  private readonly rightLegMesh: THREE.InstancedMesh;
  private readonly packMesh: THREE.InstancedMesh;

  private readonly dummy = new THREE.Object3D();
  private readonly limbDummy = new THREE.Object3D();
  private readonly tmpColor = new THREE.Color();

  constructor() {
    // 1) Head + slender neck relative to hip/ground root (eye height ~1.52m, total ~1.62m)
    const neck = new THREE.CylinderGeometry(0.055, 0.065, 0.12, 10);
    neck.translate(0, 1.32, 0);
    const cranium = new THREE.SphereGeometry(0.125, 16, 12);
    cranium.scale(0.92, 1.06, 0.98);
    cranium.translate(0, 1.46, 0);
    this.headGeo = mergeGeometriesSimple([neck, cranium]);

    // 2) Sculpted hair cap / crown
    const hairTop = new THREE.SphereGeometry(0.132, 16, 12, 0, Math.PI * 2, 0, Math.PI * 0.62);
    hairTop.scale(0.95, 1.04, 1.03);
    hairTop.translate(0, 1.47, -0.015);
    const hairBack = new RoundedBoxGeometry(0.19, 0.12, 0.09, 2, 0.03);
    hairBack.translate(0, 1.41, -0.085);
    this.hairGeo = mergeGeometriesSimple([hairTop, hairBack]);

    // 3) Tapered jacket / shirt torso + waist + collar trim
    const chest = new RoundedBoxGeometry(0.36, 0.48, 0.2, 3, 0.065);
    chest.translate(0, 1.04, 0);
    const collar = new THREE.CylinderGeometry(0.095, 0.115, 0.06, 12);
    collar.translate(0, 1.29, 0);
    this.torsoGeo = mergeGeometriesSimple([chest, collar]);

    // 4) Articulated arm pivoted at shoulder origin (0, 0, 0) extending downward -Y
    const sleeve = new THREE.CapsuleGeometry(0.048, 0.3, 5, 10);
    sleeve.translate(0, -0.19, 0);
    const hand = new THREE.SphereGeometry(0.044, 10, 8);
    hand.translate(0, -0.4, 0.02);
    this.armGeo = mergeGeometriesSimple([sleeve, hand]);

    // 5) Articulated leg + sneaker pivoted at hip origin (0, 0, 0) extending downward -Y
    const legCol = new THREE.CapsuleGeometry(0.062, 0.5, 5, 10);
    legCol.translate(0, -0.32, 0);
    const shoe = new RoundedBoxGeometry(0.12, 0.09, 0.21, 2, 0.03);
    shoe.translate(0, -0.64, 0.045);
    this.legGeo = mergeGeometriesSimple([legCol, shoe]);

    // 6) Optional compact commuter backpack
    this.packGeo = new RoundedBoxGeometry(0.24, 0.34, 0.13, 2, 0.045);
    this.packGeo.translate(0, 1.04, -0.15);

    this.skinMat = new THREE.MeshStandardMaterial({
      color: 0xffffff,
      roughness: 0.72,
      flatShading: false,
    });
    this.hairMat = new THREE.MeshStandardMaterial({
      color: 0xffffff,
      roughness: 0.85,
      flatShading: false,
    });
    this.torsoMat = new THREE.MeshStandardMaterial({
      color: 0xffffff,
      roughness: 0.76,
      flatShading: false,
    });
    this.pantsMat = new THREE.MeshStandardMaterial({
      color: 0xffffff,
      roughness: 0.86,
      flatShading: false,
    });
    this.packMat = new THREE.MeshStandardMaterial({
      color: 0xffffff,
      roughness: 0.74,
      flatShading: false,
    });

    this.headMesh = this.makeInstanced(this.headGeo, this.skinMat);
    this.hairMesh = this.makeInstanced(this.hairGeo, this.hairMat);
    this.torsoMesh = this.makeInstanced(this.torsoGeo, this.torsoMat);
    this.leftArmMesh = this.makeInstanced(this.armGeo, this.torsoMat);
    this.rightArmMesh = this.makeInstanced(this.armGeo, this.torsoMat);
    this.leftLegMesh = this.makeInstanced(this.legGeo, this.pantsMat);
    this.rightLegMesh = this.makeInstanced(this.legGeo, this.pantsMat);
    this.packMesh = this.makeInstanced(this.packGeo, this.packMat);

    this.group.add(
      this.headMesh,
      this.hairMesh,
      this.torsoMesh,
      this.leftArmMesh,
      this.rightArmMesh,
      this.leftLegMesh,
      this.rightLegMesh,
      this.packMesh,
    );
  }

  private makeInstanced(geo: THREE.BufferGeometry, mat: THREE.Material): THREE.InstancedMesh {
    const inst = new THREE.InstancedMesh(geo, mat, this.capacity);
    inst.count = 0;
    inst.frustumCulled = false;
    inst.castShadow = true;
    inst.receiveShadow = false;
    const white = new THREE.Color(0xffffff);
    for (let i = 0; i < this.capacity; i++) {
      inst.setColorAt(i, white);
    }
    if (inst.instanceColor) inst.instanceColor.needsUpdate = true;
    return inst;
  }

  public update(pedestrians: PedestrianSystem, alpha: number): void {
    let count = 0;
    let packCount = 0;
    const dummy = this.dummy;
    const limb = this.limbDummy;
    const col = this.tmpColor;

    dummy.rotation.order = 'YXZ';
    limb.rotation.order = 'YXZ';

    for (const p of pedestrians.pedestrians.values()) {
      if (count >= this.capacity) break;
      const x = p.prevX + (p.x - p.prevX) * alpha;
      const y = p.prevY + (p.y - p.prevY) * alpha;
      const z = p.prevZ + (p.z - p.prevZ) * alpha;
      const angle = lerpAngle(p.prevAngle, p.angle, alpha);

      const heightScale = 0.92 + ((p.shirtColorIndex * 7 + p.skinColorIndex * 3) % 10) * 0.015;
      const stride = Math.sin(p.walkPhase);
      const bob = Math.abs(stride) * 0.045 * heightScale;
      const torsoPitch = 0.06;
      const torsoYaw = angle + stride * 0.05;

      const sinA = Math.sin(angle);
      const cosA = Math.cos(angle);
      // Right vector (+X in local frame) rotated by Y angle
      const rx = cosA;
      const rz = -sinA;

      // Upper body & head
      dummy.position.set(x, y + bob, z);
      dummy.rotation.set(torsoPitch, torsoYaw, 0);
      dummy.scale.setScalar(heightScale);
      dummy.updateMatrix();
      this.headMesh.setMatrixAt(count, dummy.matrix);
      this.hairMesh.setMatrixAt(count, dummy.matrix);
      this.torsoMesh.setMatrixAt(count, dummy.matrix);

      // Shoulders at y=1.22, lateral x=+-0.22
      const shoulderY = y + bob + 1.22 * heightScale;
      const shoulderOff = 0.22 * heightScale;
      const armSwing = stride * 0.56;

      limb.position.set(x - rx * shoulderOff, shoulderY, z - rz * shoulderOff);
      limb.rotation.set(-armSwing, angle, 0.05);
      limb.scale.setScalar(heightScale);
      limb.updateMatrix();
      this.leftArmMesh.setMatrixAt(count, limb.matrix);

      limb.position.set(x + rx * shoulderOff, shoulderY, z + rz * shoulderOff);
      limb.rotation.set(armSwing, angle, -0.05);
      limb.scale.setScalar(heightScale);
      limb.updateMatrix();
      this.rightArmMesh.setMatrixAt(count, limb.matrix);

      // Hips at y=0.69, lateral x=+-0.095
      const hipY = y + bob + 0.69 * heightScale;
      const hipOff = 0.095 * heightScale;
      const legSwing = stride * 0.66;

      limb.position.set(x - rx * hipOff, hipY, z - rz * hipOff);
      limb.rotation.set(legSwing, angle, 0);
      limb.scale.setScalar(heightScale);
      limb.updateMatrix();
      this.leftLegMesh.setMatrixAt(count, limb.matrix);

      limb.position.set(x + rx * hipOff, hipY, z + rz * hipOff);
      limb.rotation.set(-legSwing, angle, 0);
      limb.scale.setScalar(heightScale);
      limb.updateMatrix();
      this.rightLegMesh.setMatrixAt(count, limb.matrix);

      // Color variations
      col.setHex(SKIN_COLORS[p.skinColorIndex % SKIN_COLORS.length]);
      this.headMesh.setColorAt(count, col);

      col.setHex(HAIR_COLORS[(p.skinColorIndex + p.shirtColorIndex) % HAIR_COLORS.length]);
      this.hairMesh.setColorAt(count, col);

      const shirtCol = JACKET_COLORS[p.shirtColorIndex % JACKET_COLORS.length];
      col.setHex(shirtCol);
      this.torsoMesh.setColorAt(count, col);
      this.leftArmMesh.setColorAt(count, col);
      this.rightArmMesh.setColorAt(count, col);

      const pantsCol = PANTS_COLORS[(p.shirtColorIndex * 3 + p.skinColorIndex) % PANTS_COLORS.length];
      col.setHex(pantsCol);
      this.leftLegMesh.setColorAt(count, col);
      this.rightLegMesh.setColorAt(count, col);

      // ~35% of pedestrians carry a commuter backpack
      if ((p.shirtColorIndex + p.skinColorIndex) % 3 === 0) {
        this.packMesh.setMatrixAt(packCount, dummy.matrix);
        col.setHex(PACK_COLORS[(p.shirtColorIndex + 1) % PACK_COLORS.length]);
        this.packMesh.setColorAt(packCount, col);
        packCount += 1;
      }

      count += 1;
    }

    this.headMesh.count = count;
    this.hairMesh.count = count;
    this.torsoMesh.count = count;
    this.leftArmMesh.count = count;
    this.rightArmMesh.count = count;
    this.leftLegMesh.count = count;
    this.rightLegMesh.count = count;
    this.packMesh.count = packCount;

    if (count > 0) {
      this.headMesh.instanceMatrix.needsUpdate = true;
      this.hairMesh.instanceMatrix.needsUpdate = true;
      this.torsoMesh.instanceMatrix.needsUpdate = true;
      this.leftArmMesh.instanceMatrix.needsUpdate = true;
      this.rightArmMesh.instanceMatrix.needsUpdate = true;
      this.leftLegMesh.instanceMatrix.needsUpdate = true;
      this.rightLegMesh.instanceMatrix.needsUpdate = true;
      if (this.headMesh.instanceColor) this.headMesh.instanceColor.needsUpdate = true;
      if (this.hairMesh.instanceColor) this.hairMesh.instanceColor.needsUpdate = true;
      if (this.torsoMesh.instanceColor) this.torsoMesh.instanceColor.needsUpdate = true;
      if (this.leftArmMesh.instanceColor) this.leftArmMesh.instanceColor.needsUpdate = true;
      if (this.rightArmMesh.instanceColor) this.rightArmMesh.instanceColor.needsUpdate = true;
      if (this.leftLegMesh.instanceColor) this.leftLegMesh.instanceColor.needsUpdate = true;
      if (this.rightLegMesh.instanceColor) this.rightLegMesh.instanceColor.needsUpdate = true;
    }
    if (packCount > 0) {
      this.packMesh.instanceMatrix.needsUpdate = true;
      if (this.packMesh.instanceColor) this.packMesh.instanceColor.needsUpdate = true;
    }
  }

  public dispose(): void {
    this.headGeo.dispose();
    this.hairGeo.dispose();
    this.torsoGeo.dispose();
    this.armGeo.dispose();
    this.legGeo.dispose();
    this.packGeo.dispose();
    this.skinMat.dispose();
    this.hairMat.dispose();
    this.torsoMat.dispose();
    this.pantsMat.dispose();
    this.packMat.dispose();
    this.headMesh.dispose();
    this.hairMesh.dispose();
    this.torsoMesh.dispose();
    this.leftArmMesh.dispose();
    this.rightArmMesh.dispose();
    this.leftLegMesh.dispose();
    this.rightLegMesh.dispose();
    this.packMesh.dispose();
  }
}
