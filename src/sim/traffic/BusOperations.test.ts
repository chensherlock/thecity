import { describe, expect, it } from 'vitest';
import { WorldState } from '../WorldState';
import type { BusRoute } from './BusRoutes';
import type { CommuteFlow } from './CommuteTypes';

function setup() {
  const world = new WorldState();
  world.configureNewCity({ cityName: 'Bus test', terrainType: 'plains', mapSize: 320, startingTreasury: 100000, seed: 42 });
  const { traffic, roads, services, zones, terrain } = world;
  expect(world.buildRoad({ x: -60, z: 0 }, { x: 0, z: 0 }, { x: 60, z: 0 }, 'road_2lane').ok).toBe(true);
  const stopIds = [-44, 0, 44].map(x => world.placeService({ x, z: 12 }, 'bus_stop').building!.id);
  const route: BusRoute = { id: 'r1', name: 'Line 1', stopIds, intervalSeconds: 60, enabled: true };
  const routes = [route];
  const blocked = new Map<string, { depth: number; reason: string }>();
  const flow: CommuteFlow = { period: 'offpeak', intensity: 0, pairs: [] };
  let tick = 0;
  const step = (ticks: number) => {
    for (let i = 0; i < ticks; i++) {
      traffic.tick(0.1, ++tick, roads, zones, services, terrain, blocked, undefined, undefined, flow, routes);
    }
  };
  const buses = () => [...traffic.vehicles.values()].filter(v => v.kind === 'bus');
  return { world, traffic, route, routes, stopIds, blocked, flow, step, buses };
}

