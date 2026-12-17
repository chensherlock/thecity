import { describe, expect, it } from 'vitest';
import { WorldState } from '../WorldState';

const point = (x: number, z: number) => ({ x, z });
function district() {
  const city = new WorldState();
  city.configureNewCity({ terrainType: 'plains', mapSize: 320, seed: 42,
    startingTreasury: 900000, cityName: 'School district' });
  city.emergency.autoEventsEnabled = false;
  city.setWeatherMode('clear');
  city.setCheatState({ enabled: true, infiniteUtilities: true });
  city.buildRoad(point(-80, 0), point(0, 0), point(80, 0), 'road_2lane');
  const lots = Array.from(city.zones.lots.values()).filter(l => l.z < 0 && l.z > -10).sort((a, b) => a.x - b.x);
  const home = city.zones.placeImportedBuilding(lots[0].id, 'residential', 4, 0)!;
  const store = city.zones.placeImportedBuilding(lots[lots.length - 2].id, 'commercial', 4, 0)!;
  const factory = city.zones.placeImportedBuilding(lots[lots.length - 5].id, 'industrial', 4, 0)!;
  const school = city.placeService(point(4, 12), 'school').building!;
  city.clock.setTick(2250);
  return { city, home, school, factory, store };
}

function advance(city: WorldState, ticks: number) {
  for (let i = 0; i < ticks; i++) city.step(0.1);
}

describe('School runs and daily deliveries', () => {
  it('dispatches physical vehicles and sends only pupils who arrived back home after loading', () => {
    const { city, home, school, factory, store } = district();
    const count = Math.round(home.residents / 5);
    expect(count).toBeGreaterThan(0);
    expect(city.traffic.activities.schoolFor(home.id)).toBe(school.id);
    advance(city, 5);
    expect([...city.traffic.vehicles.values()].find(v => v.activity === 'delivery')).toMatchObject({
      kind: 'truck', originBuildingId: factory.id, destBuildingId: store.id,
    });
    for (let i = 0; i < 150 && !city.getSnapshot().activities.schoolBuses; i++) advance(city, 1);
    expect([...city.traffic.vehicles.values()].find(v => v.activity === 'school')).toMatchObject({
      kind: 'bus', originBuildingId: home.id, destBuildingId: school.id, passengers: count,
    });
    const restored = new WorldState();
    restored.deserialize(JSON.parse(JSON.stringify(city.serialize())));
    advance(restored, 340);
    expect(restored.getSnapshot().activities).toMatchObject({
      assigned: count, atSchool: count, returned: 0, deliveries: 1, pending: 0,
    });
    advance(restored, 800);
    expect(restored.getSnapshot().activities).toMatchObject({
      atSchool: 0, returned: count, deliveries: 1, pending: 0,
    });
    advance(restored, 500);
    expect(restored.getSnapshot().activities).toMatchObject({ returned: 0, deliveries: 0, pending: 1 });
  });

  it('does not count deliveries or school attendance when no outbound route exists', () => {
    const { city } = district();
    const road = city.roads.findSegmentNear(point(0, 0))!;
    city.setTrafficRule(road.id, { type: 'direction', direction: 1 });
    advance(city, 100);
    expect(city.getSnapshot().activities).toMatchObject({ assigned: 0, atSchool: 0, deliveries: 0, pending: 1 });
    city.setTrafficRule(road.id, { type: 'direction', direction: 0 });
    expect(city.getSnapshot().activities.assigned).toBeGreaterThan(0);
  });

  it('requires rail access for a station even beside a road', () => {
    const { city } = district();
    expect(city.placeService(point(-30, 12), 'metro_station').ok).toBe(false);
  });
});
