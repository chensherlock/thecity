import { describe, expect, it } from 'vitest';
import { SurfaceWaterSystem } from './SurfaceWaterSystem';
import { TerrainData } from './TerrainData';
import { WorldState } from './WorldState';

describe('SurfaceWaterSystem rainfall accumulation, downhill flow & evaporation', () => {
  it('accumulates rainwater in low basins, flows downhill from high ground, and evaporates when dry', () => {
    const terrain = new TerrainData(320, 42, 'plains');
    terrain.applyTerraform(0, 0, 80, 'flatten', 1, 3.0);

    // Build a gentle hill on the west (-30, 0) and a dry low basin on the east (+26, 0)
    for (let i = 0; i < 6; i++) {
      terrain.applyTerraform(-30, 0, 24, 'raise', 0.9);
    }
    for (let i = 0; i < 4; i++) {
      terrain.applyTerraform(26, 0, 24, 'lower', 0.55);
    }
    // Keep basin floor above sea level so water pools rather than draining directly to ocean
    const basinY = terrain.getHeightAt(26, 0);
    if (basinY <= terrain.waterLevel + 0.35) {
      terrain.applyTerraform(26, 0, 24, 'flatten', 1, 0.8);
    }
    expect(terrain.getHeightAt(-30, 0)).toBeGreaterThan(terrain.getHeightAt(26, 0) + 1.0);

    const water = new SurfaceWaterSystem();
    for (let i = 0; i < 180; i++) {
      water.tick(0.2, 1.0, 0, terrain, 0);
    }

    const hillDepth = water.getDepthAt(-30, 0, terrain);
    const basinDepth = water.getDepthAt(26, 0, terrain);
    const slopeFlow = water.getFlowAt(-2, 0, terrain);

    expect(water.maxDepth).toBeGreaterThan(0.1);
    expect(water.wetness).toBeGreaterThan(0.5);
    expect(basinDepth).toBeGreaterThan(hillDepth * 1.5);
    expect(slopeFlow.vx).toBeGreaterThan(0);

    const peakDepth = water.maxDepth;
    for (let i = 0; i < 240; i++) {
      water.tick(0.25, 0, 0.95, terrain, 0);
    }
    expect(water.maxDepth).toBeLessThan(peakDepth * 0.45);
    expect(water.wetness).toBeLessThan(0.2);
  });

  it('integrates with WorldState weather cycle and resets on new city', () => {
    const world = new WorldState();
    world.configureNewCity({
      cityName: '雨季測試城',
      terrainType: 'valley',
      mapSize: 320,
      startingTreasury: 100_000,
      seed: 42,
    });

    expect(world.surfaceWater.maxDepth).toBe(0);

    world.setWeatherMode('storm');
    for (let i = 0; i < 220; i++) {
      world.step(0.2);
    }
    expect(world.surfaceWater.maxDepth).toBeGreaterThan(0.05);
    expect(world.surfaceWater.wetness).toBeGreaterThan(0.3);

    world.configureNewCity({
      cityName: '晴天新城',
      terrainType: 'plains',
      mapSize: 320,
      startingTreasury: 100_000,
      seed: 99,
    });
    expect(world.surfaceWater.maxDepth).toBe(0);
    expect(world.surfaceWater.wetness).toBe(0);
  });
});
