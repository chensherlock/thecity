import {
  inferBiomeFromLocation,
  type MapSizeOption,
  type TerrainBiome,
  type TerrainPreset,
} from '../TerrainData';
import type { WorldState } from '../WorldState';
import { isGroundRoadType } from '../road/RoadElevation';
import type { RoadType, Vec2 } from '../road/RoadTypes';
import { SERVICE_SPECS, type ServiceType } from '../services/ServiceTypes';
import type { ActiveZoneType } from '../zoning/ZoneTypes';
import { pointInPolygon, type RealCityMapData } from './OsmParser';

export interface RealCityImportConfig {
  cityName: string;
  mapSize: MapSizeOption;
  startingTreasury: number;
  seed: number;
  importCityState: boolean;
}

export interface RealCityImportSummary {
  roadsBuilt: number;
  buildingsSpawned: number;
  servicesPlaced: number;
  population: number;
  hasWater: boolean;
  biome: TerrainBiome;
  sourcesUsed: string[];
  warnings: string[];
}

function distSqToSegment(pt: Vec2, a: Vec2, b: Vec2): number {
  const dx = b.x - a.x;
  const dz = b.z - a.z;
  const lenSq = dx * dx + dz * dz;
  if (lenSq < 1e-8) {
    return (pt.x - a.x) * (pt.x - a.x) + (pt.z - a.z) * (pt.z - a.z);
  }
  const t = Math.max(0, Math.min(1, ((pt.x - a.x) * dx + (pt.z - a.z) * dz) / lenSq));
  const px = a.x + dx * t;
  const pz = a.z + dz * t;
  return (pt.x - px) * (pt.x - px) + (pt.z - pz) * (pt.z - pz);
}

/**
 * Converts AWS Open Data DEM elevation + OSM water polygons/lines into a smooth,
 * buildable heightGrid aligned with TerrainData.gridCols.
 */
export function buildCustomTerrainGrid(
  mapSize: number,
  gridCols: number,
  demGridMeters: Float32Array | null,
  waterPolygons: Vec2[][],
  waterLines: Array<{ points: Vec2[]; halfWidth: number }>,
): Float32Array {
  const total = gridCols * gridCols;
  const heights = new Float32Array(total);
  const halfSize = mapSize * 0.5;
  const gridSegments = gridCols - 1;
  const step = mapSize / gridSegments;

  // Determine land floor & peak elevation so inland cities don't flood and continental scales retain crisp relief
  let landFloor = 0.5;
  if (demGridMeters && demGridMeters.length === total) {
    let positiveMin = Infinity;
    let positiveMax = -Infinity;
    let validCount = 0;
    for (let i = 0; i < total; i++) {
      const m = demGridMeters[i];
      if (!Number.isFinite(m)) continue;
      validCount += 1;
      if (m > 0.35) {
        if (m < positiveMin) positiveMin = m;
        if (m > positiveMax) positiveMax = m;
      }
    }
    if (validCount > 0 && Number.isFinite(positiveMin)) {
      landFloor = positiveMin;
    }
    const maxRel = Number.isFinite(positiveMax) ? Math.max(1, positiveMax - landFloor) : 1;

    for (let i = 0; i < total; i++) {
      const elev = demGridMeters[i];
      if (!Number.isFinite(elev)) {
        heights[i] = 2.0;
      } else if (elev <= 0.35) {
        // Sea / tidal estuary
        heights[i] = Math.max(-3.6, -1.6 + elev * 0.4);
      } else {
        const rel = Math.max(0, elev - landFloor);
        heights[i] =
          maxRel <= 300
            ? 1.65 + Math.min(16.5, Math.pow(rel, 0.72) * 0.28)
            : 1.65 + Math.pow(rel / maxRel, 0.65) * 16.5;
      }
    }

    // Light 1-pass smoothing to keep city road grades drivable
    const copy = new Float32Array(heights);
    for (let gz = 1; gz < gridCols - 1; gz++) {
      for (let gx = 1; gx < gridCols - 1; gx++) {
        const idx = gz * gridCols + gx;
        const center = copy[idx];
        const avg =
          (copy[idx - 1] +
            copy[idx + 1] +
            copy[idx - gridCols] +
            copy[idx + gridCols] +
            center * 2) /
          6;
        heights[idx] = avg;
      }
    }
  } else {
    heights.fill(2.1);
  }

  // Precompute water polygon bounding boxes for fast grid carving
  const polyBounds = waterPolygons.map((poly) => {
    let minX = Infinity;
    let maxX = -Infinity;
    let minZ = Infinity;
    let maxZ = -Infinity;
    for (const p of poly) {
      if (p.x < minX) minX = p.x;
      if (p.x > maxX) maxX = p.x;
      if (p.z < minZ) minZ = p.z;
      if (p.z > maxZ) maxZ = p.z;
    }
    return { poly, minX, maxX, minZ, maxZ };
  });

  if (polyBounds.length > 0 || waterLines.length > 0) {
    for (let gz = 0; gz < gridCols; gz++) {
      const wz = -halfSize + gz * step;
      for (let gx = 0; gx < gridCols; gx++) {
        const wx = -halfSize + gx * step;
        const idx = gz * gridCols + gx;
        let isWater = false;

        for (const pb of polyBounds) {
          if (wx < pb.minX || wx > pb.maxX || wz < pb.minZ || wz > pb.maxZ) continue;
          if (pointInPolygon({ x: wx, z: wz }, pb.poly)) {
            isWater = true;
            break;
          }
        }

        let bankFactor = 0;
        if (!isWater && waterLines.length > 0) {
          const pt = { x: wx, z: wz };
          for (const wl of waterLines) {
            const hw = wl.halfWidth;
            const bank = hw + 3.2;
            const bankSq = bank * bank;
            const hwSq = hw * hw;
            for (let k = 0; k < wl.points.length - 1; k++) {
              const dSq = distSqToSegment(pt, wl.points[k], wl.points[k + 1]);
              if (dSq <= hwSq) {
                isWater = true;
                break;
              }
              if (dSq < bankSq) {
                const t = 1 - (Math.sqrt(dSq) - hw) / 3.2;
                if (t > bankFactor) bankFactor = t;
              }
            }
            if (isWater) break;
          }
        }

        if (isWater) {
          heights[idx] = Math.min(heights[idx], -2.3);
        } else if (bankFactor > 0) {
          const blend = heights[idx] * (1 - bankFactor * 0.45) + 0.55 * (bankFactor * 0.45);
          heights[idx] = Math.min(heights[idx], blend);
        }
      }
    }
  }

  return heights;
}

