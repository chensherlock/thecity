import { compareId, index, nearest, type Node, type Site } from './SiteIndex';
import { prepareTrip } from './BusOperations';
import type { BusRoute } from './BusRoutes';
import type { LaneGraph } from '../road/LaneGraph';
import type { Vec2 } from '../road/RoadTypes';
import type { ServiceSystem } from '../services/ServiceSystem';
import type { ZoneSystem } from '../zoning/ZoneSystem';
import { RESIDENTS_PER_JOB } from '../zoning/ZoneTypes';
import type { CommutePair, CommutePlan, MetroTrip } from './CommuteTypes';

const WALK_DISTANCE = 36;
const STOP_DISTANCE = 32;

// Iterative Kosaraju keeps long imported roads off the JS call stack. A segment
// can belong to multiple components (e.g. parallel lanes on a four-lane road).
export function roadComponents(graph: LaneGraph, blocked: ReadonlySet<string>) {
  const reverse = new Map<string, string[]>();
  for (const lane of graph.lanes.values()) {
    if (!lane.isMetro && !(lane.segmentId && blocked.has(lane.segmentId))) {
      reverse.set(lane.id, []);
    }
  }
  for (const id of reverse.keys()) {
    for (const next of graph.lanes.get(id)!.outgoing) reverse.get(next)?.push(id);
  }

  const seen = new Set<string>();
  const order: string[] = [];
  for (const start of reverse.keys()) {
    if (seen.has(start)) continue;
    seen.add(start);
    const stack = [{ id: start, edge: 0 }];
    while (stack.length) {
      const frame = stack[stack.length - 1];
      const edges = graph.lanes.get(frame.id)!.outgoing;
      if (frame.edge === edges.length) {
        order.push(frame.id);
        stack.pop();
      } else {
        const next = edges[frame.edge++];
        if (!reverse.has(next) || seen.has(next)) continue;
        seen.add(next);
        stack.push({ id: next, edge: 0 });
      }
    }
  }

  const membership = new Map<string, Set<string>>();
  while (order.length) {
    const root = order.pop()!;
    if (!seen.delete(root)) continue;
    // A lone one-way lane cannot bring workers back, even on the same block.
    const lane = graph.lanes.get(root)!;
    if (lane.segmentId && lane.direction && !reverse.get(root)!.some(id => seen.has(id)) &&
        graph.lanesBySegment.get(lane.segmentId)?.every(id => graph.lanes.get(id)?.direction === lane.direction)) {
      continue;
    }
    const stack = [root];
    while (stack.length) {
      const id = stack.pop()!;
      const { segmentId } = graph.lanes.get(id)!;
      if (segmentId) {
        let groups = membership.get(segmentId);
        if (!groups) membership.set(segmentId, groups = new Set());
        groups.add(root);
      }
      for (const prev of reverse.get(id)!) {
        if (seen.delete(prev)) stack.push(prev);
      }
    }
  }
  return membership;
}

// Each edge represents staying on a single bus. The same stop object is
// shared by all routes in this component, so transfers require a shared stop.
type Network = Map<Site, Map<Site, number>>;

function network(sites: Site[], routes: readonly BusRoute[]): Network {
  const lookup = new Map(sites.map(site => [site.id, site]));
  const links: Network = new Map();
  function link(from: Site, to: Site, seconds: number) {
    let edges = links.get(from);
    if (!edges) links.set(from, edges = new Map());
    edges.set(to, Math.min(seconds, edges.get(to) ?? Infinity));
  }
  for (const route of routes) {
    if (!route.enabled) continue;
    const line = route.stopIds.map(id => lookup.get(id));
    if (line.some(stop => !stop)) continue;
    for (let i = 0; i < line.length - 1; i++) {
      // Expected wait plus a travel estimate at 10 m/s and 2 s dwell.
      let seconds = route.intervalSeconds / 2;
      for (let j = i + 1; j < line.length; j++) {
        const a = line[j - 1]!;
        const b = line[j]!;
        seconds += Math.hypot(a.x - b.x, a.z - b.z) / 10 + 2;
        link(line[i]!, b, seconds);
        link(b, line[i]!, seconds);
      }
    }
  }
  return links;
}

