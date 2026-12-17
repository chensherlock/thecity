import { describe, expect, it } from 'vitest';
import { TerrainData } from '../TerrainData';
import { WorldState } from '../WorldState';
import { RoadGraph } from '../road/RoadGraph';
import { generateCandidateLots } from './LotGenerator';
import { BUILDING_VARIANTS_PER_LEVEL, getBuildingStyleName } from './ZoneTypes';

describe('LotGenerator & ZoneSystem', () => {
  it('generates roadside lots along straight and curved roads and skips river bridges', () => {
    const terrain = new TerrainData(320, 42);
    const roads = new RoadGraph();

    roads.addRoad({ x: -30, z: 0 }, { x: 0, z: 0 }, { x: 30, z: 0 }, 'road_2lane', terrain);
    const lots = generateCandidateLots(roads, terrain);
    expect(lots.length).toBeGreaterThanOrEqual(8);

    // Bridge road crossing the river
    const riverX = terrain.getRiverCenterX(18);
    const bridgeRoads = new RoadGraph();
    bridgeRoads.addRoad(
      { x: riverX - 28, z: 18 },
      { x: riverX, z: 18 },
      { x: riverX + 28, z: 18 },
      'road_2lane',
      terrain,
    );
    const bridgeLots = generateCandidateLots(bridgeRoads, terrain);
    for (const lot of bridgeLots) {
      expect(terrain.getHeightAt(lot.x, lot.z)).toBeGreaterThanOrEqual(terrain.waterLevel + 0.45);
    }
  });

  it('preserves painted zones when splitting an existing road into a T-junction', () => {
    const world = new WorldState();
    const roadRes = world.buildRoad({ x: -55, z: 0 }, { x: -20, z: 0 }, { x: 15, z: 0 }, 'road_2lane');
    expect(roadRes.ok).toBe(true);

    // Paint residential around x = -38 on both sides of the road
    const paint = world.paintZone({ x: -38, z: 0 }, 10, 'residential');
    expect(paint.changed).toBeGreaterThan(0);
    const paintedCountBefore = Array.from(world.zones.lots.values()).filter(
      (l) => l.zone === 'residential',
    ).length;
    expect(paintedCountBefore).toBeGreaterThan(0);

    // Split road at (-15, 0) by adding a perpendicular road
    const branchRes = world.buildRoad({ x: -15, z: 0 }, { x: -15, z: 16 }, { x: -15, z: 32 }, 'road_2lane');
    expect(branchRes.ok).toBe(true);

    const paintedCountAfter = Array.from(world.zones.lots.values()).filter(
      (l) => l.zone === 'residential',
    ).length;
    expect(paintedCountAfter).toBe(paintedCountBefore);
  });

  it('spawns buildings, grows population, generates taxes, and levels up over time', () => {
    const world = new WorldState();
    const roadRes = world.buildRoad({ x: -65, z: 0 }, { x: -22, z: 0 }, { x: 20, z: 0 }, 'road_2lane');
    expect(roadRes.ok).toBe(true);

    world.placeService({ x: -55, z: -18 }, 'power');
    expect(world.placeService({ x: -42, z: -18 }, 'water_well').ok).toBe(true);

    world.paintZone({ x: -45, z: 0 }, 16, 'residential');
    world.paintZone({ x: -12, z: 0 }, 10, 'commercial');
    world.paintZone({ x: 8, z: 0 }, 10, 'industrial');

    const treasuryAfterRoad = world.treasury;

    // Advance enough ticks for multiple buildings to spawn and level up
    world.setSpeed(4);
    for (let i = 0; i < 240; i++) {
      world.step(0.1);
    }

    expect(world.zones.buildings.size).toBeGreaterThanOrEqual(4);
    expect(world.population).toBeGreaterThan(0);
    expect(world.weeklyIncome).toBeGreaterThan(0);
    expect(world.treasury).toBeGreaterThan(treasuryAfterRoad);

    const hasLeveledUp = Array.from(world.zones.buildings.values()).some((b) => b.level >= 2);
    expect(hasLeveledUp).toBe(true);
  });

  it('removes buildings cleanly when unzoning or bulldozing', () => {
    const world = new WorldState();
    const roadRes = world.buildRoad({ x: -50, z: 0 }, { x: -20, z: 0 }, { x: 10, z: 0 }, 'road_2lane');
    expect(roadRes.ok).toBe(true);
    world.paintZone({ x: -20, z: 0 }, 16, 'residential');

    world.setSpeed(4);
    for (let i = 0; i < 60; i++) {
      world.step(0.1);
    }
    expect(world.zones.buildings.size).toBeGreaterThan(0);
    const popBefore = world.population;

    const firstBuilding = Array.from(world.zones.buildings.values())[0];
    expect(world.bulldozeBuilding(firstBuilding.id)).toBe(true);
    expect(world.population).toBeLessThan(popBefore);

    // Unzone remaining lots
    world.paintZone({ x: -20, z: 0 }, 24, 'none');
    expect(world.zones.buildings.size).toBe(0);
    expect(world.population).toBe(0);
  });

  it('provides 36 style names and cycles building variants cleanly', () => {
    for (const zone of ['residential', 'commercial', 'industrial'] as const) {
      for (const level of [1, 2, 3] as const) {
        const names = new Set<string>();
        for (let v = 0; v < BUILDING_VARIANTS_PER_LEVEL; v++) {
          const name = getBuildingStyleName(zone, level, v);
          expect(name.length).toBeGreaterThan(0);
          names.add(name);
        }
        expect(names.size).toBe(BUILDING_VARIANTS_PER_LEVEL);
      }
    }

    const world = new WorldState();
    world.buildRoad({ x: -50, z: 0 }, { x: -20, z: 0 }, { x: 10, z: 0 }, 'road_2lane');
    world.paintZone({ x: -20, z: 0 }, 16, 'residential');
    world.setSpeed(4);
    for (let i = 0; i < 40; i++) {
      world.step(0.1);
    }

    const b = Array.from(world.zones.buildings.values())[0];
    expect(b).toBeDefined();
    const initialVariant = b.variant;
    const versionBefore = world.zones.buildingVersion;

    expect(world.cycleBuildingVariant(b.id)).toBe(true);
    expect(b.variant).toBe((initialVariant + 1) % BUILDING_VARIANTS_PER_LEVEL);
    expect(world.zones.buildingVersion).toBe(versionBefore + 1);
  });
});
