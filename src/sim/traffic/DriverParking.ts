import type { LaneGraph } from '../road/LaneGraph';
import { getParkingEntranceWorld, getParkingSlotsForService, parkingLocalToWorld } from '../services/ParkingSlots';
import type { ServiceSystem } from '../services/ServiceSystem';
import { SERVICE_SPECS, type ParkedCarEntry, type ServiceBuilding } from '../services/ServiceTypes';
import type { ZoneSystem } from '../zoning/ZoneSystem';
import type { Driver } from './DailyTravel';
import { findLanePath, findReturnPath } from './Pathfinder';
import type { Vehicle } from './TrafficSystem';

export function isCommuterCar(car: ParkedCarEntry): boolean {
  return !!car.commuter;
}

/** Start from the driver's actual lane. The workplace stays the employment destination. */
export function seekParking(
  v: Vehicle, graph: LaneGraph, zones: ZoneSystem, services: ServiceSystem,
  blocked: ReadonlySet<string>, vehicles: ReadonlyMap<string, Vehicle>,
): void {
  const work = zones.buildings.get(v.destBuildingId);
  const lane = graph.lanes.get(v.route[v.routeIndex]);
  if (!work || !lane?.segmentId || v.kind !== 'sedan' || v.commutePeriod !== 'morning') return;
  const homeSegment = lane.segmentId;
  const options: Array<{ site: ServiceBuilding; distance: number }> = [];
  for (const site of services.buildings.values()) {
    if ((site.type !== 'parking_lot' && site.type !== 'parking_garage') ||
        !site.nearestSegmentId || blocked.has(site.nearestSegmentId)) continue;
    const distance = Math.hypot(work.x - site.x, work.z - site.z);
    if (distance <= SERVICE_SPECS[site.type].coverageRadius) options.push({ site, distance });
  }
  if (!options.length) return;
  const inbound = new Map<string, number>();
  for (const car of vehicles.values()) {
    const target = car.parkingTargetId ??
      (car.parkingManeuver?.mode === 'entering' ? car.parkingManeuver.serviceId : undefined);
    if (target) inbound.set(target, (inbound.get(target) ?? 0) + 1);
  }
  options.sort((a, b) => a.distance - b.distance);
  for (const { site } of options) {
    const taken = (site.parkedCars?.length ?? 0) + (inbound.get(site.id) ?? 0);
    if (taken >= getParkingSlotsForService(site.type).length) continue;
    const target = site.nearestSegmentId!;
    let route = findLanePath(graph, lane.id, target, 600, blocked);
    if (!route) continue;
    const entrance = getParkingEntranceWorld(site);
    const nearest = (id: string) => {
      let best = Infinity;
      let distance = 0;
      for (const s of graph.lanes.get(id)!.samples) {
        const d = (s.x - entrance.x) ** 2 + (s.z - entrance.z) ** 2;
        if (d < best) { best = d; distance = s.dist; }
      }
      return distance;
    };
    if (route.length === 1 && nearest(lane.id) <= v.distOnLane) {
      route = findReturnPath(graph, lane.id, blocked);
      if (!route) continue;
    }
    // A one-way dead end may allow entry but prevent an evening departure.
    if (target !== homeSegment && !graph.lanesBySegment.get(target)?.some(id =>
      findLanePath(graph, id, homeSegment, 600, blocked))) continue;
    v.route = route;
    v.routeIndex = 0;
    v.parkingTargetId = site.id;
    v.commuteDestination = {
      x: entrance.x, z: entrance.z, distanceOnLane: nearest(route[route.length - 1]),
    };
    return;
  }
}

export function parkingOrigin(driver?: Driver, services?: ServiceSystem): ServiceBuilding | undefined {
  if (!driver?.parking) return;
  const site = services?.buildings.get(driver.parking.siteId);
  if (site?.parkedCars?.some(car => car.commuter?.id === driver.parking!.carId)) return site;
}

/** Release exactly this driver's stall, never a replacement in the same slot. */
export function releaseParking(driver: Driver, services?: ServiceSystem): ParkedCarEntry | undefined {
  if (!driver.parking) return;
  const cars = services?.buildings.get(driver.parking.siteId)?.parkedCars;
  if (!cars) return;
  const index = cars.findIndex(car => car.commuter?.id === driver.parking!.carId);
  return index >= 0 ? cars.splice(index, 1)[0] : undefined;
}

/** Called after the merge lane has space. A failed spawn leaves the stall occupied. */
export function exitParking(v: Vehicle, driver: Driver, services?: ServiceSystem) {
  const site = parkingOrigin(driver, services);
  const car = releaseParking(driver, services);
  delete driver.parking;
  if (!site || !car) return;
  const slot = getParkingSlotsForService(site.type).find(s => s.index === car.slotIndex);
  if (!slot) return;
  const start = site.type === 'parking_lot'
    ? parkingLocalToWorld(site, slot.x, slot.y, slot.z)
    : parkingLocalToWorld(site, 0, 0.35, 1.2);
  v.parkingManeuver = {
    mode: 'exiting', serviceId: site.id, slotIndex: car.slotIndex, progress: 0, duration: 1.5,
    p0: start, p1: getParkingEntranceWorld(site), p2: { x: v.x, y: v.y, z: v.z },
  };
  v.kind = car.kind;
  v.colorIndex = car.colorIndex;
  v.x = v.prevX = start.x;
  v.y = v.prevY = start.y;
  v.z = v.prevZ = start.z;
  v.angle = v.prevAngle = site.angle;
}
