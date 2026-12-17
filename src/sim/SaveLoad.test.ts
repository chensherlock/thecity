import { describe, expect, it } from 'vitest';
import { parseImportedWorldJson } from './SaveStorage';
import legacyRegion from '../../examples/region.json';
import { WorldState } from './WorldState';

describe('WorldState serialization & reset', () => {
  it('loads the active city from an old regional save and writes only core simulation data', () => {
    const world = new WorldState();
    const raw = JSON.stringify(legacyRegion);
    const original = parseImportedWorldJson(raw);
    world.deserialize(original);
    expect(world.cityName).toBe(original.cityName);
    expect(world.treasury).toBe(original.treasury);
    expect(world.roads.segments.size).toBe(original.roads.segments.length);
    expect(world.services.buildings.size).toBe(original.services.length);
    expect(world.zones.buildings.size).toBe(original.zones.buildings.length);
    const first = world.serialize();
    expect(JSON.stringify(first).length).toBeLessThan(raw.length);
    for (const key of ['districts', 'households', 'registry', 'market', 'firms', 'justice', 'elections',
      'cycle', 'stocks', 'economicHistory', 'renewal', 'society', 'energy', 'climate']) {
      expect(first).not.toHaveProperty(key);
    }
    expect(first.traffic).not.toHaveProperty('land');
    expect(first.traffic?.activities).not.toHaveProperty('supply');
    expect(first.airTraffic).not.toHaveProperty('intercity');
    expect(first.pedestrians).not.toHaveProperty('outings');
    expect(first.traffic?.vehicles.every(([, v]) => !('landLink' in v))).toBe(true);
    world.deserialize(parseImportedWorldJson(JSON.stringify(first)));
    world.step(0.1);
    expect(world.population).toBeGreaterThan(0);
    expect(world.getSnapshot().commute.workers).toBeGreaterThan(0);
  });

  it('round-trips full city state via JSON and prevents ID collisions after load', () => {
    const world = new WorldState();
    world.setCityName('新星港灣');
    world.setTaxRate('residential', 11);
    world.setTaxRate('commercial', 8);

    expect(world.buildRoad({ x: -55, z: 0 }, { x: -20, z: 0 }, { x: 15, z: 0 }, 'road_2lane').ok).toBe(true);
    expect(world.buildRoad({ x: -20, z: -26 }, { x: -10, z: 0 }, { x: -20, z: 26 }, 'road_4lane').ok).toBe(true);

    world.placeService({ x: -50, z: -18 }, 'power');
    world.placeService({ x: -38, z: -18 }, 'water');
    world.placeService({ x: -8, z: 12 }, 'fire');
    world.placeService({ x: -34, z: 12 }, 'park');

    world.paintZone({ x: -45, z: 0 }, 14, 'residential');
    world.paintZone({ x: 4, z: 0 }, 12, 'commercial');

    world.setSpeed(4);
    for (let i = 0; i < 80; i++) {
      world.step(0.1);
    }

    const snapBefore = world.getSnapshot();
    const rawJson = JSON.stringify(world.serialize());
    const parsed = parseImportedWorldJson(rawJson);

    const restored = new WorldState();
    restored.deserialize(parsed);

    const snapAfter = restored.getSnapshot();
    expect(snapAfter.cityName).toBe('新星港灣');
    expect(snapAfter.treasury).toBe(snapBefore.treasury);
    expect(snapAfter.population).toBe(snapBefore.population);
    expect(snapAfter.roadCount).toBe(snapBefore.roadCount);
    expect(snapAfter.buildingCount).toBe(snapBefore.buildingCount);
    expect(snapAfter.serviceCount).toBe(snapBefore.serviceCount);
    expect(snapAfter.budget.taxRates.residential).toBe(11);
    expect(snapAfter.budget.taxRates.commercial).toBe(8);
    expect(snapAfter.utilities.powerSupply).toBe(snapBefore.utilities.powerSupply);

    // Building additional roads/services after load should not collide with restored IDs
    const extraRoad = restored.buildRoad({ x: -65, z: -16 }, { x: -65, z: 0 }, { x: -65, z: 16 }, 'road_2lane');
    expect(extraRoad.ok).toBe(true);
    expect(restored.roads.segments.size).toBeGreaterThan(snapBefore.roadCount);

    const extraPark = restored.placeService({ x: 8, z: -16 }, 'park');
    expect(extraPark.ok).toBe(true);
    expect(restored.services.buildings.size).toBe(snapBefore.serviceCount + 1);
  });

  it('resets city cleanly to starter state', () => {
    const world = new WorldState();
    world.setCityName('測試城');
    world.buildRoad({ x: -40, z: 0 }, { x: -20, z: 0 }, { x: 0, z: 0 }, 'road_2lane');
    world.paintZone({ x: -20, z: 0 }, 12, 'residential');
    world.placeService({ x: -35, z: -15 }, 'power');

    world.resetCity();
    const snap = world.getSnapshot();
    expect(snap.cityName).toBe('晨曦河谷');
    expect(snap.treasury).toBe(100000);
    expect(snap.roadCount).toBe(0);
    expect(snap.buildingCount).toBe(0);
    expect(snap.serviceCount).toBe(0);
    expect(snap.population).toBe(0);
  });
});
