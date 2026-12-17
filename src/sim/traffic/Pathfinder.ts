import type { DirectedLane, LaneGraph } from '../road/LaneGraph';

export function laneSeconds(lane: DirectedLane): number {
  const travel = lane.length / Math.max(1, lane.speedLimit);
  return travel * (1 + lane.congestion * 2.5) + (lane.kind === 'connector' ? 0.35 : 0)
    + (lane.incidentDelay ?? 0);
}

interface OpenEntry {
  laneId: string;
  f: number;
}

// When the destination lies behind the origin on a one-way street, the
// ordinary same-segment shortcut would skip the entire return loop.
export function findReturnPath(graph: LaneGraph, laneId: string, blocked: ReadonlySet<string>) {
  const lane = graph.lanes.get(laneId);
  if (!lane?.segmentId || graph.lanesBySegment.get(lane.segmentId)?.some(id =>
    graph.lanes.get(id)?.direction !== lane.direction)) return null;
  let best: string[] | null = null;
  let shortest = Infinity;
  for (const connector of lane.outgoing) {
    const path = findLanePath(graph, connector, lane.segmentId, 900, blocked);
    if (!path) continue;
    const distance = path.reduce((sum, id) => sum + graph.lanes.get(id)!.length, 0);
    if (distance < shortest) {
      best = [laneId, ...path];
      shortest = distance;
    }
  }
  return best;
}

/**
 * Congestion-aware A* pathfinder over the directed LaneGraph.
 */
export function findLanePath(
  graph: LaneGraph,
  startLaneId: string,
  goalSegmentId: string,
  maxExpansions = 600,
  blockedSegmentIds?: ReadonlySet<string>,
): string[] | null {
  const startLane = graph.lanes.get(startLaneId);
  if (!startLane) return null;

  if (startLane.kind === 'segment' && startLane.segmentId === goalSegmentId) {
    return [startLaneId];
  }

  const goalMid = graph.segmentMidpoints.get(goalSegmentId);
  if (!goalMid) return null;

  const heuristic = (laneId: string): number => {
    const l = graph.lanes.get(laneId);
    if (!l) return 0;
    return Math.hypot(l.endPoint.x - goalMid.x, l.endPoint.z - goalMid.z) / 18;
  };

  const gScore = new Map<string, number>([[startLaneId, 0]]);
  const cameFrom = new Map<string, string>();
  const closed = new Set<string>();
  const open: OpenEntry[] = [{ laneId: startLaneId, f: heuristic(startLaneId) }];

  let expansions = 0;
  while (open.length > 0 && expansions < maxExpansions) {
    // Pop lowest f-score entry
    let bestIdx = 0;
    for (let i = 1; i < open.length; i++) {
      if (open[i].f < open[bestIdx].f) bestIdx = i;
    }
    const current = open[bestIdx].laneId;
    open.splice(bestIdx, 1);

    if (closed.has(current)) continue;
    closed.add(current);
    expansions += 1;

    const currLane = graph.lanes.get(current);
    if (!currLane) continue;

    if (currLane.kind === 'segment' && currLane.segmentId === goalSegmentId) {
      const path: string[] = [current];
      let walk = current;
      while (cameFrom.has(walk)) {
        walk = cameFrom.get(walk)!;
        path.push(walk);
      }
      path.reverse();
      return path;
    }

    const currG = gScore.get(current) ?? Infinity;
    for (const nextId of currLane.outgoing) {
      if (closed.has(nextId)) continue;
      const nextLane = graph.lanes.get(nextId);
      if (!nextLane || nextLane.isMetro !== startLane.isMetro) continue;
      if (blockedSegmentIds && nextLane.segmentId && blockedSegmentIds.has(nextLane.segmentId)) {
        continue;
      }

      const tentativeG = currG + laneSeconds(nextLane);

      if (tentativeG < (gScore.get(nextId) ?? Infinity)) {
        cameFrom.set(nextId, current);
        gScore.set(nextId, tentativeG);
        open.push({ laneId: nextId, f: tentativeG + heuristic(nextId) });
      }
    }
  }

  return null;
}
