import * as THREE from 'three';
import { PALETTE } from '../assets/Palette';
import type { ZoneSystem } from '../sim/zoning/ZoneSystem';
import { LOT_SIZE } from '../sim/zoning/ZoneTypes';

/**
 * Renders zoned and candidate roadside lots using two InstancedMesh batches
 * (translucent interior fills + subtle crisp outer borders).
 */
export class ZoneRenderer {
  public readonly group = new THREE.Group();

  private readonly fillGeo: THREE.PlaneGeometry;
  private readonly fillMat: THREE.MeshBasicMaterial;
  private readonly borderGeo: THREE.BufferGeometry;
  private readonly borderMat: THREE.MeshBasicMaterial;

  private fillMesh: THREE.InstancedMesh;
  private borderMesh: THREE.InstancedMesh;
  private capacity = 128;

  private builtLotVersion = -1;
  private builtShowEmpty = false;

  private readonly dummy = new THREE.Object3D();
  private readonly cR = new THREE.Color(PALETTE.zoneR);
  private readonly cC = new THREE.Color(PALETTE.zoneC);
  private readonly cI = new THREE.Color(PALETTE.zoneI);
  private readonly cEmpty = new THREE.Color(PALETTE.lotEmpty);
  private readonly borderEmpty = new THREE.Color(0xffffff);
  private readonly tmpCol = new THREE.Color();

  constructor() {
    this.fillGeo = new THREE.PlaneGeometry(LOT_SIZE - 0.6, LOT_SIZE - 0.6);
    this.fillGeo.rotateX(-Math.PI / 2);

    this.fillMat = new THREE.MeshBasicMaterial({
      color: 0xffffff,
      transparent: true,
      opacity: 0.44,
      depthWrite: false,
      polygonOffset: true,
      polygonOffsetFactor: -2,
      polygonOffsetUnits: -2,
    });

    // Thin outer square frame ring in XZ
    const outer = (LOT_SIZE - 0.38) * 0.5;
    const inner = (LOT_SIZE - 0.72) * 0.5;
    const ringShape = new THREE.Shape();
    ringShape.moveTo(-outer, -outer);
    ringShape.lineTo(outer, -outer);
    ringShape.lineTo(outer, outer);
    ringShape.lineTo(-outer, outer);
    ringShape.closePath();

    const hole = new THREE.Path();
    hole.moveTo(-inner, -inner);
    hole.lineTo(inner, -inner);
    hole.lineTo(inner, inner);
    hole.lineTo(-inner, inner);
    hole.closePath();
    ringShape.holes.push(hole);

    this.borderGeo = new THREE.ShapeGeometry(ringShape);
    this.borderGeo.rotateX(-Math.PI / 2);

    this.borderMat = new THREE.MeshBasicMaterial({
      color: 0xffffff,
      transparent: true,
      opacity: 0.72,
      depthWrite: false,
      polygonOffset: true,
      polygonOffsetFactor: -3,
      polygonOffsetUnits: -3,
    });

    this.fillMesh = this.createInstanced(this.fillGeo, this.fillMat, this.capacity);
    this.borderMesh = this.createInstanced(this.borderGeo, this.borderMat, this.capacity);
    this.group.add(this.fillMesh, this.borderMesh);
  }

  private createInstanced(
    geo: THREE.BufferGeometry,
    mat: THREE.Material,
    cap: number,
  ): THREE.InstancedMesh {
    const inst = new THREE.InstancedMesh(geo, mat, cap);
    inst.count = 0;
    inst.frustumCulled = false;
    const white = new THREE.Color(0xffffff);
    for (let i = 0; i < cap; i++) {
      inst.setColorAt(i, white);
    }
    if (inst.instanceColor) inst.instanceColor.needsUpdate = true;
    return inst;
  }

  private ensureCapacity(required: number): void {
    if (required <= this.capacity) return;
    while (this.capacity < required) {
      this.capacity *= 2;
    }
    this.group.remove(this.fillMesh, this.borderMesh);
    this.fillMesh.dispose();
    this.borderMesh.dispose();
    this.fillMesh = this.createInstanced(this.fillGeo, this.fillMat, this.capacity);
    this.borderMesh = this.createInstanced(this.borderGeo, this.borderMat, this.capacity);
    this.group.add(this.fillMesh, this.borderMesh);
  }

  public sync(zones: ZoneSystem, showEmptyLots: boolean): void {
    if (zones.lotVersion === this.builtLotVersion && showEmptyLots === this.builtShowEmpty) {
      return;
    }
    this.builtLotVersion = zones.lotVersion;
    this.builtShowEmpty = showEmptyLots;

    this.ensureCapacity(Math.max(1, zones.lots.size));

    const dummy = this.dummy;
    const cR = this.cR;
    const cC = this.cC;
    const cI = this.cI;
    const cEmpty = this.cEmpty;
    const borderEmpty = this.borderEmpty;
    const col = this.tmpCol;

    let count = 0;
    for (const lot of zones.lots.values()) {
      if (lot.buildingId !== null) continue;
      if (lot.zone === 'none' && !showEmptyLots) continue;

      dummy.position.set(lot.x, lot.y + 0.14, lot.z);
      dummy.rotation.set(0, lot.angle, 0);
      dummy.scale.set(1, 1, 1);
      dummy.updateMatrix();

      this.fillMesh.setMatrixAt(count, dummy.matrix);
      this.borderMesh.setMatrixAt(count, dummy.matrix);

      if (lot.zone === 'residential') {
        col.copy(cR);
        this.fillMesh.setColorAt(count, col);
        this.borderMesh.setColorAt(count, col);
      } else if (lot.zone === 'commercial') {
        col.copy(cC);
        this.fillMesh.setColorAt(count, col);
        this.borderMesh.setColorAt(count, col);
      } else if (lot.zone === 'industrial') {
        col.copy(cI);
        this.fillMesh.setColorAt(count, col);
        this.borderMesh.setColorAt(count, col);
      } else {
        this.fillMesh.setColorAt(count, cEmpty);
        this.borderMesh.setColorAt(count, borderEmpty);
      }
      count += 1;
    }

    this.fillMesh.count = count;
    this.borderMesh.count = count;
    this.fillMesh.instanceMatrix.needsUpdate = true;
    this.borderMesh.instanceMatrix.needsUpdate = true;
    if (this.fillMesh.instanceColor) this.fillMesh.instanceColor.needsUpdate = true;
    if (this.borderMesh.instanceColor) this.borderMesh.instanceColor.needsUpdate = true;
  }

  public dispose(): void {
    this.fillGeo.dispose();
    this.fillMat.dispose();
    this.borderGeo.dispose();
    this.borderMat.dispose();
    this.fillMesh.dispose();
    this.borderMesh.dispose();
  }
}
