import type { LaneGraph } from '../road/LaneGraph';
import type { RoadGraph } from '../road/RoadGraph';
import { ROAD_SPECS } from '../road/RoadTypes';
import type { ServiceSystem } from '../services/ServiceSystem';
import type { TrafficSystem } from './TrafficSystem';
import { prepareTrip } from './BusOperations';

export interface BusRoute {
  id: string;
  name: string;
  stopIds: string[];
  intervalSeconds: number;
  enabled: boolean;
}

export interface TransitSnapshot {
  stops: Array<{ id: string; x: number; z: number }>;
  routes: Array<BusRoute & { activeBuses: number; connected: boolean }>;
  bottlenecks: Array<{ id: string; x: number; z: number; congestion: number; queued: number; label: string }>;
}

export function isRouteConnected(
  route: BusRoute, services: ServiceSystem, graph: LaneGraph, blocked: ReadonlySet<string>,
): boolean {
  return prepareTrip(route, services, graph, blocked) !== null;
}

function valid(route: BusRoute) {
  return route && typeof route.id === 'string' && typeof route.name === 'string' &&
    route.name.trim().length > 0 && typeof route.enabled === 'boolean' &&
    Number.isFinite(route.intervalSeconds) && route.intervalSeconds >= 10 && route.intervalSeconds <= 120 &&
    Array.isArray(route.stopIds) && route.stopIds.length >= 2 && route.stopIds.length <= 12 &&
    route.stopIds.every(id => typeof id === 'string') && new Set(route.stopIds).size === route.stopIds.length;
}

export class BusRoutes {
  private nextId = 1;
  private lines: BusRoute[] = [];
  private roadVersion = -1;
  private serviceVersion = -1;
  private blocked = new Set<string>();
  private connected = new Set<string>();
  public get routes(): readonly BusRoute[] { return this.lines; }

  public save(route: BusRoute, services: ServiceSystem): boolean {
    if (!valid(route) || route.stopIds.some(id => services.buildings.get(id)?.type !== 'bus_stop')) return false;
    const index = this.lines.findIndex(line => line.id === route.id);
    if (route.id && index === -1) return false;
    const line: BusRoute = {
      id: route.id || 'bus_' + this.nextId++, name: route.name.trim().slice(0, 24),
      stopIds: [...route.stopIds], enabled: route.enabled, intervalSeconds: Math.round(route.intervalSeconds),
    };
    if (index === -1) this.lines.push(line);
    else this.lines[index] = line;
    this.roadVersion = -1;
    return true;
  }

  public delete(id: string): boolean {
    const index = this.lines.findIndex(route => route.id === id);
    if (index < 0) return false;
    this.lines.splice(index, 1);
    this.roadVersion = -1;
    return true;
  }

  public load(routes: BusRoute[] = []): void {
    this.nextId = 1;
    this.lines = [];
    this.roadVersion = -1;
    this.connected.clear();
    if (!Array.isArray(routes)) return;
    for (const route of routes) {
      if (!valid(route) || !/^bus_\d+$/.test(route.id) || this.lines.some(l => l.id === route.id)) continue;
      const seq = Number(route.id.slice(4));
      if (!Number.isSafeInteger(seq + 1)) continue;
      this.lines.push(structuredClone(route));
      this.nextId = Math.max(this.nextId, seq + 1);
    }
  }

  // Avoid route searches on every tick, including while population is growing.
  public update(graph: LaneGraph, services: ServiceSystem, flooded: ReadonlyMap<string, unknown>): void {
    if (this.roadVersion === graph.builtRoadVersion && this.serviceVersion === services.version &&
        flooded.size === this.blocked.size) {
      let dirty = false;
      for (const id of flooded.keys()) if (!this.blocked.has(id)) { dirty = true; break; }
      if (!dirty) return;
    }
    this.blocked = new Set(flooded.keys());
    this.roadVersion = graph.builtRoadVersion;
    this.serviceVersion = services.version;
    this.connected.clear();
    for (const route of this.lines) {
      if (isRouteConnected(route, services, graph, this.blocked)) this.connected.add(route.id);
    }
  }

  // Keep suspended lines in the dispatch list to prevent an automatic fallback.
  public dispatchRoutes(): readonly BusRoute[] {
    if (this.connected.size === this.lines.length) return this.lines;
    return this.lines.map(line => this.connected.has(line.id) ? line : { ...line, enabled: false });
  }

  // undefined means automatic service. An empty list means every custom line is suspended.
  public operating(): BusRoute[] | undefined {
    return this.lines.length ? this.lines.filter(l => l.enabled && this.connected.has(l.id)) : undefined;
  }

  public snapshot(services: ServiceSystem, traffic: TrafficSystem, roads: RoadGraph): TransitSnapshot {
    const stops = Array.from(services.buildings.values()).filter(s => s.type === 'bus_stop')
      .map(({ id, x, z }) => ({ id, x, z }));
    const buses = new Map<string, number>();
    const queues = new Map<string, number>();
    for (const v of traffic.vehicles.values()) {
      if (v.busRouteId) buses.set(v.busRouteId, (buses.get(v.busRouteId) ?? 0) + 1);
      if (v.busTrip?.dwell) continue;
      if (v.state !== 'queued' && v.state !== 'waiting_signal' && v.state !== 'flood_blocked') continue;
      const id = traffic.laneGraph.lanes.get(v.route[v.routeIndex])?.segmentId;
      if (id) queues.set(id, (queues.get(id) ?? 0) + 1);
    }
    const routes = this.lines.map(line => ({
      ...line, stopIds: [...line.stopIds], activeBuses: buses.get(line.id) ?? 0, connected: this.connected.has(line.id),
    }));
    const bottlenecks: TransitSnapshot['bottlenecks'] = [];
    for (const seg of roads.segments.values()) {
      if (seg.type === 'metro_track') continue;
      const id = seg.id;
      const congestion = traffic.getSegmentCongestion(id);
      const queued = queues.get(id) ?? 0;
      if (!queued && congestion < 0.25) continue;
      const { p0, p1, p2 } = roads.getSegmentCurve(seg);
      bottlenecks.push({
        id, congestion, queued, label: ROAD_SPECS[seg.type].label,
        x: (p0.x + 2 * p1.x + p2.x) / 4, z: (p0.z + 2 * p1.z + p2.z) / 4,
      });
    }
    bottlenecks.sort((a, b) => b.queued - a.queued || b.congestion - a.congestion);
    return { stops, routes, bottlenecks: bottlenecks.slice(0, 5) };
  }
}
