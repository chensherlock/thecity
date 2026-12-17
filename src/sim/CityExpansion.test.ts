import { describe, expect, it } from 'vitest';
import { TerrainData } from './TerrainData';
import { WorldState } from './WorldState';
import { closestPointOnQuadBezier, evalQuadBezierTangent } from './road/BezierMath';
import { isGroundRoadType } from './road/RoadElevation';
import { SERVICE_SPECS } from './services/ServiceTypes';
import { BUILDING_VARIANTS_PER_LEVEL, getBuildingStyleName } from './zoning/ZoneTypes';

function findDryPointNear(
  terrain: TerrainData,
  targetX = 0,
  targetZ = 0,
  radius = 35,
): { x: number; z: number } {
  for (let r = 0; r <= radius; r += 4) {
    const steps = r === 0 ? 1 : 12;
    for (let i = 0; i < steps; i++) {
      const ang = (i * Math.PI * 2) / steps;
      const x = targetX + Math.cos(ang) * r;
      const z = targetZ + Math.sin(ang) * r;
      if (terrain.isBuildable(x, z)) return { x, z };
    }
  }
  throw new Error('Could not find dry buildable point');
}

function findWaterfrontPair(terrain: TerrainData): Array<{ x: number; z: number }> {
  const spots: Array<{ x: number; z: number }> = [];
  const bound = terrain.halfSize - 24;
  for (let z = -bound; z <= bound; z += 8) {
    for (let x = -bound; x <= bound; x += 8) {
      const h = terrain.getHeightAt(x, z);
      if (h < terrain.waterLevel + 0.25) continue;
      if (terrain.getSlopeAt(x, z) >= 0.35) continue;
      if (!terrain.isNearWater(x, z, 22)) continue;
      if (spots.every((s) => Math.hypot(s.x - x, s.z - z) >= 36)) {
        spots.push({ x, z });
        if (spots.length >= 2) return spots;
      }
    }
  }
  return spots;
}

describe('Traffic deadlock breaker & actuated signals', () => {
  it('breaks long-stuck gridlocks or despawns frozen vehicles and switches empty green phases', () => {
    const world = new WorldState();
    world.terrain = new TerrainData(320, 42, 'plains');
    world.treasury = 200_000;

    // Cross intersection on plains
    expect(world.buildRoad({ x: -50, z: 0 }, { x: 0, z: 0 }, { x: 50, z: 0 }, 'road_2lane').ok).toBe(
      true,
    );
    expect(world.buildRoad({ x: 0, z: -50 }, { x: 0, z: 0 }, { x: 0, z: 50 }, 'road_2lane').ok).toBe(
      true,
    );

    const sig = Array.from(world.traffic.signals.values())[0];
    expect(sig).toBeDefined();

    // Pick a lane entering the intersection whose segment belongs to phase[1] (currently red)
    const waitingSegId = sig.phases[1]?.[0];
    expect(waitingSegId).toBeDefined();
    const waitLane = Array.from(world.traffic.laneGraph.lanes.values()).find(
      (l) => l.kind === 'segment' && l.segmentId === waitingSegId && l.toNodeId === sig.nodeId,
    )!;
    expect(waitLane).toBeDefined();

    const sLast = waitLane.samples[waitLane.samples.length - 1];
    world.traffic.vehicles.set('v_test_wait', {
      id: 'v_test_wait',
      kind: 'sedan',
      purpose: 'commute',
      colorIndex: 0,
      originBuildingId: 'b1',
      destBuildingId: 'b2',
      route: [waitLane.id],
      routeIndex: 0,
      distOnLane: Math.max(0, waitLane.length - 5),
      speed: 0,
      maxSpeed: 14,
      length: 3.4,
      passengers: 1,
      capacity: 4,
      state: 'waiting_signal',
      stuckSeconds: 0,
      ageSeconds: 0,
      x: sLast.x,
      y: sLast.y,
      z: sLast.z,
      angle: sLast.angle,
      prevX: sLast.x,
      prevY: sLast.y,
      prevZ: sLast.z,
      prevAngle: sLast.angle,
    });

    sig.activePhase = 0;
    sig.isYellow = false;
    sig.timer = 2.4;

    // Actuated signal yields empty active phase 0 immediately toward yellow -> phase 1
    world.traffic.tick(0.25, 1, world.roads, world.zones, world.services, world.terrain);
    expect(sig.isYellow).toBe(true);

    // Inject a vehicle stuck >10s in non-signal gridlock -> deadlock breaker accelerates it free
    world.traffic.vehicles.set('v_gridlock', {
      id: 'v_gridlock',
      kind: 'truck',
      purpose: 'freight',
      colorIndex: 1,
      originBuildingId: 'b1',
      destBuildingId: 'b2',
      route: [waitLane.id],
      routeIndex: 0,
      distOnLane: 1.0,
      speed: 0,
      maxSpeed: 11.5,
      length: 4.6,
      passengers: 0,
      capacity: 0,
      state: 'queued',
      stuckSeconds: 10.5,
      ageSeconds: 15,
      x: waitLane.samples[0].x,
      y: waitLane.samples[0].y,
      z: waitLane.samples[0].z,
      angle: waitLane.samples[0].angle,
      prevX: waitLane.samples[0].x,
      prevY: waitLane.samples[0].y,
      prevZ: waitLane.samples[0].z,
      prevAngle: waitLane.samples[0].angle,
    });
    // Inject an aged-out vehicle (>180s) -> failsafe despawn removes it cleanly
    world.traffic.vehicles.set('v_aged', {
      id: 'v_aged',
      kind: 'sedan',
      purpose: 'visit',
      colorIndex: 2,
      originBuildingId: 'b1',
      destBuildingId: 'b2',
      route: [waitLane.id],
      routeIndex: 0,
      distOnLane: 8.0,
      speed: 0,
      maxSpeed: 14,
      length: 3.4,
      passengers: 1,
      capacity: 4,
      state: 'queued',
      stuckSeconds: 5,
      ageSeconds: 180.5,
      x: waitLane.samples[0].x,
      y: waitLane.samples[0].y,
      z: waitLane.samples[0].z,
      angle: waitLane.samples[0].angle,
      prevX: waitLane.samples[0].x,
      prevY: waitLane.samples[0].y,
      prevZ: waitLane.samples[0].z,
      prevAngle: waitLane.samples[0].angle,
    });
    world.traffic.tick(0.4, 2, world.roads, world.zones, world.services, world.terrain);
    expect(world.traffic.vehicles.get('v_gridlock')?.speed ?? 0).toBeGreaterThan(1.0);
    expect(world.traffic.vehicles.has('v_aged')).toBe(false);
  });
});

