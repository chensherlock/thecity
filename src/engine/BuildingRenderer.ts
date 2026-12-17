import * as THREE from 'three';
import { createBuildingMesh } from '../assets/BuildingFactory';
import { externalModels } from '../assets/ExternalModelLibrary';
import { mergeGeometriesSimple } from '../assets/GeoUtils';
import type { SmokeEmitterSpec, WorldSmokeEmitter } from '../assets/SmokeTypes';
import type { ZoneSystem } from '../sim/zoning/ZoneSystem';
import type { ActiveZoneType, BuildingLevel } from '../sim/zoning/ZoneTypes';

interface BuildingEntry {
  group: THREE.Group;
  zone: ActiveZoneType;
  level: BuildingLevel;
  variant: number;
  abandoned: boolean;
  occupants: number;
  windowOverlay?: THREE.Mesh;
  smokeEmitters: SmokeEmitterSpec[];
}

function easeOutBack(t: number): number {
  const c1 = 1.5;
  const c3 = c1 + 1;
  return 1 + c3 * Math.pow(t - 1, 3) + c1 * Math.pow(t - 1, 2);
}

/**
 * Manages 3D procedural low-poly building models and smooth pop-in growth animations.
 */
export class BuildingRenderer {
  public readonly group = new THREE.Group();
  private readonly entries = new Map<string, BuildingEntry>();
  private readonly windowGlowMat = new THREE.MeshBasicMaterial({
    color: 0xffe49e,
    transparent: true,
    opacity: 0,
    depthWrite: false,
  });
  private builtVersion = -1;
  private builtModelVersion = -1;

  public setNightFactor(nightFactor: number): void {
    const active = nightFactor > 0.08;
    this.windowGlowMat.visible = active;
    this.windowGlowMat.opacity = active ? Math.min(0.92, (nightFactor - 0.08) * 1.18) : 0;
  }

