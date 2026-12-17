import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import type { ServiceType } from '../sim/services/ServiceTypes';
import type { BoatKind } from '../sim/traffic/BoatSystem';
import type { VehicleKind } from '../sim/traffic/TrafficSystem';
import type { ActiveZoneType, BuildingLevel } from '../sim/zoning/ZoneTypes';

interface ModelSpec {
  id: string;
  url: string;
  /** Target max horizontal footprint (for buildings/civic/lava) or target length along +Z (for vehicles/boats/aircraft) */
  targetSize: number;
  kind: 'building' | 'civic' | 'vehicle' | 'boat' | 'lava' | 'aircraft' | 'character';
  rotateY?: number;
}

const MODEL_SPECS: ModelSpec[] = [
  // Unified Kenney Car Kit Vehicles (textured via public/models/kenney/car/Textures/colormap.png)
  { id: 'veh_sedan', url: '/models/kenney/car/sedan.glb', targetSize: 3.45, kind: 'vehicle' },
  { id: 'veh_hatchback', url: '/models/kenney/car/hatchback-sports.glb', targetSize: 3.25, kind: 'vehicle' },
  { id: 'veh_suv', url: '/models/kenney/car/suv.glb', targetSize: 3.75, kind: 'vehicle' },
  { id: 'veh_taxi', url: '/models/kenney/car/taxi.glb', targetSize: 3.45, kind: 'vehicle' },
  { id: 'veh_police', url: '/models/kenney/car/police.glb', targetSize: 3.7, kind: 'vehicle' },
  { id: 'veh_ambulance', url: '/models/kenney/car/ambulance.glb', targetSize: 3.9, kind: 'vehicle' },
  { id: 'veh_firetruck', url: '/models/kenney/car/firetruck.glb', targetSize: 4.5, kind: 'vehicle' },
  { id: 'veh_garbage', url: '/models/kenney/car/garbage-truck.glb', targetSize: 4.9, kind: 'vehicle' },
  { id: 'veh_truck', url: '/models/kenney/car/delivery.glb', targetSize: 4.55, kind: 'vehicle' },

  // Kenney CC0 Electric Subway Metro & Motorcycle
  { id: 'veh_metro', url: '/models/kenney/train/train-electric-subway-a.glb', targetSize: 7.6, kind: 'vehicle' },
  { id: 'veh_motorcycle', url: '/models/kenney/starter-racing/vehicle-motorcycle.glb', targetSize: 2.25, kind: 'vehicle' },

  // Kenney CC0 Watercraft / Boats (modern speedboat/yacht instead of ancient sailboat)
  { id: 'boat_sail', url: '/models/kenney/watercraft/boat-speed-a.glb', targetSize: 5.6, kind: 'boat' },
  { id: 'boat_cargo', url: '/models/kenney/watercraft/ship-cargo-a.glb', targetSize: 12.2, kind: 'boat' },
  { id: 'boat_cruise', url: '/models/kenney/watercraft/ship-ocean-liner.glb', targetSize: 16.5, kind: 'boat' },

  // Kenney CC0 Suburban Houses (textured via public/models/kenney/city-suburban/Textures/colormap.png)
  { id: 'sub_a', url: '/models/kenney/city-suburban/building-type-a.glb', targetSize: 6.2, kind: 'building' },
  { id: 'sub_b', url: '/models/kenney/city-suburban/building-type-b.glb', targetSize: 6.2, kind: 'building' },
  { id: 'sub_c', url: '/models/kenney/city-suburban/building-type-c.glb', targetSize: 6.2, kind: 'building' },
  { id: 'sub_d', url: '/models/kenney/city-suburban/building-type-d.glb', targetSize: 6.4, kind: 'building' },
  { id: 'sub_e', url: '/models/kenney/city-suburban/building-type-e.glb', targetSize: 6.4, kind: 'building' },
  { id: 'sub_f', url: '/models/kenney/city-suburban/building-type-f.glb', targetSize: 6.4, kind: 'building' },
  { id: 'sub_g', url: '/models/kenney/city-suburban/building-type-g.glb', targetSize: 6.6, kind: 'building' },
  { id: 'sub_h', url: '/models/kenney/city-suburban/building-type-h.glb', targetSize: 6.6, kind: 'building' },
  { id: 'sub_i', url: '/models/kenney/city-suburban/building-type-i.glb', targetSize: 6.6, kind: 'building' },
  { id: 'sub_j', url: '/models/kenney/city-suburban/building-type-j.glb', targetSize: 6.8, kind: 'building' },
  { id: 'sub_k', url: '/models/kenney/city-suburban/building-type-k.glb', targetSize: 6.8, kind: 'building' },
  { id: 'sub_l', url: '/models/kenney/city-suburban/building-type-l.glb', targetSize: 6.8, kind: 'building' },

  // KayKit CC0 Mid-Rise Buildings (textured via public/models/kaykit/citybits_texture.png)
  { id: 'kay_a', url: '/models/kaykit/building_A_withoutBase.gltf', targetSize: 6.6, kind: 'building' },
  { id: 'kay_b', url: '/models/kaykit/building_B_withoutBase.gltf', targetSize: 6.6, kind: 'building' },
  { id: 'kay_c', url: '/models/kaykit/building_C_withoutBase.gltf', targetSize: 6.8, kind: 'building' },
  { id: 'kay_d', url: '/models/kaykit/building_D_withoutBase.gltf', targetSize: 6.8, kind: 'building' },
  { id: 'kay_e', url: '/models/kaykit/building_E_withoutBase.gltf', targetSize: 7.0, kind: 'building' },
  { id: 'kay_f', url: '/models/kaykit/building_F_withoutBase.gltf', targetSize: 7.0, kind: 'building' },
  { id: 'kay_g', url: '/models/kaykit/building_G_withoutBase.gltf', targetSize: 7.2, kind: 'building' },
  { id: 'kay_h', url: '/models/kaykit/building_H_withoutBase.gltf', targetSize: 7.2, kind: 'building' },

  // Kenney CC0 Starter-City Buildings & Park (textured via starter-city/Textures/colormap.png)
  { id: 'sc_a', url: '/models/kenney/starter-city/building-small-a.glb', targetSize: 6.0, kind: 'building' },
  { id: 'sc_b', url: '/models/kenney/starter-city/building-small-b.glb', targetSize: 6.0, kind: 'building' },
  { id: 'sc_c', url: '/models/kenney/starter-city/building-small-c.glb', targetSize: 6.2, kind: 'building' },
  { id: 'sc_d', url: '/models/kenney/starter-city/building-small-d.glb', targetSize: 6.2, kind: 'building' },
  { id: 'sc_garage', url: '/models/kenney/starter-city/building-garage.glb', targetSize: 5.8, kind: 'building' },
  { id: 'civic_park', url: '/models/kenney/starter-city/pavement-fountain.glb', targetSize: 9.2, kind: 'civic' },

  // Kenney CC0 Commercial Mid-Rise & Skyscrapers (textured via city-commercial/Textures/colormap.png)
  { id: 'com_a', url: '/models/kenney/city-commercial/building-a.glb', targetSize: 6.0, kind: 'building' },
  { id: 'com_b', url: '/models/kenney/city-commercial/building-b.glb', targetSize: 6.0, kind: 'building' },
  { id: 'com_c', url: '/models/kenney/city-commercial/building-c.glb', targetSize: 6.0, kind: 'building' },
  { id: 'com_d', url: '/models/kenney/city-commercial/building-d.glb', targetSize: 6.0, kind: 'building' },
  { id: 'com_e', url: '/models/kenney/city-commercial/building-e.glb', targetSize: 6.2, kind: 'building' },
  { id: 'com_f', url: '/models/kenney/city-commercial/building-f.glb', targetSize: 6.2, kind: 'building' },
  { id: 'com_g', url: '/models/kenney/city-commercial/building-g.glb', targetSize: 6.2, kind: 'building' },
  { id: 'com_h', url: '/models/kenney/city-commercial/building-h.glb', targetSize: 6.2, kind: 'building' },
  { id: 'com_i', url: '/models/kenney/city-commercial/building-i.glb', targetSize: 6.3, kind: 'building' },
  { id: 'com_j', url: '/models/kenney/city-commercial/building-j.glb', targetSize: 6.3, kind: 'building' },
  { id: 'com_k', url: '/models/kenney/city-commercial/building-k.glb', targetSize: 6.3, kind: 'building' },
  { id: 'com_l', url: '/models/kenney/city-commercial/building-l.glb', targetSize: 6.3, kind: 'building' },
  { id: 'com_m', url: '/models/kenney/city-commercial/building-m.glb', targetSize: 6.4, kind: 'building' },
  { id: 'com_n', url: '/models/kenney/city-commercial/building-n.glb', targetSize: 6.4, kind: 'building' },
  { id: 'sky_a', url: '/models/kenney/city-commercial/building-skyscraper-a.glb', targetSize: 6.4, kind: 'building' },
  { id: 'sky_b', url: '/models/kenney/city-commercial/building-skyscraper-b.glb', targetSize: 6.4, kind: 'building' },
  { id: 'sky_c', url: '/models/kenney/city-commercial/building-skyscraper-c.glb', targetSize: 6.5, kind: 'building' },
  { id: 'sky_d', url: '/models/kenney/city-commercial/building-skyscraper-d.glb', targetSize: 6.5, kind: 'building' },
  { id: 'sky_e', url: '/models/kenney/city-commercial/building-skyscraper-e.glb', targetSize: 6.6, kind: 'building' },

  // Kenney CC0 Industrial Factories & Plants (textured via city-industrial/Textures/colormap.png)
  { id: 'ind_a', url: '/models/kenney/city-industrial/building-a.glb', targetSize: 6.2, kind: 'building' },
  { id: 'ind_b', url: '/models/kenney/city-industrial/building-b.glb', targetSize: 6.2, kind: 'building' },
  { id: 'ind_c', url: '/models/kenney/city-industrial/building-c.glb', targetSize: 6.2, kind: 'building' },
  { id: 'ind_d', url: '/models/kenney/city-industrial/building-d.glb', targetSize: 6.3, kind: 'building' },
  { id: 'ind_e', url: '/models/kenney/city-industrial/building-e.glb', targetSize: 6.3, kind: 'building' },
  { id: 'ind_f', url: '/models/kenney/city-industrial/building-f.glb', targetSize: 6.3, kind: 'building' },
  { id: 'ind_g', url: '/models/kenney/city-industrial/building-g.glb', targetSize: 6.4, kind: 'building' },
  { id: 'ind_h', url: '/models/kenney/city-industrial/building-h.glb', targetSize: 6.4, kind: 'building' },
  { id: 'ind_i', url: '/models/kenney/city-industrial/building-i.glb', targetSize: 6.4, kind: 'building' },
  { id: 'ind_j', url: '/models/kenney/city-industrial/building-j.glb', targetSize: 6.5, kind: 'building' },
  { id: 'ind_k', url: '/models/kenney/city-industrial/building-k.glb', targetSize: 6.5, kind: 'building' },
  { id: 'ind_l', url: '/models/kenney/city-industrial/building-l.glb', targetSize: 6.5, kind: 'building' },

  // KayKit CC0 Civic Water Tower
  { id: 'civic_watertower', url: '/models/kaykit/watertower.gltf', targetSize: 6.4, kind: 'civic' },

  // Kenney CC0 Volcanic Lava, Crater & Magma Bomb 3D Meshes
  { id: 'lava_crater', url: '/models/kenney/lava/lava-crater.glb', targetSize: 20.0, kind: 'lava' },
  { id: 'lava_bomb', url: '/models/kenney/lava/lava-bomb.glb', targetSize: 1.4, kind: 'lava' },
  { id: 'lava_flow_a', url: '/models/kenney/lava/lava-flow-a.glb', targetSize: 2.2, kind: 'lava' },
  { id: 'lava_flow_b', url: '/models/kenney/lava/lava-flow-b.glb', targetSize: 2.2, kind: 'lava' },
  { id: 'lava_crust', url: '/models/kenney/lava/lava-crust.glb', targetSize: 2.0, kind: 'lava' },

  // Kenney CC0 Mini-Characters (Pedestrians / Citizens with Textures/colormap.png)
  { id: 'char_f_a', url: '/models/kenney/mini-characters/character-female-a.glb', targetSize: 1.62, kind: 'character' },
  { id: 'char_f_b', url: '/models/kenney/mini-characters/character-female-b.glb', targetSize: 1.62, kind: 'character' },
  { id: 'char_f_c', url: '/models/kenney/mini-characters/character-female-c.glb', targetSize: 1.62, kind: 'character' },
  { id: 'char_f_d', url: '/models/kenney/mini-characters/character-female-d.glb', targetSize: 1.62, kind: 'character' },
  { id: 'char_m_a', url: '/models/kenney/mini-characters/character-male-a.glb', targetSize: 1.66, kind: 'character' },
  { id: 'char_m_b', url: '/models/kenney/mini-characters/character-male-b.glb', targetSize: 1.66, kind: 'character' },
  { id: 'char_m_c', url: '/models/kenney/mini-characters/character-male-c.glb', targetSize: 1.66, kind: 'character' },
  { id: 'char_m_d', url: '/models/kenney/mini-characters/character-male-d.glb', targetSize: 1.66, kind: 'character' },
  { id: 'char_police', url: '/models/kenney/mini-characters/character-male-e.glb', targetSize: 1.72, kind: 'character' },

  // Aircraft & Helicopter GLB Models (A320 & B787 noses point +X in source GLB -> rotateY -PI/2 aligns nose to +Z)
  { id: 'air_helicopter', url: '/models/aircraft/helicopter.glb', targetSize: 6.4, kind: 'aircraft' },
  { id: 'air_a320', url: '/models/aircraft/A320_nologo.glb', targetSize: 13.5, kind: 'aircraft', rotateY: -Math.PI / 2 },
  { id: 'air_b787', url: '/models/aircraft/B787_nologo.glb', targetSize: 14.5, kind: 'aircraft', rotateY: -Math.PI / 2 },

  // Kenney CC0 Dome & Airport Terminal Hangar Models
  { id: 'civic_dome_glass', url: '/models/kenney/space/hangar_roundGlass.glb', targetSize: 22.5, kind: 'civic' },
  { id: 'civic_airport_hangar', url: '/models/kenney/space/hangar_largeB.glb', targetSize: 16.5, kind: 'civic' },
];

