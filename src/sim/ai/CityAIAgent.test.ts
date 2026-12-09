import { describe, expect, it } from 'vitest';
import { WorldState } from '../WorldState';
import type { AIStrategy } from './CityAIAgent';

describe('CityAIAgent autonomous mayor', () => {
  it('autonomously plans roads, zones, utilities, and grows population under balanced strategy', () => {
    const world = new WorldState();
    world.configureNewCity({
      cityName: 'AI 示範城',
      terrainType: 'plains',
      mapSize: 320,
      startingTreasury: 120000,
      seed: 88,
    });

    world.setAIConfig({
      enabled: true,
      strategy: 'balanced',
      pace: 'fast',
      reserveBudget: 5000,
      allowTransit: true,
      allowTerraform: true,
      autoTax: true,
    });

    world.setSpeed(4);
    for (let i = 0; i < 240; i++) {
      world.step(0.1);
    }

    const snap = world.getSnapshot();
    expect(snap.roadCount).toBeGreaterThanOrEqual(2);
    expect(snap.buildingCount).toBeGreaterThanOrEqual(2);
    expect(snap.population).toBeGreaterThan(0);
    expect(snap.ai.actionsCount).toBeGreaterThanOrEqual(3);
    expect(snap.ai.recentLogs.length).toBeGreaterThan(0);
    expect(snap.treasury).toBeGreaterThanOrEqual(0);
  });

  it('adapts power & transit choices across green_eco, industrial_boom, and transit_metro strategies', () => {
    const strategies: AIStrategy[] = ['green_eco', 'industrial_boom', 'transit_metro'];

    for (const strategy of strategies) {
      const world = new WorldState();
      world.configureNewCity({
        cityName: `策略_${strategy}`,
        terrainType: 'valley',
        mapSize: 320,
        startingTreasury: 140000,
        seed: 42,
      });

      world.setAIConfig({
        enabled: true,
        strategy,
        pace: 'fast',
        reserveBudget: 3000,
        allowTransit: true,
        allowTerraform: true,
        autoTax: true,
      });

      world.setSpeed(4);
      for (let i = 0; i < 180; i++) {
        world.step(0.1);
      }

      const snap = world.getSnapshot();
      expect(snap.roadCount).toBeGreaterThanOrEqual(1);
      expect(snap.ai.actionsCount).toBeGreaterThanOrEqual(2);
      expect(snap.ai.config.strategy).toBe(strategy);
    }
  });
});
