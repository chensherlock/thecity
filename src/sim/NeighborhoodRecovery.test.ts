import { describe, expect, it } from 'vitest';
import { WorldState } from './WorldState';
import { getCityAdvice } from './CityAdvisor';

function neighborhood() {
  const city = new WorldState();
  city.emergency.autoEventsEnabled = false;
  city.setWeatherMode('clear');
  expect(city.buildRoad({ x: -65, z: 0 }, { x: -22, z: 0 }, { x: 20, z: 0 }, 'road_2lane').ok).toBe(true);
  return { city, lots: Array.from(city.zones.lots.values()) };
}

function runFrames(city: WorldState, frames: number) {
  city.setSpeed(16);
  for (let i = 0; i < frames; i++) city.step(0.1);
}

describe('Neighborhood recovery and tax base', () => {
  it('loses residents and tax revenue, saves the decline, then repopulates after repairs', () => {
    const { city, lots } = neighborhood();
    for (const lot of lots.slice(0, 15)) {
      city.zones.placeImportedBuilding(lot.id, 'residential', 1, 0);
    }
    runFrames(city, 1);
    const start = city.getSnapshot();
    expect(start.population).toBe(90);
    runFrames(city, 600);
    const stressed = city.getSnapshot();
    expect(stressed.housing.abandoned).toBeGreaterThan(0);
    expect(stressed.budget.taxIncomeR).toBeLessThan(start.budget.taxIncomeR);
    expect(getCityAdvice(stressed).some(a => a.id === 'housing')).toBe(true);

    const restored = new WorldState();
    restored.deserialize(JSON.parse(JSON.stringify(city.serialize())));
    expect(restored.getSnapshot().housing).toEqual(stressed.housing);
    expect(restored.placeService({ x: -50, z: -19 }, 'power').ok).toBe(true);
    expect(restored.placeService({ x: -32, z: -19 }, 'water_well').ok).toBe(true);
    runFrames(restored, 60);
    const recovery = restored.getSnapshot();
    expect(recovery.housing.abandoned).toBe(0);
    expect(recovery.population).toBeGreaterThan(stressed.population);
    expect(recovery.budget.taxIncomeR).toBeGreaterThan(stressed.budget.taxIncomeR);
  }, 15000);

  it('does not tax unfilled jobs and shares available workers across both sectors', () => {
    const { city, lots } = neighborhood();
    city.zones.placeImportedBuilding(lots[0].id, 'commercial', 1, 0);
    city.zones.placeImportedBuilding(lots[1].id, 'industrial', 1, 0);
    expect(city.getSnapshot().budget).toMatchObject({ filledJobs: 0, totalJobs: 12, totalIncome: 0 });
    city.zones.placeImportedBuilding(lots[2].id, 'residential', 1, 0);
    const budget = city.getSnapshot().budget;
    expect(budget.filledJobs).toBe(4);
    // Both sites have reachable jobs, with two whole employees in each sector.
    expect(budget.taxIncomeC).toBe(Math.round(2 * 5.2));
    expect(budget.taxIncomeI).toBe(Math.round(2 * 4.8));
  });
});
