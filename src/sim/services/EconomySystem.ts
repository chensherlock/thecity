import type { RoadGraph } from '../road/RoadGraph';
import type { ZoneSystem } from '../zoning/ZoneSystem';
import type { ServiceSystem } from './ServiceSystem';
import { SERVICE_SPECS, type BudgetSummary, type TaxRates } from './ServiceTypes';

function clamp(v: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, v));
}

export class EconomySystem {
  public readonly taxRates: TaxRates = {
    residential: 9,
    commercial: 9,
    industrial: 9,
  };

  public setTaxRate(zone: keyof TaxRates, rate: number): void {
    this.taxRates[zone] = Math.round(clamp(rate, 5, 20));
  }

  public getDemandTaxOffset(zone: keyof TaxRates): number {
    return (9 - this.taxRates[zone]) * 0.055;
  }

  public computeBudget(
    roads: RoadGraph,
    zones: ZoneSystem,
    services: ServiceSystem,
  ): BudgetSummary {
    const { population, commercialJobs, industrialJobs } = zones.getTotals();

    let serviceUpkeep = 0;
    let storeRevenue = 0;
    for (const svc of services.buildings.values()) {
      serviceUpkeep += SERVICE_SPECS[svc.type].upkeep;
      if (svc.type === 'shop') storeRevenue += 60;
      else if (svc.type === 'convenience_store') storeRevenue += 85;
    }

    const taxIncomeR = Math.round(population * 3.8 * (this.taxRates.residential / 9));
    const taxIncomeC = Math.round(commercialJobs * 5.2 * (this.taxRates.commercial / 9)) + storeRevenue;
    const taxIncomeI = Math.round(industrialJobs * 4.8 * (this.taxRates.industrial / 9));
    const totalIncome = taxIncomeR + taxIncomeC + taxIncomeI;

    let roadUpkeepFloat = 0;
    for (const seg of roads.segments.values()) {
      const rate =
        seg.type === 'road_2lane'
          ? 0.45
          : seg.type === 'road_4lane'
            ? 0.95
            : seg.type === 'road_ramp'
              ? 1.15
              : seg.type === 'road_elevated'
                ? 1.45
                : seg.type === 'road_bridge'
                  ? 1.6
                  : seg.type === 'road_tunnel'
                    ? 1.75
                    : seg.type === 'road_mountain_tunnel'
                      ? 1.9
                      : 1.85;
      roadUpkeepFloat += seg.length * rate;
    }
    const roadUpkeep = Math.round(roadUpkeepFloat);

    const totalExpenses = roadUpkeep + serviceUpkeep;
    const netIncome = totalIncome - totalExpenses;

    return {
      taxRates: { ...this.taxRates },
      taxIncomeR,
      taxIncomeC,
      taxIncomeI,
      totalIncome,
      roadUpkeep,
      serviceUpkeep,
      totalExpenses,
      netIncome,
    };
  }
}
