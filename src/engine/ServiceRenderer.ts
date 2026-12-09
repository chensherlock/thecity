import * as THREE from 'three';
import { createCivicMesh } from '../assets/CivicFactory';
import type { SmokeEmitterSpec, WorldSmokeEmitter } from '../assets/SmokeTypes';
import type { ServiceSystem } from '../sim/services/ServiceSystem';

interface ServiceEntry {
  group: THREE.Group;
  rotor?: THREE.Object3D;
  yRotors: THREE.Object3D[];
  smokeEmitters: SmokeEmitterSpec[];
}

/**
 * Renders placed civic landmarks (wind turbines, water towers, fire/police/clinic, parks)
 * and animates wind turbine rotors.
 */
export class ServiceRenderer {
  public readonly group = new THREE.Group();
  private readonly entries = new Map<string, ServiceEntry>();
  private builtVersion = -1;

  public sync(services: ServiceSystem): void {
    if (services.version === this.builtVersion) return;
    this.builtVersion = services.version;

    for (const [id, entry] of this.entries) {
      if (!services.buildings.has(id)) {
        this.disposeGroup(entry.group);
        this.group.remove(entry.group);
        this.entries.delete(id);
      }
    }

    for (const b of services.buildings.values()) {
      const existing = this.entries.get(b.id);
      if (existing) {
        existing.group.position.set(b.x, b.y, b.z);
        continue;
      }
      const meshGroup = createCivicMesh(b.type);
      meshGroup.position.set(b.x, b.y, b.z);
      meshGroup.rotation.y = b.angle;
      this.group.add(meshGroup);
      this.entries.set(b.id, {
        group: meshGroup,
        rotor: meshGroup.userData.rotor as THREE.Object3D | undefined,
        yRotors: (meshGroup.userData.yRotors as THREE.Object3D[] | undefined) ?? [],
        smokeEmitters: (meshGroup.userData.smokeEmitters as SmokeEmitterSpec[] | undefined) ?? [],
      });
    }
  }

  public update(dt: number): void {
    for (const entry of this.entries.values()) {
      if (entry.rotor) {
        entry.rotor.rotation.z += dt * 1.9;
      }
      for (const yr of entry.yRotors) {
        yr.rotation.y += dt * 1.1;
      }
    }
  }

  public getWorldSmokeEmitters(): WorldSmokeEmitter[] {
    const out: WorldSmokeEmitter[] = [];
    for (const entry of this.entries.values()) {
      if (entry.smokeEmitters.length === 0) continue;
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

  private disposeGroup(grp: THREE.Group): void {
    grp.traverse((obj) => {
      if (obj instanceof THREE.Mesh) {
        obj.geometry.dispose();
      }
    });
  }

  public dispose(): void {
    for (const entry of this.entries.values()) {
      this.disposeGroup(entry.group);
      this.group.remove(entry.group);
    }
    this.entries.clear();
  }
}