const VEHICLE_MODEL_MAP: Partial<Record<VehicleKind, string>> = {
  sedan: 'veh_sedan',
  hatchback: 'veh_hatchback',
  suv: 'veh_suv',
  taxi: 'veh_taxi',
  police_car: 'veh_police',
  ambulance: 'veh_ambulance',
  fire_truck: 'veh_firetruck',
  garbage_truck: 'veh_garbage',
  truck: 'veh_truck',
  // bus & tanker_truck intentionally keep bespoke multi-window city bus & cylindrical steel tanker meshes
  metro_train: 'veh_metro',
  motorcycle: 'veh_motorcycle',
};

const BOAT_MODEL_MAP: Partial<Record<BoatKind, string>> = {
  sailboat: 'boat_sail',
  cargo_ship: 'boat_cargo',
  cruise_ship: 'boat_cruise',
};

const RES_POOLS: Record<BuildingLevel, string[]> = {
  1: ['sub_a', 'sub_b', 'sub_c', 'sub_d', 'sub_e', 'sub_f'],
  2: ['sub_g', 'sub_h', 'sub_i', 'sub_j', 'sub_k', 'sub_l'],
  3: ['kay_a', 'kay_b', 'kay_c', 'kay_d', 'kay_e', 'kay_f'],
  4: ['com_a', 'com_b', 'com_c', 'com_d', 'com_e', 'com_f'],
  5: ['sky_a', 'sky_b', 'sky_c', 'sky_d', 'sky_e', 'com_n'],
};

