import { describe, expect, it } from 'vitest';
import { LaneGraph } from '../road/LaneGraph';
import { ServiceSystem } from '../services/ServiceSystem';
import type { ServiceBuilding } from '../services/ServiceTypes';
import { WorldState } from '../WorldState';
import { ZoneSystem } from '../zoning/ZoneSystem';
import { BusRoutes } from './BusRoutes';
import { CommuteSystem } from './CommuteSystem';

function setup(distance = 90) {
  const graph = new LaneGraph();
  const zones = new ZoneSystem();
  const services = new ServiceSystem();
  const commutes = new CommuteSystem();
  const buses = new BusRoutes();
  const flooded = new Map<string, unknown>();
  const update = () => commutes.update(graph, zones, services, flooded, false, buses);
  function lane(id: string, outgoing: string[]) {
    graph.lanes.set(id, {
      id, segmentId: id, outgoing, incoming: [], kind: 'segment', isMetro: false,
      speedLimit: 10, length: 20, samples: [], congestion: 0,
      startPoint: { x: 0, z: 0 }, endPoint: { x: 20, z: 0 },
    });
  }
  lane('road', ['spur']);
  lane('spur', ['road']);
  lane('island', []);
  for (const id of ['home', 'shop', 'office']) {
    const home = id === 'home';
    const zone = home ? 'residential' as const : 'commercial' as const;
    const geo = { id, x: home ? 0 : distance, z: 0, y: 0, angle: 0, width: 6, depth: 6, zone };
    zones.lots.set(id, { ...geo, segmentId: 'road', side: 1, buildingId: id });
    zones.buildings.set(id, {
      ...geo, lotId: id, variant: 0, level: 1, ageTicks: 50, progress: 1,
      residents: home ? 100 : 0, jobs: home ? 0 : 20,
    });
  }
  function place(id: string, type: ServiceBuilding['type'], x: number, nearestSegmentId = 'road') {
    const site: ServiceBuilding = { id, type, x, y: 0, z: 0, angle: 0, size: 6, nearestSegmentId };
    services.buildings.set(id, site);
    services.version++;
    return site;
  }
  return { commutes, flooded, place, update };
}

describe('Public parking and mode choice', () => {
  it('keeps transfers, overflow and occupied stalls consistent through a save', () => {
    const city = new WorldState();
    city.configureNewCity({ terrainType: 'plains', mapSize: 320, seed: 42, cityName: 'Parking', startingTreasury: 100000 });
    city.buildRoad({ x: -65, z: 0 }, { x: 0, z: 0 }, { x: 65, z: 0 }, 'road_2lane');
    const lots = [...city.zones.lots.values()].filter(l => l.z < 0 && l.z > -10).sort((a, b) => a.x - b.x);
    city.zones.placeImportedBuilding(lots[0].id, 'residential', 4, 0);
    city.zones.placeImportedBuilding(lots[lots.length - 1].id, 'commercial', 4, 0);
    const [a, b, c] = [-53, 0, 53].map(x => city.placeService({ x, z: 12 }, 'bus_stop').building!.id);
    for (const stopIds of [[a, b], [b, c]]) {
      city.saveBusRoute({ id: '', name: 'Local', stopIds, intervalSeconds: 20, enabled: true });
    }
    city.placeService({ x: 30, z: 13 }, 'parking_garage');
    const { parking, commute } = city.getSnapshot();
    expect(parking).toMatchObject({ capacity: 12, occupied: 3, allocated: 9 });
    expect(parking.shiftedBus).toBeGreaterThan(0);
    expect(commute.transfer).toBe(commute.bus);
    expect(commute.car).toBe(parking.allocated + parking.overflow);
    const restored = new WorldState();
    restored.deserialize(JSON.parse(JSON.stringify(city.serialize())));
    expect(restored.getSnapshot().parking).toEqual(parking);
    expect(restored.getSnapshot().commute).toEqual(commute);
  });

  it('shares stalls across jobs, observes live occupancy, and reverses mode changes after cars leave', () => {
    const { commutes, place, update } = setup();
    place('start', 'bus_stop', 0);
    place('end', 'bus_stop', 90);
    const lot = place('lot', 'parking_lot', 82);
    place('garage', 'parking_garage', 103);
    update();
    const initial = commutes.parking;
    expect(initial).toMatchObject({ demand: 20, capacity: 20, allocated: 20, overflow: 0, shiftedBus: 0 });
    lot.parkedCars = Array.from({ length: 8 }, (_, slotIndex) => ({ slotIndex, kind: 'sedan', colorIndex: 0 }));
    update();
    expect(commutes.parking).toMatchObject({ allocated: 12, occupied: 8, overflow: 6, shiftedBus: 2 });
    const totals = () => commutes.flow(8).pairs.reduce((n, p) => n + p.bus, 0);
    expect(totals()).toBe(22);
    lot.parkedCars = [];
    update();
    expect(commutes.parking).toEqual(initial);
    expect(totals()).toBe(20);
  });

  it('requires a reachable facility inside its walking radius and removes flooded stalls', () => {
    const { commutes, flooded, place, update } = setup();
    place('far', 'parking_lot', -60);
    place('island', 'parking_garage', 92, 'island');
    place('near', 'parking_lot', 92, 'spur');
    update();
    expect(commutes.parking).toMatchObject({ demand: 40, allocated: 8, overflow: 32 });
    flooded.set('spur', {});
    update();
    expect(commutes.parking).toMatchObject({ allocated: 0, overflow: 40, shiftedWalk: 0, shiftedBus: 0 });
    flooded.clear();
    update();
    expect(commutes.parking.allocated).toBe(8);
  });

  it('allows short trips to switch to walking without creating phantom bus riders or losing jobs', () => {
    const { commutes, update } = setup(40);
    update();
    const p = commutes.parking;
    expect(p.shiftedBus).toBe(0);
    expect(p.shiftedWalk).toBeGreaterThan(0);
    expect(p.demand).toBe(p.overflow + p.shiftedWalk);
    expect(commutes.employment.commercial).toBe(40);
    for (const pair of commutes.flow(8).pairs) expect(pair.car + pair.walk + pair.bus).toBe(pair.workers);
  });
});