  private buildOccupancyWindowOverlay(
    meshGroup: THREE.Group,
    occupants: number,
    seed: number,
  ): THREE.Mesh | undefined {
    // Procedural BuildingFactory buildings already have real emissive window materials on their
    // actual facade geometry (and often use tapered/stepped/spire silhouettes like Burj Khalifa / 101),
    // so only add occupancy window quads to external GLB models that lack emissive maps.
    if (!meshGroup.userData.sharedModel) return undefined;

    const litCount =
      occupants <= 0 ? 0 : Math.min(72, Math.max(4, Math.round(occupants * 0.75)));
    if (litCount <= 0) return undefined;

    // Temporarily reset world position & rotation so geometry is ALWAYS computed in local space
    // (otherwise rebuilding overlays when occupancy changes double-applies b.x/b.y/b.z and b.angle!)
    const savedPos = meshGroup.position.clone();
    const savedRotY = meshGroup.rotation.y;
    meshGroup.position.set(0, 0, 0);
    meshGroup.rotation.y = 0;
    meshGroup.updateMatrixWorld(true);

    // Collect actual above-ground facade vertices in scaled local space (skipping underground plinth)
    const verts: Array<{ x: number; y: number; z: number }> = [];
    let maxVertY = 0;
    const tmpV = new THREE.Vector3();
    meshGroup.traverse((obj) => {
      if (!(obj instanceof THREE.Mesh)) return;
      const geo = obj.geometry;
      const posAttr = geo.getAttribute('position');
      if (!posAttr) return;
      // Skip underground concrete foundation skirt
      if (obj.position.y < -0.5) return;
      const matW = obj.matrixWorld;
      for (let i = 0; i < posAttr.count; i++) {
        tmpV.fromBufferAttribute(posAttr, i).applyMatrix4(matW);
        if (tmpV.y < 0.05) continue;
        verts.push({ x: tmpV.x, y: tmpV.y, z: tmpV.z });
        if (tmpV.y > maxVertY) maxVertY = tmpV.y;
      }
    });

    // Restore world transform immediately
    meshGroup.position.copy(savedPos);
    meshGroup.rotation.y = savedRotY;
    meshGroup.updateMatrixWorld(true);

    if (verts.length < 8 || maxVertY < 2.2) return undefined;

    const minY = 1.25;
    const maxY = maxVertY - 1.1;
    if (maxY <= minY + 0.4) return undefined;

    const floors = Math.max(1, Math.floor((maxY - minY) / 1.55));
    const slots: Array<{ x: number; y: number; z: number; rotY: number }> = [];

    // Compute tight per-floor horizontal bounds from actual vertices at that floor's height band
    // so stepped upper tiers, pitched roofs, and spires never get floating window quads.
    for (let f = 0; f < floors; f++) {
      const y = minY + ((f + 0.45) / floors) * (maxY - minY);
      let minX = Infinity;
      let maxX = -Infinity;
      let minZ = Infinity;
      let maxZ = -Infinity;
      let hits = 0;
      for (let i = 0; i < verts.length; i++) {
        const v = verts[i];
        if (Math.abs(v.y - y) <= 0.95) {
          if (v.x < minX) minX = v.x;
          if (v.x > maxX) maxX = v.x;
          if (v.z < minZ) minZ = v.z;
          if (v.z > maxZ) maxZ = v.z;
          hits += 1;
        }
      }
      const wX = maxX - minX;
      const wZ = maxZ - minZ;
      if (hits < 4 || wX < 1.8 || wZ < 1.8) continue;

      const cx = (minX + maxX) * 0.5;
      const cz = (minZ + maxZ) * 0.5;
      const halfX = wX * 0.5 + 0.025;
      const halfZ = wZ * 0.5 + 0.025;
      const colsX = Math.max(2, Math.floor((wX * 0.72) / 1.15));
      const colsZ = Math.max(2, Math.floor((wZ * 0.72) / 1.15));

      for (let c = 0; c < colsX; c++) {
        const x = cx + ((c + 0.5) / colsX - 0.5) * (wX * 0.68);
        slots.push({ x, y, z: cz + halfZ, rotY: 0 });
        slots.push({ x, y, z: cz - halfZ, rotY: Math.PI });
      }
      for (let c = 0; c < colsZ; c++) {
        const z = cz + ((c + 0.5) / colsZ - 0.5) * (wZ * 0.68);
        slots.push({ x: cx + halfX, y, z, rotY: Math.PI / 2 });
        slots.push({ x: cx - halfX, y, z, rotY: -Math.PI / 2 });
      }
    }
    if (slots.length === 0) return undefined;

    // Deterministic stride selection so more occupants lights more windows across all 4 facades
    const chosenCount = Math.min(litCount, slots.length);
    const quads: THREE.BufferGeometry[] = [];
    const stride = slots.length > 7 ? 7 : 1;
    let idx = Math.abs(seed) % slots.length;
    const used = new Set<number>();
    for (let k = 0; k < chosenCount; k++) {
      while (used.has(idx)) {
        idx = (idx + 1) % slots.length;
      }
      used.add(idx);
      const s = slots[idx];
      const q = new THREE.PlaneGeometry(0.46, 0.52);
      if (s.rotY !== 0) q.rotateY(s.rotY);
      q.translate(s.x, s.y, s.z);
      quads.push(q);
      idx = (idx + stride) % slots.length;
    }

    const merged = mergeGeometriesSimple(quads);
    for (const q of quads) q.dispose();
    const mesh = new THREE.Mesh(merged, this.windowGlowMat);
    // Vertices were sampled with meshGroup.scale applied; invert parent scale so quads sit flush
    const sx = Math.abs(meshGroup.scale.x) > 1e-4 ? meshGroup.scale.x : 1;
    const sy = Math.abs(meshGroup.scale.y) > 1e-4 ? meshGroup.scale.y : 1;
    const sz = Math.abs(meshGroup.scale.z) > 1e-4 ? meshGroup.scale.z : 1;
    mesh.scale.set(1 / sx, 1 / sy, 1 / sz);
    mesh.renderOrder = 2;
    return mesh;
  }

