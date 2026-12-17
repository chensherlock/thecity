import type { BusRoutes } from './BusRoutes';
import type { LaneGraph } from '../road/LaneGraph';
import type { ServiceSystem } from '../services/ServiceSystem';
import type { ZoneSystem } from '../zoning/ZoneSystem';
import { planCommutes, roadComponents } from './CommutePlanner';
import { CommuteParking, EMPTY_PARKING } from './CommuteParking';
import { EMPTY_COMMUTE, type CommuteFlow, type CommuteSummary } from './CommuteTypes';
import type { PedestrianSystem } from './PedestrianSystem';
import type { TrafficSystem } from './TrafficSystem';

/** Rush hours follow the game clock, independent of simulation speed and frame rate. */
export function commuteWindow(hour: number): Omit<CommuteFlow, 'pairs'> {
  const morning = hour >= 7 && hour < 10;
  const evening = hour >= 16 && hour < 19;
  if (!morning && !evening) return { period: 'offpeak', intensity: 0 };
  const elapsed = hour - (morning ? 7 : 16);
  return {
    period: morning ? 'morning' : 'evening',
    intensity: Math.min(1, elapsed / 0.75, (3 - elapsed) / 0.75),
  };
}

/**
 * Assignments are derived from saved buildings, road topology and flooded segments.
 * Never store a second copy of those assignments in a save.
 */
export class CommuteSystem {
  private summary: CommuteSummary = { ...EMPTY_COMMUTE };
  private pairs: CommuteFlow['pairs'] = [];
  private roadVersion = -1;
  private buildingVersion = -1;
  private serviceVersion = -1;
  private blocked = new Set<string>();
  private freeTransit = false;
  private openings?: ReadonlyMap<string, number>;
  private workforce?: ReadonlyMap<string, number>;
  private metroEnabled = false;
  public components = new Map<string, Set<string>>();
  public employment = { commercial: 0, industrial: 0 };
  private parkingPlan?: CommuteParking;
  public parking = { ...EMPTY_PARKING };

  private refreshModes(): void {
    this.parking = this.parkingPlan!.allocate();
    const summary = this.summary;
    summary.metro = summary.metroTransfers = 0;
    summary.car = summary.walk = summary.bus = summary.transfer = 0;
    for (const pair of this.pairs) {
      summary.metro += pair.metro ?? 0;
      if (pair.metroTrip?.feeder) summary.metroTransfers += pair.metro ?? 0;
      summary.car += pair.car;
      summary.bus += pair.bus;
      summary.walk += pair.walk;
      if (pair.transferStopId) summary.transfer += pair.bus;
    }
  }

  public get jobCount() { return this.summary.jobs; }

  public invalidate(): void {
    this.buildingVersion = -1;
  }

  public update(
    graph: LaneGraph,
    zones: ZoneSystem,
    services: ServiceSystem,
    flooded: ReadonlyMap<string, unknown>,
    freeTransit: boolean,
    buses: BusRoutes,
    metroEnabled = false,
    workforce?: ReadonlyMap<string, number>,
    openings?: ReadonlyMap<string, number>,
    currentJobs?: (homeId: string) => ReadonlyMap<string, number>,
  ): void {
    if (this.openings === openings && this.workforce === workforce && graph.builtRoadVersion === this.roadVersion &&
        zones.buildingVersion === this.buildingVersion &&
        services.version === this.serviceVersion &&
        this.metroEnabled === metroEnabled && this.freeTransit === freeTransit && this.blocked.size === flooded.size) {
      let changed = false;
      for (const id of flooded.keys()) {
        if (!this.blocked.has(id)) { changed = true; break; }
      }
      if (!changed) {
        // The traffic simulation moves parked cars without changing service topology.
        if (this.parkingPlan?.occupancyChanged()) this.refreshModes();
        return;
      }
    }

    this.blocked = new Set(flooded.keys());
    const components = roadComponents(graph, this.blocked);
    this.components = components;
    this.openings = openings;
    this.workforce = workforce;
    this.metroEnabled = metroEnabled;
    const plan = planCommutes(zones, services, graph, this.blocked, buses.operating(), components, metroEnabled, workforce, openings, currentJobs);
    this.roadVersion = graph.builtRoadVersion;
    this.buildingVersion = zones.buildingVersion;
    this.serviceVersion = services.version;
    this.freeTransit = freeTransit;
    this.pairs = plan.pairs;
    this.employment = { commercial: 0, industrial: 0 };
    const summary: CommuteSummary = {
      ...EMPTY_COMMUTE, workers: plan.workers, jobs: plan.jobs, topRoutes: [],
    };
    for (const pair of this.pairs) {
      const home = zones.buildings.get(pair.homeId)!;
      const work = zones.buildings.get(pair.workId)!;
      if (work.zone === 'commercial') this.employment.commercial += pair.workers;
      if (work.zone === 'industrial') this.employment.industrial += pair.workers;
      // Shift once per passenger, including rail riders on a bus feeder.
      if (freeTransit && (pair.metroTrip || (pair.homeStopId && pair.workStopId))) {
        const shifted = Math.round(pair.car * 0.4);
        pair.car -= shifted;
        if (pair.metroTrip) pair.metro = (pair.metro ?? 0) + shifted;
        else pair.bus += shifted;
      }
      summary.employed += pair.workers;
      const routes = summary.topRoutes;
      if (routes.length < 5 || pair.workers > routes[4].workers) {
        routes.push({
          homeId: home.id, workId: work.id, workers: pair.workers, distance: pair.distance,
          homeX: home.x, homeZ: home.z, workX: work.x, workZ: work.z,
        });
        routes.sort((a, b) => b.workers - a.workers);
        if (routes.length > 5) routes.pop();
      }
    }
    summary.disconnected = Math.max(0, Math.min(plan.workers, plan.jobs) - summary.employed);
    this.summary = summary;
    this.parkingPlan = new CommuteParking(plan.pairs, zones, services, components);
    this.refreshModes();
  }

  public forBuilding(id: string, zones: ZoneSystem) {
    let workers = 0;
    let car = 0;
    let metro = 0;
    let bus = 0;
    let walk = 0;
    let main: { x: number; z: number; people: number; distance: number } | undefined;
    for (const pair of this.pairs) {
      if (pair.homeId !== id && pair.workId !== id) continue;
      workers += pair.workers;
      car += pair.car;
      metro += pair.metro ?? 0;
      bus += pair.bus;
      walk += pair.walk;
      if (main && main.people >= pair.workers) continue;
      const other = zones.buildings.get(pair.homeId === id ? pair.workId : pair.homeId);
      if (other) main = { x: other.x, z: other.z, people: pair.workers, distance: pair.distance };
    }
    return { workers, car, bus, metro, walk, main };
  }

  public flow(hour: number): CommuteFlow {
    return { ...commuteWindow(hour), pairs: this.pairs, hasMetro: this.summary.metro > 0 };
  }

  public snapshot(hour: number, traffic: TrafficSystem, pedestrians: PedestrianSystem): CommuteSummary {
    let activeWalkers = 0;
    for (const p of pedestrians.pedestrians.values()) if (p.commute) activeWalkers++;
    let activeCars = 0;
    let activeBuses = 0;
    let activeTrains = 0;
    for (const vehicle of traffic.vehicles.values()) {
      if (vehicle.kind === 'metro_train') { activeTrains++; continue; }
      if (!vehicle.commutePeriod) continue;
      if (vehicle.kind === 'bus') activeBuses++;
      else activeCars++;
    }
    return { ...this.summary, ...commuteWindow(hour), activeCars, activeBuses, activeTrains, activeWalkers };
  }
}
