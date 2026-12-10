import { describe, expect, it } from 'vitest';
import { TerrainData, inferBiomeFromLocation, inferBiomeFromPreset } from './TerrainData';
import { WorldState } from './WorldState';
import { REAL_CITY_DEFAULT_SPAN_METERS } from './realworld/CityPresets';
import { getNodeDeckY, getSegmentSampleY } from './road/RoadElevation';

describe('Auto bridges, biome inference, transit removal, power plants & incinerator', () => {
  it('automatically builds smooth arched bridges over water and viaducts over valleys on standard roads', () => {
    const world = new WorldState();
    world.configureNewCity({
      cityName: '自動橋梁城',
      terrainType: 'valley',
      mapSize: 320,
      startingTreasury: 300000,
      seed: 42,
    });

    const riverX = world.terrain.getRiverCenterX(0);
    const start = { x: riverX - 32, z: 0 };
    const end = { x: riverX + 32, z: 0 };
    const mid = { x: riverX, z: 0 };

    const draft = world.roads.validateDraft(start, mid, end, 'road_2lane', world.terrain, 300000);
    expect(draft.valid).toBe(true);
    expect(draft.isBridge).toBe(true);

    const built = world.buildRoad(start, mid, end, 'road_2lane');
    expect(built.ok).toBe(true);

    const seg = Array.from(world.roads.segments.values())[0];
    const y0 = getSegmentSampleY(seg, 0, start, world.roads, world.terrain);
    const y1 = getSegmentSampleY(seg, 1, end, world.roads, world.terrain);
    const yMid = getSegmentSampleY(seg, 0.5, mid, world.roads, world.terrain);

    // Endpoints match node deck heights cleanly while mid-span arches smoothly over water
    expect(y0).toBeCloseTo(getNodeDeckY(seg.startNodeId, world.roads, world.terrain), 4);
    expect(y1).toBeCloseTo(getNodeDeckY(seg.endNodeId, world.roads, world.terrain), 4);
    expect(yMid).toBeGreaterThan(world.terrain.waterLevel + 4.8);
  });

  it('infers biomes from map locations/presets and defaults real-world span to 50 km', () => {
    expect(REAL_CITY_DEFAULT_SPAN_METERS).toBe(50_000);
    expect(inferBiomeFromPreset('island')).toBe('tropical');
    expect(inferBiomeFromPreset('hills')).toBe('alpine');
    expect(inferBiomeFromPreset('valley')).toBe('temperate');

    expect(inferBiomeFromLocation(30.0444, 31.2357)).toBe('arid'); // Cairo / Sahara
    expect(inferBiomeFromLocation(64.1466, -21.9426)).toBe('polar'); // Reykjavik
    expect(inferBiomeFromLocation(46.5, 10.5)).toBe('alpine'); // Alps
    expect(inferBiomeFromLocation(1.3521, 103.8198)).toBe('tropical'); // Singapore
    expect(inferBiomeFromLocation(35.6675, 139.7705)).toBe('temperate'); // Tokyo

    const plains = new TerrainData(320, 42, 'plains');
    expect(plains.biome).toBe('temperate');
  });

  it('spawns passenger buses with bus stops while keeping metro trains disabled', () => {
    const world = new WorldState();
    world.configureNewCity({
      cityName: '公車運行無捷運城',
      terrainType: 'plains',
      mapSize: 320,
      startingTreasury: 200000,
      seed: 42,
    });

    expect(world.buildRoad({ x: -60, z: 0 }, { x: -10, z: 0 }, { x: 40, z: 0 }, 'road_2lane').ok).toBe(
      true,
    );
    world.paintZone({ x: -30, z: 0 }, 16, 'residential');
    world.paintZone({ x: 15, z: 0 }, 16, 'commercial');

    expect(world.placeService({ x: -45, z: 9 }, 'bus_stop').ok).toBe(true);
    expect(world.placeService({ x: 28, z: 9 }, 'bus_stop').ok).toBe(true);
    world.buildRoad({ x: -55, z: -18 }, { x: -5, z: 0 }, { x: 45, z: 18 }, 'metro_track');
    world.placeService({ x: -45, z: -15 }, 'metro_station');
    world.placeService({ x: 35, z: 15 }, 'metro_station');

    world.setSpeed(4);
    let sawBus = false;
    for (let i = 0; i < 160; i++) {
      world.step(0.1);
      for (const v of world.traffic.vehicles.values()) {
        if (v.kind === 'bus') sawBus = true;
        expect(v.kind).not.toBe('metro_train');
      }
    }
    expect(sawBus).toBe(true);
  });

  it('supports multiple power plant types (solar, coal, hydro, nuclear) and incinerator waste + garbage trucks', () => {
    const world = new WorldState();
    world.configureNewCity({
      cityName: '能源環保城',
      terrainType: 'valley',
      mapSize: 320,
      startingTreasury: 300000,
      seed: 42,
    });

    expect(world.buildRoad({ x: -55, z: 0 }, { x: -20, z: 0 }, { x: 15, z: 0 }, 'road_2lane').ok).toBe(
      true,
    );
    world.paintZone({ x: -40, z: 0 }, 16, 'residential');

    const solar = world.placeService({ x: -50, z: -16 }, 'power_solar');
    const coal = world.placeService({ x: -35, z: -16 }, 'power_coal');
    const nuclear = world.placeService({ x: -12, z: -16 }, 'power_nuclear');
    expect(solar.ok).toBe(true);
    expect(coal.ok).toBe(true);
    expect(nuclear.ok).toBe(true);

    // Hydro plant requires proximity to water
    const farHydro = world.placeService({ x: -50, z: 25 }, 'power_hydro');
    expect(farHydro.ok).toBe(false);
    expect(farHydro.reason).toBe('需鄰近水域興建');

    const riverX = world.terrain.getRiverCenterX(0);
    const nearHydro = world.placeService({ x: riverX - 24, z: 10 }, 'power_hydro');
    expect(nearHydro.ok).toBe(true);

    // Incinerator increases wasteCapacity + powerSupply and dispatches garbage trucks
    const baseWasteCap = world.services.utilities.wasteCapacity;
    const basePower = world.services.utilities.powerSupply;
    const incin = world.placeService({ x: 6, z: 12 }, 'incinerator');
    expect(incin.ok).toBe(true);
    expect(world.services.utilities.wasteCapacity).toBe(baseWasteCap + 180);
    expect(world.services.utilities.powerSupply).toBe(basePower + 45);

    world.setSpeed(4);
    let sawGarbageTruck = false;
    for (let i = 0; i < 160; i++) {
      world.step(0.1);
      for (const v of world.traffic.vehicles.values()) {
        if (v.kind === 'garbage_truck') {
          sawGarbageTruck = true;
          break;
        }
      }
      if (sawGarbageTruck) break;
    }
    expect(sawGarbageTruck).toBe(true);
  });
});
