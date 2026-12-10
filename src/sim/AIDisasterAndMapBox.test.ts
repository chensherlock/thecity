import { describe, expect, it } from 'vitest';
import { WorldState } from './WorldState';
import {
  computeMercatorSamplingWindow,
  computeSelectionFromTileBox,
} from './realworld/OsmParser';

describe('AI Mayor autonomous disaster handling & Mercator box selection', () => {
  it('automatically builds emergency stations and dispatches rescue units to resolve fires, accidents, and crimes', () => {
    const world = new WorldState();
    world.configureNewCity({
      cityName: 'AI防災城市',
      terrainType: 'plains',
      mapSize: 320,
      startingTreasury: 250000,
      seed: 42,
    });

    expect(world.buildRoad({ x: -70, z: 0 }, { x: 0, z: 0 }, { x: 70, z: 0 }, 'road_2lane').ok).toBe(true);
    world.paintZone({ x: -30, z: 0 }, 20, 'residential');
    world.paintZone({ x: 30, z: 0 }, 20, 'commercial');
    world.cheatFillEmptyZones();

    // Verify city starts with NO emergency services
    expect(world.services.buildings.size).toBe(0);

    world.triggerIncident('fire');
    world.triggerIncident('accident');
    world.triggerIncident('crime');
    expect(world.emergency.incidents.size).toBe(3);

    world.setSpeed(4);
    world.setAIConfig({ enabled: true, pace: 'fast', reserveBudget: 5000 });

    for (let i = 0; i < 240; i++) {
      world.step(0.1);
    }

    const serviceTypes = new Set(Array.from(world.services.buildings.values()).map((s) => s.type));
    expect(serviceTypes.has('fire')).toBe(true);
    expect(serviceTypes.has('police')).toBe(true);
    expect(serviceTypes.has('clinic') || serviceTypes.has('hospital')).toBe(true);
    expect(world.emergency.resolvedCount).toBeGreaterThanOrEqual(2);
  });

  it('automatically pumps and drains flooded roads & tunnels during rain/typhoon disasters', () => {
    const world = new WorldState();
    world.configureNewCity({
      cityName: 'AI排洪城市',
      terrainType: 'plains',
      mapSize: 320,
      startingTreasury: 200000,
      seed: 19,
    });

    expect(world.buildRoad({ x: -50, z: 0 }, { x: 0, z: 0 }, { x: 50, z: 0 }, 'road_tunnel').ok).toBe(true);
    const tunnelSeg = Array.from(world.roads.segments.values())[0];
    world.surfaceWater.setTunnelDepth(tunnelSeg.id, 0.65);
    for (let x = -30; x <= 30; x += 15) {
      world.surfaceWater.addWaterAt(x, 0, 1.2, world.terrain);
    }
    world.recomputeFloodStatus();
    expect(world.getSnapshot().floodedTunnelCount).toBeGreaterThan(0);

    world.setSpeed(4);
    world.setAIConfig({ enabled: true, pace: 'fast' });

    for (let i = 0; i < 60; i++) {
      world.step(0.1);
    }

    expect(world.getSnapshot().floodedRoadCount).toBe(0);
    expect(world.getSnapshot().floodedTunnelCount).toBe(0);
    expect(world.ai.recentLogs.some((l) => l.message.includes('抽水'))).toBe(true);
  });

  it('accurately recovers lat, lon, and spanMeters from dragged Mercator tile boxes', () => {
    const cases = [
      { lat: 25.033, lon: 121.5654, spanMeters: 12_000, zoom: 11 },
      { lat: 35.6762, lon: 139.6503, spanMeters: 50_000, zoom: 9 },
      { lat: 15.0, lon: 10.0, spanMeters: 20_000_000, zoom: 2 },
    ];

    for (const c of cases) {
      const win = computeMercatorSamplingWindow(c.lat, c.lon, c.spanMeters, c.zoom);
      const half = win.spanTiles * 0.5;
      const recovered = computeSelectionFromTileBox(
        win.centerTx - half,
        win.centerTy - half,
        win.centerTx + half,
        win.centerTy + half,
        c.zoom,
      );

      expect(recovered.lat).toBeCloseTo(c.lat, 1);
      expect(recovered.lon).toBeCloseTo(c.lon, 1);
      const relError = Math.abs(recovered.spanMeters - c.spanMeters) / c.spanMeters;
      expect(relError).toBeLessThan(0.06);
    }
  });
});