const COM_POOLS: Record<BuildingLevel, string[]> = {
  1: ['sc_a', 'sc_b', 'sc_c', 'sc_d', 'sc_garage', 'kay_a'],
  2: ['kay_c', 'kay_d', 'kay_e', 'kay_f', 'kay_g', 'kay_h'],
  3: ['com_g', 'com_h', 'com_i', 'com_j', 'com_k', 'com_l'],
  4: ['com_m', 'com_n', 'sky_a', 'sky_b', 'sky_c', 'sky_d'],
  5: ['sky_a', 'sky_b', 'sky_c', 'sky_d', 'sky_e', 'sky_c'],
};

const IND_POOLS: Record<BuildingLevel, string[]> = {
  1: ['ind_a', 'ind_b', 'ind_c', 'ind_d', 'ind_e', 'ind_f'],
  2: ['ind_d', 'ind_e', 'ind_f', 'ind_g', 'ind_h', 'ind_i'],
  3: ['ind_g', 'ind_h', 'ind_i', 'ind_j', 'ind_k', 'ind_l'],
  4: ['ind_i', 'ind_j', 'ind_k', 'ind_l', 'ind_g', 'ind_h'],
  5: ['ind_j', 'ind_k', 'ind_l', 'ind_i', 'ind_h', 'ind_g'],
};