function scheduledJourney(home: Site, work: Site, links: Network) {
  let best: { start: Site; end: Site; via?: Site; seconds: number } | undefined;
  for (const [start, edges] of links) {
    const first = Math.hypot(start.x - home.x, start.z - home.z);
    if (first > STOP_DISTANCE) continue;
    function consider(end: Site, ride: number, via?: Site) {
      if (start === end || (via && best && !best.via)) return;
      const last = Math.hypot(end.x - work.x, end.z - work.z);
      if (last > STOP_DISTANCE) return;
      const seconds = (first + last) / 1.4 + ride;
      // Prefer direct service. Compare estimated travel times within each class.
      if (!best || (!via && best.via) || seconds < best.seconds) best = { start, end, via, seconds };
    }
    for (const [stop, time] of edges) consider(stop, time);
    if (best && !best.via) continue;
    for (const [via, firstRide] of edges) {
      for (const [end, secondRide] of links.get(via)!) consider(end, firstRide + secondRide, via);
    }
  }
  return best;
}

function modes(home: Site, work: Site, workers: number, distance: number,
  stops?: Node, links?: Network): CommutePair {
  const walk = distance <= WALK_DISTANCE ? Math.round(workers * 0.55) : 0;
  let start: Site | undefined;
  let end: Site | undefined;
  let via: Site | undefined;
  if (links) {
    const journey = scheduledJourney(home, work, links);
    start = journey?.start;
    end = journey?.end;
    via = journey?.via;
  } else {
    const homeStop = nearest(stops, home, STOP_DISTANCE);
    const workStop = nearest(stops, work, STOP_DISTANCE, homeStop?.id);
    end = workStop ?? nearest(stops, work, STOP_DISTANCE);
    start = workStop ? homeStop : nearest(stops, home, STOP_DISTANCE, end?.id);
  }
  const carFloor = Math.ceil(workers * 0.2);
  const walkers = Math.min(walk, workers - carFloor);
  const bus = start && end
    ? Math.min(Math.round((workers - walkers) * (via ? 0.35 : 0.5)), workers - walkers - carFloor)
    : 0;
  return {
    homeId: home.id, workId: work.id, workers, distance, walk: walkers, bus,
    car: workers - walkers - bus,
    ...(bus && via ? { transferStopId: via.id } : {}),
    ...(bus ? { homeStopId: start!.id, workStopId: end!.id } : {}),
  };
}

