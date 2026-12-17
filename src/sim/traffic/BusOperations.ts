import { sampleLaneAt, type DirectedLane, type LaneGraph } from '../road/LaneGraph';
import type { ServiceBuilding } from '../services/ServiceTypes';
import type { ServiceSystem } from '../services/ServiceSystem';
import type { BusRoute } from './BusRoutes';
import type { CommuteFlow } from './CommuteTypes';
import { findLanePath, findReturnPath } from './Pathfinder';
import type { Vehicle } from './TrafficSystem';

interface BusLeg {
  lanes: string[];
  start: number;
  end: number;
}

export interface BusTrip {
  stopIds: string[];
  legs: BusLeg[];
  index: number;
  dwell: number;
  // Counts of passengers due to leave at each stop on this round trip.
  alight: number[];
  // Riders still aboard the feeder cannot board the connecting line yet.
  connections?: Array<{ index: number; key: string; count: number }>;
}

const DWELL_SECONDS = 2;

function distanceOnLane(lane: DirectedLane, stop: ServiceBuilding): number {
  let nearest = Infinity;
  let distance = 0;
  for (const sample of lane.samples) {
    const d = (sample.x - stop.x) ** 2 + (sample.z - stop.z) ** 2;
    if (d < nearest) {
      nearest = d;
      distance = sample.dist;
    }
  }
  return Math.min(lane.length - 0.1, Math.max(0.1, distance));
}

function planLeg(graph: LaneGraph, from: ServiceBuilding, to: ServiceBuilding, blocked: ReadonlySet<string>): BusLeg | null {
  const startId = from.nearestSegmentId;
  const endId = to.nearestSegmentId;
  if (!startId || !endId || blocked.has(startId) || blocked.has(endId)) return null;
  let best: BusLeg | null = null;
  let shortest = Infinity;
  for (const id of graph.lanesBySegment.get(startId) ?? []) {
    const lane = graph.lanes.get(id);
    if (!lane || lane.isMetro !== (from.type === 'metro_station')) continue;
    const start = distanceOnLane(lane, from);
    const lanes = startId === endId && distanceOnLane(lane, to) < start
      ? findReturnPath(graph, id, blocked)
      : findLanePath(graph, id, endId, 900, blocked);
    if (!lanes?.length) continue;
    const last = graph.lanes.get(lanes[lanes.length - 1])!;
    const end = distanceOnLane(last, to);
    const length = lanes.reduce((sum, key) => sum + graph.lanes.get(key)!.length, 0) - start - last.length + end;
    if (length > 0.1 && length < shortest) {
      shortest = length;
      best = { lanes, start, end };
    }
  }
  return best;
}

export function prepareTrip(route: BusRoute, services: ServiceSystem, graph: LaneGraph, blocked: ReadonlySet<string>): BusTrip | null {
  if (route.stopIds.length < 2) return null;
  const stopIds = [...route.stopIds, ...route.stopIds.slice(0, -1).reverse()];
  const legs: BusLeg[] = [];
  for (let i = 1; i < stopIds.length; i++) {
    const from = services.buildings.get(stopIds[i - 1]);
    const to = services.buildings.get(stopIds[i]);
    const type = route.id.startsWith('metro:') ? 'metro_station' : 'bus_stop';
    if (from?.type !== type || to?.type !== type) return null;
    const leg = planLeg(graph, from, to, blocked);
    if (!leg) return null;
    legs.push(leg);
  }
  return { stopIds, legs, index: 0, dwell: DWELL_SECONDS, alight: stopIds.map(() => 0) };
}

export function waitingTransfers(departures: ReadonlyMap<string, number>): number {
  let waiting = 0;
  for (const [key, count] of departures) if (key.startsWith('transfer:')) waiting += count;
  return waiting;
}

