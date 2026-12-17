import { describe, expect, it } from 'vitest';
import { WorldState } from '../WorldState';

function setup(direct = false) {
  const city = new WorldState();
  city.configureNewCity({
    terrainType: 'plains', mapSize: 320, seed: 42, cityName: 'Interchange', startingTreasury: 900000,
  });
  city.emergency.autoEventsEnabled = false;
  city.setWeatherMode('clear');
  city.setCheatState({ enabled: true, infiniteUtilities: true });
  const p = (x: number, z: number) => ({ x, z });
  expect(city.buildRoad(p(-80, 0), p(0, 0), p(80, 0), 'road_2lane').ok).toBe(true);
  const lots = [...city.zones.lots.values()].filter(b => b.z < 0 && b.z > -10).sort((a, b) => a.x - b.x);
  city.zones.placeImportedBuilding(lots[0].id, 'residential', 4, 0);
  city.zones.placeImportedBuilding(lots[lots.length - 2].id, 'commercial', 4, 0);
  expect(city.buildRoad(p(-75, 26), p(-37.5, 26), p(0, 26), 'metro_track').ok).toBe(true);
  expect(city.buildRoad(p(0, 26), p(37.5, 26), p(75, 26), 'metro_track').ok).toBe(true);
  if (!direct) {
    const stopIds = [-65, -24].map(x => city.placeService(p(x, 12), 'bus_stop').building!.id);
    expect(city.saveBusRoute({ id: '', name: 'Feeder', stopIds, intervalSeconds: 10, enabled: true })).toBe(true);
  }
  const station = city.placeService(p(direct ? -65 : -13, 21), 'metro_station').building!;
  expect(city.placeService(p(64, 20), 'metro_station').ok).toBe(true);
  city.clock.setTick(2250);
  return { city, track: station.nearestSegmentId! };
}

function advance(city: WorldState, ticks: number) {
  for (let i = 0; i < ticks; i++) city.step(0.1);
}

describe('Metro commuting', () => {
  it('keeps rail occupancy out of the road congestion indicator', () => {
    const { city } = setup(true);
    const lanes = [...city.traffic.laneGraph.lanes.values()].filter(l => l.kind === 'segment');
    expect(lanes.some(l => l.isMetro)).toBe(true);
    for (const lane of lanes) lane.congestion = lane.isMetro ? 1 : 0.25;
    expect(city.traffic.getAverageCongestion()).toBe(0.25);
  });

  it('requires an enabled metro and a usable track, with no bus line required for direct journeys', () => {
    const { city, track } = setup(true);
    expect(city.getSnapshot().commute.metro).toBe(0);
    city.metroEnabled = true;
    const plan = city.getSnapshot().commute;
    expect(plan.metro).toBeGreaterThan(0);
    expect(plan.metroTransfers).toBe(0);
    expect(plan.bus + plan.walk + plan.metro + plan.car).toBe(plan.employed);
    advance(city, 5);
    expect(city.getSnapshot().commute.activeTrains).toBe(1);
    const train = [...city.traffic.vehicles.values()].find(v => v.kind === 'metro_train')!;
    expect(train.passengers).toBe(plan.metro);
    expect(train.route.every(id => city.traffic.laneGraph.lanes.get(id)?.isMetro)).toBe(true);
    city.floodedSegments.set(track, { depth: 1, reason: 'rain' });
    expect(city.getSnapshot().commute.metro).toBe(0);
    city.floodedSegments.clear();
    city.metroEnabled = false;
    advance(city, 1);
    expect(city.getSnapshot().commute.activeTrains).toBe(0);
  });

  it('boards the feeder first, preserves a waiting transfer through save/load and honours suspension', () => {
    const { city } = setup();
    city.metroEnabled = true;
    const { metro, metroTransfers, employed, car } = city.getSnapshot().commute;
    expect(metro).toBeGreaterThan(0);
    expect(metroTransfers).toBe(metro);
    expect(metro + car).toBe(employed);
    advance(city, 5);
    const vehicles = [...city.traffic.vehicles.values()];
    expect(vehicles.find(v => v.kind === 'bus')!.passengers).toBe(metro);
    expect(vehicles.find(v => v.kind === 'metro_train')!.passengers).toBe(0);
    for (let i = 0; i < 110 && !city.traffic.travel.waiting; i++) advance(city, 1);
    expect(city.traffic.travel.waiting).toBe(metro);
    const restored = new WorldState();
    restored.deserialize(JSON.parse(JSON.stringify(city.serialize())));
    expect(restored.metroEnabled).toBe(true);
    expect(restored.traffic.travel.waiting).toBe(metro);
    for (let i = 0; i < 100 && restored.traffic.travel.waiting; i++) advance(restored, 1);
    expect(restored.traffic.travel.waiting).toBe(0);
    expect([...restored.traffic.vehicles.values()].some(v => v.kind === 'metro_train' && v.passengers === metro)).toBe(true);
    restored.saveBusRoute({ ...restored.getSnapshot().transit.routes[0], enabled: false });
    expect(restored.getSnapshot().commute.metro).toBe(0);
  });

  it('reverses the journey after work, taking the train before the bus', () => {
    const { city } = setup();
    city.metroEnabled = true;
    city.clock.setTick(750);
    const { metro } = city.getSnapshot().commute;
    for (let i = 0; i < 240 && !city.traffic.travel.waiting; i++) advance(city, 1);
    expect(city.traffic.travel.waiting).toBe(metro);
    for (let i = 0; i < 200 && city.traffic.travel.waiting; i++) advance(city, 1);
    expect(city.traffic.travel.waiting).toBe(0);
    expect([...city.traffic.vehicles.values()].some(v => v.kind === 'bus' && v.commutePeriod === 'evening' &&
      v.passengers >= metro)).toBe(true);
  });
});