describe('Scheduled bus routes', () => {
  it('routes back around a one-way block only when a return loop exists', () => {
    const { world, route, step, buses } = setup();
    const id = world.roads.findSegmentNear({ x: 0, z: 0 }, 2)!.id;
    world.setTrafficRule(id, { type: 'direction', direction: 1 });
    world.saveBusRoute({ ...route, id: '' });
    expect(world.getSnapshot().transit.routes[0].connected).toBe(false);
    const apex = { x: 0, z: -60 };
    world.buildRoad({ x: 60, z: 0 }, { x: 30, z: -30 }, apex, 'road_2lane');
    world.buildRoad(apex, { x: -30, z: -30 }, { x: -60, z: 0 }, 'road_2lane');
    expect(world.getSnapshot().transit.routes[0].connected).toBe(true);
    step(1);
    const back = buses()[0].busTrip!.legs[2].lanes;
    expect(back.length).toBeGreaterThan(1);
    expect(back[0]).toBe(back[back.length - 1]);
  });

  it('visits every stop, dwells, changes passengers and ends after one return trip', () => {
    const { traffic, step, buses, stopIds } = setup();
    step(1);
    const bus = buses()[0];
    const visits: string[] = [];
    const loads: number[] = [];
    let previous = -1;
    for (let i = 0; i < 550 && buses().length; i++) {
      const trip = bus.busTrip!;
      if (trip.dwell > 0 && previous !== trip.index) {
        expect(bus.speed).toBe(0);
        visits.push(trip.stopIds[trip.index]);
        loads.push(bus.passengers);
        previous = trip.index;
      }
      step(1);
    }
    expect(visits).toEqual([...stopIds, stopIds[1], stopIds[0]]);
    expect(loads[0]).toBeGreaterThan(0);
    expect(loads[1]).not.toBe(loads[0]);
    expect(loads[4]).toBe(0);
    expect(traffic.totalPassengersCarried).toBe(loads.reduce((sum, n) => sum + n, 0));
    expect(traffic.completedTrips).toBe(1);
    expect(buses()).toHaveLength(0);
  });

  it('uses elapsed simulation seconds after a save, interval edit, disable and deletion', () => {
    const { traffic, step, buses, route, routes } = setup();
    step(40);
    expect(buses()).toHaveLength(1);
    const saved = JSON.parse(JSON.stringify(traffic.saveState()));
    step(15);
    traffic.loadState(saved);
    route.intervalSeconds = 8;
    step(40);
    expect(buses()).toHaveLength(1);
    step(1);
    expect(buses()).toHaveLength(2);
    route.enabled = false;
    step(100);
    expect(buses()).toHaveLength(0);
    route.enabled = true;
    step(1);
    expect(buses()[0].busRouteId).toBe(route.id);
    routes.length = 0;
    step(1);
    expect(buses().some(v => v.busRouteId)).toBe(false);
    step(50);
    expect(buses().some(v => !v.busRouteId)).toBe(true);
  });

  it('never continues through a flooded road or a deleted stop', () => {
    const { world, blocked, step, buses, stopIds } = setup();
    step(30);
    expect(buses()).toHaveLength(1);
    const segment = world.services.buildings.get(stopIds[0])!.nearestSegmentId!;
    blocked.set(segment, { depth: 1, reason: 'flood' });
    step(1);
    expect(buses()).toHaveLength(0);
    step(600);
    expect(buses()).toHaveLength(0);
    blocked.clear();
    step(10);
    expect(buses()).toHaveLength(1);
    world.bulldozeService(stopIds[1]);
    step(1);
    expect(buses()).toHaveLength(0);
  });

  it('refuses to dispatch across disconnected road islands', () => {
    const { world, route, step, buses } = setup();
    expect(world.buildRoad({ x: -25, z: -25 }, { x: 0, z: -25 }, { x: 25, z: -25 }, 'road_2lane').ok).toBe(true);
    const isolated = world.placeService({ x: 0, z: -37 }, 'bus_stop');
    expect(isolated.ok).toBe(true);
    route.stopIds.push(isolated.building!.id);
    step(50);
    expect(buses()).toHaveLength(0);
    route.stopIds.pop();
    step(1);
    expect(buses()).toHaveLength(1);
  });

  it.each(['morning', 'evening'] as const)('waits for the feeder before boarding a %s connection across saves', period => {
    const { traffic, route, routes, flow, step, buses, stopIds } = setup();
    const [from, hub, to] = period === 'morning' ? stopIds : [...stopIds].reverse();
    flow.period = period;
    flow.intensity = 1;
    flow.pairs.push({
      homeId: 'h', workId: 'w', workers: 14, car: 0, walk: 0, bus: 14, distance: 88,
      homeStopId: stopIds[0], workStopId: stopIds[2], transferStopId: hub,
    });
    route.stopIds = [from, hub];
    routes.push({ ...route, id: 'r2', stopIds: [hub, to], intervalSeconds: 20 });
    const reload = () => traffic.loadState(JSON.parse(JSON.stringify(traffic.saveState())));
    step(1);
    expect(buses().map(b => b.passengers)).toEqual([14, 0]);
    expect(traffic.travel.waiting).toBe(0);
    reload();
    for (let i = 0; i < 180 && !traffic.travel.waiting; i++) step(1);
    expect(traffic.travel.waiting).toBe(14);
    reload();
    expect(traffic.travel.waiting).toBe(14);
    for (let i = 0; i < 250 && traffic.travel.waiting; i++) step(1);
    expect(traffic.travel.waiting).toBe(0);
    const connection = buses().find(b => b.passengers);
    expect(connection).toMatchObject({ busRouteId: 'r2', passengers: 14, commutePeriod: period });
    step(480);
    expect(traffic.totalPassengersCarried).toBe(28);
    expect(traffic.travel.waiting).toBe(0);
  });

  it('carries waiting transfers past the rush hour and clears them when the connection is suspended', () => {
    const { traffic, route, routes, flow, step, stopIds } = setup();
    const [from, hub, to] = stopIds;
    flow.period = 'morning';
    flow.intensity = 1;
    flow.pairs.push({
      homeId: 'h', workId: 'w', workers: 48, car: 0, walk: 0, bus: 48, distance: 88,
      homeStopId: from, workStopId: to, transferStopId: hub,
    });
    route.stopIds = [from, hub];
    routes.push({ ...route, id: 'r2', stopIds: [hub, to] });
    for (let i = 0; i < 180 && !traffic.travel.waiting; i++) step(1);
    expect(traffic.travel.waiting).toBe(45);
    flow.period = 'offpeak';
    flow.intensity = 0;
    step(1);
    expect(traffic.travel.waiting).toBe(45);
    routes[1].enabled = false;
    step(1);
    expect(traffic.travel.waiting).toBe(0);
  });

  it('takes peak riders past intermediate stops without duplicating automatic bus trips', () => {
    const { flow, step, buses, stopIds } = setup();
    flow.period = 'morning';
    flow.intensity = 1;
    flow.pairs.push({
      homeId: 'h', workId: 'w', workers: 14, car: 0, walk: 0, bus: 14,
      homeStopId: stopIds[0], workStopId: stopIds[2], distance: 88,
    });
    step(1);
    const bus = buses()[0];
    expect(bus.passengers).toBe(14);
    expect(bus.commutePeriod).toBe('morning');
    for (let i = 0; i < 300 && bus.busTrip!.index < 2; i++) step(1);
    expect(bus.busTrip!.index).toBe(2);
    expect(bus.passengers).toBe(14);
    for (let i = 0; i < 150 && bus.busTrip!.dwell === 0; i++) step(1);
    expect(bus.passengers).toBe(0);
    expect(buses()).toHaveLength(1);
  });
});
