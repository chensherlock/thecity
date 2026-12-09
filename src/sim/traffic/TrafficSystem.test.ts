import { describe, expect, it } from 'vitest';
import { TerrainData } from '../TerrainData';
import { WorldState } from '../WorldState';
import { LaneGraph } from '../road/LaneGraph';
import { RoadGraph } from '../road/RoadGraph';
import { findLanePath } from './Pathfinder';

describe('LaneGraph & Pathfinder', () => {
  const terrain = new TerrainData(320, 42);

  it('builds right-hand directed lanes, junction connectors, and dead-end U-turns', () => {
    const roads = new RoadGraph();
    roads.addRoad({ x: -30, z: 0 }, { x: -10, z: 0 }, { x: 10, z: 0 }, 'road_2lane', terrain)!;
    roads.addRoad({ x: -10, z: -20 }, { x: -10, z: 0 }, { x: -10, z: 20 }, 'road_4lane', terrain)!;

    const laneGraph = new LaneGraph();
    laneGraph.rebuild(roads);

    // 4 split road_2lane/road_4lane segments around 4-way junction
    expect(roads.segments.size).toBe(4);
    const seg2 = Array.from(roads.segments.values()).find((s) => s.type === 'road_2lane')!;
    const seg4 = Array.from(roads.segments.values()).find((s) => s.type === 'road_4lane')!;
    expect(laneGraph.lanesBySegment.get(seg2.id)?.length).toBe(2);
    expect(laneGraph.lanesBySegment.get(seg4.id)?.length).toBe(4);

    // Every segment lane should have at least 1 outgoing connector (junction or U-turn)
    for (const lane of laneGraph.lanes.values()) {
      if (lane.kind === 'segment') {
        expect(lane.outgoing.length).toBeGreaterThanOrEqual(1);
      }
    }
  });

  it('finds multi-segment paths, respects congestion, and returns null for disconnected islands', () => {
    const roads = new RoadGraph();
    // Parallel diamond/loop between West (-40, 0) and East (10, 0)
    const sNorth1 = roads.addRoad({ x: -40, z: 0 }, { x: -28, z: -12 }, { x: -15, z: -18 }, 'road_2lane', terrain)!;
    const sNorth2 = roads.addRoad({ x: -15, z: -18 }, { x: -2, z: -12 }, { x: 10, z: 0 }, 'road_2lane', terrain)!;
    const sSouth1 = roads.addRoad({ x: -40, z: 0 }, { x: -28, z: 12 }, { x: -15, z: 18 }, 'road_2lane', terrain)!;
    const sSouth2 = roads.addRoad({ x: -15, z: 18 }, { x: -2, z: 12 }, { x: 10, z: 0 }, 'road_2lane', terrain)!;

    // Disconnected island
    const sIsland = roads.addRoad({ x: -60, z: 40 }, { x: -45, z: 40 }, { x: -30, z: 40 }, 'road_2lane', terrain)!;

    const laneGraph = new LaneGraph();
    laneGraph.rebuild(roads);

    const startLane = laneGraph.lanesBySegment.get(sNorth1.segmentIds[0])![0];
    const goalSeg = sNorth2.segmentIds[0];
    const path = findLanePath(laneGraph, startLane, goalSeg);
    expect(path).not.toBeNull();
    expect(path!.length).toBeGreaterThanOrEqual(3);

    // Congest north2 heavily and verify route from sSouth1 still reaches sSouth2 cleanly
    for (const lId of laneGraph.lanesBySegment.get(sNorth2.segmentIds[0])!) {
      laneGraph.lanes.get(lId)!.congestion = 1.0;
    }
    const startSouth = laneGraph.lanesBySegment.get(sSouth1.segmentIds[0])![0];
    const altPath = findLanePath(laneGraph, startSouth, sSouth2.segmentIds[0]);
    expect(altPath).not.toBeNull();

    // Unreachable island
    const noPath = findLanePath(laneGraph, startLane, sIsland.segmentIds[0]);
    expect(noPath).toBeNull();
  });
});

describe('TrafficSystem integration', () => {
  it('spawns vehicles between R/C/I buildings, respects signals, and completes trips smoothly', () => {
    const world = new WorldState();
    expect(world.buildRoad({ x: -55, z: 0 }, { x: -20, z: 0 }, { x: 15, z: 0 }, 'road_2lane').ok).toBe(true);
    expect(world.buildRoad({ x: -20, z: -28 }, { x: -20, z: 0 }, { x: -20, z: 28 }, 'road_2lane').ok).toBe(true);

    // 4-way junction should produce an intersection signal
    expect(world.traffic.signals.size).toBe(1);

    world.paintZone({ x: -42, z: 0 }, 14, 'residential');
    world.paintZone({ x: 0, z: 0 }, 12, 'commercial');
    world.paintZone({ x: -20, z: 18 }, 12, 'industrial');

    world.setSpeed(4);
    let maxSeenVehicles = 0;
    for (let i = 0; i < 260; i++) {
      world.step(0.1);
      maxSeenVehicles = Math.max(maxSeenVehicles, world.traffic.vehicles.size);
      for (const v of world.traffic.vehicles.values()) {
        expect(Number.isFinite(v.x)).toBe(true);
        expect(Number.isFinite(v.z)).toBe(true);
        expect(Number.isFinite(v.angle)).toBe(true);
      }
    }

    expect(maxSeenVehicles).toBeGreaterThan(0);
    expect(world.traffic.completedTrips).toBeGreaterThan(0);
  });
});