  public sync(zones: ZoneSystem): void {
    const modelsChanged = externalModels.version !== this.builtModelVersion;
    if (zones.buildingVersion === this.builtVersion && !modelsChanged) return;
    this.builtVersion = zones.buildingVersion;
    this.builtModelVersion = externalModels.version;

    // Remove deleted buildings
    for (const [id, entry] of this.entries) {
      if (!zones.buildings.has(id)) {
        entry.windowOverlay?.geometry.dispose();
        this.disposeGroup(entry.group);
        this.group.remove(entry.group);
        this.entries.delete(id);
      }
    }

    // Add or upgrade buildings
    for (const b of zones.buildings.values()) {
      const existing = this.entries.get(b.id);
      if (
        !existing ||
        modelsChanged ||
        existing.zone !== b.zone ||
        existing.level !== b.level ||
        existing.variant !== b.variant ||
        existing.abandoned !== Boolean(b.abandoned)
      ) {
        if (existing) {
          existing.windowOverlay?.geometry.dispose();
          this.disposeGroup(existing.group);
          this.group.remove(existing.group);
        }
        const meshGroup =
          externalModels.cloneBuildingModel(b.zone, b.level, b.variant) ??
          createBuildingMesh(b.zone, b.level, b.variant);
        if (b.abandoned) this.applyVacancyMaterials(meshGroup);
        const occupants = b.abandoned ? 0 : b.residents + b.jobs;
        const windowOverlay = this.buildOccupancyWindowOverlay(
          meshGroup,
          occupants,
          b.variant * 31 + b.level * 17,
        );
        if (windowOverlay) {
          meshGroup.add(windowOverlay);
        }
        meshGroup.position.set(b.x, b.y, b.z);
        meshGroup.rotation.y = b.angle;
        this.group.add(meshGroup);
        this.entries.set(b.id, {
          group: meshGroup,
          zone: b.zone,
          level: b.level,
          variant: b.variant,
          abandoned: Boolean(b.abandoned),
          occupants,
          windowOverlay,
          smokeEmitters: (meshGroup.userData.smokeEmitters as SmokeEmitterSpec[] | undefined) ?? [],
        });
      } else {
        existing.group.position.set(b.x, b.y, b.z);
        existing.group.rotation.y = b.angle;
        const occupants = b.abandoned ? 0 : b.residents + b.jobs;
        if (occupants !== existing.occupants) {
          if (existing.windowOverlay) {
            existing.group.remove(existing.windowOverlay);
            existing.windowOverlay.geometry.dispose();
            existing.windowOverlay = undefined;
          }
          const nextOverlay = this.buildOccupancyWindowOverlay(
            existing.group,
            occupants,
            b.variant * 31 + b.level * 17,
          );
          if (nextOverlay) {
            existing.group.add(nextOverlay);
            existing.windowOverlay = nextOverlay;
          }
          existing.occupants = occupants;
        }
      }
    }
  }

  public update(zones: ZoneSystem): void {
    for (const b of zones.buildings.values()) {
      const entry = this.entries.get(b.id);
      if (!entry) continue;
      if (b.progress < 1) {
        const sY = Math.max(0.08, easeOutBack(b.progress));
        const sXZ = 0.72 + 0.28 * Math.min(1, b.progress * 1.25);
        entry.group.scale.set(sXZ, sY, sXZ);
      } else if (entry.group.scale.y !== 1 || entry.group.scale.x !== 1) {
        entry.group.scale.set(1, 1, 1);
      }
    }
  }

  public getWorldSmokeEmitters(): WorldSmokeEmitter[] {
    const out: WorldSmokeEmitter[] = [];
    for (const entry of this.entries.values()) {
      if (entry.abandoned || entry.smokeEmitters.length === 0 || entry.group.scale.y < 0.92) continue;
      const pos = entry.group.position;
      const angle = entry.group.rotation.y;
      const cos = Math.cos(angle);
      const sin = Math.sin(angle);
      for (const e of entry.smokeEmitters) {
        out.push({
          x: pos.x + e.x * cos + e.z * sin,
          y: pos.y + e.y,
          z: pos.z - e.x * sin + e.z * cos,
          scale: e.scale ?? 1,
          color: e.color ?? 0x9ca3af,
          rate: e.rate ?? 2.0,
        });
      }
    }
    return out;
  }

  // Clone only the affected materials. Neighbouring homes can share the
  // original model and its day/night window materials.
  private applyVacancyMaterials(group: THREE.Group): void {
    const copies = new Map<THREE.Material, THREE.Material>();
    const weathered = (material: THREE.Material) => {
      const existing = copies.get(material);
      if (existing) return existing;
      const copy = material.clone();
      if (copy instanceof THREE.MeshStandardMaterial) {
        copy.color.lerp(new THREE.Color(0x75695b), 0.65).multiplyScalar(0.65);
        copy.emissiveIntensity = 0;
        copy.roughness = 1;
      }
      copies.set(material, copy);
      return copy;
    };
    group.traverse(obj => {
      if (!(obj instanceof THREE.Mesh)) return;
      obj.material = Array.isArray(obj.material)
        ? obj.material.map(weathered)
        : weathered(obj.material);
    });
    group.userData.vacancyMaterials = Array.from(copies.values());
  }

  private disposeGroup(grp: THREE.Group): void {
    for (const material of grp.userData.vacancyMaterials ?? []) material.dispose();
    if (grp.userData.sharedModel) return;
    grp.traverse((obj) => {
      if (obj instanceof THREE.Mesh && !obj.userData.sharedModel) {
        obj.geometry.dispose();
      }
    });
  }

  public dispose(): void {
    for (const entry of this.entries.values()) {
      if (entry.windowOverlay) {
        entry.windowOverlay.geometry.dispose();
      }
      this.disposeGroup(entry.group);
      this.group.remove(entry.group);
    }
    this.entries.clear();
    this.windowGlowMat.dispose();
  }
}
