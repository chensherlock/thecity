import { describe, expect, it } from 'vitest';
import {
  MAP_SIZE_OPTIONS,
  TERRAIN_PRESETS,
  TerrainData,
  inferBiomeFromPreset,
  type MapSizeOption,
  type TerrainPreset,
} from './TerrainData';
import { WorldState } from './WorldState';
import { parseImportedWorldJson } from './SaveStorage';

describe('TerrainData presets & NewCityConfig', () => {
  it('generates buildable centers and water features across all terrain presets and sizes', () => {
    for (const preset of TERRAIN_PRESETS) {
      for (const sizeOpt of MAP_SIZE_OPTIONS) {
        const terrain = new TerrainData(sizeOpt.size, 42, preset.id);
        expect(terrain.isBuildable(0, 0)).toBe(true);
        expect(terrain.isWater(0, 0)).toBe(false);

        // Verify water features exist on non-desert presets, and desert stays completely dry (no river)
        let foundWater = false;
        const step = Math.max(8, Math.floor(terrain.size / 24));
        for (let x = -terrain.halfSize + 6; x <= terrain.halfSize - 6 && !foundWater; x += step) {
          for (let z = -terrain.halfSize + 6; z <= terrain.halfSize - 6; z += step) {
            if (terrain.isWater(x, z)) {
              foundWater = true;
              break;
            }
          }
        }
        if (preset.id === 'desert') {
          expect(foundWater).toBe(true);
          expect(terrain.oasisCenter).not.toBeNull();
        } else {
          expect(foundWater).toBe(true);
        }
      }
    }
  });

  it('configures new cities with chosen terrain, map size, and starting treasury', () => {
    const world = new WorldState();
    const terrainType: TerrainPreset = 'island';
    const mapSize: MapSizeOption = 440;

    world.configureNewCity({
      cityName: '翡翠大灣',
      terrainType,
      mapSize,
      startingTreasury: 120000,
    });

    const snap = world.getSnapshot();
    expect(snap.cityName).toBe('翡翠大灣');
    expect(snap.terrainType).toBe('island');
    expect(snap.mapSize).toBe(440);
    expect(snap.treasury).toBe(120000);
    expect(world.terrain.preset).toBe('island');
    expect(world.terrain.size).toBe(440);
    expect(world.terrain.isBuildable(0, 0)).toBe(true);
  });

  it('preserves terrainType and mapSize on serialize/deserialize and defaults legacy saves', () => {
    const world = new WorldState();
    world.configureNewCity({
      cityName: '松風山城',
      terrainType: 'hills',
      mapSize: 240,
      startingTreasury: 80000,
    });
    expect(
      world.buildRoad({ x: -24, z: 0 }, { x: 0, z: 0 }, { x: 24, z: 0 }, 'road_2lane').ok,
    ).toBe(true);

    const raw = JSON.stringify(world.serialize());
    const parsed = parseImportedWorldJson(raw);

    const restored = new WorldState();
    restored.deserialize(parsed);
    expect(restored.terrain.preset).toBe('hills');
    expect(restored.terrain.size).toBe(240);
    expect(restored.getSnapshot().terrainType).toBe('hills');
    expect(restored.getSnapshot().mapSize).toBe(240);

    // Legacy v1 payload without terrainType / mapSize falls back safely
    const legacyParsed = { ...parsed };
    delete legacyParsed.terrainType;
    delete legacyParsed.mapSize;
    const legacyRestored = new WorldState();
    legacyRestored.deserialize(legacyParsed);
    expect(legacyRestored.terrain.preset).toBe('valley');
    expect(legacyRestored.terrain.size).toBe(320);
  });

  it('produces meaningfully distinct heightmaps for different random seeds across presets', () => {
    for (const preset of TERRAIN_PRESETS) {
      const tA = new TerrainData(320, 101, preset.id);
      const tB = new TerrainData(320, 7777, preset.id);

      let maxDiff = 0;
      for (let x = -120; x <= 120; x += 24) {
        for (let z = -120; z <= 120; z += 24) {
          maxDiff = Math.max(maxDiff, Math.abs(tA.getHeightAt(x, z) - tB.getHeightAt(x, z)));
        }
      }
      expect(maxDiff).toBeGreaterThan(1.5);
    }
  });

  it('supports terraforming brush modes and persists sculpted height deltas across save/load', () => {
    const world = new WorldState();
    world.configureNewCity({
      cityName: '地形工坊',
      terrainType: 'plains',
      mapSize: 240,
      startingTreasury: 50000,
      seed: 1234,
    });

    const baseH = world.terrain.getHeightAt(-20, -20);
    const raiseRes = world.terraform({ x: -20, z: -20 }, 16, 'raise');
    expect(raiseRes.ok).toBe(true);
    expect(raiseRes.changed).toBe(true);
    const raisedH = world.terrain.getHeightAt(-20, -20);
    expect(raisedH).toBeGreaterThan(baseH + 0.3);

    const waterRes = world.terraform({ x: 24, z: 24 }, 14, 'water');
    expect(waterRes.ok).toBe(true);
    expect(waterRes.changed).toBe(true);
    expect(world.terrain.getHeightAt(24, 24)).toBeLessThan(baseH);

    // Serialize & deserialize should preserve seed and sculpted deltas
    const raw = JSON.stringify(world.serialize());
    const parsed = parseImportedWorldJson(raw);
    const restored = new WorldState();
    restored.deserialize(parsed);

    expect(restored.terrain.seed).toBe(1234);
    expect(restored.terrain.getHeightAt(-20, -20)).toBeCloseTo(raisedH, 1);
    expect(restored.terrain.getHeightAt(24, 24)).toBeLessThan(baseH);
  });

  it('includes plateau, desert, volcano, and canyon presets with distinct biomes and relief', () => {
    const presetIds = TERRAIN_PRESETS.map((p) => p.id);
    expect(presetIds).toEqual(
      expect.arrayContaining(['plateau', 'desert', 'volcano', 'canyon']),
    );
    expect(inferBiomeFromPreset('plateau')).toBe('alpine');
    expect(inferBiomeFromPreset('desert')).toBe('arid');
    expect(inferBiomeFromPreset('volcano')).toBe('volcanic');
    expect(inferBiomeFromPreset('canyon')).toBe('arid');

    const plateau = new TerrainData(320, 42, 'plateau');
    expect(plateau.getHeightAt(0, 0)).toBeGreaterThan(9.5);

    const volcano = new TerrainData(320, 42, 'volcano');
    expect(volcano.volcanoPeak).not.toBeNull();
    let maxVolcanoH = -Infinity;
    for (let x = -140; x <= 140; x += 8) {
      for (let z = -140; z <= 140; z += 8) {
        maxVolcanoH = Math.max(maxVolcanoH, volcano.getHeightAt(x, z));
      }
    }
    expect(maxVolcanoH).toBeGreaterThan(14);

    // Volcano terrain periodically erupts automatically
    const volcanoWorld = new WorldState();
    volcanoWorld.configureNewCity({
      cityName: '赤焰火山城',
      terrainType: 'volcano',
      mapSize: 320,
      startingTreasury: 100000,
      seed: 42,
    });
    volcanoWorld.setSpeed(4);
    let sawEruption = false;
    for (let i = 0; i < 300; i++) {
      volcanoWorld.step(0.1);
      if (volcanoWorld.emergency.activeDisaster?.kind === 'volcano_eruption') {
        sawEruption = true;
        break;
      }
    }
    expect(sawEruption).toBe(true);
    expect(volcanoWorld.emergency.lavaFlows.length).toBeGreaterThan(0);

    // Volcano crater prohibits buildings and roads
    const peak = volcanoWorld.terrain.volcanoPeak!;
    expect(volcanoWorld.terrain.isInVolcanoCrater(peak.x, peak.z)).toBe(true);
    expect(volcanoWorld.terrain.isBuildable(peak.x, peak.z)).toBe(false);
    const craterPark = volcanoWorld.placeService({ x: peak.x, z: peak.z }, 'park');
    expect(craterPark.ok).toBe(false);
    expect(craterPark.reason).toContain('火山口');
    const craterRoad = volcanoWorld.buildRoad(
      { x: peak.x - 10, z: peak.z },
      { x: peak.x, z: peak.z },
      { x: peak.x + 10, z: peak.z },
      'road_2lane',
    );
    expect(craterRoad.ok).toBe(false);

    // Flowing lava destroys buildings, services, vehicles, and pedestrians in its path
    const lavaTestWorld = new WorldState();
    lavaTestWorld.configureNewCity({
      cityName: '熔岩試煉城',
      terrainType: 'volcano',
      mapSize: 320,
      startingTreasury: 300000,
      seed: 42,
    });
    lavaTestWorld.triggerDisaster('volcano_eruption');
    const stream0 = lavaTestWorld.emergency.lavaFlows[0];
    expect(stream0).toBeDefined();
    const tip = stream0.nodes[0];

    // Place a service, zoned building, vehicle, and pedestrian right in the lava path
    lavaTestWorld.services.buildings.set('svc_lava_victim', {
      id: 'svc_lava_victim',
      type: 'park',
      x: tip.x,
      y: tip.y,
      z: tip.z,
      angle: 0,
      size: 6,
      nearestSegmentId: null,
    });
    lavaTestWorld.pedestrians.pedestrians.set('ped_lava_victim', {
      id: 'ped_lava_victim',
      segmentId: 'seg_0',
      side: 1,
      direction: 1,
      t: 0.5,
      speed: 1.5,
      walkPhase: 0,
      shirtColorIndex: 0,
      skinColorIndex: 0,
      x: tip.x,
      y: tip.y,
      z: tip.z,
      angle: 0,
      prevX: tip.x,
      prevY: tip.y,
      prevZ: tip.z,
      prevAngle: 0,
    });
    lavaTestWorld.traffic.vehicles.set('veh_lava_victim', {
      id: 'veh_lava_victim',
      kind: 'sedan',
      purpose: 'commute',
      colorIndex: 0,
      originBuildingId: 'o',
      destBuildingId: 'd',
      route: [],
      routeIndex: 0,
      distOnLane: 0,
      speed: 0,
      maxSpeed: 10,
      length: 3.4,
      passengers: 0,
      capacity: 0,
      state: 'moving',
      stuckSeconds: 0,
      ageSeconds: 0,
      x: tip.x,
      y: tip.y,
      z: tip.z,
      angle: 0,
      prevX: tip.x,
      prevY: tip.y,
      prevZ: tip.z,
      prevAngle: 0,
    });

    lavaTestWorld.setSpeed(4);
    for (let i = 0; i < 15; i++) {
      lavaTestWorld.step(0.1);
    }
    expect(lavaTestWorld.services.buildings.has('svc_lava_victim')).toBe(false);
    expect(lavaTestWorld.pedestrians.pedestrians.has('ped_lava_victim')).toBe(false);
    expect(lavaTestWorld.traffic.vehicles.has('veh_lava_victim')).toBe(false);
    expect(lavaTestWorld.emergency.activeDisaster?.destroyedServices).toBeGreaterThanOrEqual(1);
    expect(lavaTestWorld.emergency.activeDisaster?.destroyedPeople).toBeGreaterThanOrEqual(1);
    expect(lavaTestWorld.emergency.activeDisaster?.destroyedVehicles).toBeGreaterThanOrEqual(1);
    expect(stream0.nodes.length).toBeGreaterThan(2);

    // Dome landmark supports distinct event modes, night quiet hours & dispersal
    const domeWorld = new WorldState();
    domeWorld.configureNewCity({
      cityName: '巨蛋娛樂城',
      terrainType: 'plains',
      mapSize: 320,
      startingTreasury: 300000,
      seed: 7,
    });
    expect(domeWorld.buildRoad({ x: -60, z: 0 }, { x: 0, z: 0 }, { x: 60, z: 0 }, 'road_2lane').ok).toBe(true);
    const domeRes = domeWorld.placeService({ x: 0, z: 20 }, 'dome');
    expect(domeRes.ok).toBe(true);
    expect(domeRes.building?.domeEvent).toBe('none');
    expect(domeWorld.services.setDomeEvent(domeRes.building!.id, 'esports')).toBe(true);
    expect(domeRes.building?.domeEvent).toBe('esports');
    domeWorld.services.tickDomeEvents(30, 14, 200);
    expect(domeRes.building?.domeEvent).toBe('none');
    expect(domeRes.building?.domeCrowdPhase).toBe('dispersing');

    const canyon = new TerrainData(320, 42, 'canyon');
    let maxCanyonH = -Infinity;
    let minCanyonH = Infinity;
    for (let x = -140; x <= 140; x += 8) {
      for (let z = -140; z <= 140; z += 8) {
        const h = canyon.getHeightAt(x, z);
        maxCanyonH = Math.max(maxCanyonH, h);
        minCanyonH = Math.min(minCanyonH, h);
      }
    }
    expect(maxCanyonH - minCanyonH).toBeGreaterThan(14);
  });
});
