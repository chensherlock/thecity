import { describe, expect, it } from 'vitest';
import { TerrainData } from './TerrainData';
import { WorldState } from './WorldState';
import { WEATHER_LABELS, type WeatherType } from './WeatherSystem';
import { BoatSystem } from './traffic/BoatSystem';
import { sampleCableLinePoint } from './traffic/CableCarSystem';
import type { VehicleKind } from './traffic/TrafficSystem';

describe('Expanded Weather, Cruise Ships, New Vehicles, and Aerial Cable Cars', () => {
  it('supports all 12 weather presets and produces distinct environmental intensities', () => {
    const world = new WorldState();
    const expectedTypes: WeatherType[] = [
      'clear',
      'cloudy',
      'drizzle',
      'rain',
      'storm',
      'fog',
      'snow',
      'blizzard',
      'hail',
      'windy',
      'sunshower',
      'heatwave',
    ];

    for (const kind of expectedTypes) {
      expect(WEATHER_LABELS[kind]).toBeTruthy();
      world.setWeatherMode(kind);
      for (let i = 0; i < 48; i++) {
        world.weather.tick(0.25);
      }
      const snap = world.weather.getSnapshot();
      expect(snap.current).toBe(kind);
      expect(snap.label).toBe(WEATHER_LABELS[kind]);
    }

    world.setWeatherMode('snow');
    for (let i = 0; i < 40; i++) world.weather.tick(0.25);
    expect(world.weather.getSnapshot().snowIntensity).toBeGreaterThan(0.5);

    world.setWeatherMode('blizzard');
    for (let i = 0; i < 40; i++) world.weather.tick(0.25);
    expect(world.weather.getSnapshot().snowIntensity).toBeGreaterThan(0.85);
    expect(world.weather.getSnapshot().windStrength).toBeGreaterThan(0.8);

    world.setWeatherMode('hail');
    for (let i = 0; i < 40; i++) world.weather.tick(0.25);
    expect(world.weather.getSnapshot().hailIntensity).toBeGreaterThan(0.75);

    world.setWeatherMode('windy');
    for (let i = 0; i < 40; i++) world.weather.tick(0.25);
    expect(world.weather.getSnapshot().windParticles).toBeGreaterThan(0.75);

    world.setWeatherMode('sunshower');
    for (let i = 0; i < 40; i++) world.weather.tick(0.25);
    expect(world.weather.getSnapshot().rainbowFactor).toBeGreaterThan(0.8);
    expect(world.weather.getSnapshot().rainIntensity).toBeGreaterThan(0.2);

    world.setWeatherMode('heatwave');
    for (let i = 0; i < 40; i++) world.weather.tick(0.25);
    expect(world.weather.getSnapshot().heatHaze).toBeGreaterThan(0.8);
  });

  it('spawns and navigates cruise ships in open water while staying on water cells', () => {
    const terrain = new TerrainData(320, 42, 'island');
    const boats = new BoatSystem();

    for (let t = 1; t <= 90; t++) {
      boats.tick(0.3, t, terrain, undefined, 200);
    }

    const cruises = Array.from(boats.boats.values()).filter((b) => b.kind === 'cruise_ship');
    expect(cruises.length).toBeGreaterThanOrEqual(1);
    for (const c of cruises) {
      expect(c.capacity).toBe(320);
      expect(c.passengers).toBeGreaterThan(0);
      expect(c.speed).toBeGreaterThan(0);
      expect(terrain.isWater(c.x, c.z)).toBe(true);
    }
  });

  it('spawns bicycle, motorcycle, suv, taxi, tanker_truck, and garbage_truck on city roads', () => {
    const world = new WorldState();
    world.configureNewCity({
      cityName: '車種測試城',
      terrainType: 'plains',
      mapSize: 320,
      startingTreasury: 900_000,
      seed: 42,
    });
    world.setCheatState({
      enabled: true,
      unlimitedMoney: true,
      infiniteUtilities: true,
      maxDemand: true,
      instantGrowth: true,
    });

    // Build crossroad network with R, C, I blocks + incinerator on dry center
    expect(world.buildRoad({ x: -55, z: 0 }, { x: -27, z: 0 }, { x: 0, z: 0 }, 'road_4lane').ok).toBe(true);
    expect(world.buildRoad({ x: 0, z: 0 }, { x: 27, z: 0 }, { x: 55, z: 0 }, 'road_4lane').ok).toBe(true);
    expect(world.buildRoad({ x: 0, z: -55 }, { x: 0, z: -27 }, { x: 0, z: 0 }, 'road_4lane').ok).toBe(true);
    expect(world.buildRoad({ x: 0, z: 0 }, { x: 0, z: 27 }, { x: 0, z: 55 }, 'road_4lane').ok).toBe(true);

    world.paintZone({ x: -28, z: 12 }, 18, 'residential');
    world.paintZone({ x: 28, z: 12 }, 18, 'residential');
    world.paintZone({ x: -28, z: -12 }, 18, 'commercial');
    world.paintZone({ x: 28, z: -12 }, 18, 'industrial');
    world.paintZone({ x: 12, z: 32 }, 18, 'commercial');
    world.paintZone({ x: -12, z: -32 }, 18, 'industrial');
    expect(world.cheatFillEmptyZones()).toBeGreaterThan(6);

    expect(world.placeService({ x: 42, z: -16 }, 'incinerator').ok).toBe(true);

    const seenKinds = new Set<VehicleKind>();
    for (let tick = 0; tick < 600; tick++) {
      world.step(0.25);
      for (const v of world.traffic.vehicles.values()) {
        seenKinds.add(v.kind);
      }
      if (
        seenKinds.has('bicycle') &&
        seenKinds.has('motorcycle') &&
        seenKinds.has('suv') &&
        seenKinds.has('taxi') &&
        seenKinds.has('tanker_truck') &&
        seenKinds.has('garbage_truck')
      ) {
        break;
      }
    }

    expect(seenKinds.has('bicycle')).toBe(true);
    expect(seenKinds.has('motorcycle')).toBe(true);
    expect(seenKinds.has('suv')).toBe(true);
    expect(seenKinds.has('taxi')).toBe(true);
    expect(seenKinds.has('tanker_truck')).toBe(true);
    expect(seenKinds.has('garbage_truck')).toBe(true);
  });

  it('links cable_car_station facilities across terrain without roads, glides cabins, and survives save/load', () => {
    const world = new WorldState();
    world.configureNewCity({
      cityName: '纜車測試城',
      terrainType: 'valley',
      mapSize: 320,
      startingTreasury: 600_000,
      seed: 42,
    });

    const candidates: Array<{ x: number; z: number; y: number }> = [];
    for (let z = -110; z <= 110; z += 16) {
      for (let x = -110; x <= 110; x += 16) {
        const y = world.terrain.getHeightAt(x, z);
        if (y < world.terrain.waterLevel + 0.5) continue;
        const chk = world.services.validatePlacement(
          { x, z },
          'cable_car_station',
          world.roads,
          world.terrain,
          world.treasury,
        );
        if (chk.valid) {
          candidates.push({ x, z, y });
        }
      }
    }

    expect(candidates.length).toBeGreaterThanOrEqual(2);
    const s1 = candidates[0];
    const s2 =
      candidates.find((c) => {
        const d = Math.hypot(c.x - s1.x, c.z - s1.z);
        return d >= 90 && d <= 220;
      }) ?? candidates[candidates.length - 1];

    const r1 = world.placeService({ x: s1.x, z: s1.z }, 'cable_car_station');
    const r2 = world.placeService({ x: s2.x, z: s2.z }, 'cable_car_station');
    expect(r1.ok).toBe(true);
    expect(r2.ok).toBe(true);

    expect(world.cableCars.lines.size).toBe(1);
    expect(world.cableCars.cabins.size).toBeGreaterThanOrEqual(2);

    const line = Array.from(world.cableCars.lines.values())[0];
    const midPt = sampleCableLinePoint(line, 0.5, 0);
    const midGround = Math.max(
      world.terrain.getHeightAt(midPt.x, midPt.z),
      world.terrain.waterLevel,
    );
    expect(midPt.y).toBeGreaterThan(midGround + 4.5);

    for (let i = 0; i < 160; i++) {
      world.step(0.25);
    }
    expect(world.cableCars.tripsCompleted).toBeGreaterThan(0);
    expect(world.cableCars.totalPassengersCarried).toBeGreaterThan(0);
    expect(world.getSnapshot().cableCarCount).toBe(world.cableCars.cabins.size);

    // Save/load roundtrip preserves cable car stations and automatically rebuilds lines/cabins
    const saved = world.serialize();
    const restored = new WorldState();
    restored.deserialize(saved);
    expect(restored.cableCars.lines.size).toBe(1);
    expect(restored.cableCars.cabins.size).toBeGreaterThanOrEqual(2);
  });
});