describe('AI arterial 4-lane planning & anti-parallel grid', () => {
  it('avoids building parallel adjacent 2-lane roads and utilizes 4-lane avenues and in-place upgrades', () => {
    const world = new WorldState();
    world.configureNewCity({
      cityName: '智慧大道城',
      terrainType: 'plains',
      mapSize: 320,
      startingTreasury: 160_000,
      seed: 42,
    });

    world.setAIConfig({
      enabled: true,
      strategy: 'balanced',
      pace: 'fast',
      reserveBudget: 3000,
      allowTransit: true,
      allowTerraform: true,
      autoTax: true,
    });

    world.setSpeed(4);
    for (let i = 0; i < 220; i++) {
      world.step(0.1);
    }

    const groundSegs = Array.from(world.roads.segments.values()).filter((s) =>
      isGroundRoadType(s.type),
    );
    expect(groundSegs.some((s) => s.type === 'road_4lane')).toBe(true);

    // Ensure no two non-connected ground roads run closely parallel side-by-side
    for (let i = 0; i < groundSegs.length; i++) {
      for (let j = i + 1; j < groundSegs.length; j++) {
        const a = groundSegs[i];
        const b = groundSegs[j];
        if (
          a.startNodeId === b.startNodeId ||
          a.startNodeId === b.endNodeId ||
          a.endNodeId === b.startNodeId ||
          a.endNodeId === b.endNodeId
        ) {
          continue;
        }
        const na1 = world.roads.nodes.get(a.startNodeId)!;
        const na2 = world.roads.nodes.get(a.endNodeId)!;
        const midA = { x: (na1.x + na2.x) * 0.5, z: (na1.z + na2.z) * 0.5 };
        const curveB = world.roads.getSegmentCurve(b);
        const hit = closestPointOnQuadBezier(curveB.p0, curveB.p1, curveB.p2, midA, 12);
        const tanA = evalQuadBezierTangent(
          world.roads.getSegmentCurve(a).p0,
          world.roads.getSegmentCurve(a).p1,
          world.roads.getSegmentCurve(a).p2,
          0.5,
        );
        const tanB = evalQuadBezierTangent(curveB.p0, curveB.p1, curveB.p2, hit.t);
        const dot = Math.abs(tanA.x * tanB.x + tanA.z * tanB.z);
        if (dot > 0.85) {
          expect(Math.sqrt(hit.distSq)).toBeGreaterThanOrEqual(20);
        }
      }
    }

    // Verify direct in-place 2-lane -> 4-lane road upgrade API
    const twoLaneWorld = new WorldState();
    twoLaneWorld.terrain = new TerrainData(320, 42, 'plains');
    twoLaneWorld.treasury = 50_000;
    expect(
      twoLaneWorld.buildRoad({ x: -20, z: 0 }, { x: 0, z: 0 }, { x: 20, z: 0 }, 'road_2lane').ok,
    ).toBe(true);
    const seg = Array.from(twoLaneWorld.roads.segments.values())[0];
    const upg = twoLaneWorld.upgradeRoad(seg.id, 'road_4lane');
    expect(upg.ok).toBe(true);
    expect(twoLaneWorld.roads.segments.get(seg.id)?.type).toBe('road_4lane');
  });
});