// Only map civic types whose CC0 model accurately represents the real facility;
// bespoke iconic landmarks (hospital, fire, police, school, university, city_hall,
// coal power, water treatment, water well, park, dome) keep their tailored CivicFactory models.
const CIVIC_MODEL_MAP: Partial<Record<ServiceType, { id: string; scaleXZ: number; scaleY: number }>> = {
  water: { id: 'civic_watertower', scaleXZ: 1.0, scaleY: 1.0 },
  shop: { id: 'kay_b', scaleXZ: 1.05, scaleY: 1.05 },
  convenience_store: { id: 'sub_b', scaleXZ: 0.95, scaleY: 0.95 },
  skyscraper: { id: 'sky_e', scaleXZ: 1.55, scaleY: 2.1 },
  skyscraper_twin: { id: 'sky_d', scaleXZ: 1.7, scaleY: 2.25 },
};

export type LavaModelKind = 'crater' | 'bomb' | 'flow_a' | 'flow_b' | 'crust';

const LAVA_MODEL_MAP: Record<LavaModelKind, string> = {
  crater: 'lava_crater',
  bomb: 'lava_bomb',
  flow_a: 'lava_flow_a',
  flow_b: 'lava_flow_b',
  crust: 'lava_crust',
};

class CachedPngTextureLoader extends THREE.Loader<THREE.Texture> {
  private readonly inner = new THREE.TextureLoader();
  private readonly pending = new Map<string, Promise<THREE.Texture>>();

