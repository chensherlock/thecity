import type { LaneGraph } from '../road/LaneGraph';
import type { Vec2 } from '../road/RoadTypes';

export interface IncidentSite extends Vec2 {
  kind: string;
  segmentId?: string | null;
}

interface SlowZone {
  segmentId: string;
  distance: number;
  speed: number;
}

// The affected lane crawls through a 12 m work area. Adjacent lanes can
// pass more freely, and a police officer can alternate traffic past the scene.
const RADIUS = 6;
const CRAWL = 1.1;
const DIRECTED = 6.5;

export function accidentDelaySeconds(
  segmentId: string | undefined, accidents?: ReadonlySet<string>, directed?: ReadonlySet<string>,
): number {
  if (!segmentId || !accidents?.has(segmentId)) return 0;
  return directed?.has(segmentId) ? 1.5 : 10;
}

export function accidentZones(
  graph: LaneGraph, accidents: ReadonlySet<string>, directed?: ReadonlySet<string>, sites?: Iterable<IncidentSite>,
) {
  const zones = new Map<string, SlowZone[]>();
  const positions = new Map<string, Vec2[]>();
  for (const site of sites ?? []) {
    if (site.kind !== 'accident' || !site.segmentId || !accidents.has(site.segmentId)) continue;
    const list = positions.get(site.segmentId) ?? [];
    list.push(site);
    positions.set(site.segmentId, list);
  }
  for (const segmentId of accidents) {
    for (const id of graph.lanesBySegment.get(segmentId) ?? []) {
      const lane = graph.lanes.get(id);
      if (!lane || lane.isMetro) continue;
      const list: SlowZone[] = [];
      // Calls with segment IDs alone retain a centered, two-way slowdown.
      for (const site of positions.get(segmentId) ?? [null]) {
        let distance = lane.length / 2;
        let nearest = Infinity;
        if (site) {
          for (const sample of lane.samples) {
            const d2 = (sample.x - site.x) ** 2 + (sample.z - site.z) ** 2;
            if (d2 < nearest) {
              nearest = d2;
              distance = sample.dist;
            }
          }
        }
        const adjacent = site && nearest > 2.2 ** 2;
        const speed = directed?.has(segmentId) ? DIRECTED : adjacent ? 4.5 : CRAWL;
        list.push({ segmentId, distance, speed });
      }
      zones.set(id, list);
    }
  }
  return zones;
}

/** Brake in advance, including on the approach lane across a short junction. */
export function accidentApproach(
  zones: ReadonlyMap<string, SlowZone[]>, graph: LaneGraph,
  route: readonly string[], index: number, distance: number, speedLimit: number,
) {
  let segmentId: string | undefined;
  let offset = -distance;
  for (let i = index; i < route.length && offset < 45; i++) {
    const lane = graph.lanes.get(route[i]);
    if (!lane) break;
    const list = zones.get(lane.id);
    if (list) {
      for (const zone of list) {
        const ahead = offset + zone.distance;
        if (ahead < -RADIUS) continue;
        // v^2 = u^2 + 2 a s, braking at 4 m/s^2 before the work area.
        const limit = Math.sqrt(zone.speed ** 2 + 8 * Math.max(0, ahead - RADIUS));
        if (limit < speedLimit) {
          speedLimit = limit;
          segmentId = zone.segmentId;
        }
      }
    }
    offset += lane.length;
  }
  return { speedLimit, segmentId };
}
