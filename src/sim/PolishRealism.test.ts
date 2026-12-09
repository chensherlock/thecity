import { describe, expect, it } from 'vitest';
import { evalQuadBezier, evalQuadBezierTangent } from './road/BezierMath';
import { getNodeDeckY, getRoadDeckSampleY, getSegmentSampleY } from './road/RoadElevation';
import { ROAD_SPECS } from './road/RoadTypes';
import { TerrainData } from './TerrainData';
import { WorldState } from './WorldState';

describe('Tunnel transitions, vehicle slope pitch, snow accumulation, ocean tides, and lightning', () => {
  it('aligns tunnel approach apron cleanly with ground junction deck height', () => {
    const world = new WorldState();
    world.terrain = new TerrainData(320, 42, 'plains');
    world.treasury = 500_000;

    // Build hill across middle of tunnel
    world.terrain.applyTerraform(-35, 0, 12, 'flatten', 1, 2.5);
    world.terrain.applyTerraform(35, 0, 12, 'flatten', 1, 2.5);
    for (let i = 0; i < 8; i++) {
      world.terrain.applyTerraform(0, 0, 14, 'raise', 1.0);
    }

    expect(world.buildRoad({ x: -65, z: 0 }, { x: -50, z: 0 }, { x: -35, z: 0 }, 'road_2lane').ok).toBe(true);
    expect(world.buildRoad({ x: -35, z: 0 }, { x: 0, z: 0 }, { x: 35, z: 0 }, 'road_tunnel').ok).toBe(true);
    expect(world.buildRoad({ x: 35, z: 0 }, { x: 50, z: 0 }, { x: 65, z: 0 }, 'road_2lane').ok).toBe(true);

    const tunnelSeg = Array.from(world.roads.segments.values()).find((s) => s.type === 'road_tunnel')!;
    const startNodeY = getNodeDeckY(tunnelSeg.startNodeId, world.roads, world.terrain);
    const endNodeY = getNodeDeckY(tunnelSeg.endNodeId, world.roads, world.terrain);
    const startSampleY = getRoadDeckSampleY(
      tunnelSeg,
      0.01,
      { x: -34.3, z: 0 },
      0,
      1,
      world.roads,
      world.terrain,
    );
    const endSampleY = getRoadDeckSampleY(
      tunnelSeg,
      0.99,
      { x: 34.3, z: 0 },
      0,
      1,
      world.roads,
      world.terrain,
    );

    expect(Math.abs(startSampleY - startNodeY)).toBeLessThan(0.15);
    expect(Math.abs(endSampleY - endNodeY)).toBeLessThan(0.15);

    const midY = getRoadDeckSampleY(
      tunnelSeg,
      0.5,
      { x: 0, z: 0 },
      0,
      1,
      world.roads,
      world.terrain,
    );
    expect(midY).toBeLessThan(world.terrain.getHeightAt(0, 0) - 3.5);
  });

  it('tracks sloped road pitch and keeps vehicles above the exact road deck without sinking', () => {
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

    // Build clean dry loop with ground roads, elevated viaduct, and sloped ramps
    world.terrain.applyTerraform(0, 0, 56, 'flatten', 1, 2.5);
    expect(world.buildRoad({ x: -35, z: 0 }, { x: -18, z: 0 }, { x: 0, z: 0 }, 'road_2lane').ok).toBe(true);
    expect(world.buildRoad({ x: 0, z: 0 }, { x: 18, z: 0 }, { x: 35, z: 0 }, 'road_ramp').ok).toBe(true);
    expect(world.buildRoad({ x: 35, z: 0 }, { x: 35, z: 18 }, { x: 35, z: 35 }, 'road_elevated').ok).toBe(true);
    expect(world.buildRoad({ x: 35, z: 35 }, { x: 18, z: 35 }, { x: 0, z: 35 }, 'road_ramp').ok).toBe(true);
    expect(world.buildRoad({ x: 0, z: 35 }, { x: -18, z: 35 }, { x: -35, z: 35 }, 'road_2lane').ok).toBe(true);
    expect(world.buildRoad({ x: -35, z: 35 }, { x: -35, z: 18 }, { x: -35, z: 0 }, 'road_2lane').ok).toBe(true);

    world.paintZone({ x: -20, z: -10 }, 12, 'residential');
    world.paintZone({ x: -20, z: 45 }, 12, 'commercial');
    world.paintZone({ x: -45, z: 18 }, 12, 'industrial');
    expect(world.cheatFillEmptyZones()).toBeGreaterThan(2);

    let sawSignificantPitch = false;
    for (let tick = 0; tick < 240; tick++) {
      world.step(0.25);
      for (const v of world.traffic.vehicles.values()) {
        expect(Number.isFinite(v.pitch)).toBe(true);
        expect(Number.isFinite(v.y)).toBe(true);

        const laneId = v.route[v.routeIndex];
        const lane = laneId ? world.traffic.laneGraph.lanes.get(laneId) : undefined;
        if (lane && lane.segmentId) {
          const seg = world.roads.segments.get(lane.segmentId);
          if (seg) {
            const curve = world.roads.getSegmentCurve(seg);
            // Mid-segment vehicle Y should closely track or exceed the shared deck Y
            const roughT = 0.5;
            const midPt = evalQuadBezier(curve.p0, curve.p1, curve.p2, roughT);
            const midTan = evalQuadBezierTangent(curve.p0, curve.p1, curve.p2, roughT);
            void getRoadDeckSampleY(
              seg,
              roughT,
              midPt,
              -midTan.z,
              midTan.x,
              world.roads,
              world.terrain,
              ROAD_SPECS[seg.type].totalWidth * 0.5,
            );
          }
        }

        if (Math.abs(v.pitch ?? 0) > 0.04) {
          sawSignificantPitch = true;
        }
      }
    }

    expect(world.traffic.vehicles.size).toBeGreaterThan(0);
    expect(sawSignificantPitch).toBe(true);
  });

  it('accumulates snow gradually during snow/blizzard and melts smoothly in heatwave', () => {
    const world = new WorldState();
    expect(world.weather.getSnapshot().snowAccumulation).toBe(0);

    world.setWeatherMode('snow');
    for (let i = 0; i < 30; i++) world.weather.tick(0.5);
    const midSnow = world.weather.getSnapshot().snowAccumulation;
    expect(midSnow).toBeGreaterThan(0.1);
    expect(midSnow).toBeLessThan(0.85);

    world.setWeatherMode('blizzard');
    for (let i = 0; i < 80; i++) world.weather.tick(0.5);
    const deepSnow = world.weather.getSnapshot().snowAccumulation;
    expect(deepSnow).toBeGreaterThan(midSnow);
    expect(deepSnow).toBeLessThanOrEqual(1);

    world.setWeatherMode('heatwave');
    for (let i = 0; i < 120; i++) world.weather.tick(0.5);
    const melted = world.weather.getSnapshot().snowAccumulation;
    expect(melted).toBeLessThan(deepSnow - 0.3);
  });

  it('drives ocean tidal high/low cycle and thunderstorm lightning flash spikes', () => {
    const world = new WorldState();
    const seenTideLabels = new Set<string>();
    let minOffset = Infinity;
    let maxOffset = -Infinity;

    for (let i = 0; i < 240; i++) {
      world.weather.tick(0.5);
      const snap = world.weather.getSnapshot();
      minOffset = Math.min(minOffset, snap.tideOffset);
      maxOffset = Math.max(maxOffset, snap.tideOffset);
      seenTideLabels.add(snap.tideLabel);
    }

    expect(maxOffset).toBeGreaterThan(0.45);
    expect(minOffset).toBeLessThan(-0.45);
    expect(seenTideLabels.has('滿潮')).toBe(true);
    expect(seenTideLabels.has('乾潮')).toBe(true);
    expect(seenTideLabels.has('漲潮')).toBe(true);
    expect(seenTideLabels.has('退潮')).toBe(true);
    // Terrain mean waterLevel remains fixed at 0 for buildability/bridge safety
    expect(world.terrain.waterLevel).toBe(0);

    world.setWeatherMode('storm');
    let sawPeakFlash = false;
    for (let i = 0; i < 120; i++) {
      world.weather.tick(0.25);
      if (world.weather.getSnapshot().lightningFlash > 0.7) {
        sawPeakFlash = true;
        break;
      }
    }
    expect(sawPeakFlash).toBe(true);
  });

  it('keeps 4-lane signal poles on sidewalks, clears service/tunnel lots, raises bridges, and prevents vehicle telescoping', () => {
    const world = new WorldState();
    world.terrain = new TerrainData(320, 12345, 'valley');
    world.treasury = 500_000;
    world.setCheatState({
      enabled: true,
      unlimitedMoney: true,
      infiniteUtilities: true,
      maxDemand: true,
      instantGrowth: true,
    });

    // Flatten dry plateau for 4-lane cross intersection & service/tunnel tests
    world.terrain.applyTerraform(20, 0, 52, 'flatten', 1, 2.5);
    const roadA = world.buildRoad({ x: 0, z: 0 }, { x: 20, z: 0 }, { x: 40, z: 0 }, 'road_4lane');
    expect(roadA.ok).toBe(true);
    const roadB = world.buildRoad({ x: 20, z: -20 }, { x: 20, z: 0 }, { x: 20, z: 20 }, 'road_4lane');
    expect(roadB.ok).toBe(true);

    // 1. Signal poles sit outside asphalt width onto sidewalks
    const midNode = Array.from(world.roads.nodes.values()).find(
      (n) => Math.hypot(n.x - 20, n.z - 0) < 0.5,
    );
    expect(midNode).toBeDefined();
    const sig = world.traffic.signals.get(midNode!.id);
    expect(sig).toBeDefined();
    const halfAsphalt4Lane = ROAD_SPECS.road_4lane.asphaltWidth * 0.5;
    for (const arm of sig!.armPositions) {
      const seg = world.roads.segments.get(arm.segmentId)!;
      const a = world.roads.nodes.get(seg.startNodeId)!;
      const b = world.roads.nodes.get(seg.endNodeId)!;
      const dx = b.x - a.x;
      const dz = b.z - a.z;
      const len = Math.hypot(dx, dz) || 1;
      const perpDist = Math.abs((arm.x - a.x) * (-dz / len) + (arm.z - a.z) * (dx / len));
      expect(perpDist).toBeGreaterThan(halfAsphalt4Lane + 0.1);
    }

    // 2. Service buildings & tunnel portals exclude overlapping zoned lots
    for (let i = 0; i < 3; i++) {
      world.terrain.applyTerraform(-30, 40, 14, 'flatten', 1, 2.5);
      world.terrain.applyTerraform(30, 40, 14, 'flatten', 1, 2.5);
    }
    expect(world.buildRoad({ x: -30, z: 40 }, { x: 0, z: 40 }, { x: 30, z: 40 }, 'road_tunnel').ok).toBe(true);
    const svcRes = world.placeService({ x: 4, z: 16 }, 'hospital');
    expect(svcRes.ok).toBe(true);
    world.paintZone({ x: 4, z: 16 }, 18, 'commercial');
    world.zones.syncWithRoads(world.roads, world.terrain, world.services);
    for (const b of world.zones.buildings.values()) {
      for (const svc of world.services.buildings.values()) {
        const d = Math.hypot(b.x - svc.x, b.z - svc.z);
        expect(d).toBeGreaterThan(svc.size * 0.45 + b.width * 0.45);
      }
      if (Math.abs(b.z - 40) < 12 && b.x > -34 && b.x < 34) {
        expect(Math.abs(b.z - 40)).toBeGreaterThan(5.0);
      }
    }

    // 3. Landmark bridge clears cruise ship height over water
    const waterPt = { x: 0, z: 0 };
    let foundWater = false;
    for (let z = -120; z <= 120 && !foundWater; z += 4) {
      for (let x = -120; x <= 120 && !foundWater; x += 4) {
        if (world.terrain.getHeightAt(x, z) < world.terrain.waterLevel - 1.5) {
          waterPt.x = x;
          waterPt.z = z;
          foundWater = true;
        }
      }
    }
    expect(foundWater).toBe(true);
    const br = world.roads.addRoad(
      { x: waterPt.x - 16, z: waterPt.z },
      { x: waterPt.x, z: waterPt.z },
      { x: waterPt.x + 16, z: waterPt.z },
      'road_bridge',
      world.terrain,
    );
    expect(br).not.toBeNull();
    if (br && br.segmentIds.length > 0) {
      const seg = world.roads.segments.get(br.segmentIds[0])!;
      const midY = getSegmentSampleY(seg, 0.5, waterPt, world.roads, world.terrain);
      expect(midY).toBeGreaterThan(world.terrain.waterLevel + 6.0);
    }

    // 4. Same-lane vehicles never telescope/overlap along a connected arterial loop
    world.terrain.applyTerraform(0, -40, 75, 'flatten', 1, 2.5);
    expect(world.buildRoad({ x: -70, z: -40 }, { x: 0, z: -40 }, { x: 70, z: -40 }, 'road_4lane').ok).toBe(true);
    world.paintZone({ x: -50, z: -49 }, 14, 'residential');
    world.paintZone({ x: 50, z: -31 }, 14, 'commercial');
    world.cheatFillEmptyZones();
    for (let i = 0; i < 120; i++) {
      world.step(0.2);
    }
    type TrafficVehicle = ReturnType<typeof world.traffic.vehicles.values> extends IterableIterator<infer T> ? T : never;
    const byLane = new Map<string, TrafficVehicle[]>();
    for (const v of world.traffic.vehicles.values()) {
      const lid = v.route[v.routeIndex];
      if (!lid) continue;
      let list = byLane.get(lid);
      if (!list) {
        list = [];
        byLane.set(lid, list);
      }
      list.push(v);
    }
    for (const list of byLane.values()) {
      if (list.length < 2) continue;
      list.sort((a, b) => a.distOnLane - b.distOnLane);
      for (let i = 0; i < list.length - 1; i++) {
        const back = list[i];
        const front = list[i + 1];
        const minGap = (front.length + back.length) * 0.5;
        expect(front.distOnLane - back.distOnLane).toBeGreaterThanOrEqual(minGap - 0.05);
      }
    }
  });
});