  public override load(
    url: string,
    onLoad: (data: THREE.Texture) => void,
    _onProgress?: (event: ProgressEvent) => void,
    onError?: (err: unknown) => void,
  ): void {
    const resolved = this.manager.resolveURL(url);
    let promise = this.pending.get(resolved);
    if (!promise) {
      promise = new Promise<THREE.Texture>((resolve, reject) => {
        this.inner.load(resolved, resolve, undefined, reject);
      });
      this.pending.set(resolved, promise);
    }
    promise.then(
      (baseTex) => {
        const clone = baseTex.clone();
        clone.needsUpdate = true;
        onLoad(clone);
      },
      (err) => {
        this.pending.delete(resolved);
        onError?.(err);
      },
    );
  }
}

/**
 * Loads, normalizes, and caches free CC0 GLB/GLTF 3D models (KayKit & Kenney)
 * with full per-pack colormap textures and graceful fallback to procedural meshes.
 */
class ExternalModelLibrary {
  private readonly cache = new Map<string, THREE.Group>();
  private readonly lavaGeometryCache = new Map<LavaModelKind, THREE.BufferGeometry>();
  private readonly listeners = new Set<() => void>();
  private started = false;
  private notifyTimer: ReturnType<typeof setTimeout> | null = null;
  public version = 0;

  public onLoaded(cb: () => void): () => void {
    this.listeners.add(cb);
    return () => this.listeners.delete(cb);
  }

  private scheduleNotify(): void {
    if (this.notifyTimer !== null) return;
    this.notifyTimer = setTimeout(() => {
      this.notifyTimer = null;
      for (const cb of this.listeners) {
        cb();
      }
    }, 60);
  }

  public preloadAll(): void {
    if (this.started) return;
    if (typeof window === 'undefined' || typeof fetch === 'undefined') return;
    this.started = true;

    THREE.Cache.enabled = true;
    const manager = new THREE.LoadingManager();
    manager.addHandler(/\.png(\?.*)?$/i, new CachedPngTextureLoader(manager));
    const loader = new GLTFLoader(manager);
    for (const spec of MODEL_SPECS) {
      loader.load(
        spec.url,
        (gltf) => {
          const normalized = this.normalizeModel(gltf.scene, spec);
          this.cache.set(spec.id, normalized);
          if (spec.kind === 'lava') {
            this.extractLavaGeometry(spec.id, normalized);
          }
          this.version += 1;
          this.scheduleNotify();
        },
        undefined,
        () => {
          // Graceful fallback: procedural mesh remains active if asset fails to load
        },
      );
    }
  }

