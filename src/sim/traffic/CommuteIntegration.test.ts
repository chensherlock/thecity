import { describe, expect, it } from 'vitest';
import { WorldState } from '../WorldState';
import { commuteWindow } from './CommuteSystem';

function corridor() {
  const city = new WorldState();
  city.configureNewCity({
    terrainType: 'plains', mapSize: 320, seed: 42,
    startingTreasury: 100000, cityName: '通勤走廊',
  });
  city.emergency.autoEventsEnabled = false;
  city.setWeatherMode('clear');
  const road = (a: number, b: number) => {
    expect(city.buildRoad({ x: a, z: 0 }, { x: (a + b) / 2, z: 0 }, { x: b, z: 0 }, 'road_2lane').ok).toBe(true);
  };
  road(-65, -20);
  road(20, 65);
  const lots = Array.from(city.zones.lots.values()).filter(l => l.z < 0).sort((a,b) => a.x - b.x);
  const home = city.zones.placeImportedBuilding(lots[0].id, 'residential', 4, 0)!;
  const work = city.zones.placeImportedBuilding(lots[lots.length - 3].id, 'commercial', 4, 0)!;
  const connect = () => road(-20, 20);
  const stops = () => {
    for (const x of [-43, 43]) expect(city.placeService({ x, z: 12 }, 'bus_stop').ok).toBe(true);
  };
  return { city, home, work, connect, stops };
}

function step(city: WorldState, ticks: number) {
  for (let i = 0; i < ticks; i++) city.step(0.1);
}

