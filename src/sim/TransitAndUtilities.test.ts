import { describe, expect, it } from 'vitest';
import { WorldState } from './WorldState';

describe('Elevated viaducts, metro transit, buses, power plants & incinerator', () => {
  it('supports grade-separated elevated viaducts over ground roads and ramps from ground nodes', () => {
    const world = new WorldState();
    // Ground road East-West
    const g1 = world.buildRoad({ x: -50, z: 0 }, { x: -20, z: 0 }, { x: 10, z: 0 }, 'road_2lane');
    expect(g1.ok).toBe(true);
    expect(world.roads.segments.size).toBe(1);

    // Elevated viaduct crossing North-South over the ground road WITHOUT splitting the ground road
    const elevCross = world.buildRoad(
      { x: -20, z: -30 },
      { x: -20, z: 0 },
      { x: -20, z: 30 },
      'road_elevated',
    );
    expect(elevCross.ok).toBe(true);
    // Ground road remains unsplit (1 ground + 1 elevated = 2 segments)
    expect(world.roads.segments.size).toBe(2);

    // Elevated ramp connected to existing ground node (-50, 0)
    const ramp = world.buildRoad(
      { x: -50, z: 0 },
      { x: -50, z: -20 },
      { x: -50, z: -40 },
      'road_elevated',
    );
    expect(ramp.ok).toBe(true);

    // Verify lane heights rise cleanly above ground level on elevated segments
    const lanes = Array.from(world.traffic.laneGraph.lanes.values());
    const maxSampleY = Math.max(
      ...lanes.flatMap((l) => l.samples.map((s) => s.y)),
    );
    expect(maxSampleY).toBeGreaterThan(6.0);
  });

  it('keeps metro tracks isolated from car roads and spawns metro trains & city buses', () => {
    const world = new WorldState();
    world.configureNewCity({
      cityName: '捷運測試城',
      terrainType: 'plains',
      mapSize: 320,
      startingTreasury: 200000,
      seed: 42,
    });

    // Ground road & zones + two bus stops
    expect(world.buildRoad({ x: -60, z: 0 }, { x: -10, z: 0 }, { x: 40, z: 0 }, 'road_2lane').ok).toBe(
      true,
    );
    world.paintZone({ x: -30, z: 0 }, 16, 'residential');
    world.paintZone({ x: 15, z: 0 }, 16, 'commercial');

    const bus1 = world.placeService({ x: -45, z: 9 }, 'bus_stop');
    const bus2 = world.placeService({ x: 28, z: 9 }, 'bus_stop');
    expect(bus1.ok).toBe(true);
    expect(bus2.ok).toBe(true);

    // Elevated metro line passing over the ground road without intersecting it
    const groundCountBefore = world.roads.segments.size;
    const metro = world.buildRoad(
      { x: -55, z: -18 },
      { x: -5, z: 0 },
      { x: 45, z: 18 },
      'metro_track',
    );
    expect(metro.ok).toBe(true);
    expect(world.roads.segments.size).toBe(groundCountBefore + 1);

    const st1 = world.placeService({ x: -45, z: -15 }, 'metro_station');
    const st2 = world.placeService({ x: 35, z: 15 }, 'metro_station');
    expect(st1.ok).toBe(true);
    expect(st2.ok).toBe(true);

    world.setSpeed(4);
    let sawBus = false;
    let sawMetro = false;
    for (let i = 0; i < 160; i++) {
      world.step(0.1);
      for (const v of world.traffic.vehicles.values()) {
        if (v.kind === 'bus') sawBus = true;
        if (v.kind === 'metro_train') sawMetro = true;
      }
      if (sawBus && sawMetro) break;
    }

    expect(sawBus).toBe(true);
    expect(sawMetro).toBe(true);
  });

  it('supports multiple power plant types (solar, coal, hydro, nuclear) and incinerator waste + garbage trucks', () => {
    const world = new WorldState();
    world.configureNewCity({
      cityName: '能源環保城',
      terrainType: 'valley',
      mapSize: 320,
      startingTreasury: 300000,
      seed: 42,
    });

    expect(world.buildRoad({ x: -55, z: 0 }, { x: -20, z: 0 }, { x: 15, z: 0 }, 'road_2lane').ok).toBe(
      true,
    );
    world.paintZone({ x: -40, z: 0 }, 16, 'residential');

    const solar = world.placeService({ x: -50, z: -16 }, 'power_solar');
    const coal = world.placeService({ x: -35, z: -16 }, 'power_coal');
    const nuclear = world.placeService({ x: -12, z: -16 }, 'power_nuclear');
    expect(solar.ok).toBe(true);
    expect(coal.ok).toBe(true);
    expect(nuclear.ok).toBe(true);

    // Hydro plant requires proximity to water
    const farHydro = world.placeService({ x: -50, z: 25 }, 'power_hydro');
    expect(farHydro.ok).toBe(false);
    expect(farHydro.reason).toBe('需鄰近水域興建');

    const riverX = world.terrain.getRiverCenterX(0);
    const nearHydro = world.placeService({ x: riverX - 24, z: 10 }, 'power_hydro');
    expect(nearHydro.ok).toBe(true);

    // Incinerator increases wasteCapacity + powerSupply and dispatches garbage trucks
    const baseWasteCap = world.services.utilities.wasteCapacity;
    const basePower = world.services.utilities.powerSupply;
    const incin = world.placeService({ x: 6, z: 12 }, 'incinerator');
    expect(incin.ok).toBe(true);
    expect(world.services.utilities.wasteCapacity).toBe(baseWasteCap + 180);
    expect(world.services.utilities.powerSupply).toBe(basePower + 45);

    world.setSpeed(4);
    let sawGarbageTruck = false;
    for (let i = 0; i < 160; i++) {
      world.step(0.1);
      for (const v of world.traffic.vehicles.values()) {
        if (v.kind === 'garbage_truck') {
          sawGarbageTruck = true;
          break;
        }
      }
      if (sawGarbageTruck) break;
    }
    expect(sawGarbageTruck).toBe(true);
  });
});
