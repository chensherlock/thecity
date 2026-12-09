import * as THREE from 'three';
import { createBuildingMesh } from '../assets/BuildingFactory';
import type { SmokeEmitterSpec, WorldSmokeEmitter } from '../assets/SmokeTypes';
import type { ZoneSystem } from '../sim/zoning/ZoneSystem';
import type { ActiveZoneType, BuildingLevel } from '../sim/zoning/ZoneTypes';

interface BuildingEntry {
  group: THREE.Group;
  zone: ActiveZoneType;
  level: BuildingLevel;
  variant: number;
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
  private builtVersion = -1;

  public sync(zones: ZoneSystem): void {
    if (zones.buildingVersion === this.builtVersion) return;
    this.builtVersion = zones.buildingVersion;

    // Remove deleted buildings
    for (const [id, entry] of this.entries) {
      if (!zones.buildings.has(id)) {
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
        existing.zone !== b.zone ||
        existing.level !== b.level ||
        existing.variant !== b.variant
      ) {
        if (existing) {
          this.disposeGroup(existing.group);
          this.group.remove(existing.group);
        }
        const meshGroup = createBuildingMesh(b.zone, b.level, b.variant);
        meshGroup.position.set(b.x, b.y, b.z);
        meshGroup.rotation.y = b.angle;
        this.group.add(meshGroup);
        this.entries.set(b.id, {
          group: meshGroup,
          zone: b.zone,
          level: b.level,
          variant: b.variant,
          smokeEmitters: (meshGroup.userData.smokeEmitters as SmokeEmitterSpec[] | undefined) ?? [],
        });
      } else {
        existing.group.position.set(b.x, b.y, b.z);
        existing.group.rotation.y = b.angle;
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
      if (entry.smokeEmitters.length === 0 || entry.group.scale.y < 0.92) continue;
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
