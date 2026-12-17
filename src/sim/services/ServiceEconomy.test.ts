import { describe, expect, it } from 'vitest';
import { WorldState } from '../WorldState';

describe('ServiceSystem & EconomySystem', () => {
  it('updates utility supply and enforces road-network Dijkstra coverage (not crossing disconnected islands)', () => {
    const world = new WorldState();
    const mainRoad = world.buildRoad({ x: -50, z: 0 }, { x: -20, z: 0 }, { x: 10, z: 0 }, 'road_2lane');
    expect(mainRoad.ok).toBe(true);

    // Disconnected road island
    const islandRoad = world.buildRoad(
      { x: -50, z: 26 },
      { x: -35, z: 26 },
      { x: -20, z: 26 },
      'road_2lane',
    );
    expect(islandRoad.ok).toBe(true);

    const powerRes = world.placeService({ x: -48, z: -14 }, 'power');
    expect(powerRes.ok).toBe(true);
    expect(world.services.utilities.powerSupply).toBeGreaterThanOrEqual(145);

    const waterRes = world.placeService({ x: -36, z: -14 }, 'water');
    expect(waterRes.ok).toBe(true);
    expect(world.services.utilities.waterStorage).toBe(240);
    expect(world.services.utilities.waterSupply).toBe(25);
    expect(world.placeService({ x: -25, z: -14 }, 'water_well').ok).toBe(true);
    expect(world.services.utilities.waterSupply).toBe(100);

    const fireRes = world.placeService({ x: -20, z: 10 }, 'fire');
    expect(fireRes.ok).toBe(true);

    const mainSegId = Array.from(world.roads.segments.keys())[0];
    const islandSegId = Array.from(world.roads.segments.keys())[1];

    expect(world.services.segmentCoverage.get(mainSegId)?.fire).toBeGreaterThan(0);
    expect(world.services.segmentCoverage.get(islandSegId)?.fire).toBe(0);
  });

  it('computes RCI taxes, road/service upkeep, tax-rate demand shifts, and 50% service refund', () => {
    const world = new WorldState();
    world.buildRoad({ x: -55, z: 0 }, { x: -20, z: 0 }, { x: 15, z: 0 }, 'road_2lane');
    world.paintZone({ x: -20, z: 0 }, 18, 'residential');

    world.setSpeed(4);
    for (let i = 0; i < 60; i++) {
      world.step(0.1);
    }

    const baseDemandR = world.demand.residential;
    const baseBudget = world.getSnapshot().budget;
    expect(baseBudget.taxIncomeR).toBeGreaterThan(0);
    expect(baseBudget.roadUpkeep).toBeGreaterThan(0);

    // Raising residential tax rate increases tax income and reduces residential demand
    world.setTaxRate('residential', 16);
    const highTaxBudget = world.getSnapshot().budget;
    expect(highTaxBudget.taxIncomeR).toBeGreaterThan(baseBudget.taxIncomeR);
    expect(world.demand.residential).toBeLessThan(baseDemandR);

    // Placing & bulldozing a clinic deducts cost and refunds 50%
    const beforeSvc = world.treasury;
    const placed = world.placeService({ x: 0, z: 10 }, 'clinic');
    expect(placed.ok).toBe(true);
    expect(world.treasury).toBe(beforeSvc - placed.cost);
    expect(world.getSnapshot().budget.serviceUpkeep).toBeGreaterThan(0);

    const refunded = world.bulldozeService(placed.building!.id);
    expect(refunded.ok).toBe(true);
    expect(world.treasury).toBe(beforeSvc - placed.cost + refunded.refund);
  });

  it('dispatches visible service patrol vehicles from placed stations', () => {
    const world = new WorldState();
    world.buildRoad({ x: -55, z: 0 }, { x: -20, z: 0 }, { x: 15, z: 0 }, 'road_2lane');
    world.paintZone({ x: -40, z: 0 }, 14, 'residential');
    world.placeService({ x: 5, z: 10 }, 'fire');
    world.placeService({ x: -10, z: 10 }, 'police');

    world.setSpeed(4);
    let sawServiceVehicle = false;
    for (let i = 0; i < 160; i++) {
      world.step(0.1);
      for (const v of world.traffic.vehicles.values()) {
        if (v.kind === 'fire_truck' || v.kind === 'police_car' || v.kind === 'ambulance') {
          sawServiceVehicle = true;
          break;
        }
      }
      if (sawServiceVehicle) break;
    }

    expect(sawServiceVehicle).toBe(true);
  });
});