function metroAccess(services: ServiceSystem, graph: LaneGraph, blocked: ReadonlySet<string>) {
  const stations = [...services.buildings.values()].filter(s => s.type === 'metro_station' &&
    s.nearestSegmentId && !blocked.has(s.nearestSegmentId) &&
    graph.lanesBySegment.get(s.nearestSegmentId)?.some(id => graph.lanes.get(id)?.isMetro));
  const paths = new Map<string, boolean>();
  const distance = (a: Vec2, b: Vec2) => Math.hypot(a.x - b.x, a.z - b.z);
  function access(place: Site, station: Vec2, links?: Network) {
    const walk = distance(place, station);
    if (walk <= STOP_DISTANCE) return { seconds: walk / 1.4, from: undefined, to: undefined };
    if (!links) return;
    let best: { seconds: number; from: string; to: string } | undefined;
    for (const [from, edges] of links) {
      const start = distance(from, place);
      if (start > STOP_DISTANCE) continue;
      for (const [to, ride] of edges) {
        const end = distance(to, station);
        if (end > 24) continue;
        const seconds = ride + (start + end) / 1.4;
        if (!best || seconds < best.seconds) best = { seconds, from: from.id, to: to.id };
      }
    }
    return best;
  }
  return (pair: CommutePair, home: Site, work: Site, links?: Network) => {
    if (!pair.car || pair.distance <= WALK_DISTANCE || stations.length < 2) return;
    const origins = stations.map(s => access(home, s, links));
    const destinations = stations.map(s => access(work, s, links));
    let best = Infinity;
    let trip: MetroTrip | undefined;
    for (let i = 0; i < stations.length; i++) {
      const start = origins[i];
      if (!start) continue;
      for (let j = 0; j < stations.length; j++) {
        const end = destinations[j];
        if (i === j || !end || (start.from && end.from)) continue;
        const length = distance(stations[i], stations[j]);
        const seconds = start.seconds + end.seconds + length / 18;
        if (length < 20 || seconds >= best) continue;
        const from = stations[i].id;
        const to = stations[j].id;
        const key = [from, to].sort().join('>');
        if (!paths.has(key)) {
          const route = { id: 'metro:' + key, name: key, stopIds: [from, to], enabled: true, intervalSeconds: 12 };
          paths.set(key, !!prepareTrip(route, services, graph, blocked));
        }
        if (!paths.get(key)) continue;
        best = seconds;
        trip = { from, to };
        if (start.from) trip.feeder = { from: start.from, to: start.to, side: 'home' };
        if (end.from) trip.feeder = { from: end.to, to: end.from, side: 'work' };
      }
    }
    if (!trip) return;
    const riders = Math.round(pair.car * (trip.feeder ? 0.4 : 0.6));
    if (!riders) return;
    pair.car -= riders;
    pair.metro = riders;
    pair.metroTrip = trip;
  };
}

