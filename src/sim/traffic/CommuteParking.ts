import { getParkingSlotsForService } from '../services/ParkingSlots';
import type { ServiceSystem } from '../services/ServiceSystem';
import { SERVICE_SPECS, type ServiceBuilding } from '../services/ServiceTypes';
import type { ZoneSystem } from '../zoning/ZoneSystem';
import type { CommutePair } from './CommuteTypes';

export interface ParkingSummary {
  /** Car commuters after fare policy, before parking constraints. */
  demand: number;
  capacity: number;
  occupied: number;
  /** Occupied stalls linked to drivers waiting for their return trip. */
  commuterParked: number;
  /** Drivers already parked plus potential assignments to free stalls. */
  allocated: number;
  /** Drivers still needing private or on-street parking. */
  overflow: number;
  shiftedBus: number;
  shiftedWalk: number;
}

export const EMPTY_PARKING: ParkingSummary = {
  demand: 0, capacity: 0, occupied: 0, commuterParked: 0, allocated: 0, overflow: 0, shiftedBus: 0, shiftedWalk: 0,
};

interface Facility {
  site: ServiceBuilding;
  capacity: number;
  occupied: number;
  commuters: string[];
  remaining: number;
  groups: Set<string>;
}

const CELL = Math.max(SERVICE_SPECS.parking_lot.coverageRadius, SERVICE_SPECS.parking_garage.coverageRadius);

/** Cache walking catchments separately from live parking occupancy. */
export class CommuteParking {
  private facilities: Facility[] = [];
  private requests: Array<{
    pair: CommutePair;
    car: number;
    bus: number;
    walk: number;
    options: Facility[];
  }>;

  constructor(pairs: CommutePair[], zones: ZoneSystem, services: ServiceSystem, components: Map<string, Set<string>>) {
    const grid = new Map<string, Facility[]>();
    for (const site of services.buildings.values()) {
      if (!site.nearestSegmentId || (site.type !== 'parking_lot' && site.type !== 'parking_garage')) continue;
      const groups = components.get(site.nearestSegmentId);
      if (!groups) continue;
      const facility: Facility = {
        site, groups, capacity: getParkingSlotsForService(site.type).length,
        occupied: 0, remaining: 0, commuters: [],
      };
      this.facilities.push(facility);
      const key = Math.floor(site.x / CELL) + ',' + Math.floor(site.z / CELL);
      const bucket = grid.get(key);
      if (bucket) bucket.push(facility);
      else grid.set(key, [facility]);
    }

    this.requests = pairs.filter(pair => pair.car > 0).map(pair => {
      const home = zones.buildings.get(pair.homeId)!;
      const work = zones.buildings.get(pair.workId)!;
      const from = components.get(zones.lots.get(home.lotId)?.segmentId ?? '');
      const to = components.get(zones.lots.get(work.lotId)?.segmentId ?? '');
      const cx = Math.floor(work.x / CELL), cz = Math.floor(work.z / CELL);
      const options: Facility[] = [];
      const distance = (f: Facility) => Math.hypot(f.site.x - work.x, f.site.z - work.z);
      if (grid.size && from && to) {
        for (let x = cx - 1; x <= cx + 1; x++) {
          for (let z = cz - 1; z <= cz + 1; z++) {
            for (const f of grid.get(x + ',' + z) ?? []) {
              if (distance(f) > SERVICE_SPECS[f.site.type].coverageRadius) continue;
              // A nearby stall on a different road island cannot serve this trip.
              for (const group of f.groups) {
                if (from.has(group) && to.has(group)) { options.push(f); break; }
              }
            }
          }
        }
        options.sort((a, b) => distance(a) - distance(b));
      }
      return { pair, options, car: pair.car, bus: pair.bus, walk: pair.walk };
    });
    // Serve workplaces with few alternatives first. A stall is counted only once city-wide.
    this.requests.sort((a, b) => a.options.length - b.options.length);
  }

  public occupancyChanged(): boolean {
    return this.facilities.some(f => f.occupied !== Math.min(f.capacity, f.site.parkedCars?.length ?? 0) ||
      f.site.parkedCars?.some((car, i) => (car.commuter?.id ?? '') !== f.commuters[i]));
  }

  public allocate(): ParkingSummary {
    const result = { ...EMPTY_PARKING };
    const parked = new Map<string, number>();
    for (const f of this.facilities) {
      f.occupied = Math.min(f.capacity, f.site.parkedCars?.length ?? 0);
      f.commuters = [];
      for (const car of f.site.parkedCars ?? []) {
        f.commuters.push(car.commuter?.id ?? '');
        if (!car.commuter) continue;
        const key = car.commuter.home + '>' + car.commuter.work;
        parked.set(key, (parked.get(key) ?? 0) + 1);
        result.commuterParked++;
      }
      f.remaining = f.capacity - f.occupied;
      result.capacity += f.capacity;
      result.occupied += f.occupied;
    }
    for (const { pair, options, car, bus, walk } of this.requests) {
      // A driver who filled a stall is already served, not an extra request.
      const key = pair.homeId + '>' + pair.workId;
      const assigned = Math.min(car, parked.get(key) ?? 0);
      if (assigned) parked.set(key, parked.get(key)! - assigned);
      let unmet = car - assigned;
      result.allocated += assigned;
      result.demand += car;
      for (const f of options) {
        const allocated = Math.min(f.remaining, unmet);
        f.remaining -= allocated;
        unmet -= allocated;
        result.allocated += allocated;
        if (!unmet) break;
      }
      // Only drivers unable to find a stall reconsider their mode. Reapply to
      // baseline counts so repeated occupancy updates cannot compound a shift.
      const toWalk = pair.distance <= 48 ? Math.round(unmet * 0.35) : 0;
      const toBus = pair.homeStopId && pair.workStopId ? Math.round((unmet - toWalk) * 0.25) : 0;
      pair.walk = walk + toWalk;
      pair.bus = bus + toBus;
      pair.car = car - toWalk - toBus;
      result.shiftedWalk += toWalk;
      result.shiftedBus += toBus;
      result.overflow += unmet - toWalk - toBus;
    }
    return result;
  }
}
