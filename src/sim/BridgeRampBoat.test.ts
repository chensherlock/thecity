import { describe, expect, it } from 'vitest';
import { TerrainData } from './TerrainData';
import { WorldState } from './WorldState';
import { LaneGraph } from './road/LaneGraph';
import {
  getElevatedDeckY,
  getGroundRoadDeckY,
  getNodeDeckY,
  getSegmentSampleY,
} from './road/RoadElevation';
import { BoatSystem } from './traffic/BoatSystem';

function isDryRect(
  terrain: TerrainData,
  minX: number,
  maxX: number,
  minZ: number,
  maxZ: number,
  minClearance = 0.45,
): boolean {
  for (let z = minZ; z <= maxZ; z += 4) {
    for (let x = minX; x <= maxX; x += 4) {
      if (terrain.getHeightAt(x, z) < terrain.waterLevel + minClearance) {
        return false;
      }
    }
  }
  return true;
}

function findDryCenter(terrain: TerrainData): { cx: number; cz: number } {
  const half = terrain.halfSize - 60;
  for (let cz = -half; cz <= half; cz += 6) {
    for (let cx = -half; cx <= half; cx += 6) {
      if (isDryRect(terrain, cx - 42, cx + 42, cz - 30, cz + 10)) {
        return { cx, cz };
      }
    }
  }
  throw new Error('Could not find dry buildable patch on plains terrain');
}

function findWaterSpanOnValley(terrain: TerrainData): {
  start: { x: number; z: number };
  end: { x: number; z: number };
} {
  const half = terrain.halfSize - 24;
  // Scan both X-aligned and Z-aligned spans
  for (let z = -half; z <= half; z += 6) {
    for (let x1 = -half; x1 <= half - 24; x1 += 6) {
      if (terrain.getHeightAt(x1, z) < terrain.waterLevel + 0.4) continue;
      for (let x2 = x1 + 24; x2 <= Math.min(half, x1 + 190); x2 += 6) {
        if (terrain.getHeightAt(x2, z) < terrain.waterLevel + 0.4) continue;
        const mx = (x1 + x2) * 0.5;
        if (terrain.isWater(mx, z)) {
          return { start: { x: x1, z }, end: { x: x2, z } };
        }
      }
    }
  }
  for (let x = -half; x <= half; x += 6) {
    for (let z1 = -half; z1 <= half - 24; z1 += 6) {
      if (terrain.getHeightAt(x, z1) < terrain.waterLevel + 0.4) continue;
      for (let z2 = z1 + 24; z2 <= Math.min(half, z1 + 190); z2 += 6) {
        if (terrain.getHeightAt(x, z2) < terrain.waterLevel + 0.4) continue;
        const mz = (z1 + z2) * 0.5;
        if (terrain.isWater(x, mz)) {
          return { start: { x, z: z1 }, end: { x, z: z2 } };
        }
      }
    }
  }
  throw new Error('Could not find suitable water crossing on terrain');
}