describe('Ferry pier passenger boats, air traffic, water treatment & SimCity buildings', () => {
  it('places ferry piers, spawns passenger ferries routing to piers, and carries citizens', () => {
    const world = new WorldState();
    world.configureNewCity({
      cityName: '海港城',
      terrainType: 'island',
      mapSize: 320,
      startingTreasury: 300_000,
      seed: 42,
    });
    world.population = 120;

    const piers = findWaterfrontPair(world.terrain);
    expect(piers.length).toBeGreaterThanOrEqual(1);
    for (const p of piers) {
      const placed = world.placeService(p, 'ferry_pier');
      expect(placed.ok).toBe(true);
    }

    world.setSpeed(4);
    for (let i = 0; i < 160; i++) {
      world.boats.tick(0.25, i + 1, world.terrain, world.services, world.population);
    }

    const ferries = Array.from(world.boats.boats.values()).filter((b) => b.kind === 'ferry');
    expect(ferries.length).toBeGreaterThan(0);
    expect(world.boats.getActivePassengers()).toBeGreaterThan(0);
  });

  it('spawns helicopters & airplanes from helipads and airports and climbs to cruise altitude', () => {
    const world = new WorldState();
    world.terrain = new TerrainData(320, 42, 'plains');
    world.treasury = 400_000;
    world.population = 150;

    // Starter road near airport
    const center = findDryPointNear(world.terrain, 0, 0, 40);
    world.terrain.applyTerraform(center.x, center.z, 26, 'flatten', 1, 3.0);
    expect(
      world.buildRoad(
        { x: center.x - 24, z: center.z - 16 },
        { x: center.x, z: center.z - 16 },
        { x: center.x + 24, z: center.z - 16 },
        'road_4lane',
      ).ok,
    ).toBe(true);

    const apRes = world.placeService({ x: center.x, z: center.z + 7 }, 'airport');
    expect(apRes.ok).toBe(true);
    const hpRes = world.placeService({ x: center.x - 28, z: center.z - 32 }, 'helipad');
    expect(hpRes.ok).toBe(true);

    for (let t = 1; t <= 80; t++) {
      world.airTraffic.tick(0.25, t, world.terrain, world.services, world.zones, world.population);
    }

    const list = Array.from(world.airTraffic.aircraft.values());
    expect(list.some((a) => a.kind === 'helicopter')).toBe(true);
    expect(list.some((a) => a.kind === 'airplane')).toBe(true);
    expect(list.some((a) => a.y > a.groundY + 12)).toBe(true);
    expect(world.airTraffic.getActivePassengers()).toBeGreaterThan(0);
  });

  it('supports water treatment plant, SimCity civic landmarks, 6 variants per level, and v1 save round-trip', () => {
    const world = new WorldState();
    world.terrain = new TerrainData(320, 42, 'plains');
    world.treasury = 500_000;

    // Sculpt a clean coastal canal & broad flat civic district beside it
    world.terrain.applyTerraform(0, 0, 56, 'flatten', 1, world.terrain.waterLevel + 1.4);
    world.terrain.applyTerraform(0, 26, 16, 'water', 1);
    expect(
      world.buildRoad({ x: -34, z: -4 }, { x: 0, z: -4 }, { x: 34, z: -4 }, 'road_4lane').ok,
    ).toBe(true);

    const wtRes = world.placeService({ x: 0, z: 12 }, 'water_treatment');
    expect(wtRes.ok).toBe(true);
    expect(world.services.utilities.waterSupply).toBeGreaterThanOrEqual(
      25 + SERVICE_SPECS.water_treatment.waterOutput,
    );

    const schRes = world.placeService({ x: -24, z: -20 }, 'school');
    const uniRes = world.placeService({ x: 24, z: -20 }, 'university');
    const hospRes = world.placeService({ x: -20, z: 12 }, 'hospital');
    const stadRes = world.placeService({ x: 24, z: 16 }, 'stadium');
    const hallRes = world.placeService({ x: 0, z: -20 }, 'city_hall');

    expect(schRes.ok).toBe(true);
    expect(uniRes.ok).toBe(true);
    expect(hospRes.ok).toBe(true);
    expect(stadRes.ok).toBe(true);
    expect(hallRes.ok).toBe(true);

    const seg = Array.from(world.roads.segments.values())[0];
    const cov = world.services.segmentCoverage.get(seg.id)!;
    expect(cov.education).toBeGreaterThan(0.5);
    expect(cov.clinic).toBeGreaterThan(0.5);
    expect(cov.park).toBeGreaterThan(0.5);

    // All 3 zones x 3 levels expose 6 unique SimCity-inspired building variants
    expect(BUILDING_VARIANTS_PER_LEVEL).toBe(6);
    for (const z of ['residential', 'commercial', 'industrial'] as const) {
      for (const lvl of [1, 2, 3] as const) {
        const names = new Set<string>();
        for (let v = 0; v < BUILDING_VARIANTS_PER_LEVEL; v++) {
          names.add(getBuildingStyleName(z, lvl, v));
        }
        expect(names.size).toBe(6);
      }
    }

    // Save & reload preserves all new services & upgraded roads
    const saved = world.serialize();
    const restored = new WorldState();
    restored.deserialize(saved);
    expect(restored.services.buildings.size).toBe(world.services.buildings.size);
    expect(restored.services.utilities.waterSupply).toBe(world.services.utilities.waterSupply);
  });
});
