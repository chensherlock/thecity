import * as THREE from 'three';
import { createCivicMesh } from '../assets/CivicFactory';
import { externalModels } from '../assets/ExternalModelLibrary';
import { PALETTE } from '../assets/Palette';
import type { SmokeEmitterSpec, WorldSmokeEmitter } from '../assets/SmokeTypes';
import { getParkingSlotsForService } from '../sim/services/ParkingSlots';
import type { ServiceSystem } from '../sim/services/ServiceSystem';
import type { DomeEventKind, ParkedCarEntry } from '../sim/services/ServiceTypes';

interface DomeAnimHandles {
  ledMat: THREE.MeshStandardMaterial;
  domeShellMat: THREE.MeshStandardMaterial;
  concertBeams: THREE.Group;
  fireworks: THREE.Group;
  esportsHolo: THREE.Group;
  expoDrones: THREE.Group;
}

interface ServiceEntry {
  group: THREE.Group;
  type: string;
  rotor?: THREE.Object3D;
  yRotors: THREE.Object3D[];
  smokeEmitters: SmokeEmitterSpec[];
  domeAnim?: DomeAnimHandles;
  parkedCarsGroup?: THREE.Group;
  parkedSignature?: string;
}

function fitFoundation(group: THREE.Group, depth?: number) {
  if (!depth) return;
  const base = group.getObjectByName('padFoundation');
  if (!base) return;
  base.scale.y = depth;
  base.position.y = -0.08 - depth / 2;
}

/**
 * Renders placed civic landmarks (wind turbines, water towers, fire/police/clinic, parks)
 * and animates wind turbine rotors.
 */
export class ServiceRenderer {
  public readonly group = new THREE.Group();
  private readonly entries = new Map<string, ServiceEntry>();
  private builtVersion = -1;
  private builtModelVersion = -1;

  public sync(services: ServiceSystem): void {
    const modelsChanged = externalModels.version !== this.builtModelVersion;
    if (services.version === this.builtVersion && !modelsChanged) return;
    this.builtVersion = services.version;
    this.builtModelVersion = externalModels.version;

    for (const [id, entry] of this.entries) {
      if (!services.buildings.has(id)) {
        this.disposeGroup(entry.group);
        this.group.remove(entry.group);
        this.entries.delete(id);
      }
    }

    for (const b of services.buildings.values()) {
      const existing = this.entries.get(b.id);
      const wantsExternal = externalModels.hasCivicModel(b.type) || b.type === 'airport';
      if (
        existing && existing.type === b.type &&
        !(modelsChanged && wantsExternal && !existing.group.userData.sharedModel && !existing.group.userData.hasLandmarkAddon)
      ) {
        existing.group.position.set(b.x, b.y, b.z);
        existing.group.rotation.y = b.angle;
        fitFoundation(existing.group, b.foundationDepth);
        continue;
      }
      if (existing) {
        this.disposeGroup(existing.group);
        this.group.remove(existing.group);
      }
      const meshGroup = externalModels.cloneCivicModel(b.type) ?? createCivicMesh(b.type);
      if (b.type === 'airport') {
        const hangar = externalModels.cloneLandmarkAddon('airport');
        if (hangar) {
          hangar.position.set(5.4, 0.15, 6.2);
          hangar.scale.setScalar(0.45);
          meshGroup.add(hangar);
          meshGroup.userData.hasLandmarkAddon = true;
        }
      }
      meshGroup.position.set(b.x, b.y, b.z);
      meshGroup.rotation.y = b.angle;
      fitFoundation(meshGroup, b.foundationDepth);
      let parkedCarsGroup: THREE.Group | undefined;
      if (b.type === 'parking_lot' || b.type === 'parking_garage') {
        parkedCarsGroup = new THREE.Group();
        meshGroup.add(parkedCarsGroup);
      }
      this.group.add(meshGroup);
      this.entries.set(b.id, {
        group: meshGroup,
        type: b.type,
        rotor: meshGroup.userData.rotor as THREE.Object3D | undefined,
        yRotors: (meshGroup.userData.yRotors as THREE.Object3D[] | undefined) ?? [],
        smokeEmitters: (meshGroup.userData.smokeEmitters as SmokeEmitterSpec[] | undefined) ?? [],
        domeAnim: meshGroup.userData.domeAnim as DomeAnimHandles | undefined,
        parkedCarsGroup,
        parkedSignature: '',
      });
    }
  }

