import { describe, expect, it } from 'vitest';
import { WorldState } from './WorldState';

describe('Lava downhill flow, Dome schedule & crowds, and Emergency vehicle repath/manual control', () => {
  it('flows lava slowly and strictly downhill, never uphill', () => {
    const world = new WorldState();
    world.configureNewCity({
      cityName: '火山測試城',
      terrainType: 'volcano',
      mapSize: 320,
      startingTreasury: 200000,
      seed: 19,
    });

    const dis = world.emergency.triggerDisaster('volcano_eruption', world);
    expect(dis.kind).toBe('volcano_eruption');
    expect(world.emergency.lavaFlows.length).toBeGreaterThan(0);

    // Tick 12 simulated seconds
    for (let i = 0; i < 120; i++) {
      world.emergency.tick(0.1, world);
    }

    let advancedStreams = 0;
    for (const stream of world.emergency.lavaFlows) {
      // Slower speed: 12s / 0.85s interval <= ~15 steps (+1 start node)
      expect(stream.nodes.length).toBeLessThanOrEqual(17);
      if (stream.nodes.length > 1) {
        advancedStreams += 1;
      }
      // Every consecutive node must not climb uphill
      for (let i = 1; i < stream.nodes.length; i++) {
        expect(stream.nodes[i].y).toBeLessThanOrEqual(stream.nodes[i - 1].y + 0.02);
      }
    }
    expect(advancedStreams).toBeGreaterThan(0);
  });

  it('keeps dome quiet at midnight, attracts crowds during events, and disperses crowds when event ends', () => {
    const world = new WorldState();
    world.configureNewCity({
      cityName: '巨蛋測試城',
      terrainType: 'plains',
      mapSize: 320,
      startingTreasury: 300000,
      seed: 7,
    });
    expect(world.buildRoad({ x: -60, z: 0 }, { x: 0, z: 0 }, { x: 60, z: 0 }, 'road_2lane').ok).toBe(true);
    expect(world.buildRoad({ x: 0, z: -50 }, { x: 0, z: 0 }, { x: 0, z: 50 }, 'road_2lane').ok).toBe(true);

    const domeRes = world.placeService({ x: 20, z: 20 }, 'dome');
    expect(domeRes.ok).toBe(true);
    const dome = domeRes.building!;

    // Midnight (02:00): should never start an event
    for (let i = 0; i < 50; i++) {
      world.services.tickDomeEvents(1.0, 2, 300);
    }
    expect(dome.domeEvent).toBe('none');
    expect(dome.domeCrowdPhase).toBe('idle');
    expect(dome.domeAttendance).toBe(0);

    // Daytime (14:00): event starts and attracts pedestrians
    for (let i = 0; i < 20; i++) {
      world.services.tickDomeEvents(1.0, 14, 300);
    }
    expect(dome.domeEvent).not.toBe('none');
    expect((dome.domeAttendance ?? 0)).toBeGreaterThan(0);

    for (let t = 0; t < 20; t++) {
      world.pedestrians.tick(0.2, t * 2, world.roads, world.zones, world.services, world.terrain);
    }
    const attendingCount = Array.from(world.pedestrians.pedestrians.values()).filter(
      (p) => p.domeId === dome.id && p.domeRole === 'attending',
    ).length;
    expect(attendingCount).toBeGreaterThan(0);

    // Night curfew (23:00): active event ends and crowds disperse (people leave)
    world.services.tickDomeEvents(1.0, 23, 300);
    expect(dome.domeEvent).toBe('none');
    expect(dome.domeCrowdPhase).toBe('dispersing');

    for (let t = 0; t < 10; t++) {
      world.pedestrians.tick(0.2, t * 2, world.roads, world.zones, world.services, world.terrain);
    }
    const leavingCount = Array.from(world.pedestrians.pedestrians.values()).filter(
      (p) => p.domeId === dome.id && p.domeRole === 'leaving',
    ).length;
    expect(leavingCount).toBeGreaterThan(0);
  });

  it('re-paths stuck police cars when connecting road is built and supports manual dispatch control', () => {
    const world = new WorldState();
    world.configureNewCity({
      cityName: '交通救援測試城',
      terrainType: 'plains',
      mapSize: 320,
      startingTreasury: 300000,
      seed: 7,
    });
    world.emergency.autoEventsEnabled = false;

    // Two disconnected road segments with a gap in the middle
    const leftRoad = world.buildRoad({ x: -70, z: 0 }, { x: -45, z: 0 }, { x: -20, z: 0 }, 'road_2lane');
    const rightRoad = world.buildRoad({ x: 20, z: 0 }, { x: 45, z: 0 }, { x: 70, z: 0 }, 'road_2lane');
    expect(leftRoad.ok).toBe(true);
    expect(rightRoad.ok).toBe(true);
    const leftSegId = world.roads.findSegmentNear({ x: -45, z: 0 }, 10)!.id;
    const rightSegId = world.roads.findSegmentNear({ x: 45, z: 0 }, 10)!.id;

    // Police station on the left road, hospital on the right road
    const policeStation = world.placeService({ x: -55, z: 14 }, 'police');
    const hospital = world.placeService({ x: 55, z: 14 }, 'hospital');
    expect(policeStation.ok).toBe(true);
    expect(hospital.ok).toBe(true);

    // Create an accident on the right road
    const inc = world.emergency.triggerIncident('accident', world);
    expect(inc).not.toBeNull();
    inc!.x = 50;
    inc!.z = 0;
    inc!.segmentId = rightSegId;
    inc!.policeOnScene = false;

    // Spawn a police car on the left dead-end road trying to reach the right road accident
    const policeVeh = world.traffic.dispatchEmergencyVehicle(
      'police_car',
      policeStation.building!,
      leftSegId,
      inc!.id,
      { x: inc!.x, z: inc!.z },
      world.roads,
    );
    expect(policeVeh).not.toBeNull();
    policeVeh!.destBuildingId = rightSegId;
    inc!.policeVehicleId = policeVeh!.id;

    // Advance until police car hits the dead-end at x = -20 (70m away from accident at x = 50)
    for (let i = 0; i < 60; i++) {
      world.traffic.tick(0.1, i, world.roads, world.zones, world.services, world.terrain);
      world.emergency.tick(0.1, world);
    }
    // Must NOT falsely mark on_scene while stuck 70m away
    expect(policeVeh!.state).toBe('queued');
    expect(inc!.policeOnScene).toBe(false);

    // Player builds the missing connecting road across the gap!
    const bridgeRoad = world.buildRoad({ x: -20, z: 0 }, { x: 0, z: 0 }, { x: 20, z: 0 }, 'road_2lane');
    expect(bridgeRoad.ok).toBe(true);

    // Police car should automatically re-path and resume moving!
    expect(policeVeh!.state).toBe('moving');
    expect(policeVeh!.route.length).toBeGreaterThan(1);

    // Tick so police car drives across the new road and reaches the accident scene
    for (let i = 0; i < 90; i++) {
      world.traffic.tick(0.1, i, world.roads, world.zones, world.services, world.terrain);
      world.emergency.tick(0.1, world);
    }
    expect(inc!.policeOnScene).toBe(true);

    // Test manual dispatch controls on a fresh accident
    const inc2 = world.emergency.triggerIncident('accident', world);
    expect(inc2).not.toBeNull();
    const ambCmd = world.emergency.manualCommandUnitToIncident(inc2!.id, 'ambulance', world);
    expect(ambCmd.ok).toBe(true);
    expect(ambCmd.vehicleId).toBeTruthy();

    const polCmd = world.emergency.manualCommandUnitToIncident(inc2!.id, 'police_car', world);
    expect(polCmd.ok).toBe(true);
    expect(polCmd.vehicleId).toBeTruthy();

    // Test manual point command for a police car
    const ptCmd = world.emergency.manualCommandVehicleToPoint(
      polCmd.vehicleId!,
      { x: 0, z: 0 },
      world,
    );
    expect(ptCmd.ok).toBe(true);
  });

  it('blocks both player and AI Mayor from building anywhere in the volcano crater-to-foot no-build zone', () => {
    const world = new WorldState();
    world.configureNewCity({
      cityName: '火山禁建區測試',
      terrainType: 'volcano',
      mapSize: 320,
      startingTreasury: 400000,
      seed: 19,
    });
    world.emergency.autoEventsEnabled = false;

    const peak = world.terrain.volcanoPeak!;
    expect(peak).not.toBeNull();
    const noBuildRadius = world.terrain.getVolcanoNoBuildRadius();
    expect(noBuildRadius).toBeGreaterThan(world.terrain.getVolcanoCraterRadius() + 30);

    // Player cannot build services or roads on the volcano slope / foot inside the no-build zone
    const slopePos = { x: peak.x - noBuildRadius * 0.6, z: peak.z + noBuildRadius * 0.4 };
    expect(world.terrain.isInVolcanoNoBuildZone(slopePos.x, slopePos.z)).toBe(true);
    expect(world.terrain.isBuildable(slopePos.x, slopePos.z)).toBe(false);
    const playerSvc = world.placeService(slopePos, 'park');
    expect(playerSvc.ok).toBe(false);
    const playerRoad = world.buildRoad(
      { x: slopePos.x - 10, z: slopePos.z },
      slopePos,
      { x: slopePos.x + 10, z: slopePos.z },
      'road_2lane',
    );
    expect(playerRoad.ok).toBe(false);

    // AI Mayor also stays completely outside the volcano no-build zone
    world.ai.setConfig({ enabled: true, pace: 'fast', strategy: 'balanced' });
    for (let i = 0; i < 60; i++) {
      world.stepAINow();
    }

    expect(world.roads.segments.size).toBeGreaterThan(0);
    for (const s of world.services.buildings.values()) {
      expect(Math.hypot(s.x - peak.x, s.z - peak.z)).toBeGreaterThanOrEqual(noBuildRadius);
    }
    for (const lot of world.zones.lots.values()) {
      if (lot.zone !== 'none') {
        expect(Math.hypot(lot.x - peak.x, lot.z - peak.z)).toBeGreaterThanOrEqual(noBuildRadius);
      }
    }
  });

  it('makes water tower storage-only, supports desalination/well/moisture collector, and adds desert oasis', () => {
    const world = new WorldState();
    world.configureNewCity({
      cityName: '沙漠綠洲城',
      terrainType: 'desert',
      mapSize: 320,
      startingTreasury: 300000,
      seed: 12,
    });

    // Desert terrain has a real oasis lagoon below waterLevel + green oasis halo
    const oasis = world.terrain.oasisCenter;
    expect(oasis).not.toBeNull();
    expect(world.terrain.getHeightAt(oasis!.x, oasis!.z)).toBeLessThan(world.terrain.waterLevel);
    expect(world.terrain.getOasisFactor(oasis!.x + oasis!.radius, oasis!.z)).toBeGreaterThan(0.5);

    // Use flat buildable city center away from the oasis
    const dryX = 12;
    const dryZ = -12;
    expect(world.buildRoad({ x: dryX - 20, z: dryZ }, { x: dryX, z: dryZ }, { x: dryX + 20, z: dryZ }, 'road_2lane').ok).toBe(true);

    const baseWaterSupply = world.services.utilities.waterSupply;

    // 1) Water tower only stores water, does NOT generate water
    const tower = world.placeService({ x: dryX - 12, z: dryZ + 12 }, 'water');
    expect(tower.ok).toBe(true);
    expect(world.services.utilities.waterSupply).toBe(baseWaterSupply);
    expect(world.services.utilities.waterStorage).toBeGreaterThan(0);

    // 2) Desalination plant requires water/sea nearby (fails inland)
    const inlandDesal = world.placeService({ x: dryX, z: dryZ + 14 }, 'desalination_plant');
    expect(inlandDesal.ok).toBe(false);

    // 3) Groundwater well generates water
    const well = world.placeService({ x: dryX + 12, z: dryZ + 12 }, 'water_well');
    expect(well.ok).toBe(true);
    const afterWellSupply = world.services.utilities.waterSupply;
    expect(afterWellSupply).toBeGreaterThan(baseWaterSupply);

    // 4) Moisture collector generates water anywhere
    const collector = world.placeService({ x: dryX, z: dryZ - 12 }, 'moisture_collector');
    expect(collector.ok).toBe(true);
    expect(world.services.utilities.waterSupply).toBeGreaterThan(afterWellSupply);

    // 5) Boats must NEVER spawn inside the desert oasis
    for (let t = 0; t < 30; t++) {
      world.boats.tick(0.2, t * 10, world.terrain, world.services, 200, world.roads);
    }
    expect(world.boats.boats.size).toBe(0);
  });

  it('supports enlarged footprints for airport/dome and places surface & multi-story parking lots', () => {
    const world = new WorldState();
    world.configureNewCity({
      cityName: '大型設施與停車場測試城',
      terrainType: 'plains',
      mapSize: 320,
      startingTreasury: 500000,
      seed: 7,
    });
    expect(world.buildRoad({ x: -80, z: 0 }, { x: 0, z: 0 }, { x: 80, z: 0 }, 'road_4lane').ok).toBe(true);

    // Surface parking lot & multi-story parking garage
    const surfacePkg = world.placeService({ x: -55, z: 14 }, 'parking_lot');
    const garagePkg = world.placeService({ x: -35, z: 14 }, 'parking_garage');
    expect(surfacePkg.ok).toBe(true);
    expect(garagePkg.ok).toBe(true);
    expect(surfacePkg.building?.size).toBe(12.0);
    expect(garagePkg.building?.size).toBe(11.2);

    // Enlarged airport (size 28) and dome (size 24)
    const domeRes = world.placeService({ x: 5, z: 22 }, 'dome');
    const airportRes = world.placeService({ x: 50, z: 24 }, 'airport');
    expect(domeRes.ok).toBe(true);
    expect(airportRes.ok).toBe(true);
    expect(domeRes.building?.size).toBe(24.0);
    expect(airportRes.building?.size).toBe(28.0);

    // Live parking simulation: cars visibly park in stalls and drive in/out of parking lots & garages
    const lot = surfacePkg.building!;
    const garage = garagePkg.building!;
    expect((lot.parkedCars?.length ?? 0)).toBeGreaterThan(0);
    expect((garage.parkedCars?.length ?? 0)).toBeGreaterThan(0);
    const initialServed = (lot.parkingServed ?? 0) + (garage.parkingServed ?? 0);

    let sawEntering = false;
    let sawExiting = false;
    for (let t = 0; t < 240; t++) {
      world.traffic.tick(0.1, t, world.roads, world.zones, world.services, world.terrain);
      for (const v of world.traffic.vehicles.values()) {
        if (v.parkingManeuver?.mode === 'entering') sawEntering = true;
        if (v.parkingManeuver?.mode === 'exiting') sawExiting = true;
      }
    }
    expect(sawEntering).toBe(true);
    expect(sawExiting).toBe(true);
    expect((lot.parkingServed ?? 0) + (garage.parkingServed ?? 0)).toBeGreaterThan(initialServed);
  });

  it('limits lots to 2 rows along roads, keeps ramp pedestrians on deck, and applies distinct bridge style traits', () => {
    const world = new WorldState();
    world.configureNewCity({
      cityName: '橋梁匝道測試城',
      terrainType: 'plains',
      mapSize: 320,
      startingTreasury: 400000,
      seed: 7,
    });
    expect(world.buildRoad({ x: -60, z: 0 }, { x: 0, z: 0 }, { x: 60, z: 0 }, 'road_2lane').ok).toBe(true);

    // 1) All generated lots must stay within 2 rows of the road (max lateral offset <= ~22m)
    expect(world.zones.lots.size).toBeGreaterThan(0);
    for (const lot of world.zones.lots.values()) {
      expect(Math.abs(lot.z)).toBeLessThanOrEqual(22);
    }

    // 2) Distinct bridge styles have different speeds & clearances
    expect(world.buildRoad({ x: -50, z: 30 }, { x: -10, z: 30 }, { x: 30, z: 30 }, 'road_bridge', 4, 'suspension').ok).toBe(true);
    expect(world.buildRoad({ x: -50, z: 50 }, { x: -10, z: 50 }, { x: 30, z: 50 }, 'road_bridge', 4, 'covered_timber').ok).toBe(true);
    const suspSeg = world.roads.findSegmentNear({ x: -10, z: 30 }, 6)!;
    const timbSeg = world.roads.findSegmentNear({ x: -10, z: 50 }, 6)!;
    world.traffic.syncWithRoads(world.roads, world.terrain);
    const suspLane = world.traffic.laneGraph.lanes.get(world.traffic.laneGraph.lanesBySegment.get(suspSeg.id)![0])!;
    const timbLane = world.traffic.laneGraph.lanes.get(world.traffic.laneGraph.lanesBySegment.get(timbSeg.id)![0])!;
    expect(suspLane.speedLimit).toBeGreaterThan(timbLane.speedLimit);

    // 3) Custom curved ramp can be built freely
    expect(world.buildRoad({ x: 30, z: 30 }, { x: 48, z: 24 }, { x: 55, z: 8 }, 'road_ramp').ok).toBe(true);
  });

  it('smooths sharp road-to-road junctions into C1-continuous curves', () => {
    const world = new WorldState();
    world.configureNewCity({
      cityName: '路口修順測試城',
      terrainType: 'plains',
      mapSize: 320,
      startingTreasury: 300000,
      seed: 7,
    });

    // Build a sharp 90-degree L-corner meeting at (0, 0)
    expect(world.buildRoad({ x: -40, z: 0 }, { x: -20, z: 0 }, { x: 0, z: 0 }, 'road_2lane').ok).toBe(true);
    expect(world.buildRoad({ x: 0, z: 0 }, { x: 0, z: 20 }, { x: 0, z: 40 }, 'road_2lane').ok).toBe(true);

    const smoothRes = world.smoothRoadJunctionAt({ x: 0, z: 0 });
    expect(smoothRes.ok).toBe(true);
    expect(smoothRes.degree).toBe(2);

    const junctionNode = world.roads.nodes.get(smoothRes.nodeId!)!;
    // Node should relax inward toward (-20, 20)
    expect(junctionNode.x).toBeLessThan(-1);
    expect(junctionNode.z).toBeGreaterThan(1);

    // Connected segments' tangents at the junction should now align smoothly (dot product > 0.7)
    const connected = world.roads.getConnectedSegments(junctionNode.id);
    expect(connected.length).toBe(2);
    const [segA, segB] = connected;
    const tanInX = junctionNode.x - segA.control.x;
    const tanInZ = junctionNode.z - segA.control.z;
    const tanOutX = segB.control.x - junctionNode.x;
    const tanOutZ = segB.control.z - junctionNode.z;
    const dot =
      (tanInX * tanOutX + tanInZ * tanOutZ) /
      (Math.hypot(tanInX, tanInZ) * Math.hypot(tanOutX, tanOutZ));
    expect(dot).toBeGreaterThan(0.7);
  });

  it('auto-fixes nearby roads and junctions with a single click away from the node', () => {
    const world = new WorldState();
    world.configureNewCity({
      cityName: '一鍵修路測試城',
      terrainType: 'plains',
      mapSize: 320,
      startingTreasury: 300000,
      seed: 13,
    });

    // Build a sharp 90-degree corner at (0, 0) plus a kinked control point
    expect(world.buildRoad({ x: -40, z: 0 }, { x: -20, z: 18 }, { x: 0, z: 0 }, 'road_2lane').ok).toBe(true);
    expect(world.buildRoad({ x: 0, z: 0 }, { x: 0, z: 20 }, { x: 0, z: 40 }, 'road_2lane').ok).toBe(true);

    // Click near the road area (NOT directly on node (0,0))
    const res = world.smoothRoadJunctionAt({ x: -12, z: 8 });
    expect(res.ok).toBe(true);
    expect(res.updatedCount).toBeGreaterThan(0);
    expect(res.smoothedNodes).toBeGreaterThanOrEqual(1);
  });

  it('auto-road repair merges close overlapping nodes, deduplicates parallel segments, and prunes micro stubs', () => {
    const world = new WorldState();
    world.configureNewCity({
      cityName: '拓撲修路測試城',
      terrainType: 'plains',
      mapSize: 320,
      startingTreasury: 300000,
      seed: 23,
    });

    // Inject a realistic messy cluster matching real save defects:
    // - n_1 & n_2 only 1.2m apart (micro-node)
    // - s_dup1 & s_dup2 parallel duplicate segments between n_1 and n_3
    // - n_stub a 4.5m dead-end stub sticking out of n_1
    world.roads.loadSnapshot(
      [
        { id: 'n_1', x: 0, z: 0, elevation: 1 },
        { id: 'n_2', x: 1.2, z: 0.4, elevation: 1 },
        { id: 'n_3', x: 30, z: 0, elevation: 1 },
        { id: 'n_4', x: -30, z: 0, elevation: 1 },
        { id: 'n_stub', x: 0, z: 4.5, elevation: 1 },
      ],
      [
        { id: 's_1', startNodeId: 'n_4', endNodeId: 'n_1', control: { x: -15, z: 0 }, type: 'road_4lane', length: 30 },
        { id: 's_micro', startNodeId: 'n_1', endNodeId: 'n_2', control: { x: 0.6, z: 0.2 }, type: 'road_4lane', length: 1.26 },
        { id: 's_dup1', startNodeId: 'n_2', endNodeId: 'n_3', control: { x: 15, z: 2 }, type: 'road_4lane', length: 29.0 },
        { id: 's_dup2', startNodeId: 'n_3', endNodeId: 'n_1', control: { x: 15, z: -2 }, type: 'road_4lane', length: 30.3 },
        { id: 's_stub', startNodeId: 'n_1', endNodeId: 'n_stub', control: { x: 0, z: 2.25 }, type: 'road_2lane', length: 4.5 },
      ],
    );

    const res = world.smoothRoadJunctionAt({ x: 2, z: 1 });
    expect(res.ok).toBe(true);
    expect(res.mergedNodes).toBeGreaterThanOrEqual(1);
    expect(res.removedSegments).toBeGreaterThanOrEqual(3); // micro + dup + stub
    // Resulting road between (-30,0) and (30,0) should have no duplicates, no micro-nodes, no tiny stub
    expect(world.roads.nodes.has('n_stub')).toBe(false);
    expect(world.roads.segments.size).toBeLessThanOrEqual(2);
  });

  it('supports modular airport components (runway, terminal, tower) and spawns aircraft from runway', () => {
    const world = new WorldState();
    world.configureNewCity({
      cityName: '模組機場測試城',
      terrainType: 'plains',
      mapSize: 320,
      startingTreasury: 500000,
      seed: 19,
    });

    // Build a road for the terminal (terminal requires road, runway & tower do not)
    expect(world.buildRoad({ x: -60, z: 0 }, { x: -20, z: 0 }, { x: 20, z: 0 }, 'road_4lane').ok).toBe(true);

    const terminalRes = world.placeService({ x: -10, z: 18 }, 'airport_terminal');
    expect(terminalRes.ok).toBe(true);

    const towerRes = world.placeService({ x: 35, z: 30 }, 'airport_tower');
    expect(towerRes.ok).toBe(true);

    const runwayRes = world.placeService({ x: 0, z: 55 }, 'airport_runway');
    expect(runwayRes.ok).toBe(true);
    expect(runwayRes.building?.foundationDepth).toBeGreaterThan(0);
    // Runway deck must stay strictly above terrain along its entire 60m length (no buried/cut-off ends)
    for (let dz = -28; dz <= 28; dz += 7) {
      const h = world.terrain.getHeightAt(runwayRes.building!.x, runwayRes.building!.z + dz);
      expect(runwayRes.building!.y).toBeGreaterThan(h);
    }

    // Tick AirTrafficSystem so it spawns airplanes operating from the modular airport_runway
    for (let i = 0; i < 40; i++) {
      world.airTraffic.tick(0.5, i * 0.5, world.terrain, world.services);
    }
    const airplanes = Array.from(world.airTraffic.aircraft.values()).filter((a) => a.kind === 'airplane');
    expect(airplanes.length).toBeGreaterThan(0);
    expect(airplanes.some((a) => a.homeServiceId === runwayRes.building?.id)).toBe(true);

    // Simulate a full aligned approach -> flare -> runway rollout -> parked stop without teleporting
    const plane = airplanes[0];
    plane.phase = 'landing';
    plane.phaseTimer = 0;
    plane.x = runwayRes.building!.x + Math.sin(runwayRes.building!.angle) * -95;
    plane.z = runwayRes.building!.z + Math.cos(runwayRes.building!.angle) * -95;
    plane.y = runwayRes.building!.y + 18;
    plane.angle = runwayRes.building!.angle;
    plane.speed = 22;

    let sawRollout = false;
    let reachedParked = false;
    let maxStepJump = 0;
    for (let i = 0; i < 240; i++) {
      const prevX = plane.x;
      const prevZ = plane.z;
      world.airTraffic.tick(0.1, i, world.terrain, world.services);
      const jump = Math.hypot(plane.x - prevX, plane.z - prevZ);
      if (jump > maxStepJump) maxStepJump = jump;
      const current = world.airTraffic.aircraft.get(plane.id)!;
      if (current.phase === 'landing' && current.phaseTimer >= 2) sawRollout = true;
      if (current.phase === 'parked') {
        reachedParked = true;
        break;
      }
    }
    expect(sawRollout).toBe(true);
    expect(reachedParked).toBe(true);
    expect(maxStepJump).toBeLessThan(3.5);
  });
});