  private extractLavaGeometry(specId: string, normalized: THREE.Group): void {
    let foundGeo: THREE.BufferGeometry | null = null;
    normalized.updateMatrixWorld(true);
    normalized.traverse((obj) => {
      if (!foundGeo && obj instanceof THREE.Mesh && obj.geometry) {
        const cloned = obj.geometry.clone();
        cloned.applyMatrix4(obj.matrixWorld);
        cloned.computeVertexNormals();
        foundGeo = cloned;
      }
    });
    if (!foundGeo) return;
    for (const [kind, id] of Object.entries(LAVA_MODEL_MAP) as Array<[LavaModelKind, string]>) {
      if (id === specId) {
        this.lavaGeometryCache.set(kind, foundGeo);
      }
    }
  }

  private normalizeModel(raw: THREE.Object3D, spec: ModelSpec): THREE.Group {
    const wrapper = new THREE.Group();
    const inner = raw;
    inner.updateMatrixWorld(true);

    const box = new THREE.Box3().setFromObject(inner);
    const size = new THREE.Vector3();
    const center = new THREE.Vector3();
    box.getSize(size);
    box.getCenter(center);

    // Auto-orient vehicles & boats so longest horizontal dimension runs along +Z
    // (Aircraft use explicit rotateY because wingspan can exceed fuselage length)
    if (
      (spec.kind === 'vehicle' || spec.kind === 'boat') &&
      size.x > size.z * 1.12
    ) {
      inner.rotation.y += Math.PI / 2;
      inner.updateMatrixWorld(true);
      box.setFromObject(inner);
      box.getSize(size);
      box.getCenter(center);
    }
    if (spec.rotateY) {
      inner.rotation.y += spec.rotateY;
      inner.updateMatrixWorld(true);
      box.setFromObject(inner);
      box.getSize(size);
      box.getCenter(center);
    }

    const refDim =
      spec.kind === 'character'
        ? Math.max(0.01, size.y)
        : spec.kind === 'vehicle' || spec.kind === 'boat' || spec.kind === 'aircraft'
          ? Math.max(0.01, size.z)
          : Math.max(0.01, Math.max(size.x, size.z));
    const scale = spec.targetSize / refDim;

    inner.scale.multiplyScalar(scale);
    inner.position.set(
      -center.x * scale,
      -box.min.y * scale,
      -center.z * scale,
    );

    const castShad = spec.kind !== 'character';
    inner.traverse((obj) => {
      if (obj instanceof THREE.Mesh) {
        obj.castShadow = castShad;
        obj.receiveShadow = castShad;
        obj.userData.sharedModel = true;

        // Ensure PBR materials render crisp vibrant colormap textures rather than dull/dark metalness
        const mats = Array.isArray(obj.material) ? obj.material : [obj.material];
        for (const m of mats) {
          if (m instanceof THREE.MeshStandardMaterial) {
            if (m.map) {
              m.map.colorSpace = THREE.SRGBColorSpace;
              m.map.needsUpdate = true;
            }
            m.metalness = Math.min(m.metalness ?? 0, 0.22);
            m.roughness = Math.max(m.roughness ?? 0.65, 0.45);
            m.needsUpdate = true;
          }
        }
      }
    });

    wrapper.add(inner);

    // Add a concrete foundation skirt underneath building/civic models so sloped terrain never exposes floating bases
    if (spec.kind === 'building' || spec.kind === 'civic') {
      const footW = Math.max(1.2, size.x * scale * 0.96);
      const footD = Math.max(1.2, size.z * scale * 0.96);
      const plinthGeo = new THREE.BoxGeometry(footW, 2.2, footD);
      const plinthMat = new THREE.MeshStandardMaterial({
        color: 0x6b7280,
        roughness: 0.92,
        metalness: 0.04,
      });
      const plinth = new THREE.Mesh(plinthGeo, plinthMat);
      plinth.position.y = -1.08;
      plinth.castShadow = false;
      plinth.receiveShadow = true;
      plinth.userData.sharedModel = true;
      wrapper.add(plinth);
    }

    wrapper.userData.sharedModel = true;
    return wrapper;
  }

  public hasVehicleModel(kind: VehicleKind): boolean {
    const id = VEHICLE_MODEL_MAP[kind];
    return Boolean(id && this.cache.has(id));
  }

  public cloneVehicleModel(kind: VehicleKind): THREE.Group | null {
    const id = VEHICLE_MODEL_MAP[kind];
    if (!id) return null;
    const base = this.cache.get(id);
    if (!base) return null;
    const cloned = base.clone(true);
    cloned.rotation.order = 'YXZ';
    return cloned;
  }