function subdividePolyline(points: Vec2[], maxStep = 36): Array<{ a: Vec2; b: Vec2 }> {
  const segs: Array<{ a: Vec2; b: Vec2 }> = [];
  for (let i = 0; i < points.length - 1; i++) {
    const p0 = points[i];
    const p1 = points[i + 1];
    const dist = Math.hypot(p1.x - p0.x, p1.z - p0.z);
    if (dist < 4.5) continue;
    const steps = Math.max(1, Math.ceil(dist / maxStep));
    for (let s = 0; s < steps; s++) {
      const t0 = s / steps;
      const t1 = (s + 1) / steps;
      const a = { x: p0.x + (p1.x - p0.x) * t0, z: p0.z + (p1.z - p0.z) * t0 };
      const b = { x: p0.x + (p1.x - p0.x) * t1, z: p0.z + (p1.z - p0.z) * t1 };
      if (Math.hypot(b.x - a.x, b.z - a.z) >= 4.0) {
        segs.push({ a, b });
      }
    }
  }
  return segs;
}

function tryPlaceWithJitter(
  world: WorldState,
  pos: Vec2,
  type: ServiceType,
  budget: number,
): boolean {
  const candidates: Vec2[] = [pos];
  for (const r of [5, 10, 15, 20]) {
    for (let k = 0; k < 8; k++) {
      const ang = (k * Math.PI) / 4;
      candidates.push({ x: pos.x + Math.cos(ang) * r, z: pos.z + Math.sin(ang) * r });
    }
  }
  for (const c of candidates) {
    const res = world.services.placeService(
      c,
      type,
      world.roads,
      world.terrain,
      world.zones,
      budget,
    );
    if (res.ok) return true;
  }
  return false;
}

/**
 * Applies imported real-world topography and OSM roads/buildings/services into WorldState.
 */