function board(v: Vehicle, trip: BusTrip, departures: Map<string, number>, flow?: CommuteFlow): void {
  const i = trip.index;
  const terminal = (trip.stopIds.length - 1) / 2;
  const last = i < terminal ? terminal : trip.stopIds.length - 1;
  // Give connecting riders priority, even if their peak ended while in transit.
  for (let j = i + 1; j <= last && v.passengers < v.capacity; j++) {
    for (const period of ['morning', 'evening'] as const) {
      const key = `transfer:${period}:${trip.stopIds[i]}>${trip.stopIds[j]}`;
      const waiting = departures.get(key);
      if (!waiting) continue;
      const take = Math.min(v.capacity - v.passengers, waiting);
      v.passengers += take;
      v.commutePeriod = period;
      trip.alight[j] += take;
      if (waiting === take) departures.delete(key);
      else departures.set(key, waiting - take);
    }
  }
  if (flow && flow.period !== 'offpeak' && flow.intensity > 0) {
    const demand = new Map<string, { index: number; riders: number; connection?: string }>();
    for (const pair of flow.pairs) {
      const morning = flow.period === 'morning';
      if (pair.metroTrip && pair.metro) {
        const rail = pair.metroTrip;
        const feeder = rail.feeder;
        const firstBus = feeder?.side === (morning ? 'home' : 'work');
        const first = firstBus ? feeder : rail;
        const second = firstBus ? rail : feeder;
        const from = morning ? first.from : first.to;
        const to = morning ? first.to : first.from;
        const j = trip.stopIds.indexOf(to, i + 1);
        if (from === trip.stopIds[i] && j > i && j <= last) {
          const key = 'rail:' + pair.homeId + '>' + pair.workId;
          const connection = second
            ? 'transfer:' + flow.period + ':' + (morning ? second.from + '>' + second.to : second.to + '>' + second.from)
            : undefined;
          demand.set(key, { index: j, riders: pair.metro, connection });
        }
      }
      if (!pair.bus || !pair.homeStopId || !pair.workStopId) continue;
      if ((morning ? pair.homeStopId : pair.workStopId) !== trip.stopIds[i]) continue;
      const destination = morning ? pair.workStopId : pair.homeStopId;
      const j = trip.stopIds.indexOf(pair.transferStopId ?? destination, i + 1);
      if (j <= i || j > last) continue;
      // Charge the original journey once, irrespective of intermediate stops.
      const key = pair.homeStopId + '>' + pair.workStopId;
      const connection = pair.transferStopId
        ? `transfer:${flow.period}:${pair.transferStopId}>${destination}` : undefined;
      const group = demand.get(key);
      if (group) group.riders += pair.bus;
      else demand.set(key, { index: j, riders: pair.bus, connection });
    }
    for (const [key, { index: j, riders, connection }] of demand) {
      const served = departures.get(key) ?? 0;
      const take = Math.min(v.capacity - v.passengers, riders - served);
      if (take <= 0) continue;
      trip.alight[j] += take;
      v.passengers += take;
      v.commutePeriod = flow.period;
      departures.set(key, served + take);
      if (connection) (trip.connections ??= []).push({ index: j, key: connection, count: take });
    }
  } else {
    // Local riders travel to the following stop outside peak hours.
    const take = Math.min(v.capacity - v.passengers, 4 + (i * 7) % 12);
    trip.alight[i + 1] += take;
    v.passengers += take;
  }
}

/** A scheduled vehicle makes exactly one out-and-back journey. */
export function arriveAtStop(v: Vehicle, graph: LaneGraph, departures: Map<string, number>, flow?: CommuteFlow): number {
  const trip = v.busTrip!;
  const i = trip.index;
  const leg = trip.legs[i - 1];
  const pose = sampleLaneAt(graph.lanes.get(leg.lanes[leg.lanes.length - 1])!, leg.end);
  Object.assign(v, pose);
  v.distOnLane = leg.end;
  v.routeIndex = leg.lanes.length - 1;
  v.speed = 0;
  v.stuckSeconds = 0;
  v.state = 'queued';
  trip.dwell = DWELL_SECONDS;
  const alighting = trip.alight[i];
  v.passengers -= alighting;
  for (const { index, key, count } of trip.connections ?? []) {
    if (index === i) departures.set(key, (departures.get(key) ?? 0) + count);
  }
  if (!v.passengers) v.commutePeriod = undefined;
  if (i < trip.legs.length) board(v, trip, departures, flow);
  return alighting;
}

// Reuse the schedule, platform dwell and transfer queues for train shuttles.
// Pairs are replaced when routes, stations or the track graph change.
function metroLines(pairs: CommuteFlow['pairs']): BusRoute[] {
  const lines = new Map<string, BusRoute>();
  for (const { metroTrip: rail } of pairs) {
    if (!rail) continue;
    const stopIds = [rail.from, rail.to].sort();
    const id = 'metro:' + stopIds.join('>');
    if (!lines.has(id)) lines.set(id, { id, name: id, stopIds, intervalSeconds: 12, enabled: true });
  }
  return [...lines.values()];
}

export class BusOperations {
  private plan?: CommuteFlow['pairs'];
  private trains: BusRoute[] = [];
  readonly countdown = new Map<string, { elapsed: number; stops: string }>();

