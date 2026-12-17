import type { WorldState } from '../WorldState';
import { SERVICE_SPECS, type ServiceBuilding, type ServiceType } from '../services/ServiceTypes';
import { getParkingEntranceWorld, getParkingSlotsForService } from '../services/ParkingSlots';
import { findLanePath, findReturnPath } from './Pathfinder';
import type { Vehicle, VehicleKind } from './TrafficSystem';

const parking: ServiceType[] = ['parking_lot', 'parking_garage'];
const destinations: Partial<Record<VehicleKind, ServiceType[]>> = {
  sedan: parking, hatchback: parking, suv: parking, taxi: parking,
  ambulance: ['hospital', 'clinic'], fire_truck: ['fire'], police_car: ['police'], garbage_truck: ['incinerator'],
};

function available(w: WorldState, v: Vehicle, s: ServiceBuilding) {
  const occupied = s.parkedCars?.length ?? 0;
  let reserved = 0;
  for (const other of w.traffic.vehicles.values()) {
    if (v !== other && (other.parkingTargetId === s.id ||
        (other.parkingManeuver?.mode === 'entering' && other.parkingManeuver.serviceId === s.id))) reserved++;
  }
  return getParkingSlotsForService(s.type).length - occupied - reserved;
}

export function facilities(w: WorldState, v: Vehicle) {
  const types = destinations[v.kind];
  if (!types || v.activity) return;
  const sites = [...w.services.buildings.values()].filter(s => types.includes(s.type))
    .map(s => ({
      id: s.id, label: SERVICE_SPECS[s.type].label, home: s.id === v.originBuildingId,
      distance: Math.round(Math.hypot(v.x - s.x, v.z - s.z)),
      free: types === parking ? Math.max(0, available(w, v, s)) : undefined,
    })).sort((a,b) => Number(b.home) - Number(a.home) || a.distance - b.distance);
  return { parking: types === parking, sites };
}

// Change the assignment only once the replacement route is known to be usable.
export function commandFacility(w: WorldState, id: string, target: string, boarding = false) {
  const v = w.traffic.vehicles.get(id);
  const site = w.services.buildings.get(target);
  const fail = (message: string) => ({ ok: false, message });
  if (!v || !site || !destinations[v.kind]?.includes(site.type) || v.activity) return fail('無法指派此目的地');
  if (v.parkingManeuver) return fail('車輛正在進出車庫');
  const park = destinations[v.kind] === parking;
  if (park && available(w, v, site) <= 0) return fail('停車位已滿或已預約');
  const segment = site.nearestSegmentId;
  const blocked = new Set(w.floodedSegments.keys());
  if (!segment || blocked.has(segment)) return fail('設施未連接道路或入口淹水');
  const cases = [...w.emergency.incidents.values()];
  if (!boarding && cases.some(c => c.teams?.some(t => t.id === id))) return fail('救援進行中，隊員上車後會自動返站');
  if (!boarding && cases.some(c => c.ambulanceVehicleId === id && (c.patientLoaded ||
      c.ambulancePhase === 'loading' || c.ambulancePhase === 'transporting'))) return fail('救護車正在接送傷患，請先完成送醫');

  const graph = w.traffic.laneGraph;
  const lane = graph.lanes.get(v.route[v.routeIndex]);
  if (!lane) return fail('找不到目前車道');
  const point = park ? getParkingEntranceWorld(site) : site;
  const nearest = (laneId: string, p: { x: number; z: number }) => {
    let best = Infinity, distance = 0;
    for (const sample of graph.lanes.get(laneId)!.samples) {
      const d = (sample.x - p.x) ** 2 + (sample.z - p.z) ** 2;
      if (d < best) { best = d; distance = sample.dist; }
    }
    return distance;
  };
  let route = findLanePath(graph, lane.id, segment, 900, blocked);
  let start = v.distOnLane;
  if (boarding && !route && lane.segmentId) {
    for (const candidate of graph.lanesBySegment.get(lane.segmentId) ?? []) {
      route = findLanePath(graph,candidate,segment,1500,blocked);
      if (route) { start=nearest(candidate,v); break; }
    }
  }
  if (route?.length === 1 && nearest(lane.id, point) + 2 < start) {
    // On a two-way street turn around at the current position. One-way streets need a loop.
    const opposite = graph.lanesBySegment.get(segment)?.find(key =>
      graph.lanes.get(key)?.direction !== lane.direction && nearest(key, v) <= nearest(key, point));
    if (opposite) { route = [opposite]; start = nearest(opposite, v); }
    else route = findReturnPath(graph, lane.id, blocked);
  }
  if (!route) return fail('沒有可通行的連接路線');
  if (!park) {
    if (!boarding) for (const c of cases) {
      if (c.policeVehicleId === id) {
        c.policeVehicleId = c.policeStationId = null;
        c.policeOnScene = false;
        c.policeX = c.policeZ = undefined;
      }
      if (c.ambulanceVehicleId === id) {
        c.ambulanceVehicleId = c.ambulanceStationId = null;
        c.ambulancePhase = 'pending';
        c.ambulanceX = c.ambulanceZ = undefined;
      }
      if (c.firstResponderId === id) c.firstResponderId = c.firstResponderStationId = null;
      if (c.assignedVehicleId === id) {
        c.assignedVehicleId = c.ambulanceVehicleId ?? c.policeVehicleId ?? c.firstResponderId ?? null;
        c.assignedStationId = c.ambulanceStationId ?? c.policeStationId ?? c.firstResponderStationId ?? null;
        if (!c.assignedVehicleId) c.status = 'reported';
      }
    }
    v.emergencyIncidentId = v.emergencyRole = undefined;
    v.emergencyTargetX = v.emergencyTargetZ = undefined;
    v.purpose = 'service_patrol';
    v.returnStationId = site.id;
    v.destBuildingId = site.id;
  } else v.parkingTargetId = site.id;
  v.route = route;
  v.routeIndex = 0;
  v.distOnLane = start;
  v.state = 'moving';
  v.stuckSeconds = 0;
  v.commuteDestination = { x: point.x, z: point.z, distanceOnLane: nearest(route[route.length - 1], point) };
  return { ok: true, message: '已指派前往' + SERVICE_SPECS[site.type].label + ' ' + site.id };
}