describe('Daily commutes across neighborhoods', () => {
  it('allows a single shared transfer, prefers direct service and restores automatic buses on deletion', () => {
    const { city, connect, stops } = corridor();
    connect();
    stops();
    for (const x of [-9, 9]) city.placeService({ x, z: 12 }, 'bus_stop');
    const [a, b, c, d] = city.getSnapshot().transit.stops.map(s => s.id);
    const line = { id: '', name: 'Local', intervalSeconds: 20, enabled: true };
    for (const stopIds of [[a, c], [d, b]]) expect(city.saveBusRoute({ ...line, stopIds })).toBe(true);
    const [first, second] = city.getSnapshot().transit.routes;
    expect(first.connected && second.connected).toBe(true);
    expect(city.getSnapshot().commute.bus).toBe(0);
    city.saveBusRoute({ ...line, id: second.id, stopIds: [c, d, b] });
    const via = city.getSnapshot().commute;
    expect(via.bus).toBeGreaterThan(0);
    expect(via.transfer).toBe(via.bus);
    city.saveBusRoute({ ...line, id: second.id, stopIds: [c, d, b], enabled: false });
    expect(city.getSnapshot().commute.transfer).toBe(0);
    city.saveBusRoute({ ...line, id: second.id, stopIds: [c, d, b] });
    const express = { ...line, id: first.id, stopIds: [a, b] };
    city.saveBusRoute(express);
    expect(city.getSnapshot().commute.transfer).toBe(0);
    expect(city.getSnapshot().commute.bus).toBeGreaterThan(0);
    city.deleteBusRoute(second.id);
    city.saveBusRoute({ ...express, enabled: false });
    expect(city.getSnapshot().commute.bus).toBe(0);
    city.deleteBusRoute(first.id);
    expect(city.getSnapshot().commute.bus).toBeGreaterThan(0);
  });

  it('persists a timed junction and cancels round trips when the return road closes', () => {
    const { city, connect, stops } = corridor();
    connect();
    stops();
    city.buildRoad({ x: -20, z: 0 }, { x: -20, z: 20 }, { x: -20, z: 40 }, 'road_2lane');
    const { id, startNodeId } = city.roads.findSegmentNear({ x: 0, z: 0 }, 2)!;
    const stopIds = city.getSnapshot().transit.stops.map(s => s.id);
    city.saveBusRoute({ id: '', name: 'Express', intervalSeconds: 20, enabled: true, stopIds });
    city.setTrafficRule(id, { type: 'signal', end: 'start', mode: 'fixed', seconds: 25 });
    city.clock.setTick(2200);
    // Force the side street green so the queue is caused by an actual red signal.
    const signal = city.traffic.signals.get(startNodeId)!;
    signal.activePhase = signal.phases.findIndex(phase => !phase.includes(id));
    step(city, 60);
    expect(city.getSnapshot().transit.bottlenecks[0].queued).toBeGreaterThan(0);
    const restored = new WorldState();
    restored.deserialize(JSON.parse(JSON.stringify(city.serialize())));
    expect(restored.getSnapshot().transit.bottlenecks[0].congestion).toBeGreaterThan(0);
    expect(restored.traffic.signals.get(startNodeId)?.greenDuration).toBe(25);
    expect(restored.getSnapshot().transit.routes[0]).toMatchObject({ stopIds, connected: true, activeBuses: 1 });
    restored.setTrafficRule(id, { type: 'signal', end: 'start', mode: 'off', seconds: 25 });
    expect(restored.traffic.signals.has(startNodeId)).toBe(false);
    restored.setTrafficRule(id, { type: 'direction', direction: 1 });
    expect(restored.getSnapshot().transit.routes[0].connected).toBe(false);
    expect(restored.getSnapshot().commute).toMatchObject({ bus: 0, disconnected: 49 });
    restored.setTrafficRule(id, { type: 'direction', direction: 0 });
    expect(restored.getSnapshot().commute.bus).toBeGreaterThan(0);
  });

  it('redirects a moving commuter before a crash without losing the destination', () => {
    const { city, connect, work } = corridor();
    connect();
    const apex = { x: 0, z: 30 };
    city.buildRoad({ x: -20, z: 0 }, { x: -10, z: 15 }, apex, 'road_2lane');
    city.buildRoad(apex, { x: 10, z: 15 }, { x: 20, z: 0 }, 'road_2lane');
    const link = city.roads.findSegmentNear({ x: 0, z: 0 }, 2)!.id;
    step(city, 5);
    const car = [...city.traffic.vehicles.values()].find(v => v.commutePeriod)!;
    const segments = () => car.route.map(id => city.traffic.laneGraph.lanes.get(id)?.segmentId);
    expect(segments()).toContain(link);
    const ends = () => [car.route[0], car.route[car.route.length - 1]];
    const before = ends();
    for (let t = 6; t <= 10; t++) {
      city.traffic.tick(0.1, t, city.roads, city.zones, city.services, city.terrain, undefined, new Set([link]));
    }
    expect(segments()).not.toContain(link);
    expect(ends()).toEqual(before);
    expect(car.destBuildingId).toBe(work.id);
    expect(city.getSnapshot().travel.diverted).toBe(1);
  });

  it('keeps morning drivers through a save, a shopping stop and the return home', () => {
    const { city, connect, home } = corridor();
    connect();
    const shop = Array.from(city.zones.lots.values()).filter(l => l.z < 0 && !l.buildingId)
      .sort((a, b) => Math.abs(a.x) - Math.abs(b.x))[0];
    city.zones.placeImportedBuilding(shop.id, 'commercial', 1, 0);
    city.setCheatState({ enabled: true, infiniteUtilities: true });
    city.clock.setTick(2150);
    step(city, 600);
    expect(city.traffic.travel.arrived).toBeGreaterThan(0);
    expect(city.traffic.travel.returned).toBe(0);
    const restored = new WorldState();
    restored.deserialize(JSON.parse(JSON.stringify(city.serialize())));
    expect(restored.traffic.travel).toEqual(city.traffic.travel);
    let sawReturn = false;
    for (let i = 0; i < 900; i++) {
      step(restored, 1);
      for (const v of restored.traffic.vehicles.values()) {
        if (v.driver?.stage === 'home' && v.driver.stop) {
          sawReturn = true;
          expect(v.destBuildingId).toBe(home.id);
        }
      }
    }
    const { arrived, shopping, returned } = restored.traffic.travel;
    expect(sawReturn).toBe(true);
    expect(shopping).toBeGreaterThan(0);
    expect(returned).toBeGreaterThan(0);
    expect(returned).toBeLessThanOrEqual(arrived);
    step(restored, 250);
    expect(restored.traffic.travel).toMatchObject({ arrived: 0, shopping: 0, returned: 0 });
  });

  it('keeps a late shopping stop across midnight without inflating the new day totals', () => {
    const { city, connect, home, work } = corridor();
    connect();
    const daily = city.traffic.daily;
    daily.load({
      ...daily.save(), day: 1, minute: 1438,
      waiting: [{ day: 1, home: home.id, work: work.id, stop: work.id, stage: 'shopping', ready: 1468 }],
    });
    city.clock.setTick(1450);
    daily.clock(city.clock.getSnapshot());
    let returned = false;
    const spawn = (from: string, to: string) => returned = from === work.id && to === home.id;
    daily.dispatch(city.zones, spawn);
    expect(returned).toBe(false);
    city.clock.setTick(1500);
    daily.clock(city.clock.getSnapshot());
    daily.dispatch(city.zones, spawn);
    expect(returned).toBe(true);
    expect(daily.totals.returned).toBe(0);
  });

  it('uses game-clock peaks and leaves the rest of the day for local traffic', () => {
    expect(commuteWindow(6.99).period).toBe('offpeak');
    expect(commuteWindow(7).period).toBe('morning');
    expect(commuteWindow(8.5).intensity).toBe(1);
    expect(commuteWindow(10).period).toBe('offpeak');
    expect(commuteWindow(16).period).toBe('evening');
    expect(commuteWindow(17.5).intensity).toBe(1);
    expect(commuteWindow(19).period).toBe('offpeak');
  });

  it('loses only reachable payroll during an outage and recovers without deleting the workplace', () => {
    const { city, connect, work } = corridor();
    const snapshot = () => city.getSnapshot();
    expect(snapshot().commute).toMatchObject({ workers: 49, employed: 0, disconnected: 49 });
    expect(snapshot().budget.taxIncomeC).toBe(0);
    connect();
    const segment = city.roads.findSegmentNear({ x: 0, z: 0 }, 2)!;
    expect(snapshot().commute.employed).toBe(49);
    expect(snapshot().budget.taxIncomeC).toBe(Math.round(49 * 5.2));
    city.floodedSegments.set(segment.id, { depth: 1, reason: 'rain' });
    expect(snapshot().commute.disconnected).toBe(49);
    expect(snapshot().budget.filledJobs).toBe(0);
    city.floodedSegments.clear();
    expect(snapshot().budget.filledJobs).toBe(49);
    expect(city.bulldozeSegment(segment.id).ok).toBe(true);
    expect(snapshot().commute.disconnected).toBe(49);
    connect();
    expect(city.zones.buildings.has(work.id)).toBe(true);
    expect(snapshot().commute.employed).toBe(49);
  });

  it('shifts drivers to transit and keeps peak departures and destinations through JSON reload', () => {
    const { city, connect, stops, home, work } = corridor();
    connect();
    expect(city.getSnapshot().commute.car).toBe(49);
    stops();
    const before = city.getSnapshot().commute;
    expect(before.bus).toBeGreaterThan(0);
    city.togglePolicy('free_public_transit');
    step(city, 10);
    const peak = city.getSnapshot().commute;
    expect(peak.bus).toBeGreaterThan(before.bus);
    expect(peak.car + peak.bus + peak.walk).toBe(peak.employed);
    expect(city.getBuildingCommute(home.id)).toMatchObject({
      workers: peak.employed, car: peak.car, bus: peak.bus, main: { x: work.x, z: work.z },
    });
    expect(city.getBuildingCommute(work.id).main).toMatchObject({ x: home.x, z: home.z });
    expect(peak.activeBuses).toBe(1);
    expect(peak.activeCars).toBeGreaterThan(0);
    const restored = new WorldState();
    restored.deserialize(JSON.parse(JSON.stringify(city.serialize())));
    expect(restored.getSnapshot().commute).toEqual(peak);
    step(restored, 10);
    expect(restored.getSnapshot().commute.activeBuses).toBe(1);
    expect([...restored.traffic.vehicles.values()].some(v =>
      v.commutePeriod === 'morning' && v.originBuildingId === home.id && v.destBuildingId === work.id,
    )).toBe(true);
    restored.clock.setTick(650); // 16:00 from the initial 09:30
    step(restored, 45);
    expect(restored.getSnapshot().commute.period).toBe('evening');
    expect([...restored.traffic.vehicles.values()].some(v =>
      v.commutePeriod === 'evening' && v.originBuildingId === work.id && v.destBuildingId === home.id,
    )).toBe(true);
  });
});