  public hasBoatModel(kind: BoatKind): boolean {
    const id = BOAT_MODEL_MAP[kind];
    return Boolean(id && this.cache.has(id));
  }

  public cloneBoatModel(kind: BoatKind): THREE.Group | null {
    const id = BOAT_MODEL_MAP[kind];
    if (!id) return null;
    const base = this.cache.get(id);
    if (!base) return null;
    const cloned = base.clone(true);
    cloned.rotation.order = 'YXZ';
    return cloned;
  }

  public getLavaGeometry(kind: LavaModelKind): THREE.BufferGeometry | null {
    return this.lavaGeometryCache.get(kind) ?? null;
  }

  public hasAircraftModel(kind: 'helicopter' | 'airplane'): boolean {
    if (kind === 'helicopter') return this.cache.has('air_helicopter');
    return this.cache.has('air_a320') || this.cache.has('air_b787');
  }

  public cloneAircraftModel(kind: 'helicopter' | 'airplane', variant = 0): THREE.Group | null {
    const id =
      kind === 'helicopter'
        ? 'air_helicopter'
        : variant % 2 === 0
          ? this.cache.has('air_a320')
            ? 'air_a320'
            : 'air_b787'
          : this.cache.has('air_b787')
            ? 'air_b787'
            : 'air_a320';
    const base = this.cache.get(id);
    return base ? base.clone(true) : null;
  }

  public hasCharacterModels(): boolean {
    return this.cache.has('char_f_a') || this.cache.has('char_m_a');
  }

  public cloneCharacterModel(variant: number): THREE.Group | null {
    const pool = [
      'char_f_a',
      'char_m_a',
      'char_f_b',
      'char_m_b',
      'char_f_c',
      'char_m_c',
      'char_f_d',
      'char_m_d',
    ];
    for (let offset = 0; offset < pool.length; offset++) {
      const id = pool[(Math.abs(variant) + offset) % pool.length];
      const base = this.cache.get(id);
      if (base) return base.clone(true);
    }
    return null;
  }

  public clonePoliceOfficerModel(): THREE.Group | null {
    const base = this.cache.get('char_police') ?? this.cache.get('char_m_a');
    return base ? base.clone(true) : null;
  }

  public cloneLandmarkAddon(kind: 'dome' | 'airport'): THREE.Group | null {
    const id = kind === 'dome' ? 'civic_dome_glass' : 'civic_airport_hangar';
    const base = this.cache.get(id);
    return base ? base.clone(true) : null;
  }

  public cloneBuildingModel(
    zone: ActiveZoneType,
    level: BuildingLevel,
    variant: number,
  ): THREE.Group | null {
    // Keep bespoke architectural supertall models from BuildingFactory for Lv.5 megatowers
    // (e.g. 雲端哈里發超級摩天塔, 雙子星天橋金融巨塔, 千禧鑽石尖頂世貿中心) and Lv.4 iconic commercial towers
    // so building names and 3D silhouettes match accurately.
    if (level === 5 || (zone === 'commercial' && level === 4)) {
      return null;
    }
    const pool =
      zone === 'residential'
        ? RES_POOLS[level]
        : zone === 'commercial'
          ? COM_POOLS[level]
          : IND_POOLS[level];
    const modelId = pool[Math.abs(variant) % pool.length];
    const base = this.cache.get(modelId);
    if (!base) return null;

    const cloned = base.clone(true);
    const heightBoost =
      level === 1 ? 1.0 : level === 2 ? 1.18 : level === 3 ? 1.32 : level === 4 ? 1.55 : 1.95;
    cloned.scale.set(1.0, heightBoost, 1.0);
    return cloned;
  }

  public hasCivicModel(type: ServiceType): boolean {
    const spec = CIVIC_MODEL_MAP[type];
    return Boolean(spec && this.cache.has(spec.id));
  }

  public cloneCivicModel(type: ServiceType): THREE.Group | null {
    const spec = CIVIC_MODEL_MAP[type];
    if (!spec) return null;
    const base = this.cache.get(spec.id);
    if (!base) return null;
    const g = base.clone(true);
    g.scale.set(spec.scaleXZ, spec.scaleY, spec.scaleXZ);
    return g;
  }
}

export const externalModels = new ExternalModelLibrary();
