import { describe, expect, it } from 'vitest';
import {
  MAP_SIZE_OPTIONS,
  TERRAIN_PRESETS,
  TerrainData,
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

        // Verify at least one water sample exists on the map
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
        expect(foundWater).toBe(true);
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
});
