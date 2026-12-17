import { describe, expect, it } from 'vitest';
import { getCityAdvice } from './CityAdvisor';
import { WorldState } from './WorldState';

describe('City advisor', () => {
  it('guides a new city to roads and distinguishes supply from coverage', () => {
    const city = new WorldState().getSnapshot();
    expect(getCityAdvice(city).map(item => item.id)).toEqual(['road']);
    city.roadCount = 1;
    city.utilities.waterDemand = city.utilities.waterSupply + 15;
    city.utilities.unpoweredCount = 2;
    city.congestion = 0.7;
    const advice = getCityAdvice(city);
    expect(advice.map(item => item.id)).toEqual(['power', 'water', 'traffic']);
    expect(advice[0].title).toContain('2 棟');
    expect(advice[1].title).toContain('15 kL');
    expect(advice[2].title).toContain('70%');
  });

  it('places urgent deficits first and respects unlimited resources', () => {
    const city = new WorldState().getSnapshot();
    city.utilities.wasteProduced = city.utilities.wasteCapacity + 1;
    city.budget.netIncome = -100;
    city.treasury = 90;
    const [first] = getCityAdvice(city);
    expect(first.id).toBe('deficit');
    expect(first.detail).toContain('不足一週');
    city.cheat.enabled = city.cheat.unlimitedMoney = city.cheat.infiniteUtilities = true;
    expect(getCityAdvice(city).map(item => item.id)).toEqual(['road']);
  });

  it('avoids residential expansion while homes are empty or declining', () => {
    const city = new WorldState().getSnapshot();
    city.population = 75;
    city.roadCount = 4;
    city.happiness = 48;
    city.housing = { capacity: 100, vacant: 25, abandoned: 1, declining: 2, netMigration: -5 };
    city.demand = { residential: 1, commercial: 0.05, industrial: 0 };
    const advice = getCityAdvice(city);
    expect(advice.map(item => item.id)).toEqual(['housing', 'happiness']);
    expect(advice[0].title).toContain('25%');
    expect(advice[0].detail).toContain('淨遷出 5 人');
    city.demand.commercial = 0.6;
    expect(getCityAdvice(city).find(item => item.id === 'growth')?.title).toContain('商業');
  });
});
