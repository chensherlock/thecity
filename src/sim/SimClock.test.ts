import { describe, expect, it } from 'vitest';
import { SimClock } from './SimClock';
import { TerrainData } from './TerrainData';

describe('SimClock', () => {
  it('advances fixed timesteps scaled by speed', () => {
    const clock = new SimClock();
    let ticks = 0;
    for (let i = 0; i < 5; i++) {
      clock.advance(0.1, () => {
        ticks += 1;
      });
    }
    expect(ticks).toBe(5);
    expect(clock.getTick()).toBe(5);

    clock.setSpeed(2);
    clock.advance(0.2, () => {
      ticks += 1;
    });
    expect(ticks).toBe(9);
  });

  it('clamps huge frame deltas to prevent spiral of death', () => {
    const clock = new SimClock();
    const steps = clock.advance(5.0, () => {});
    expect(steps).toBe(2);
  });

  it('does not advance when paused', () => {
    const clock = new SimClock();
    clock.setSpeed(0);
    const steps = clock.advance(1.0, () => {});
    expect(steps).toBe(0);
    expect(clock.getTick()).toBe(0);
  });

  it('advances full 8x and 16x steps per 0.1s delta without clamping below target speed', () => {
    const clock = new SimClock();
    clock.setSpeed(8);
    expect(clock.advance(0.1, () => {})).toBe(8);
    expect(clock.getTick()).toBe(8);

    clock.setSpeed(16);
    expect(clock.advance(0.1, () => {})).toBe(16);
    expect(clock.getTick()).toBe(24);
  });
});

describe('TerrainData', () => {
  it('creates a buildable central valley and a submerged river channel', () => {
    const terrain = new TerrainData(320, 42);
    expect(terrain.isWater(0, 0)).toBe(false);
    expect(terrain.isBuildable(0, 0)).toBe(true);

    const riverX = terrain.getRiverCenterX(0);
    expect(terrain.isWater(riverX, 0)).toBe(true);
    expect(terrain.getHeightAt(riverX, 0)).toBeLessThan(0);
  });
});