  public update(dt: number, services?: ServiceSystem, elapsedSeconds = 0): void {
    for (const [id, entry] of this.entries) {
      if (entry.rotor) {
        entry.rotor.rotation.z += dt * 1.9;
      }
      for (const yr of entry.yRotors) {
        yr.rotation.y += dt * 1.1;
      }
      if (entry.domeAnim) {
        const b = services?.buildings.get(id);
        const ev: DomeEventKind = b?.domeEvent ?? 'none';
        this.animateDome(entry.domeAnim, ev, elapsedSeconds);
      }
      if (entry.parkedCarsGroup && services) {
        const b = services.buildings.get(id);
        if (b) {
          this.syncParkedCars(entry, b.parkedCars ?? []);
        }
      }
    }
  }

  private syncParkedCars(entry: ServiceEntry, parkedCars: ParkedCarEntry[]): void {
    const grp = entry.parkedCarsGroup;
    if (!grp) return;
    const sig =
      `v${externalModels.version}|` +
      parkedCars.map((c) => `${c.slotIndex}:${c.kind}:${c.colorIndex}`).join(',');
    if (sig === entry.parkedSignature) return;
    entry.parkedSignature = sig;

    while (grp.children.length > 0) {
      const child = grp.children[0];
      grp.remove(child);
      if (child instanceof THREE.Group) {
        this.disposeGroup(child);
      }
    }

    const slots = getParkingSlotsForService(entry.type);
    for (const car of parkedCars) {
      const slot = slots.find((s) => s.index === car.slotIndex);
      if (!slot) continue;

      const model = externalModels.cloneVehicleModel(car.kind);
      if (model) {
        model.position.set(slot.x, slot.y, slot.z);
        model.rotation.y = slot.angle;
        model.scale.setScalar(0.76);
        grp.add(model);
      } else {
        // Fallback mini-car mesh while CC0 GLTF models are loading
        const fallback = new THREE.Group();
        const hex = PALETTE.vehicleColors[car.colorIndex % PALETTE.vehicleColors.length];
        const body = new THREE.Mesh(
          new THREE.BoxGeometry(1.32, 0.46, 2.3),
          new THREE.MeshStandardMaterial({ color: hex, roughness: 0.45 }),
        );
        body.position.y = 0.25;
        body.castShadow = true;
        const cabin = new THREE.Mesh(
          new THREE.BoxGeometry(1.06, 0.34, 1.22),
          new THREE.MeshStandardMaterial({ color: 0x1e293b, roughness: 0.25 }),
        );
        cabin.position.y = 0.62;
        fallback.add(body, cabin);
        fallback.position.set(slot.x, slot.y, slot.z);
        fallback.rotation.y = slot.angle;
        grp.add(fallback);
      }
    }
  }

