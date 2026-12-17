import { RESIDENTS_PER_JOB } from '../zoning/ZoneTypes';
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
    extras?: {
      taxBonusMult?: number;
      tourismBonusMult?: number;
      weeklyPolicyUpkeep?: number;
      commercialTaxFactor?: number;
      industrialTaxFactor?: number;
      activeTourismPassengers?: number;
      activeJobs?: number;
      employment?: { commercial: number; industrial: number };
    },
  ): BudgetSummary {
    const { population, commercialJobs, industrialJobs } = zones.getTotals();
    // WorldState supplies reachable matches. Standalone forecasts without a
    // lane graph use proportional allocation across the two sectors.
    const totalJobs = commercialJobs + industrialJobs;
    const available = Math.min(totalJobs, Math.floor(population / RESIDENTS_PER_JOB));
    const filledC = extras?.employment?.commercial ??
      (totalJobs ? Math.round(available * commercialJobs / totalJobs) : 0);
    const filledI = extras?.employment?.industrial ?? available - filledC;
    const filledJobs = filledC + filledI;
    const taxMult = extras?.taxBonusMult ?? 1.0;
    const tourismMult = extras?.tourismBonusMult ?? 1.0;
    const policyUpkeep = extras?.weeklyPolicyUpkeep ?? 0;
    const transitPax = extras?.activeTourismPassengers ?? 0;

    let serviceUpkeep = 0;
    let storeRevenue = 0;
    let landmarkTourism = 0;
    for (const svc of services.buildings.values()) {
      serviceUpkeep += SERVICE_SPECS[svc.type].upkeep;
      if (svc.type === 'shop') storeRevenue += 60;
      else if (svc.type === 'convenience_store') storeRevenue += 85;
      else if (svc.type === 'airport') landmarkTourism += 220;
      else if (svc.type === 'stadium') landmarkTourism += 160;
      else if (svc.type === 'skyscraper') landmarkTourism += 180;
      else if (svc.type === 'skyscraper_twin') landmarkTourism += 260;
      else if (svc.type === 'ferry_pier') landmarkTourism += 65;
    }

    const tourismIncome = Math.round((landmarkTourism + transitPax * 4.5) * tourismMult);
    const taxIncomeR = Math.round(population * 3.8 * (this.taxRates.residential / 9) * taxMult);
    const taxIncomeC =
      Math.round(filledC * 5.2 * (this.taxRates.commercial / 9) * taxMult * (extras?.commercialTaxFactor ?? 1)) +
      storeRevenue +
      tourismIncome;
    const taxIncomeI = Math.round(filledI * 4.8 * (this.taxRates.industrial / 9) * taxMult * (extras?.industrialTaxFactor ?? 1));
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

    const totalExpenses = roadUpkeep + serviceUpkeep + policyUpkeep;
    const netIncome = totalIncome - totalExpenses;

    return {
      taxRates: { ...this.taxRates },
      filledJobs,
      totalJobs: extras?.activeJobs ?? totalJobs,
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