describe('Bridge, Ramp, and Boat Systems', () => {
  it('connects ground road to elevated viaduct via road_ramp without lowering elevated nodes and links vehicle lanes', () => {
    const world = new WorldState();
    world.terrain = new TerrainData(320, 42, 'plains');
    world.treasury = 500_000;

    const { cx, cz } = findDryCenter(world.terrain);

    // Ground 2-lane road at z = cz - 26
    const r1 = world.buildRoad(
      { x: cx - 40, z: cz - 26 },
      { x: cx, z: cz - 26 },
      { x: cx + 40, z: cz - 26 },
      'road_2lane',
    );
    expect(r1.ok).toBe(true);

    // Elevated highway running parallel at z = cz
    const r2 = world.buildRoad(
      { x: cx - 40, z: cz },
      { x: cx, z: cz },
      { x: cx + 40, z: cz },
      'road_elevated',
    );
    expect(r2.ok).toBe(true);

    // Connect ground road mid-span up to elevated road mid-span using road_ramp
    const rampStart = { x: cx - 10, z: cz - 26 };
    const rampEnd = { x: cx + 10, z: cz };
    const rampRes = world.buildRoad(
      rampStart,
      { x: cx, z: cz - 13 },
      rampEnd,
      'road_ramp',
    );
    expect(rampRes.ok).toBe(true);

    // Ground node stays at ground road deck Y, elevated junction node stays at elevated Y
    const groundSnap = world.roads.findSnapTarget(rampStart, { roadType: 'road_2lane' });
    const elevatedSnap = world.roads.findSnapTarget(rampEnd, { roadType: 'road_elevated' });
    expect(groundSnap.kind).toBe('node');
    expect(elevatedSnap.kind).toBe('node');

    const gNodeObj = world.roads.nodes.get(groundSnap.nodeId!)!;
    const eNodeObj = world.roads.nodes.get(elevatedSnap.nodeId!)!;
    const expectedGroundY = getGroundRoadDeckY(gNodeObj.x, gNodeObj.z, world.terrain);
    const expectedElevatedY = getElevatedDeckY(eNodeObj.x, eNodeObj.z, world.terrain);

    expect(getNodeDeckY(groundSnap.nodeId!, world.roads, world.terrain)).toBeCloseTo(
      expectedGroundY,
      2,
    );
    expect(getNodeDeckY(elevatedSnap.nodeId!, world.roads, world.terrain)).toBeGreaterThan(
      expectedGroundY + 4.5,
    );
    expect(getNodeDeckY(elevatedSnap.nodeId!, world.roads, world.terrain)).toBeCloseTo(
      expectedElevatedY,
      2,
    );

    // Build LaneGraph and verify BFS path reaches elevated lanes from ground lanes via the ramp
    const laneGraph = new LaneGraph();
    laneGraph.rebuild(world.roads, world.terrain);

    const groundSeg = Array.from(world.roads.segments.values()).find(
      (s) => s.type === 'road_2lane',
    )!;
    const elevatedSeg = Array.from(world.roads.segments.values()).find(
      (s) => s.type === 'road_elevated',
    )!;
    const startLanes = laneGraph.lanesBySegment.get(groundSeg.id) ?? [];
    const targetLanes = new Set(laneGraph.lanesBySegment.get(elevatedSeg.id) ?? []);
    expect(startLanes.length).toBeGreaterThan(0);
    expect(targetLanes.size).toBeGreaterThan(0);

    const visited = new Set<string>(startLanes);
    const queue = [...startLanes];
    let reachedElevated = false;
    while (queue.length > 0) {
      const id = queue.shift()!;
      if (targetLanes.has(id)) {
        reachedElevated = true;
        break;
      }
      const lane = laneGraph.lanes.get(id);
      if (!lane) continue;
      for (const nxt of lane.outgoing) {
        if (!visited.has(nxt)) {
          visited.add(nxt);
          queue.push(nxt);
        }
      }
    }
    expect(reachedElevated).toBe(true);
  });

  it('supports long-span landmark bridge arches over water without creating zoning lots', () => {
    // Verify long span (>140m) draft validation on dry endpoints
    const plains = new TerrainData(320, 42, 'plains');
    const draftStart = { x: -80, z: 0 };
    const draftEnd = { x: 80, z: 0 };
    plains.applyTerraform(draftStart.x, draftStart.z, 8, 'flatten', 1, 3.0);
    plains.applyTerraform(draftEnd.x, draftEnd.z, 8, 'flatten', 1, 3.0);

    const world = new WorldState();
    world.terrain = plains;
    world.treasury = 500_000;
    const longDraft = world.roads.validateDraft(
      draftStart,
      { x: 0, z: 0 },
      draftEnd,
      'road_bridge',
      plains,
      500_000,
    );
    expect(longDraft.valid).toBe(true);
    expect(longDraft.length).toBeCloseTo(160, 0);

    // Verify actual water crossing on valley terrain + no zoning lots
    const valley = new TerrainData(320, 42, 'valley');
    world.terrain = valley;
    const span = findWaterSpanOnValley(valley);
    const res = world.buildRoad(
      span.start,
      { x: (span.start.x + span.end.x) * 0.5, z: (span.start.z + span.end.z) * 0.5 },
      span.end,
      'road_bridge',
    );
    expect(res.ok).toBe(true);

    const bridgeSeg = Array.from(world.roads.segments.values())[0];
    expect(bridgeSeg.type).toBe('road_bridge');

    const midPt = {
      x: (span.start.x + span.end.x) * 0.5,
      z: (span.start.z + span.end.z) * 0.5,
    };
    const midY = getSegmentSampleY(bridgeSeg, 0.5, midPt, world.roads, valley);
    expect(midY).toBeGreaterThan(valley.waterLevel + 3.5);

    // Landmark bridges must not generate roadside zoning lots
    expect(world.zones.lots.size).toBe(0);
  });

  it('spawns and navigates boats smoothly on open water in valley and island terrains', () => {
    for (const preset of ['valley', 'island'] as const) {
      const terrain = new TerrainData(320, 42, preset);
      const boats = new BoatSystem();

      for (let t = 1; t <= 40; t++) {
        boats.tick(0.25, t, terrain);
      }

      expect(boats.boats.size).toBeGreaterThan(0);
      for (const b of boats.boats.values()) {
        expect(terrain.isWater(b.x, b.z)).toBe(true);
        expect(b.speed).toBeGreaterThan(0);
      }
    }
  });
});
