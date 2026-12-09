import { describe, expect, it } from 'vitest';
import { TerrainData } from '../TerrainData';
import { WorldState } from '../WorldState';
import { RoadGraph } from './RoadGraph';

describe('RoadGraph', () => {
  const terrain = new TerrainData(320, 42);

  it('adds straight and curved segments with accurate length', () => {
    const graph = new RoadGraph();
    const res1 = graph.addRoad({ x: -20, z: 0 }, { x: 0, z: 0 }, { x: 20, z: 0 }, 'road_2lane', terrain);
    expect(res1).not.toBeNull();
    expect(res1!.totalLength).toBeCloseTo(40, 1);
    expect(graph.segments.size).toBe(1);
    expect(graph.nodes.size).toBe(2);

    const res2 = graph.addRoad({ x: -20, z: 20 }, { x: 0, z: 40 }, { x: 20, z: 20 }, 'road_4lane', terrain);
    expect(res2).not.toBeNull();
    expect(res2!.totalLength).toBeGreaterThan(40);
    expect(graph.segments.size).toBe(2);
  });

  it('snaps to existing nodes within snap radius', () => {
    const graph = new RoadGraph();
    graph.addRoad({ x: 0, z: 0 }, { x: 15, z: 0 }, { x: 30, z: 0 }, 'road_2lane', terrain);
    const snap = graph.findSnapTarget({ x: 31.5, z: 1.0 });
    expect(snap.kind).toBe('node');
    expect(snap.point.x).toBe(30);
    expect(snap.point.z).toBe(0);
  });

  it('splits an existing segment when snapping mid-span (T-junction)', () => {
    const graph = new RoadGraph();
    graph.addRoad({ x: -20, z: 0 }, { x: 0, z: 0 }, { x: 20, z: 0 }, 'road_2lane', terrain);
    expect(graph.segments.size).toBe(1);

    const res = graph.addRoad({ x: 0, z: 0 }, { x: 0, z: 12 }, { x: 0, z: 24 }, 'road_2lane', terrain);
    expect(res).not.toBeNull();
    expect(graph.segments.size).toBe(3);
    expect(graph.nodes.size).toBe(4);

    // One node should have degree 3 (the T-junction)
    const degrees = Array.from(graph.nodes.keys()).map((id) => graph.getConnectedSegments(id).length);
    expect(degrees).toContain(3);
  });

  it('automatically creates a 4-way intersection when crossing an existing road', () => {
    const graph = new RoadGraph();
    graph.addRoad({ x: -25, z: 0 }, { x: 0, z: 0 }, { x: 25, z: 0 }, 'road_2lane', terrain);
    graph.addRoad({ x: 0, z: -25 }, { x: 0, z: 0 }, { x: 0, z: 25 }, 'road_4lane', terrain);

    expect(graph.segments.size).toBe(4);
    expect(graph.nodes.size).toBe(5);
    const degrees = Array.from(graph.nodes.keys()).map((id) => graph.getConnectedSegments(id).length);
    expect(degrees).toContain(4);
  });

  it('cleans up orphaned nodes and merges collinear degree-2 straight segments on remove', () => {
    const graph = new RoadGraph();
    graph.addRoad({ x: -20, z: 0 }, { x: 0, z: 0 }, { x: 20, z: 0 }, 'road_2lane', terrain);
    const branch = graph.addRoad({ x: 0, z: 0 }, { x: 0, z: 12 }, { x: 0, z: 24 }, 'road_2lane', terrain)!;

    expect(graph.segments.size).toBe(3);
    graph.removeSegment(branch.segmentIds[0]);

    // Degree-2 straight node at (0,0) should merge back into 1 segment and 2 nodes
    expect(graph.segments.size).toBe(1);
    expect(graph.nodes.size).toBe(2);
  });
});

describe('WorldState road economy integration', () => {
  it('deducts treasury on build, blocks underwater endpoints, and refunds 50% on bulldoze', () => {
    const world = new WorldState();
    const initial = world.treasury;

    const okRes = world.buildRoad({ x: -15, z: 0 }, { x: 0, z: 0 }, { x: 15, z: 0 }, 'road_2lane');
    expect(okRes.ok).toBe(true);
    expect(world.treasury).toBe(initial - okRes.cost);
    expect(world.roads.segments.size).toBe(1);

    const riverX = world.terrain.getRiverCenterX(0);
    const waterRes = world.buildRoad(
      { x: 0, z: 0 },
      { x: riverX * 0.5, z: 0 },
      { x: riverX, z: 0 },
      'road_2lane',
    );
    expect(waterRes.ok).toBe(false);
    expect(waterRes.reason).toBe('道路端點不可位於水中');

    const segId = Array.from(world.roads.segments.keys())[0];
    const bulldoze = world.bulldozeSegment(segId);
    expect(bulldoze.ok).toBe(true);
    expect(world.treasury).toBe(initial - okRes.cost + bulldoze.refund);
    expect(world.roads.segments.size).toBe(0);
  });
});
