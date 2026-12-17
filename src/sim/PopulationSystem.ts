import { getBuildingStats, type Building } from './zoning/ZoneTypes';

/**
 * One migration step per 120 simulation ticks (20 steps per game day).
 * Population is the historical peak so a declining city cannot regain starter protection.
 */
export function updatePopulation(
  buildings: Iterable<Building>,
  utilities: ReadonlyMap<string, { hasPower: boolean; hasWater: boolean }>,
  happiness: number,
  demand: number,
  population: number,
): void {
  // Phase in departures between the first two population milestones.
  const departureRate = 0.015 * Math.max(0, Math.min(1, (population - 25) / 55));
  const arrivalRate = 0.01 + 0.015 * Math.max(0, Math.min(1, demand));
  const cityTarget = Math.max(0, Math.min(1, (happiness - 20) / 45) + Math.min(0, demand) * 0.65);

  for (const building of buildings) {
    if (building.zone !== 'residential' || building.progress < 1) continue;
    const capacity = getBuildingStats(building.zone, building.level).residents;
    const status = utilities.get(building.id);
    // Missing coverage records during a network rebuild are not outages.
    const outages = status ? Number(!status.hasPower) + Number(!status.hasWater) : 0;
    const target = outages === 2 ? 0 : outages === 1 ? cityTarget * 0.55 : cityTarget;
    const current = Math.min(1, Math.max(0, building.occupancy ?? building.residents / capacity));
    const change = Math.max(-departureRate, Math.min(arrivalRate, target - current));

    // Carry fractional changes across steps, especially for six-person starter homes.
    building.occupancy = current + change;
    building.residents = Math.round(building.occupancy * capacity);
  }
}
