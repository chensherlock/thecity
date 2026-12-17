import { describe, expect, it } from 'vitest';
import { WorldState } from './WorldState';

describe('Cheat Mode, Pedestrians, and Spatial Power/Water Shortages', () => {
  it('enforces Cheat Mode privileges (unlimited money, infinite utilities, max demand, fill & upgrade)', () => {
    const world = new WorldState();
    world.configureNewCity({
      cityName: '作弊測試城',
      terrainType: 'plains',
      mapSize: 320,
      startingTreasury: 500,
      seed: 42,
    });

    // Without cheat, nuclear plant ($14,000) fails due to insufficient treasury
    expect(world.placeService({ x: -20, z: -15 }, 'power_nuclear').ok).toBe(false);

    world.setCheatState({
      enabled: true,
      unlimitedMoney: true,
      infiniteUtilities: true,
      maxDemand: true,
      instantGrowth: true,
    });

    const treasuryBefore = world.treasury;
    const roadRes = world.buildRoad({ x: -50, z: 0 }, { x: 0, z: 0 }, { x: 50, z: 0 }, 'road_4lane');
    expect(roadRes.ok).toBe(true);
    expect(roadRes.cost).toBe(0);
    expect(world.treasury).toBe(treasuryBefore);

    // Demand locked to 1
    expect(world.demand.residential).toBe(1);
    expect(world.demand.commercial).toBe(1);
    expect(world.demand.industrial).toBe(1);

    // Paint zones & fill instantly
    world.paintZone({ x: 0, z: 0 }, 35, 'residential');
    const spawnedCount = world.cheatFillEmptyZones();
    expect(spawnedCount).toBeGreaterThan(0);
    expect(world.zones.buildings.size).toBe(spawnedCount);

    // Infinite utilities guarantees 0 shortages even without power/water buildings
    expect(world.services.utilities.unpoweredCount).toBe(0);
    expect(world.services.utilities.unwateredCount).toBe(0);

    // Upgrade all buildings and add money
    const upgraded = world.cheatUpgradeAllBuildings();
    expect(upgraded).toBe(spawnedCount);
    for (const b of world.zones.buildings.values()) {
      expect(b.level).toBe(2);
    }

    world.cheatAddMoney(100000);
    expect(world.treasury).toBe(100500);
  });

  it('spawns and animates pedestrians strictly on ground road sidewalks', () => {
    const world = new WorldState();
    world.configureNewCity({
      cityName: '行人測試城',
      terrainType: 'plains',
      mapSize: 320,
      startingTreasury: 100000,
      seed: 42,
    });

    expect(world.buildRoad({ x: -50, z: 0 }, { x: 0, z: 0 }, { x: 50, z: 0 }, 'road_2lane').ok).toBe(
      true,
    );
    expect(world.buildRoad({ x: 0, z: -40 }, { x: 0, z: 0 }, { x: 0, z: 40 }, 'road_2lane').ok).toBe(
      true,
    );
    // Add an elevated metro line that pedestrians must NOT spawn on
    const metro = world.buildRoad(
      { x: -60, z: -25 },
      { x: 0, z: -25 },
      { x: 60, z: -25 },
      'metro_track',
    );
    expect(metro.ok).toBe(true);

    world.paintZone({ x: -25, z: 0 }, 16, 'residential');
    world.placeService({ x: 20, z: 12 }, 'park');

    world.setSpeed(4);
    for (let i = 0; i < 60; i++) {
      world.step(0.1);
    }

    expect(world.pedestrians.pedestrians.size).toBeGreaterThan(0);
    for (const p of world.pedestrians.pedestrians.values()) {
      const seg = world.roads.segments.get(p.segmentId);
      expect(seg).toBeDefined();
      expect(seg!.type === 'road_2lane' || seg!.type === 'road_4lane').toBe(true);
      expect(Number.isFinite(p.x)).toBe(true);
      expect(Number.isFinite(p.y)).toBe(true);
      expect(Number.isFinite(p.z)).toBe(true);
    }
  });

  it('identifies exact districts and buildings lacking power or water and clears alerts when supplied', () => {
    const world = new WorldState();
    world.configureNewCity({
      cityName: '水電檢查城',
      terrainType: 'plains',
      mapSize: 440,
      startingTreasury: 200000,
      seed: 42,
    });

    // District A (West, around x = -110)
    expect(
      world.buildRoad({ x: -135, z: 0 }, { x: -110, z: 0 }, { x: -85, z: 0 }, 'road_2lane').ok,
    ).toBe(true);
    world.paintZone({ x: -110, z: 0 }, 18, 'residential');

    // Disconnected District B (East, around x = 130) far outside District A's utility radius
    expect(
      world.buildRoad({ x: 105, z: 0 }, { x: 130, z: 0 }, { x: 155, z: 0 }, 'road_2lane').ok,
    ).toBe(true);
    world.paintZone({ x: 130, z: 0 }, 18, 'residential');

    // Spawn buildings on both districts
    world.cheatFillEmptyZones();

    // Place power & water ONLY in District A (wind 95m reach, water tower 115m reach -> won't reach x=+130)
    expect(world.placeService({ x: -120, z: -15 }, 'power').ok).toBe(true);
    expect(world.placeService({ x: -100, z: -15 }, 'moisture_collector').ok).toBe(true);

    // District A buildings should be powered & watered; District B buildings should be unpowered & unwatered
    let districtAPowered = 0;
    let districtBUnpowered = 0;
    let districtBUnwatered = 0;

    for (const b of world.zones.buildings.values()) {
      const st = world.services.buildingUtilityStatus.get(b.id);
      expect(st).toBeDefined();
      if (b.x < 0) {
        expect(st!.hasPower).toBe(true);
        expect(st!.hasWater).toBe(true);
        districtAPowered += 1;
      } else {
        expect(st!.hasPower).toBe(false);
        expect(st!.powerReason).toBe('no_coverage');
        expect(st!.hasWater).toBe(false);
        expect(st!.waterReason).toBe('no_coverage');
        districtBUnpowered += 1;
        districtBUnwatered += 1;
      }
    }

    expect(districtAPowered).toBeGreaterThan(0);
    expect(districtBUnpowered).toBeGreaterThan(0);
    expect(world.services.utilities.unpoweredCount).toBe(districtBUnpowered);
    expect(world.services.utilities.unwateredCount).toBe(districtBUnwatered);

    // Place power & water in District B -> shortages drop to 0
    expect(world.placeService({ x: 120, z: -15 }, 'power').ok).toBe(true);
    expect(world.placeService({ x: 140, z: -15 }, 'moisture_collector').ok).toBe(true);
    expect(world.services.utilities.unpoweredCount).toBe(0);
    expect(world.services.utilities.unwateredCount).toBe(0);
  });
});