  private animateDome(anim: DomeAnimHandles, ev: DomeEventKind, t: number): void {
    anim.concertBeams.visible = ev === 'concert';
    anim.fireworks.visible = ev === 'baseball';
    anim.esportsHolo.visible = ev === 'esports';
    anim.expoDrones.visible = ev === 'expo';

    if (ev === 'concert') {
      const hue = (t * 0.22) % 1;
      anim.ledMat.color.setHSL(hue, 0.92, 0.58);
      anim.ledMat.emissive.setHSL(hue, 0.95, 0.55);
      anim.ledMat.emissiveIntensity = 1.1 + Math.sin(t * 9.0) * 0.45;
      anim.domeShellMat.emissive.setHSL(hue, 0.8, 0.25);
      anim.domeShellMat.emissiveIntensity = 0.2 + Math.abs(Math.sin(t * 4.5)) * 0.2;

      for (let i = 0; i < anim.concertBeams.children.length; i++) {
        const pivot = anim.concertBeams.children[i];
        pivot.rotation.y = t * (1.3 + i * 0.25) + i * 1.5;
        const cone = pivot.children[0];
        if (cone) {
          cone.rotation.z = 0.25 + Math.sin(t * 2.8 + i * 1.7) * 0.28;
        }
      }
    } else if (ev === 'baseball') {
      const flash = Math.sin(t * 6.0) > 0;
      anim.ledMat.color.setHex(flash ? 0xfacc15 : 0x22c55e);
      anim.ledMat.emissive.setHex(flash ? 0xfacc15 : 0x22c55e);
      anim.ledMat.emissiveIntensity = 1.15;
      anim.domeShellMat.emissive.setHex(0x1e3a5f);
      anim.domeShellMat.emissiveIntensity = 0.14;

      for (let c = 0; c < anim.fireworks.children.length; c++) {
        const burst = anim.fireworks.children[c];
        const phase = (t * 0.58 + c * 0.33) % 1;
        const baseX = (c - 1) * 4.2;
        const baseZ = (c === 1 ? -2.2 : 2.0);
        const riseY = 8.5 + Math.sin(phase * Math.PI * 0.5) * 6.5;
        burst.position.set(baseX, riseY, baseZ);
        const spread = phase < 0.22 ? 0.12 : ((phase - 0.22) / 0.78) * 3.8;
        const sparkScale = phase < 0.22 ? 0.5 : Math.max(0.05, 1.15 - (phase - 0.22) * 1.25);
        for (const spark of burst.children) {
          const ud = spark.userData as { dx: number; dy: number; dz: number };
          spark.position.set(ud.dx * spread, ud.dy * spread - phase * phase * 1.4, ud.dz * spread);
          spark.scale.setScalar(sparkScale);
        }
      }
    } else if (ev === 'esports') {
      anim.ledMat.color.setHex(0x06b6d4);
      anim.ledMat.emissive.setHex(0x22d3ee);
      anim.ledMat.emissiveIntensity = 1.25 + Math.sin(t * 11) * 0.35;
      anim.domeShellMat.emissive.setHex(0x1d4ed8);
      anim.domeShellMat.emissiveIntensity = 0.24;

      const crystal = anim.esportsHolo.getObjectByName('esportsCrystal');
      if (crystal) {
        crystal.rotation.y = t * 2.4;
        crystal.rotation.x = Math.sin(t * 1.6) * 0.35;
        crystal.position.y = 10.2 + Math.sin(t * 3.2) * 0.55;
      }
      for (let r = 0; r < 3; r++) {
        const ring = anim.esportsHolo.getObjectByName(`esportsRing_${r}`);
        if (ring) {
          const phase = (t * 0.65 + r / 3) % 1;
          ring.position.y = 3.2 + phase * 8.2;
          const sc = 1.65 - phase * 0.95;
          ring.scale.set(sc, sc, 1);
        }
      }
    } else if (ev === 'expo') {
      anim.ledMat.color.setHex(0xf59e0b);
      anim.ledMat.emissive.setHex(0xfbbf24);
      anim.ledMat.emissiveIntensity = 0.9 + Math.sin(t * 3.0) * 0.25;
      anim.domeShellMat.emissive.setHex(0x0f766e);
      anim.domeShellMat.emissiveIntensity = 0.16;

      for (let i = 0; i < anim.expoDrones.children.length; i++) {
        const drone = anim.expoDrones.children[i];
        const ang = t * 1.15 + (i * Math.PI * 2) / anim.expoDrones.children.length;
        const r = 7.6 + Math.sin(t * 2.2 + i) * 1.1;
        const y = 7.4 + Math.sin(t * 2.8 + i * 1.3) * 1.9;
        drone.position.set(Math.cos(ang) * r, y, Math.sin(ang) * r);
      }
    } else {
      anim.ledMat.color.setHex(0x94a3b8);
      anim.ledMat.emissive.setHex(0x38bdf8);
      anim.ledMat.emissiveIntensity = 0.22 + Math.sin(t * 1.4) * 0.08;
      anim.domeShellMat.emissive.setHex(0x0f172a);
      anim.domeShellMat.emissiveIntensity = 0.05;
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
    if (grp.userData.sharedModel) return;
    grp.traverse((obj) => {
      if (obj instanceof THREE.Mesh && !obj.userData.sharedModel) {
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