  tick(
    dt: number, routes: readonly BusRoute[], services: ServiceSystem | undefined,
    graph: LaneGraph, vehicles: Map<string, Vehicle>, blocked: ReadonlySet<string>,
    nextId: () => string, departures: Map<string, number>, flow?: CommuteFlow,
  ): void {
    if (this.plan !== flow?.pairs) {
      this.plan = flow?.pairs;
      this.trains = this.plan ? metroLines(this.plan) : [];
    }
    const service = this.trains.length ? [...routes, ...this.trains] : routes;
    const enabled = new Map(service.filter(r => r.enabled).map(r => [r.id, r]));
    for (const id of this.countdown.keys()) if (!enabled.has(id)) this.countdown.delete(id);
    // A cancelled connection cannot accumulate stranded riders across days.
    for (const key of departures.keys()) {
      if (!key.startsWith('transfer:')) continue;
      const [from, to] = key.slice(key.lastIndexOf(':') + 1).split('>');
      if (!services?.buildings.has(from) || !services.buildings.has(to) ||
          !service.some(line => line.enabled && line.stopIds.includes(from) && line.stopIds.includes(to))) {
        departures.delete(key);
      }
    }
    let fleet = 0;
    let trains = 0;
    for (const [id, v] of vehicles) {
      if (!v.busRouteId) {
        if (routes.length && v.kind === 'bus' && v.purpose === 'public_transit') vehicles.delete(id);
        continue;
      }
      const route = enabled.get(v.busRouteId);
      const trip = v.busTrip;
      // Never fall through to ambient circulation after a route edit or a broken leg.
      if (!services || !route || !trip || route.stopIds.length * 2 - 1 !== trip.stopIds.length ||
          route.stopIds.some((stop, i) => stop !== trip.stopIds[i] || !services.buildings.has(stop)) ||
          trip.legs.slice(Math.max(0, trip.index - 1)).some(leg => leg.lanes.some(key => {
            const lane = graph.lanes.get(key);
            return !lane || (lane.segmentId && blocked.has(lane.segmentId));
          }))) {
        vehicles.delete(id);
        continue;
      }
      if (v.kind === 'metro_train') trains++;
      else fleet++;
      if (trip.dwell <= 0) continue;
      trip.dwell = Math.max(0, trip.dwell - dt);
      if (trip.dwell > 1e-8) continue;
      trip.dwell = 0;
      if (trip.index === trip.legs.length) {
        vehicles.delete(id);
        continue;
      }
      const next = trip.legs[trip.index];
      v.originBuildingId = trip.stopIds[trip.index];
      v.destBuildingId = trip.stopIds[++trip.index];
      v.route = next.lanes;
      v.routeIndex = 0;
      v.distOnLane = next.start;
      v.state = 'moving';
    }
    if (!services) return;
    for (const route of enabled.values()) {
      const schedule = this.countdown.get(route.id);
      const stops = route.stopIds.join('>');
      const interval = Math.max(1, route.intervalSeconds);
      if (schedule && schedule.stops === stops) {
        schedule.elapsed += dt;
        if (schedule.elapsed + 1e-8 < interval) continue;
      }
      // A busy curb delays departure. Retry after one second rather than dropping
      // the entire service interval while keeping route searches out of the tick loop.
      this.countdown.set(route.id, { elapsed: interval - 1, stops });
      const metro = route.id.startsWith('metro:');
      if (metro ? trains >= 16 : fleet >= 20) continue;
      const trip = prepareTrip(route, services, graph, blocked);
      if (!trip) continue;
      const first = trip.legs[0];
      const lane = graph.lanes.get(first.lanes[0])!;
      const pose = sampleLaneAt(lane, first.start);
      if ([...vehicles.values()].some(v => v.route[v.routeIndex] === lane.id &&
          Math.abs(v.distOnLane - first.start) < 7)) continue;
      this.countdown.set(route.id, { elapsed: 0, stops });
      const id = nextId();
      const bus: Vehicle = {
        id, kind: metro ? 'metro_train' : 'bus', purpose: 'public_transit', colorIndex: fleet % 3,
        busRouteId: route.id, busTrip: trip, originBuildingId: trip.stopIds[0], destBuildingId: trip.stopIds[1],
        route: first.lanes, routeIndex: 0, distOnLane: first.start,
        speed: 0, maxSpeed: metro ? 23 : 13.5, length: metro ? 12 : 5.6, passengers: 0, capacity: metro ? 180 : 45,
        state: 'queued', stuckSeconds: 0, ageSeconds: 0,
        ...pose, prevX: pose.x, prevY: pose.y, prevZ: pose.z, prevAngle: pose.angle, prevPitch: pose.pitch,
      };
      board(bus, trip, departures, flow);
      vehicles.set(id, bus);
      if (metro) trains++;
      else fleet++;
    }
  }
}
