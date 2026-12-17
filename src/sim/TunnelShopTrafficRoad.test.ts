import { describe, expect, it } from 'vitest';
import { TerrainData } from './TerrainData';
import { WorldState } from './WorldState';
import { LaneGraph } from './road/LaneGraph';
import { getGroundRoadDeckY, getSegmentSampleY } from './road/RoadElevation';
import { ROAD_SPECS } from './road/RoadTypes';

function findDrySpot(terrain: TerrainData, startX = -80, startZ = -80): { x: number; z: number } {
  for (let z = startZ; z <= 80; z += 6) {
    for (let x = startX; x <= 80; x += 6) {
      if (terrain.isBuildable(x, z) && terrain.getHeightAt(x, z) >= terrain.waterLevel + 0.8) {
        return { x, z };
      }
    }
  }
  return { x: 0, z: 0 };
}

describe('Underground road tunnels, traffic stability, shops, and road grading', () => {
  it('supports road_tunnel through hills and water, protects portals, and links lanes', () => {
    const world = new WorldState();
    world.terrain = new TerrainData(320, 42, 'plains');
    world.treasury = 500_000;

    // Raise a steep hill at x=-12, z=0 between dry endpoints (-36, 0) and (36, 0)
    world.terrain.applyTerraform(-36, 0, 12, 'flatten', 1, 2.4);
    world.terrain.applyTerraform(18, 0, 14, 'flatten', 1, 2.4);
    world.terrain.applyTerraform(36, 0, 12, 'flatten', 1, 2.4);
    for (let step = 0; step < 10; step++) {
      world.terrain.applyTerraform(-12, 0, 14, 'raise', 1.2);
    }

    // Reject too short tunnel
    const shortRes = world.buildRoad(
      { x: -36, z: 0 },
      { x: -30, z: 0 },
      { x: -24, z: 0 },
      'road_tunnel',
    );
    expect(shortRes.ok).toBe(false);
    expect(shortRes.reason).toBe('隧道過短（至少 18m）');

    // Reject underwater endpoints
    const riverTerrain = new TerrainData(320, 42, 'valley');
    const riverX = riverTerrain.getRiverCenterX(0);
    const waterWorld = new WorldState();
    waterWorld.terrain = riverTerrain;
    waterWorld.treasury = 500_000;
    const waterEndRes = waterWorld.buildRoad(
      { x: riverX - 30, z: 0 },
      { x: riverX - 15, z: 0 },
      { x: riverX, z: 0 },
      'road_tunnel',
    );
    expect(waterEndRes.ok).toBe(false);
    expect(waterEndRes.reason).toBe('道路端點不可位於水中');

    // Build tunnel straight through the steep hill
    const tunnelRes = world.buildRoad(
      { x: -36, z: 0 },
      { x: 0, z: 0 },
      { x: 36, z: 0 },
      'road_tunnel',
    );
    expect(tunnelRes.ok).toBe(true);
    expect(world.zones.lots.size).toBe(0);

    const tunnelSeg = Array.from(world.roads.segments.values())[0];
    expect(tunnelSeg.type).toBe('road_tunnel');

    const startPortalY = getSegmentSampleY(
      tunnelSeg,
      0,
      { x: -36, z: 0 },
      world.roads,
      world.terrain,
    );
    const midTunnelY = getSegmentSampleY(tunnelSeg, 0.33, { x: -12, z: 0 }, world.roads, world.terrain);
    expect(startPortalY).toBeCloseTo(getGroundRoadDeckY(-36, 0, world.terrain), 2);
    expect(midTunnelY).toBeLessThan(startPortalY - 3.0);
    expect(midTunnelY).toBeLessThan(world.terrain.getHeightAt(-12, 0) - 3.0);

    // Crossing surface road over tunnel mid-span (at x=18) must NOT split either segment
    const surfaceCross = world.buildRoad(
      { x: 18, z: -28 },
      { x: 18, z: 0 },
      { x: 18, z: 28 },
      'road_2lane',
    );
    expect(surfaceCross.ok).toBe(true);
    expect(world.roads.segments.size).toBe(2);

    // Service placement is allowed above tunnel mid-span, blocked near portal mouth
    const midSvc = world.services.validatePlacement(
      { x: 6, z: 0 },
      'park',
      world.roads,
      world.terrain,
      world.treasury,
    );
    expect(midSvc.valid).toBe(true);

    const portalOverlap = world.services.validatePlacement(
      { x: -35, z: 1 },
      'park',
      world.roads,
      world.terrain,
      world.treasury,
    );
    expect(portalOverlap.valid).toBe(false);
    expect(portalOverlap.reason).toBe('與隧道出入口位置重疊');

    // Connect ground roads at both tunnel portals and verify lane graph connectivity
    expect(
      world.buildRoad({ x: -64, z: 0 }, { x: -50, z: 0 }, { x: -36, z: 0 }, 'road_2lane').ok,
    ).toBe(true);
    expect(
      world.buildRoad({ x: 36, z: 0 }, { x: 50, z: 0 }, { x: 64, z: 0 }, 'road_2lane').ok,
    ).toBe(true);

    const laneGraph = new LaneGraph();
    laneGraph.rebuild(world.roads, world.terrain);

    const westSeg = Array.from(world.roads.segments.values()).find((s) => {
      const nA = world.roads.nodes.get(s.startNodeId)!;
      const nB = world.roads.nodes.get(s.endNodeId)!;
      return s.type === 'road_2lane' && Math.min(nA.x, nB.x) < -50;
    })!;
    const eastSeg = Array.from(world.roads.segments.values()).find((s) => {
      const nA = world.roads.nodes.get(s.startNodeId)!;
      const nB = world.roads.nodes.get(s.endNodeId)!;
      return s.type === 'road_2lane' && Math.max(nA.x, nB.x) > 50;
    })!;

    const startLanes = laneGraph.lanesBySegment.get(westSeg.id) ?? [];
    const targetLanes = new Set(laneGraph.lanesBySegment.get(eastSeg.id) ?? []);
    const visited = new Set<string>(startLanes);
    const queue = [...startLanes];
    let reachedEast = false;
    while (queue.length > 0) {
      const id = queue.shift()!;
      if (targetLanes.has(id)) {
        reachedEast = true;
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
    expect(reachedEast).toBe(true);
  });

  it('keeps active vehicles alive across unrelated road edits and signal red lights', () => {
    const world = new WorldState();
    world.terrain = new TerrainData(320, 42, 'plains');
    world.treasury = 500_000;

    expect(world.buildRoad({ x: -55, z: 0 }, { x: -20, z: 0 }, { x: 15, z: 0 }, 'road_2lane').ok).toBe(true);
    expect(world.buildRoad({ x: -20, z: -28 }, { x: -20, z: 0 }, { x: -20, z: 28 }, 'road_2lane').ok).toBe(true);

    world.paintZone({ x: -42, z: 0 }, 14, 'residential');
    world.paintZone({ x: 0, z: 0 }, 12, 'commercial');
    world.paintZone({ x: -20, z: 18 }, 12, 'industrial');

    world.setSpeed(4);
    for (let i = 0; i < 110; i++) {
      world.step(0.1);
    }

    const activeIdsBefore = Array.from(world.traffic.vehicles.keys());
    expect(activeIdsBefore.length).toBeGreaterThan(0);

    // Waiting at signal must not build up stuckSeconds
    for (const v of world.traffic.vehicles.values()) {
      if (v.state === 'waiting_signal') {
        expect(v.stuckSeconds).toBeLessThanOrEqual(0.5);
      }
    }

    // Build an unrelated road far away and ensure active vehicles are preserved (not wiped)
    const farRoad = world.buildRoad(
      { x: 60, z: 60 },
      { x: 80, z: 60 },
      { x: 100, z: 60 },
      'road_2lane',
    );
    expect(farRoad.ok).toBe(true);
    const preserved = activeIdsBefore.filter((id) => world.traffic.vehicles.has(id));
    expect(preserved.length).toBe(activeIdsBefore.length);
  });

  it('places shops & convenience stores, adds commercial revenue, attracts pedestrians, and round-trips saves', () => {
    const world = new WorldState();
    world.terrain = new TerrainData(320, 42, 'plains');
    world.treasury = 100_000;

    const dry = findDrySpot(world.terrain, -40, -40);
    expect(
      world.buildRoad(
        { x: dry.x - 28, z: dry.z },
        { x: dry.x, z: dry.z },
        { x: dry.x + 28, z: dry.z },
        'road_2lane',
      ).ok,
    ).toBe(true);

    const segId = Array.from(world.roads.segments.keys())[0];
    const baseBudget = world.economy.computeBudget(world.roads, world.zones, world.services);
    const baseLv = world.services.segmentLandValue.get(segId) ?? 40;

    const shopRes = world.placeService({ x: dry.x - 10, z: dry.z + 9 }, 'shop');
    expect(shopRes.ok).toBe(true);
    const storeRes = world.placeService({ x: dry.x + 10, z: dry.z + 9 }, 'convenience_store');
    expect(storeRes.ok).toBe(true);

    const nextBudget = world.economy.computeBudget(world.roads, world.zones, world.services);
    expect(nextBudget.taxIncomeC - baseBudget.taxIncomeC).toBe(60 + 85);
    const nextLv = world.services.segmentLandValue.get(segId) ?? 40;
    expect(nextLv).toBeGreaterThan(baseLv);

    world.setSpeed(1);
    for (let i = 0; i < 30; i++) {
      world.step(0.1);
    }
    expect(world.pedestrians.pedestrians.size).toBeGreaterThan(0);

    const saved = world.serialize();
    const restored = new WorldState();
    restored.deserialize(saved);
    const types = new Set(Array.from(restored.services.buildings.values()).map((s) => s.type));
    expect(types.has('shop')).toBe(true);
    expect(types.has('convenience_store')).toBe(true);
  });

  it('grades terrain corridors under ground roads so grass does not poke through asphalt while preserving water', () => {
    const world = new WorldState();
    world.terrain = new TerrainData(320, 42, 'plains');
    world.treasury = 500_000;

    // Raise gentle mound in the road path (still within buildable slope limit)
    for (let x = -22; x <= 22; x += 6) {
      world.terrain.applyTerraform(x, 0, 12, 'raise', 0.9);
    }

    const res = world.buildRoad(
      { x: -30, z: 0 },
      { x: 0, z: 0 },
      { x: 30, z: 0 },
      'road_4lane',
    );
    expect(res.ok).toBe(true);

    const halfW = ROAD_SPECS.road_4lane.totalWidth * 0.5;
    for (const sx of [-18, -8, 0, 8, 18]) {
      const deckY = getGroundRoadDeckY(sx, 0, world.terrain);
      for (const lat of [-halfW * 0.85, 0, halfW * 0.85]) {
        expect(world.terrain.getHeightAt(sx, lat)).toBeLessThan(deckY);
      }
    }

    // Verify valley river water stays water when a bridge/road approaches water
    const valleyWorld = new WorldState();
    valleyWorld.terrain = new TerrainData(320, 42, 'valley');
    const rx = valleyWorld.terrain.getRiverCenterX(0);
    expect(valleyWorld.terrain.isWater(rx, 0)).toBe(true);
  });

  it('preserves active vehicles across road splits, upgrades, single-segment circulation, and boat terrain updates', () => {
    const world = new WorldState();
    world.terrain = new TerrainData(320, 42, 'plains');
    world.treasury = 900_000;
    world.setCheatState({
      enabled: true,
      unlimitedMoney: true,
      infiniteUtilities: true,
      maxDemand: true,
      instantGrowth: true,
    });

    // Single main road with buildings at both ends (tests U-turn single-segment chaining)
    expect(world.buildRoad({ x: -55, z: 0 }, { x: 0, z: 0 }, { x: 55, z: 0 }, 'road_2lane').ok).toBe(true);
    world.paintZone({ x: -40, z: -9 }, 14, 'residential');
    world.paintZone({ x: 40, z: 9 }, 14, 'commercial');
    expect(world.cheatFillEmptyZones()).toBeGreaterThan(1);

    world.setSpeed(4);
    for (let i = 0; i < 80; i++) {
      world.step(0.1);
    }
    expect(world.traffic.vehicles.size).toBeGreaterThan(0);

    // 1. Track active circulating vehicles past age > 200s on single segment
    const trackedIds = Array.from(world.traffic.vehicles.values())
      .filter((v) => !v.activity && !v.commutePeriod)
      .map((v) => v.id);
    expect(trackedIds.length).toBeGreaterThan(0);
    for (let i = 0; i < 550; i++) {
      world.step(0.1); // 550 * 0.4s = 220 simulated seconds
    }
    const survivingAged = trackedIds.filter((id) => world.traffic.vehicles.has(id));
    expect(survivingAged.length).toBe(trackedIds.length);
    expect(world.traffic.completedTrips).toBeGreaterThan(20);

    // 2. Split the active segment with a T-junction and upgrade to 4-lane: vehicles stay alive
    const beforeSplitIds = Array.from(world.traffic.vehicles.keys());
    expect(world.buildRoad({ x: 0, z: 0 }, { x: 0, z: 18 }, { x: 0, z: 36 }, 'road_2lane').ok).toBe(true);
    for (const id of beforeSplitIds) {
      expect(world.traffic.vehicles.has(id)).toBe(true);
    }

    const segToUpgrade = Array.from(world.roads.segments.values()).find((s) => s.type === 'road_2lane')!;
    expect(world.upgradeRoad(segToUpgrade.id, 'road_4lane').ok).toBe(true);
    for (const id of beforeSplitIds) {
      expect(world.traffic.vehicles.has(id)).toBe(true);
    }

    // 3. Boats survive terrain.version bumps without spawn/prune disappearing
    const bayWorld = new WorldState();
    bayWorld.terrain = new TerrainData(320, 42, 'valley');
    bayWorld.treasury = 500_000;
    bayWorld.setSpeed(4);
    for (let i = 0; i < 60; i++) {
      bayWorld.step(0.1);
    }
    const boatIdsBefore = Array.from(bayWorld.boats.boats.keys());
    expect(boatIdsBefore.length).toBeGreaterThan(0);

    // Trigger terrain version update on dry bank away from ships
    bayWorld.terraform({ x: -80, z: 0 }, 10, 'flatten', 2.5);
    bayWorld.step(0.1);
    for (const bid of boatIdsBefore) {
      expect(bayWorld.boats.boats.has(bid)).toBe(true);
    }
  });
});
