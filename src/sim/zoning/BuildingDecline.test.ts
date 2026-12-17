import { describe, expect, it } from 'vitest';
import { WorldState } from '../WorldState';
import { ZoneSystem } from './ZoneSystem';
import { type Building, type BuildingLevel, getBuildingStats } from './ZoneTypes';

function neighborhood(level: BuildingLevel) {
  const world = new WorldState();
  expect(world.buildRoad({ x: -65, z: 0 }, { x: -22, z: 0 }, { x: 20, z: 0 }, 'road_2lane').ok).toBe(true);
  const lots = [...world.zones.lots.values()];
  const home = world.zones.placeImportedBuilding(lots[0].id, 'residential', level, 0)!;
  for (const lot of lots.slice(1, 5)) {
    world.zones.placeImportedBuilding(lot.id, 'commercial', 1, 0);
  }
  return { world, zones: world.zones, home };
}

function setOccupancy(b: Building, occupancy: number) {
  b.occupancy = occupancy;
  b.residents = Math.round(occupancy * getBuildingStats(b.zone, b.level).residents);
}

function advance(zones: ZoneSystem, intervals: number) {
  for (let i = 0; i < intervals; i++) zones.updateDecline();
}

describe('Residential decline', () => {
  it('requires sustained low occupancy and preserves residents when capacity shrinks', () => {
    const { zones, home } = neighborhood(3);
    setOccupancy(home, 0.2);
    advance(zones, 9);
    expect(home.level).toBe(3);
    setOccupancy(home, 0.5);
    advance(zones, 1);
    expect(home.declineTicks).toBe(0);
    setOccupancy(home, 0.2);
    advance(zones, 9);
    expect(home.level).toBe(3);
    advance(zones, 1);
    expect(home.level).toBe(2);
    expect(home.residents).toBe(7);
    expect(home.occupancy).toBeCloseTo(7 / 16);
    advance(zones, 20);
    expect(home.level).toBe(2);
  });

  it('loses one level per half day, then becomes abandoned until residents return', () => {
    const { zones, home } = neighborhood(3);
    setOccupancy(home, 0);
    advance(zones, 10);
    expect(home.level).toBe(2);
    advance(zones, 10);
    expect(home.level).toBe(1);
    advance(zones, 9);
    expect(home.abandoned).toBeFalsy();
    advance(zones, 1);
    expect(home.abandoned).toBe(true);
    expect(home.residents).toBe(0);
    setOccupancy(home, 0.2);
    advance(zones, 1);
    expect(home.abandoned).toBe(false);
    expect(home.residents).toBe(1);
    advance(zones, 20);
    expect(home.abandoned).toBe(false);
  });

  it('blocks automatic growth during decline, then preserves occupancy on upgrade', () => {
    const { zones, home } = neighborhood(1);
    const demand = { residential: 1, commercial: 0, industrial: 0 };
    home.ageTicks = 200;
    setOccupancy(home, 0);
    advance(zones, 5);
    zones.tick(0.1, 20, demand);
    expect(home.level).toBe(1);
    setOccupancy(home, 0.75);
    advance(zones, 1);
    zones.tick(0.1, 40, demand);
    expect(home.level).toBe(2);
    expect(home.residents).toBe(12);
    expect(home.occupancy).toBe(0.75);
  });

  it('restores fractional occupancy, pending decline and abandonment, including legacy saves', () => {
    const { zones, world, home } = neighborhood(2);
    setOccupancy(home, 0.123);
    advance(zones, 9);
    const saved = zones.serialize();
    const restored = new ZoneSystem();
    restored.loadSnapshot(saved, world.roads, world.terrain);
    const restoredHome = [...restored.buildings.values()].find(b => b.zone === 'residential')!;
    expect(restoredHome.occupancy).toBe(0.123);
    expect(restoredHome.residents).toBe(2);
    expect(restoredHome.declineTicks).toBe(1080);
    advance(restored, 1);
    expect(restoredHome.level).toBe(1);
    setOccupancy(restoredHome, 0);
    advance(restored, 10);
    zones.loadSnapshot(restored.serialize(), world.roads, world.terrain);
    const vacant = [...zones.buildings.values()].find(b => b.zone === 'residential')!;
    expect(vacant.abandoned).toBe(true);
    expect(vacant.residents).toBe(0);
    zones.upgradeAllBuildings();
    expect(vacant.abandoned).toBe(false);
    expect(vacant.occupancy).toBe(1);
    expect(vacant.residents).toBe(16);
    for (const b of saved.buildings) {
      delete b.occupancy;
      delete b.residents;
      delete b.declineTicks;
      delete b.abandoned;
    }
    zones.loadSnapshot(saved, world.roads, world.terrain);
    expect(zones.getTotals().population).toBe(16);
  });
});
