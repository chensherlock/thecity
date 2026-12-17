import { describe, expect, it } from 'vitest';
import { WorldState } from '../WorldState';
import { getParkingSlotsForService } from '../services/ParkingSlots';
import { isCommuterCar, seekParking } from './DriverParking';

function setup() {
  const city = new WorldState();
  city.configureNewCity({ terrainType: 'plains', mapSize: 320, seed: 42, cityName: 'Stalls', startingTreasury: 100000 });
  city.emergency.autoEventsEnabled = false;
  city.setWeatherMode('clear');
  city.setCheatState({ enabled: true, infiniteUtilities: true });
  city.buildRoad({ x: -65, z: 0 }, { x: 0, z: 0 }, { x: 65, z: 0 }, 'road_2lane');
  const lots = [...city.zones.lots.values()].filter(l => l.z < 0).sort((a, b) => a.x - b.x);
  const home = city.zones.placeImportedBuilding(lots[0].id, 'residential', 4, 0)!;
  const work = city.zones.placeImportedBuilding(lots[lots.length - 1].id, 'commercial', 4, 0)!;
  const lot = city.placeService({ x: 30, z: 13 }, 'parking_lot').building!;
  city.clock.setTick(2150);
  return { city, home, work, lot };
}

function step(city: WorldState, ticks: number) {
  for (let i = 0; i < ticks; i++) city.step(0.1);
}

describe('Individual commuter stalls', () => {
  it('keeps real parked cars until their drivers depart and restores the same slots after reload', () => {
    const { city, home, work, lot } = setup();
    step(city, 420);
    const parked = lot.parkedCars!.filter(isCommuterCar);
    expect(parked.length).toBeGreaterThan(0);
    const { parking } = city.getSnapshot();
    expect(parking.commuterParked).toBe(parked.length);
    expect(parking.allocated).toBe(parking.capacity - parking.occupied + parked.length);
    expect(new Set(parked.map(c => c.slotIndex)).size).toBe(parked.length);
    for (const car of parked) expect(car.commuter).toMatchObject({ home: home.id, work: work.id });
    const restored = new WorldState();
    restored.deserialize(JSON.parse(JSON.stringify(city.serialize())));
    const cars = restored.services.buildings.get(lot.id)!.parkedCars!;
    expect(cars.filter(isCommuterCar)).toEqual(parked);
    step(restored, 420);
    for (const car of parked) expect(cars).toContainEqual(car);
    for (let i = 0; i < 600; i++) {
      step(restored, 1);
      const leaving = [...restored.traffic.vehicles.values()].find(v =>
        v.driver && v.parkingManeuver?.mode === 'exiting');
      if (!leaving) continue;
      const index = leaving.parkingManeuver!.slotIndex;
      const previous = parked.find(car => car.slotIndex === index);
      expect(previous).toBeDefined();
      expect(leaving.colorIndex).toBe(previous!.colorIndex);
      expect(leaving.destBuildingId).toBe(home.id);
      expect(cars).not.toContainEqual(previous);
      return;
    }
    throw new Error('No parked commuter left the lot');
  });

  it('skips full lots, accounts for inbound vehicles and avoids flooded approaches', () => {
    const { city, work, lot } = setup();
    step(city, 5);
    const { laneGraph, vehicles } = city.traffic;
    const driver = [...vehicles.values()].find(v => v.commutePeriod === 'morning')!;
    expect(driver.parkingTargetId).toBe(lot.id);
    const garage = city.placeService({ x: 12, z: 13 }, 'parking_garage').building!;
    lot.parkedCars = getParkingSlotsForService(lot.type).slice(1)
      .map(slot => ({ slotIndex: slot.index, kind: 'sedan', colorIndex: 2 }));
    const next = { ...driver, parkingTargetId: undefined as string | undefined, id: 'next' };
    seekParking(next, laneGraph, city.zones, city.services, new Set(), vehicles);
    expect(next.parkingTargetId).toBe(garage.id);
    expect(next.destBuildingId).toBe(work.id);
    next.parkingTargetId = undefined;
    seekParking(next, laneGraph, city.zones, city.services, new Set([garage.nearestSegmentId!]), vehicles);
    expect(next.parkingTargetId).toBeUndefined();
  });

  it('keeps a blocked departure in its stall and clears expired holds on a date jump', () => {
    const { city, lot } = setup();
    step(city, 420);
    const daily = city.traffic.daily;
    const before = lot.parkedCars!.filter(isCommuterCar);
    expect(before.length).toBeGreaterThan(0);
    city.clock.setTick(3150);
    daily.clock(city.clock.getSnapshot(), city.services);
    daily.dispatch(city.zones, () => false, city.services);
    expect(lot.parkedCars!.filter(isCommuterCar)).toEqual(before);
    city.clock.setTick(4650);
    daily.clock(city.clock.getSnapshot(), city.services);
    expect(lot.parkedCars!.some(isCommuterCar)).toBe(false);
  });
});
