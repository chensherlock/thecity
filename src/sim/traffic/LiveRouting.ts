import type { LaneGraph } from '../road/LaneGraph';
import type { Vehicle } from './TrafficSystem';
import { findLanePath, laneSeconds } from './Pathfinder';
import { accidentDelaySeconds } from './AccidentTraffic';

export class LiveRouting {
  private affected = new Set<string>();
  private cursor = 0;

  update(graph: LaneGraph, accidents?: ReadonlySet<string>, directed?: ReadonlySet<string>) {
    for (const id of this.affected) {
      if (accidents?.has(id)) continue;
      for (const key of graph.lanesBySegment.get(id) ?? []) graph.lanes.get(key)!.incidentDelay = 0;
    }
    this.affected.clear();
    for (const id of accidents ?? []) {
      this.affected.add(id);
      const delay = accidentDelaySeconds(id, accidents, directed);
      for (const key of graph.lanesBySegment.get(id) ?? []) graph.lanes.get(key)!.incidentDelay = delay;
    }
  }

  // Bound route searches per second. Never change a turn already in progress.
  divert(graph: LaneGraph, vehicles: Iterable<Vehicle>, blocked: ReadonlySet<string>, tick: number) {
    const candidates: Vehicle[] = [];
    for (const v of vehicles) {
      if (!v.commuteDestination || v.busTrip || (v.nextRouteCheck ?? 0) > tick) continue;
      const lane = graph.lanes.get(v.route[v.routeIndex]);
      if (lane?.kind !== 'segment' || lane.length - v.distOnLane < 4) continue;
      for (let i = v.routeIndex + 1; i < v.route.length - 1; i++) {
        const next = graph.lanes.get(v.route[i]);
        if (next?.segmentId && (blocked.has(next.segmentId) || next.incidentDelay || next.congestion >= 0.65)) {
          candidates.push(v);
          break;
        }
      }
    }
    let changes = 0;
    for (let i = 0; i < Math.min(4, candidates.length); i++) {
      const v = candidates[this.cursor++ % candidates.length];
      v.nextRouteCheck = tick + 40;
      const old = v.route.slice(v.routeIndex);
      const target = graph.lanes.get(old[old.length - 1])?.segmentId;
      if (!target || blocked.has(target) || graph.lanes.get(old[0])?.segmentId === target) continue;
      const path = findLanePath(graph, old[0], target, 600, blocked);
      if (!path) continue;
      const cost = (route: string[]) => route.slice(1).reduce((sum, key) => {
        const lane = graph.lanes.get(key);
        return !lane || (lane.segmentId && blocked.has(lane.segmentId)) ? Infinity : sum + laneSeconds(lane);
      }, 0);
      const before = cost(old);
      const after = cost(path);
      if (after + 1 >= before || after > before * 0.85) continue;
      const end = graph.lanes.get(path[path.length - 1])!;
      const dest = v.commuteDestination!;
      let nearest = Infinity;
      for (const s of end.samples) {
        const d = (dest.x - s.x) ** 2 + (dest.z - s.z) ** 2;
        if (d < nearest) { nearest = d; dest.distanceOnLane = s.dist; }
      }
      v.route = path;
      v.routeIndex = 0;
      changes++;
    }
    return changes;
  }
}