export function applyRealCityToWorld(
  world: WorldState,
  data: RealCityMapData,
  config: RealCityImportConfig,
): RealCityImportSummary {
  let avgLandMeters: number | undefined;
  let maxMeters = data.stats.demMaxMeters ?? undefined;
  let minMeters = data.stats.demMinMeters ?? undefined;
  let waterCells = 0;
  let landCells = 0;
  let landSum = 0;

  if (data.demGridMeters && data.demGridMeters.length > 0) {
    let demMin = Infinity;
    let demMax = -Infinity;
    for (let i = 0; i < data.demGridMeters.length; i++) {
      const elev = data.demGridMeters[i];
      if (!Number.isFinite(elev)) continue;
      if (elev < demMin) demMin = elev;
      if (elev > demMax) demMax = elev;
      if (elev <= 0.35) {
        waterCells += 1;
      } else {
        landCells += 1;
        landSum += elev;
      }
    }
    if (Number.isFinite(demMin)) minMeters = demMin;
    if (Number.isFinite(demMax)) maxMeters = demMax;
    if (landCells > 0) avgLandMeters = landSum / landCells;
  }

  const totalCells = waterCells + landCells;
  const waterFrac = totalCells > 0 ? waterCells / totalCells : 0;
  const relief =
    maxMeters !== undefined && minMeters !== undefined ? Math.max(0, maxMeters - minMeters) : 0;
  const inferredTerrainType: TerrainPreset =
    waterFrac > 0.35 ? 'island' : relief > 600 ? 'hills' : waterFrac > 0.08 ? 'valley' : 'plains';
  const biome = inferBiomeFromLocation(data.preset.lat, data.preset.lon, avgLandMeters, maxMeters);

  world.configureNewCity({
    cityName: config.cityName,
    terrainType: inferredTerrainType,
    mapSize: config.mapSize,
    startingTreasury: config.startingTreasury,
    seed: config.seed,
  });

  const gridCols = world.terrain.gridCols;
  const customHeights = buildCustomTerrainGrid(
    config.mapSize,
    gridCols,
    data.demGridMeters && data.demGridMeters.length === gridCols * gridCols
      ? data.demGridMeters
      : null,
    data.waterPolygons,
    data.waterLines,
  );
  world.terrain.applyCustomHeightGrid(customHeights);
  world.terrain.biome = biome;
  world.terrain.isRealWorld = true;
  world.terrain.version += 1;

  let roadsBuilt = 0;
  let buildingsSpawned = 0;
  let servicesPlaced = 0;

  if (config.importCityState) {
    const bound = world.terrain.halfSize - 8;
    const MAX_SEGMENTS = data.spanMeters > 4500 ? 260 : 230;

    // 1. Roads & Transit lines
    outer: for (const poly of data.roads) {
      const chunks = subdividePolyline(poly.points, 36);
      for (const { a, b } of chunks) {
        if (roadsBuilt >= MAX_SEGMENTS) break outer;
        if (
          Math.abs(a.x) > bound ||
          Math.abs(a.z) > bound ||
          Math.abs(b.x) > bound ||
          Math.abs(b.z) > bound
        ) {
          continue;
        }
        const mid = { x: (a.x + b.x) * 0.5, z: (a.z + b.z) * 0.5 };
        let roadType: RoadType = poly.type;
        if (isGroundRoadType(roadType)) {
          const midWater = world.terrain.isWater(mid.x, mid.z);
          if (poly.isBridge || midWater) {
            roadType = 'road_bridge';
          }
        }
        const added = world.roads.addRoad(a, mid, b, roadType, world.terrain);
        if (added) {
          roadsBuilt += added.segmentIds.length;
        }
      }
    }

    // 2. Sync lots & assign real-world landuse + buildings
    world.zones.syncWithRoads(world.roads, world.terrain);

    // Build spatial hash / list lookup for building hints
    const unmatchedHints = [...data.buildings];

    for (const lot of world.zones.lots.values()) {
      // Check landuse polygons first
      let zone: ActiveZoneType | null = null;
      for (const lu of data.landusePolygons) {
        if (pointInPolygon({ x: lot.x, z: lot.z }, lu.polygon)) {
          zone = lu.zone;
          break;
        }
      }

      // Check closest OSM building footprint within 15m
      let bestHintIdx = -1;
      let bestD2 = 15 * 15;
      for (let i = 0; i < unmatchedHints.length; i++) {
        const h = unmatchedHints[i];
        const dx = h.x - lot.x;
        const dz = h.z - lot.z;
        const d2 = dx * dx + dz * dz;
        if (d2 < bestD2) {
          bestD2 = d2;
          bestHintIdx = i;
        }
      }

      if (bestHintIdx >= 0) {
        const hint = unmatchedHints[bestHintIdx];
        const variant = (buildingsSpawned + Math.abs(Math.round(lot.x + lot.z))) % 6;
        const b = world.zones.placeImportedBuilding(
          lot.id,
          zone ?? hint.zone,
          hint.level,
          variant,
        );
        if (b) {
          buildingsSpawned += 1;
        }
      } else if (zone) {
        lot.zone = zone;
        // At 6–10 km macro scale, Overpass omits minor building footprints; fill district fabric cleanly
        const seedHash = Math.abs(Math.round(lot.x * 13 + lot.z * 29));
        if (data.spanMeters > 3000 && seedHash % 100 < 55) {
          const fallbackLevel = zone === 'commercial' && seedHash % 3 === 0 ? 2 : 1;
          const b = world.zones.placeImportedBuilding(
            lot.id,
            zone,
            fallbackLevel,
            seedHash % 6,
          );
          if (b) {
            buildingsSpawned += 1;
          }
        }
      }
    }

    // 3. Place civic & transit POIs
    const BUDGET = 999_999_999;
    const placedPositions: Array<{ x: number; z: number; type: ServiceType }> = [];
    for (const svc of data.services) {
      const tooCloseSame = placedPositions.some(
        (p) => p.type === svc.type && Math.hypot(p.x - svc.x, p.z - svc.z) < 28,
      );
      if (tooCloseSame) continue;
      if (tryPlaceWithJitter(world, { x: svc.x, z: svc.z }, svc.type, BUDGET)) {
        placedPositions.push({ x: svc.x, z: svc.z, type: svc.type });
        servicesPlaced += 1;
      }
    }

    // 4. Starter utilities safeguard so imported cities don't immediately lack power/water
    world.services.recomputeCoverage(world.roads, world.terrain, world.zones, {
      infiniteUtilities: world.isInfiniteUtilities(),
    });
    const util = world.services.utilities;
    if (buildingsSpawned > 0) {
      const anchorLot = Array.from(world.zones.lots.values())[0];
      const basePos: Vec2 = anchorLot
        ? { x: anchorLot.x, z: anchorLot.z }
        : { x: 0, z: 0 };

      if (util.powerSupply < util.powerDemand) {
        const deficit = util.powerDemand - util.powerSupply;
        const powerType: ServiceType = deficit > 220 ? 'power_nuclear' : 'power_solar';
        const needed = Math.min(3, Math.ceil(deficit / SERVICE_SPECS[powerType].powerOutput));
        for (let i = 0; i < needed; i++) {
          const offsetPos = { x: basePos.x + (i + 1) * 18, z: basePos.z - 16 };
          if (tryPlaceWithJitter(world, offsetPos, powerType, BUDGET)) {
            servicesPlaced += 1;
          }
        }
      }

      world.services.recomputeCoverage(world.roads, world.terrain, world.zones);
      // A tower stores water but cannot produce it. Try shore sites first,
      // then use inland wells and account for each new facility's own demand.
      const anchors = [basePos, ...Array.from(world.zones.lots.values())];
      const stride = Math.max(1, Math.floor(anchors.length / 64));
      for (let i = 0; i < anchors.length; i += stride) {
        const { waterSupply, waterDemand } = world.services.utilities;
        if (waterSupply >= waterDemand) break;
        const pos = { x: anchors[i].x - 18, z: anchors[i].z + 16 };
        if (tryPlaceWithJitter(world, pos, 'water_treatment', BUDGET) ||
            tryPlaceWithJitter(world, pos, 'water_well', BUDGET)) {
          servicesPlaced += 1;
          world.services.recomputeCoverage(world.roads, world.terrain, world.zones);
        }
      }
    }
  }

  world.traffic.syncWithRoads(world.roads, world.terrain);
  world.pedestrians.syncWithRoads(world.roads);
  world.boats.clear();
  world.airTraffic.clear();
  world.services.recomputeCoverage(world.roads, world.terrain, world.zones, {
    infiniteUtilities: world.isInfiniteUtilities(),
  });
  world.treasury = Math.max(0, Math.round(config.startingTreasury));
  const snap = world.getSnapshot();

  // Check if map contains water cells
  let hasWater = false;
  for (let i = 0; i < customHeights.length; i++) {
    if (customHeights[i] <= world.terrain.waterLevel + 0.08) {
      hasWater = true;
      break;
    }
  }

  return {
    roadsBuilt,
    buildingsSpawned,
    servicesPlaced,
    population: snap.population,
    hasWater,
    biome,
    sourcesUsed: [...data.stats.sourcesUsed],
    warnings: [...data.stats.warnings],
  };
}
