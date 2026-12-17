import { describe, expect, it } from 'vitest';
import { WorldState } from './WorldState';
import { SimClock } from './SimClock';
import { parseImportedWorldJson } from './SaveStorage';

function roundTrip(world: WorldState) {
  const restored = new WorldState();
  restored.deserialize(parseImportedWorldJson(JSON.stringify(world.serialize())));
  return restored;
}

function advance(world: WorldState, ticks: number) {
  world.setSpeed(16);
  while (ticks >= 16) {
    world.step(0.1);
    ticks -= 16;
  }
  world.setSpeed(1);
  for (let i = 0; i < ticks; i++) world.step(0.1);
}

describe('City simulation regressions', () => {
  it('charges exactly one weekly policy fee across a mid-week save', () => {
    const world = new WorldState();
    world.emergency.autoEventsEnabled = false;
    world.togglePolicy('smart_utility_grid');
    const initial = world.treasury;
    expect(world.weeklyIncome).toBe(-260);
    advance(world, 101);
    expect(world.getSnapshot().budget.totalIncome).toBe(0);
    expect(world.treasury).toBe(initial - 1);
    const restored = roundTrip(world);
    advance(restored, 7 * SimClock.TICKS_PER_DAY - 101);
    expect(restored.clock.getTick()).toBe(7 * SimClock.TICKS_PER_DAY);
    expect(restored.treasury).toBe(initial - 260);
  }, 30000);

  it('keeps roads, terrain and money intact when the last segment fails', () => {
    const world = new WorldState();
    const segment = {
      start: { x: -50, z: 0 }, control: { x: -30, z: 0 }, end: { x: -10, z: 0 },
      roadType: 'road_2lane' as const, cost: 100, length: 40, isBridge: false,
    };
    const before = world.serialize();
    const result = world.buildRoadRoute([segment, {
      ...segment, start: segment.end, control: segment.end, end: segment.end,
    }]);
    expect(result.ok).toBe(false);
    expect(result.reason).toContain('第 2 段');
    expect(world.treasury).toBe(before.treasury);
    expect(world.serialize().roads).toEqual(before.roads);
    expect(world.terrain.exportHeightDeltas()).toEqual(before.terrainDelta);
  });

  it('continues a storm, flooding and a dispatched response after JSON import', () => {
    const world = new WorldState();
    expect(world.buildRoad({ x: -50, z: 0 }, { x: -20, z: 0 }, { x: 10, z: 0 }, 'road_2lane').ok).toBe(true);
    expect(world.placeService({ x: -20, z: 12 }, 'fire').ok).toBe(true);
    world.triggerDisaster('typhoon');
    world.triggerIncident('accident');
    advance(world, 10);
    world.surfaceWater.waterDepth[100] = 1.5;
    world.surfaceWater.tunnelWaterDepth.set('tunnel', 0.75);
    const restored = roundTrip(world);
    expect(restored.weather.getSnapshot()).toEqual(world.weather.getSnapshot());
    expect(restored.emergency.activeDisaster?.kind).toBe('typhoon');
    expect(restored.surfaceWater.waterDepth[100]).toBe(1.5);
    expect(restored.surfaceWater.tunnelWaterDepth.get('tunnel')).toBe(0.75);
    const incident = [...restored.emergency.incidents.values()].find(i => i.kind === 'accident')!;
    expect(restored.traffic.vehicles.get(incident.assignedVehicleId!)?.kind).toBe('fire_truck');
    advance(restored, 5);
    expect(restored.emergency.incidents.get(incident.id)?.ageSeconds)
      .toBeGreaterThan(world.emergency.incidents.get(incident.id)!.ageSeconds);
  });

  it('keeps utility policy bonuses through construction and reload', () => {
    const world = new WorldState();
    world.togglePolicy('smart_utility_grid');
    expect(world.placeService({ x: -20, z: 12 }, 'water_well').ok).toBe(true);
    expect(world.services.utilities.waterSupply).toBe(115);
    expect(roundTrip(world).services.utilities.waterSupply).toBe(115);
  });

  it('opens legacy v1 saves without simulation state', () => {
    const world = new WorldState();
    const data = world.serialize();
    delete data.weather;
    delete data.emergency;
    delete data.surfaceWater;
    delete data.traffic;
    delete data.budgetRemainder;
    world.triggerDisaster('typhoon');
    world.deserialize(data);
    expect(world.emergency.activeDisaster).toBeNull();
    expect(world.weather.mode).toBe('auto');
    expect(world.serialize().budgetRemainder).toBe(0);
  });
});
