import { describe, expect, it } from 'vitest';
import { WorldState } from './WorldState';
import { getSegmentBridgeClearance, isTunnelRoadType } from './road/RoadElevation';
import { evalQuadBezier } from './road/BezierMath';
import { BOAT_AIR_DRAFT } from './traffic/BoatSystem';

describe('Flooding, mountain tunnels, high-tide closures, disasters, desalination/well, bridge height & passengers', () => {
  it('blocks vehicles & pedestrians on flooded surface roads and lowers happiness', () => {
    const world = new WorldState();
    world.configureNewCity({
      cityName: '暴雨積水城',
      terrainType: 'plains',
      mapSize: 320,
      startingTreasury: 300000,
      seed: 12,
    });

    expect(world.buildRoad({ x: -50, z: 0 }, { x: 0, z: 0 }, { x: 50, z: 0 }, 'road_2lane').ok).toBe(true);
    world.paintZone({ x: -20, z: 0 }, 16, 'residential');
    world.paintZone({ x: 20, z: 0 }, 16, 'commercial');
    world.placeService({ x: -45, z: 12 }, 'power_solar');
    world.placeService({ x: 45, z: 12 }, 'water_well');
    world.cheatFillEmptyZones();

    world.setSpeed(4);
    for (let i = 0; i < 60; i++) world.step(0.1);
    const baseHappiness = world.happiness;
    const seg = Array.from(world.roads.segments.values())[0];

    // Add deep rainwater puddles along the road segment
    for (let t = 0.2; t <= 0.8; t += 0.1) {
      const p = evalQuadBezier({ x: -50, z: 0 }, { x: 0, z: 0 }, { x: 50, z: 0 }, t);
      world.surfaceWater.addWaterAt(p.x, p.z, 0.48, world.terrain);
    }
    world.recomputeFloodStatus();
    expect(world.floodedSegments.has(seg.id)).toBe(true);
    expect(world.getSnapshot().floodedRoadCount).toBeGreaterThan(0);

    // Step simulation while keeping storm puddles topped up
    world.setWeatherMode('storm');
    for (let i = 0; i < 40; i++) {
      world.surfaceWater.addWaterAt(0, 0, 0.35, world.terrain);
      world.step(0.1);
    }
    expect(world.happiness).toBeLessThan(baseHappiness);

    // No pedestrian stays walking on a flooded road
    for (const p of world.pedestrians.pedestrians.values()) {
      expect(world.floodedSegments.has(p.segmentId)).toBe(false);
    }
  });

  it('builds mountain-piercing tunnels (road_mountain_tunnel) and blocks underground/mountain tunnels when flooded', () => {
    const world = new WorldState();
    world.configureNewCity({
      cityName: '山岳隧道城',
      terrainType: 'hills',
      mapSize: 320,
      startingTreasury: 400000,
      seed: 42,
    });

    const mtnBuilt = world.buildRoad(
      { x: -70, z: -20 },
      { x: 0, z: -20 },
      { x: 70, z: -20 },
      'road_mountain_tunnel',
    );
    expect(mtnBuilt.ok).toBe(true);

    const undBuilt = world.buildRoad(
      { x: -60, z: 25 },
      { x: 0, z: 25 },
      { x: 60, z: 25 },
      'road_tunnel',
    );
    expect(undBuilt.ok).toBe(true);

    const tunnels = Array.from(world.roads.segments.values()).filter((s) => isTunnelRoadType(s.type));
    expect(tunnels.length).toBe(2);
    const undSeg = tunnels.find((s) => s.type === 'road_tunnel')!;

    // Flood underground tunnel above threshold (0.28m)
    world.surfaceWater.setTunnelDepth(undSeg.id, 0.36);
    world.recomputeFloodStatus();
    expect(world.floodedSegments.get(undSeg.id)?.reason).toBe('tunnel_flood');
    expect(world.getSnapshot().floodedTunnelCount).toBeGreaterThanOrEqual(1);
  });

  it('closes coastal ground roads submerged by high tide / storm surge', () => {
    const world = new WorldState();
    world.configureNewCity({
      cityName: '海島漲潮城',
      terrainType: 'island',
      mapSize: 320,
      startingTreasury: 300000,
      seed: 42,
    });

    // Scan island shoreline along cardinal/diagonal tangents for a low coastal road <= waterLevel + 2.1m
    let coastalSeg: { start: { x: number; z: number }; end: { x: number; z: number } } | null = null;
    const offsets = [
      { dx: 24, dz: 0 },
      { dx: 0, dz: 24 },
      { dx: 18, dz: 18 },
      { dx: 18, dz: -18 },
    ];
    for (let z = -110; z <= 110 && !coastalSeg; z += 4) {
      for (let x = -110; x <= 110 && !coastalSeg; x += 4) {
        const h0 = world.terrain.getHeightAt(x, z);
        if (h0 < world.terrain.waterLevel + 0.4 || h0 > world.terrain.waterLevel + 2.1) continue;
        for (const off of offsets) {
          const x1 = x + off.dx;
          const z1 = z + off.dz;
          const h1 = world.terrain.getHeightAt(x1, z1);
          const hm = world.terrain.getHeightAt((x + x1) * 0.5, (z + z1) * 0.5);
          if (
            h1 >= world.terrain.waterLevel + 0.4 &&
            h1 <= world.terrain.waterLevel + 2.1 &&
            hm >= world.terrain.waterLevel + 0.35 &&
            world.roads.validateDraft(
              { x, z },
              { x: (x + x1) * 0.5, z: (z + z1) * 0.5 },
              { x: x1, z: z1 },
              'road_2lane',
              world.terrain,
              300000,
            ).valid
          ) {
            coastalSeg = { start: { x, z }, end: { x: x1, z: z1 } };
            break;
          }
        }
      }
    }

    expect(coastalSeg).not.toBeNull();
    if (!coastalSeg) return;

    const res = world.buildRoad(
      coastalSeg.start,
      {
        x: (coastalSeg.start.x + coastalSeg.end.x) * 0.5,
        z: (coastalSeg.start.z + coastalSeg.end.z) * 0.5,
      },
      coastalSeg.end,
      'road_2lane',
    );
    expect(res.ok).toBe(true);
    const seg = Array.from(world.roads.segments.values())[0];

    world.weather.setStormSurgeTarget(2.6);
    world.setSpeed(4);
    for (let i = 0; i < 40; i++) world.step(0.1);
    world.recomputeFloodStatus();

    const flood = world.floodedSegments.get(seg.id);
    expect(flood).toBeDefined();
    expect(flood?.reason).toBe('tide');
  });

  it('dispatches fire trucks, ambulances, and police cars for fires, accidents, crimes, and disasters', () => {
    const world = new WorldState();
    world.configureNewCity({
      cityName: '應急防災城',
      terrainType: 'plains',
      mapSize: 320,
      startingTreasury: 400000,
      seed: 7,
    });

    expect(world.buildRoad({ x: -75, z: 0 }, { x: 0, z: 0 }, { x: 75, z: 0 }, 'road_2lane').ok).toBe(true);
    world.paintZone({ x: 38, z: 0 }, 16, 'residential');
    world.paintZone({ x: 58, z: 0 }, 16, 'commercial');
    expect(world.placeService({ x: -55, z: 11 }, 'fire').ok).toBe(true);
    expect(world.placeService({ x: -25, z: 14 }, 'hospital').ok).toBe(true);
    expect(world.placeService({ x: 5, z: 11 }, 'police').ok).toBe(true);
    world.cheatFillEmptyZones();

    world.triggerIncident('fire');
    world.triggerIncident('accident');
    world.triggerIncident('crime');
    expect(world.emergency.incidents.size).toBe(3);

    world.setSpeed(4);
    let sawFireTruck = false;
    let sawAmbulance = false;
    let sawPoliceCar = false;
    for (let i = 0; i < 240; i++) {
      world.step(0.1);
      for (const v of world.traffic.vehicles.values()) {
        if (v.kind === 'fire_truck' && v.purpose === 'emergency') sawFireTruck = true;
        if (v.kind === 'ambulance' && v.purpose === 'emergency') sawAmbulance = true;
        if (v.kind === 'police_car' && v.purpose === 'emergency') sawPoliceCar = true;
      }
    }

    expect(sawFireTruck).toBe(true);
    expect(sawAmbulance).toBe(true);
    expect(sawPoliceCar).toBe(true);
    expect(world.emergency.resolvedCount).toBeGreaterThan(0);

    // Trigger each natural disaster cleanly without error
    for (const dis of ['earthquake', 'typhoon', 'wildfire', 'tornado'] as const) {
      world.triggerDisaster(dis);
      expect(world.emergency.activeDisaster?.kind).toBe(dis);
      world.step(0.2);
    }
  });

  it('dispatches both police car for traffic control and ambulance to transport injured to hospital on car accidents', () => {
    const world = new WorldState();
    world.configureNewCity({
      cityName: '車禍聯防城',
      terrainType: 'plains',
      mapSize: 320,
      startingTreasury: 400000,
      seed: 7,
    });

    expect(world.buildRoad({ x: -75, z: 0 }, { x: 0, z: 0 }, { x: 75, z: 0 }, 'road_2lane').ok).toBe(true);
    expect(world.placeService({ x: -55, z: 14 }, 'hospital').ok).toBe(true);
    expect(world.placeService({ x: 45, z: 11 }, 'police').ok).toBe(true);

    world.triggerIncident('accident');
    const inc = Array.from(world.emergency.incidents.values())[0];
    expect(inc).toBeDefined();
    expect(inc.policeVehicleId).toBeTruthy();
    expect(inc.ambulanceVehicleId).toBeTruthy();
    expect(world.emergency.findIncidentNear({ x: inc.x, z: inc.z })?.id).toBe(inc.id);

    world.setSpeed(4);
    let sawPoliceDirecting = false;
    let sawStretcherLoading = false;
    let sawPatientLoaded = false;
    let sawAmbulanceTransportingToHospital = false;
    const seenSounds = new Set<string>();

    for (let i = 0; i < 260; i++) {
      world.step(0.1);
      for (const sfx of world.emergency.drainEmergencySounds()) {
        seenSounds.add(sfx);
      }
      const liveInc = inc ? world.emergency.incidents.get(inc.id) : undefined;
      if (liveInc) {
        if (liveInc.policeOnScene && world.emergency.getPoliceDirectedSegmentIds().size > 0) {
          sawPoliceDirecting = true;
        }
        if (
          liveInc.ambulancePhase === 'loading' &&
          (liveInc.ambulanceLoadingProgress ?? 0) > 0.2
        ) {
          sawStretcherLoading = true;
        }
        if (liveInc.patientLoaded) {
          sawPatientLoaded = true;
        }
        if (liveInc.ambulancePhase === 'transporting' && liveInc.ambulanceVehicleId) {
          const amb = world.traffic.vehicles.get(liveInc.ambulanceVehicleId);
          if (amb && amb.emergencyRole === 'transport_hospital' && amb.passengers === 1) {
            sawAmbulanceTransportingToHospital = true;
          }
        }
      }
      if (world.emergency.resolvedCount >= 1) break;
    }

    expect(sawPoliceDirecting).toBe(true);
    expect(sawStretcherLoading).toBe(true);
    expect(sawPatientLoaded).toBe(true);
    expect(sawAmbulanceTransportingToHospital).toBe(true);
    expect(seenSounds.has('car_crash')).toBe(true);
    expect(seenSounds.has('police_whistle')).toBe(true);
    expect(seenSounds.has('stretcher_load')).toBe(true);
    expect(seenSounds.has('hospital_arrival')).toBe(true);
    expect(world.emergency.resolvedCount).toBe(1);
    expect(world.emergency.incidents.size).toBe(0);
  });

  it('supports desalination plant near water and off-road water wells', () => {
    const world = new WorldState();
    world.configureNewCity({
      cityName: '海淡深井城',
      terrainType: 'valley',
      mapSize: 320,
      startingTreasury: 300000,
      seed: 42,
    });

    // Water well works anywhere on dry land without requiring a road
    const riverX = world.terrain.getRiverCenterX(0);
    const wellPos = { x: riverX + 52, z: 0 };
    expect(world.placeService(wellPos, 'water_well').ok).toBe(true);
    expect(world.getSnapshot().utilities.waterSupply).toBeGreaterThanOrEqual(45);

    // Desalination plant requires road access AND nearby water
    let bankX = riverX + 12;
    for (let dx = 6; dx <= 34; dx += 2) {
      if (world.terrain.isBuildable(riverX + dx, 0) && world.terrain.isNearWater(riverX + dx, 0, 24)) {
        bankX = riverX + dx;
        break;
      }
    }
    const roadX = bankX + 16;
    expect(
      world.buildRoad({ x: roadX, z: -28 }, { x: roadX, z: 0 }, { x: roadX, z: 28 }, 'road_2lane').ok,
    ).toBe(true);

    // Fails far from water
    expect(world.placeService({ x: roadX + 16, z: 0 }, 'desalination_plant').ok).toBe(false);
    // Succeeds near water & road
    let desalOk = false;
    for (let x = bankX - 4; x <= roadX - 8 && !desalOk; x += 2) {
      for (let z = -14; z <= 14 && !desalOk; z += 4) {
        if (world.placeService({ x, z }, 'desalination_plant').ok) {
          desalOk = true;
        }
      }
    }
    expect(desalOk).toBe(true);
    expect(world.getSnapshot().utilities.waterSupply).toBeGreaterThanOrEqual(520);
  });

  it('adjusts bridge clearance height and blocks tall ships under low bridges', () => {
    const world = new WorldState();
    world.configureNewCity({
      cityName: '高低橋梁港',
      terrainType: 'valley',
      mapSize: 320,
      startingTreasury: 400000,
      seed: 42,
    });

    const riverX = world.terrain.getRiverCenterX(0);
    const built = world.buildRoad(
      { x: riverX - 36, z: 0 },
      { x: riverX, z: 0 },
      { x: riverX + 36, z: 0 },
      'road_2lane',
      0,
    );
    expect(built.ok).toBe(true);
    const seg = Array.from(world.roads.segments.values())[0];

    const lowClearance = getSegmentBridgeClearance(
      seg,
      world.roads,
      world.terrain,
      world.weather.tideOffset,
    );
    expect(lowClearance).not.toBeNull();
    // Base bridge (~5.65m for >=36m span) blocks cruise_ship (7.6m)
    expect(
      world.boats.isBoatBlockedAt(
        riverX,
        0,
        BOAT_AIR_DRAFT.cruise_ship,
        world.roads,
        world.terrain,
        world.weather.tideOffset,
      ),
    ).toBe(true);

    // Raising bridge height offset to +6m unblocks cruise_ship (7.6m)
    expect(world.setBridgeHeight(seg.id, 6)).toBe(true);
    const highClearance = getSegmentBridgeClearance(
      seg,
      world.roads,
      world.terrain,
      world.weather.tideOffset,
    );
    expect(highClearance).toBeGreaterThan((lowClearance ?? 0) + 5);
    expect(
      world.boats.isBoatBlockedAt(
        riverX,
        0,
        BOAT_AIR_DRAFT.cruise_ship,
        world.roads,
        world.terrain,
        world.weather.tideOffset,
      ),
    ).toBe(false);
  });

  it('carries passengers across ferries, cruise ships, airplanes, helicopters, taxis, and buses', () => {
    const world = new WorldState();
    world.configureNewCity({
      cityName: '全運具載客城',
      terrainType: 'island',
      mapSize: 320,
      startingTreasury: 900000,
      seed: 42,
    });

    // Find central dry ridge on island for road + piers
    expect(world.buildRoad({ x: -32, z: 0 }, { x: 0, z: 0 }, { x: 32, z: 0 }, 'road_4lane').ok).toBe(true);
    world.paintZone({ x: -16, z: 0 }, 16, 'residential');
    world.paintZone({ x: 16, z: 0 }, 16, 'commercial');
    expect(world.placeService({ x: -22, z: 11 }, 'bus_stop').ok).toBe(true);
    expect(world.placeService({ x: 22, z: 11 }, 'bus_stop').ok).toBe(true);
    world.cheatFillEmptyZones();

    // Place ferry piers around island coastline via direct placement check
    const tryPlace = (type: 'helipad' | 'airport' | 'ferry_pier'): boolean => {
      for (let z = -95; z <= 95; z += 7) {
        for (let x = -95; x <= 95; x += 7) {
          if (world.placeService({ x, z }, type).ok) {
            return true;
          }
        }
      }
      return false;
    };

    tryPlace('ferry_pier');
    tryPlace('ferry_pier');

    // Dedicated plains city for airport, helipad, bus stops & taxis
    const airWorld = new WorldState();
    airWorld.configureNewCity({
      cityName: '航空客運港',
      terrainType: 'plains',
      mapSize: 320,
      startingTreasury: 900000,
      seed: 42,
    });
    expect(airWorld.buildRoad({ x: -75, z: 0 }, { x: 0, z: 0 }, { x: 75, z: 0 }, 'road_4lane').ok).toBe(true);
    airWorld.paintZone({ x: -45, z: 0 }, 24, 'residential');
    airWorld.paintZone({ x: 45, z: 0 }, 24, 'commercial');
    expect(airWorld.placeService({ x: -35, z: 11 }, 'bus_stop').ok).toBe(true);
    expect(airWorld.placeService({ x: 35, z: 11 }, 'bus_stop').ok).toBe(true);
    expect(airWorld.placeService({ x: -40, z: -18 }, 'helipad').ok).toBe(true);
    let airportPlaced = false;
    for (let z = -15; z >= -36 && !airportPlaced; z -= 1) {
      if (airWorld.placeService({ x: 32, z }, 'airport').ok) {
        airportPlaced = true;
      }
    }
    expect(airportPlaced).toBe(true);
    airWorld.cheatFillEmptyZones();

    world.setSpeed(4);
    airWorld.setSpeed(4);
    let sawBusPax = false;
    let sawTaxiPax = false;
    for (let i = 0; i < 300; i++) {
      world.step(0.1);
      airWorld.step(0.1);
      for (const v of airWorld.traffic.vehicles.values()) {
        if (v.kind === 'bus' && v.passengers > 0) sawBusPax = true;
        if (v.kind === 'taxi' && v.passengers > 0) sawTaxiPax = true;
      }
    }

    // Boats on island (ferry / cruise_ship) carry passengers
    const boats = Array.from(world.boats.boats.values());
    expect(boats.some((b) => (b.kind === 'ferry' || b.kind === 'cruise_ship') && b.passengers > 0)).toBe(true);

    // Aircraft (airplane & helicopter) carry passengers
    const acs = Array.from(airWorld.airTraffic.aircraft.values());
    expect(acs.some((a) => a.kind === 'airplane' && a.passengers > 0)).toBe(true);
    expect(acs.some((a) => a.kind === 'helicopter' && a.capacity > 0)).toBe(true);

    // Buses and taxis carry passengers on roads
    expect(sawBusPax).toBe(true);
    expect(sawTaxiPax).toBe(true);
  });
});
