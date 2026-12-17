import { describe, expect, it } from 'vitest';
import { WorldState } from '../WorldState';
import type { CommuteFlow } from './CommuteTypes';

function setup() {
  const world = new WorldState();
  world.configureNewCity({ cityName: 'Peak', terrainType: 'plains', mapSize: 320, startingTreasury: 100000, seed: 42 });
  const { traffic, roads, zones, services, terrain } = world;
  expect(world.buildRoad({ x: -60, z: 0 }, { x: 0, z: 0 }, { x: 60, z: 0 }, 'road_2lane').ok).toBe(true);
  const a = world.placeService({ x: -32, z: 12 }, 'bus_stop').building!;
  const b = world.placeService({ x: 32, z: 12 }, 'bus_stop').building!;
  const lots = [...zones.lots.values()].sort((l, r) => l.x - r.x);
  const home = zones.placeImportedBuilding(lots[0].id, 'residential', 4, 0)!;
  const work = zones.placeImportedBuilding(lots[lots.length - 1].id, 'commercial', 4, 0)!;
  const pair = { homeId: home.id, workId: work.id, workers: 14, walk: 0, car: 1,
    bus: 13, homeStopId: a.id, workStopId: b.id, distance: 100 };
  const flow: CommuteFlow = { pairs: [pair], period: 'morning', intensity: 1 };
  let tick = 0;
  const step = (n: number) => {
    for (let i = 0; i < n; i++) {
      traffic.tick(0.1, ++tick, roads, zones, services, terrain, undefined, undefined, undefined, flow);
    }
  };
  const trips = () => [...traffic.vehicles.values()].filter(v => v.commutePeriod);
  return { flow, pair, step, trips, traffic };
}

describe('Paired rush-hour departures', () => {
  it('routes workers and bus passengers between actual endpoints and reverses in the evening', () => {
    const { flow, pair, step, trips, traffic } = setup();
    step(5);
    expect(trips()).toHaveLength(2);
    expect(trips().find(v => v.kind === 'bus')).toMatchObject({
      originBuildingId: pair.homeStopId, destBuildingId: pair.workStopId, passengers: 13,
    });
    expect(trips().find(v => v.purpose === 'commute')).toMatchObject({
      originBuildingId: pair.homeId, destBuildingId: pair.workId, passengers: 1,
    });
    const initial = trips();
    step(190);
    expect(trips()).toHaveLength(0);
    expect(traffic.totalPassengersCarried).toBeGreaterThanOrEqual(14);
    for (const v of initial) expect(traffic.vehicles.has(v.id)).toBe(false);
    flow.period = 'evening';
    step(20);
    expect(trips().find(v => v.kind === 'bus')).toMatchObject({
      originBuildingId: pair.workStopId, destBuildingId: pair.homeStopId,
    });
    expect(trips().find(v => v.purpose === 'commute')).toMatchObject({
      originBuildingId: pair.workId, destBuildingId: pair.homeId,
    });
  });

  it('keeps local traffic without manufacturing commutes for an empty plan', () => {
    const { flow, step, traffic } = setup();
    flow.pairs = [];
    step(60);
    expect(traffic.vehicles.size).toBeGreaterThan(0);
    expect([...traffic.vehicles.values()].some(v => v.purpose === 'commute' || v.commutePeriod)).toBe(false);
  });

  it('reserves room for a peak without deleting background vehicles', () => {
    const { flow, pair, step, trips, traffic } = setup();
    flow.period = 'offpeak';
    step(120);
    expect(trips()).toHaveLength(0);
    const background = [...traffic.vehicles.keys()];
    expect(background.length).toBeGreaterThan(0);
    pair.car = 45;
    pair.workers = pair.car + pair.bus;
    flow.period = 'evening';
    step(60);
    expect(trips().length).toBeGreaterThan(0);
    for (const id of background) expect(traffic.vehicles.has(id)).toBe(true);
  });

  it('does not replace walking or unserved bus demand with cars', () => {
    const { pair, step, trips } = setup();
    pair.car = 0;
    pair.walk = 1;
    pair.workStopId = 'missing';
    step(50);
    expect(trips()).toHaveLength(0);
  });
});