export function planCommutes(
  zones: ZoneSystem,
  services: ServiceSystem,
  graph: LaneGraph,
  blocked: ReadonlySet<string>,
  routes?: readonly BusRoute[],
  components = roadComponents(graph, blocked),
  metroEnabled = false,
  workforce?: ReadonlyMap<string, number>,
  openings?: ReadonlyMap<string, number>,
  currentJobs?: (homeId: string) => ReadonlyMap<string, number>,
): CommutePlan {
  const rail = metroEnabled ? metroAccess(services, graph, blocked) : undefined;
  const plan: CommutePlan = { workers: 0, jobs: 0, pairs: [] };
  const homes: Array<{ home: Site; groups: Set<string> }> = [];
  const workplaces = new Map<string, Site>();
  const commercial = new Map<string, Site[]>();
  const industrial = new Map<string, Site[]>();
  const stops = new Map<string, Site[]>();
  let residents = 0;

  function register(table: Map<string, Site[]>, groups: Set<string> | undefined, site: Site) {
    groups?.forEach(group => {
      const list = table.get(group);
      if (list) list.push(site);
      else table.set(group, [site]);
    });
  }

  for (const b of Array.from(zones.buildings.values()).sort(compareId)) {
    if (b.abandoned) continue;
    const groups = components.get(zones.lots.get(b.lotId)?.segmentId ?? '');
    if (b.zone === 'residential') {
      // Cumulative rounding preserves the city-wide total for small homes.
      residents += b.residents;
      const remaining = workforce ? (workforce.get(b.id) ?? 0) :
        Math.floor(residents / RESIDENTS_PER_JOB) - plan.workers;
      plan.workers += remaining;
      if (groups && remaining) homes.push({ home: { id: b.id, x: b.x, z: b.z, remaining }, groups });
    } else if (b.jobs > 0) {
      const remaining = openings?.get(b.id) ?? b.jobs;
      if (remaining <= 0) continue;
      plan.jobs += remaining;
      const site = { id: b.id, x: b.x, z: b.z, remaining };
      workplaces.set(b.id, site);
      register(b.zone === 'commercial' ? commercial : industrial, groups, site);
    }
  }
  for (const s of services.buildings.values()) {
    if (s.type !== 'bus_stop' || !s.nearestSegmentId) continue;
    register(stops, components.get(s.nearestSegmentId), { id: s.id, x: s.x, z: s.z, remaining: Infinity });
  }
  function buildIndex(table: Map<string, Site[]>) {
    return new Map(Array.from(table, ([group, sites]) => [group, index(sites)] as const));
  }
  const shops = buildIndex(commercial);
  const factories = buildIndex(industrial);
  const stations = buildIndex(stops);
  const lines = new Map<string, Network>();
  if (routes) {
    for (const [group, sites] of stops) lines.set(group, network(sites, routes));
  }

  function closestJob(home: Site, groups: Set<string>, tree: Map<string, Node | undefined>) {
    let best: { work: Site; distance: number; group: string } | undefined;
    for (const group of groups) {
      const work = nearest(tree.get(group), home, best?.distance);
      if (!work) continue;
      const distance = Math.hypot(work.x - home.x, work.z - home.z);
      if (best && distance === best.distance && compareId(work, best.work) >= 0) continue;
      best = { work, distance, group };
    }
    return best;
  }

  // Reserve existing positions across all homes before allocating vacancies.
  // An unreachable or downsized workplace releases the unfilled claims.
  type Match = NonNullable<ReturnType<typeof closestJob>> & { workers: number };
  const reservations = new Map<Site, Map<string, Match>>();
  if (currentJobs) for (const { home, groups } of homes) {
    const matches = new Map<string, Match>();
    reservations.set(home, matches);
    for (const [id, count] of currentJobs(home.id)) {
      const work = workplaces.get(id);
      if (!work?.remaining || !home.remaining || count <= 0) continue;
      const business = zones.buildings.get(id)!;
      const dest = components.get(zones.lots.get(business.lotId)?.segmentId ?? '');
      const group = [...groups].find(key => dest?.has(key));
      if (group === undefined) continue;
      const workers = Math.min(count, work.remaining, home.remaining);
      home.remaining -= workers;
      work.remaining -= workers;
      matches.set(id, { work, group, workers, distance: Math.hypot(work.x - home.x, work.z - home.z) });
    }
  }

  for (const { home, groups } of homes) {
    const matches = reservations.get(home) ?? new Map<string, Match>();
    function assign(job: ReturnType<typeof closestJob>, count: number) {
      if (!job || !count) return;
      const { work, distance, group } = job;
      const workers = Math.min(count, work.remaining);
      home.remaining -= workers;
      work.remaining -= workers;
      const prior = matches.get(work.id);
      if (prior) prior.workers += workers;
      else matches.set(work.id, { work, workers, distance, group });
    }
    while (home.remaining > 0) {
      const shop = closestJob(home, groups, shops);
      const factory = closestJob(home, groups, factories);
      if (!shop && !factory) break;
      if (!shop || !factory || home.remaining === 1) {
        assign(shop && (!factory || shop.distance <= factory.distance) ? shop : factory, home.remaining);
        continue;
      }
      // Split between sectors using vacancy and distance. Fill at least one
      // opening in each, and reassign any overflow to the next nearest sites.
      const shopWeight = shop.work.remaining / (WALK_DISTANCE + shop.distance);
      const factoryWeight = factory.work.remaining / (WALK_DISTANCE + factory.distance);
      const share = Math.round(home.remaining * shopWeight / (shopWeight + factoryWeight));
      const shopCount = Math.max(1, Math.min(home.remaining - 1, share));
      assign(shop, Math.max(shopCount, home.remaining - factory.work.remaining));
      assign(factory, home.remaining);
    }
    for (const { work, workers, distance, group } of matches.values()) {
      const pair = modes(home, work, workers, distance, stations.get(group), lines.get(group));
      rail?.(pair, home, work, lines.get(group));
      plan.pairs.push(pair);
    }
  }
  return plan;
}
