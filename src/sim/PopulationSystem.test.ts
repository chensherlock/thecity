import { describe, expect, it } from 'vitest';
import { updatePopulation } from './PopulationSystem';
import { getBuildingStats, type Building, type BuildingLevel } from './zoning/ZoneTypes';

function home(level: BuildingLevel = 1): Building {
  return {
    id: 'a', lotId: 'lot', zone: 'residential', level, variant: 0,
    x: 0, y: 0, z: 0, angle: 0, width: 5, depth: 5, progress: 1, ageTicks: 120,
    ...getBuildingStats('residential', level),
  };
}

const outage = new Map([['a', { hasPower: false, hasWater: false }]]);
const shortage = new Map([['a', { hasPower: true, hasWater: false }]]);
const supplied = new Map([['a', { hasPower: true, hasWater: true }]]);

describe('residential migration', () => {
  it('protects starter homes and gradually phases in departures by historical peak', () => {
    const starter = home();
    const town = home();
    const city = home();
    for (let step = 0; step < 20; step++) {
      updatePopulation([starter], outage, 10, -0.4, 24);
      updatePopulation([town], outage, 10, -0.4, 50);
      updatePopulation([city], outage, 10, -0.4, 80);
    }
    expect(starter.residents).toBe(6);
    expect(town.occupancy!).toBeGreaterThan(city.occupancy!);
    expect(town.occupancy!).toBeLessThan(1);
    expect(city.occupancy).toBeCloseTo(0.7);
  });

  it('accumulates fractional departures, empties under prolonged outages and refills', () => {
    const b = home();
    updatePopulation([b], outage, 90, 1, 100);
    expect(b.residents).toBe(6);
    expect(b.occupancy).toBeCloseTo(0.985);
    for (let i = 0; i < 5; i++) updatePopulation([b], outage, 90, 1, 100);
    expect(b.residents).toBe(5);
    for (let i = 0; i < 70; i++) updatePopulation([b], outage, 90, 1, 100);
    expect(b.residents).toBe(0);
    expect(b.occupancy).toBe(0);
    for (let i = 0; i < 50; i++) updatePopulation([b], supplied, 80, 1, 100);
    expect(b.residents).toBe(6);
    expect(b.occupancy).toBe(1);
    expect(b.level).toBe(1);
  });

  it('uses local service status and excludes non-residential or unfinished buildings', () => {
    const b = home(5);
    const adjacent = { ...home(), id: 'b' };
    const site = { ...home(), progress: 0.5 };
    const shop = { ...home(), zone: 'commercial' as const, residents: 0, jobs: 5 };
    for (let i = 0; i < 100; i++) {
      updatePopulation([b, adjacent, site, shop].values(), shortage, 90, 1, 350);
    }
    expect(b.occupancy).toBeCloseTo(0.55);
    expect(b.residents).toBe(91);
    expect(adjacent.residents).toBe(6);
    expect(site.residents).toBe(6);
    expect(shop).toMatchObject({ residents: 0, jobs: 5 });
  });

  it('respects legacy partial occupancy, low demand and critically low happiness', () => {
    const b = home(2);
    b.residents = 8;
    updatePopulation([b], supplied, 80, 0, 100);
    expect(b.occupancy).toBeCloseTo(0.51);
    for (let i = 0; i < 100; i++) updatePopulation([b], supplied, 80, -0.4, 100);
    expect(b.occupancy).toBeCloseTo(0.74);
    for (let i = 0; i < 100; i++) updatePopulation([b], supplied, 15, 1, 100);
    expect(b.residents).toBe(0);
  });
});
