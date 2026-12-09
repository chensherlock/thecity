import { describe, expect, it } from 'vitest';
import { WorldState } from './WorldState';
import {
  type ActiveZoneType,
  BUILDING_VARIANTS_PER_LEVEL,
  type BuildingLevel,
  getBuildingStats,
  getBuildingStyleName,
} from './zoning/ZoneTypes';
import type { WeatherType } from './WeatherSystem';

describe('Pier-to-pier ferry passenger transport, skyscrapers, and dynamic weather', () => {
  it('transports passengers between two ferry piers and tracks pier/ferry metrics', () => {
    const world = new WorldState();
    world.configureNewCity({
      cityName: '海港測試城',
      terrainType: 'island',
      mapSize: 320,
      startingTreasury: 500_000,
      seed: 42,
    });

    const half = world.terrain.halfSize;
    const wl = world.terrain.waterLevel;
    const candidates: Array<{ x: number; z: number }> = [];

    for (let z = -half + 20; z <= half - 20; z += 4) {
      for (let x = -half + 20; x <= half - 20; x += 4) {
        const h = world.terrain.getHeightAt(x, z);
        if (h < wl + 0.25 || h > wl + 3.2) continue;
        if (world.terrain.getSlopeAt(x, z) >= 0.35) continue;
        if (!world.terrain.isNearWater(x, z, 22)) continue;
        const check = world.services.validatePlacement(
          { x, z },
          'ferry_pier',
          world.roads,
          world.terrain,
          world.treasury,
        );
        if (check.valid) {
          candidates.push({ x, z });
        }
      }
    }

    expect(candidates.length).toBeGreaterThanOrEqual(2);

    const p1 = candidates[0];
    const p2 = candidates.find((c) => Math.hypot(c.x - p1.x, c.z - p1.z) >= 44) ?? candidates[candidates.length - 1];
    expect(Math.hypot(p2.x - p1.x, p2.z - p1.z)).toBeGreaterThanOrEqual(40);

    const r1 = world.placeService(p1, 'ferry_pier');
    const r2 = world.placeService(p2, 'ferry_pier');
    expect(r1.ok).toBe(true);
    expect(r2.ok).toBe(true);
    expect(r1.building).toBeDefined();
    expect(r2.building).toBeDefined();

    for (let t = 1; t <= 500; t++) {
      world.boats.tick(0.4, t, world.terrain, world.services, 140);
      if (world.boats.ferryTripsCompleted >= 2 && world.boats.totalPassengersCarried > 0) {
        break;
      }
    }

    expect(world.boats.ferryTripsCompleted).toBeGreaterThan(0);
    expect(world.boats.totalPassengersCarried).toBeGreaterThan(0);

    const s1 = world.boats.getPierStats(r1.building!.id);
    const s2 = world.boats.getPierStats(r2.building!.id);
    expect(s1).toBeDefined();
    expect(s2).toBeDefined();
    expect((s1?.served ?? 0) + (s2?.served ?? 0)).toBeGreaterThan(0);

    const ferries = Array.from(world.boats.boats.values()).filter((b) => b.kind === 'ferry');
    expect(ferries.length).toBeGreaterThan(0);
    for (const ferry of ferries) {
      expect(ferry.originPierId).toBeTruthy();
      expect(ferry.targetPierId).toBeTruthy();
      expect(ferry.originPierLabel).toBeTruthy();
      expect(ferry.targetPierLabel).toBeTruthy();
    }
  });

  it('supports skyscraper landmarks, Level 4 zoned skyscrapers, and save/load roundtrip', () => {
    const world = new WorldState();
    world.configureNewCity({
      cityName: '摩天測試城',
      terrainType: 'plains',
      mapSize: 320,
      startingTreasury: 800_000,
      seed: 42,
    });
    world.setCheatState({
      enabled: true,
      unlimitedMoney: true,
      infiniteUtilities: true,
      maxDemand: true,
      instantGrowth: true,
    });

    const road = world.buildRoad({ x: -60, z: 0 }, { x: 0, z: 0 }, { x: 60, z: 0 }, 'road_4lane');
    expect(road.ok).toBe(true);

    const segId = Array.from(world.roads.segments.keys())[0];
    expect(segId).toBeDefined();
    const baseParkCov = world.services.segmentCoverage.get(segId)?.park ?? 0;
    const baseLandValue = world.services.segmentLandValue.get(segId) ?? 0;

    const tower1 = world.placeService({ x: -24, z: 14 }, 'skyscraper');
    const tower2 = world.placeService({ x: 24, z: 14 }, 'skyscraper_twin');
    expect(tower1.ok).toBe(true);
    expect(tower2.ok).toBe(true);

    const boostedParkCov = world.services.segmentCoverage.get(segId)?.park ?? 0;
    const boostedLandValue = world.services.segmentLandValue.get(segId) ?? 0;
    expect(boostedParkCov).toBeGreaterThan(baseParkCov);
    expect(boostedLandValue).toBeGreaterThan(baseLandValue);

    world.paintZone({ x: -24, z: -10 }, 14, 'residential');
    world.paintZone({ x: 0, z: -10 }, 14, 'commercial');
    world.paintZone({ x: 24, z: -10 }, 14, 'industrial');

    const spawned = world.cheatFillEmptyZones();
    expect(spawned).toBeGreaterThan(0);

    // Upgrade 1 -> 2 -> 3 -> 4
    expect(world.cheatUpgradeAllBuildings()).toBeGreaterThan(0);
    expect(world.cheatUpgradeAllBuildings()).toBeGreaterThan(0);
    expect(world.cheatUpgradeAllBuildings()).toBeGreaterThan(0);

    const lv4Buildings = Array.from(world.zones.buildings.values()).filter((b) => b.level === 4);
    expect(lv4Buildings.length).toBeGreaterThan(0);
    // Should not upgrade past level 4
    expect(world.cheatUpgradeAllBuildings()).toBe(0);

    // Verify 6 unique Level 4 style names per zone and expected stats
    expect(BUILDING_VARIANTS_PER_LEVEL).toBe(6);
    const zoneKinds: ActiveZoneType[] = ['residential', 'commercial', 'industrial'];
    for (const z of zoneKinds) {
      const names = new Set<string>();
      for (let v = 0; v < BUILDING_VARIANTS_PER_LEVEL; v++) {
        names.add(getBuildingStyleName(z, 4 as BuildingLevel, v));
      }
      expect(names.size).toBe(6);
    }
    expect(getBuildingStats('residential', 4)).toEqual({ residents: 72, jobs: 0 });
    expect(getBuildingStats('commercial', 4)).toEqual({ residents: 0, jobs: 58 });
    expect(getBuildingStats('industrial', 4)).toEqual({ residents: 0, jobs: 62 });

    // Save/load roundtrip preserves Level 4 buildings and skyscraper landmarks
    const saved = world.serialize();
    const restored = new WorldState();
    restored.deserialize(saved);

    const restoredLv4 = Array.from(restored.zones.buildings.values()).filter((b) => b.level === 4);
    expect(restoredLv4.length).toBe(lv4Buildings.length);
    const serviceTypes = new Set(Array.from(restored.services.buildings.values()).map((s) => s.type));
    expect(serviceTypes.has('skyscraper')).toBe(true);
    expect(serviceTypes.has('skyscraper_twin')).toBe(true);
  });

  it('cycles dynamic weather modes and triggers storm thunder/lightning', () => {
    const world = new WorldState();
    const initial = world.weather.getSnapshot();
    expect(initial.mode).toBe('auto');
    expect(initial.current).toBe('clear');
    expect(initial.rainIntensity).toBeCloseTo(0, 3);

    world.setWeatherMode('rain');
    for (let i = 0; i < 60; i++) {
      world.weather.tick(0.25);
    }
    const rainSnap = world.weather.getSnapshot();
    expect(rainSnap.current).toBe('rain');
    expect(rainSnap.rainIntensity).toBeGreaterThan(0.5);
    expect(rainSnap.cloudCover).toBeGreaterThan(0.7);

    world.setWeatherMode('fog');
    for (let i = 0; i < 60; i++) {
      world.weather.tick(0.25);
    }
    const fogSnap = world.weather.getSnapshot();
    expect(fogSnap.current).toBe('fog');
    expect(fogSnap.fogFactor).toBeGreaterThan(0.6);

    world.setWeatherMode('storm');
    let sawLightning = false;
    let sawThunder = false;
    for (let i = 0; i < 160; i++) {
      world.weather.tick(0.25);
      if (world.weather.getSnapshot().lightningFlash > 0) {
        sawLightning = true;
      }
      if (world.weather.consumeThunderTrigger()) {
        sawThunder = true;
      }
      if (sawLightning && sawThunder && world.weather.getSnapshot().current === 'storm') break;
    }
    const stormSnap = world.weather.getSnapshot();
    expect(stormSnap.current).toBe('storm');
    expect(stormSnap.rainIntensity).toBeGreaterThan(0.8);
    expect(sawLightning).toBe(true);
    expect(sawThunder).toBe(true);

    world.setWeatherMode('auto');
    const seenWeather = new Set<WeatherType>([world.weather.getSnapshot().current]);
    for (let i = 0; i < 900; i++) {
      world.weather.tick(0.5);
      seenWeather.add(world.weather.getSnapshot().current);
    }
    expect(seenWeather.size).toBeGreaterThanOrEqual(2);
  });
});
