import { describe, expect, it } from 'vitest';
import { WorldState } from './WorldState';
import { BRIDGE_STYLES } from './road/RoadTypes';
import { getBuildingStats, getBuildingStyleName } from './zoning/ZoneTypes';

function createFlatWorld(): WorldState {
  const world = new WorldState();
  world.configureNewCity({
    cityName: '測試平原城',
    terrainType: 'plains',
    mapSize: 320,
    startingTreasury: 500000,
    seed: 7,
  });
  world.setCheatState({ enabled: true, unlimitedMoney: true, infiniteUtilities: true });
  return world;
}

describe('Growth, Bridges, Emergency Sirens, and Milestones/Policies', () => {
  it('supports Lv.5 supertall skyscrapers and upgrades Lv.4 -> Lv.5 with high land value or policy', () => {
    expect(getBuildingStats('residential', 5).residents).toBe(165);
    expect(getBuildingStats('commercial', 5).jobs).toBe(135);
    expect(getBuildingStats('industrial', 5).jobs).toBe(140);
    expect(getBuildingStyleName('residential', 5, 0)).toBeTruthy();

    const world = createFlatWorld();
    const roadRes = world.buildRoad({ x: -30, z: 0 }, { x: 0, z: 0 }, { x: 30, z: 0 }, 'road_2lane');
    expect(roadRes.ok).toBe(true);
    world.paintZone({ x: 0, z: 0 }, 24, 'residential');
    world.cheatFillEmptyZones();

    // Bring buildings to Lv.4
    world.cheatUpgradeAllBuildings();
    world.cheatUpgradeAllBuildings();
    world.cheatUpgradeAllBuildings();

    const sample = Array.from(world.zones.buildings.values())[0];
    expect(sample).toBeDefined();
    expect(sample.level).toBe(4);

    // Enable high_density_upzone policy and boost land value via nearby civic landmarks
    world.togglePolicy('high_density_upzone');
    world.placeService({ x: 0, z: 18 }, 'city_hall');
    world.placeService({ x: 16, z: 18 }, 'park');
    world.placeService({ x: -16, z: 18 }, 'university');
    for (const b of world.zones.buildings.values()) {
      b.ageTicks = 800;
    }

    world.zones.tick(
      2.0,
      20,
      { residential: 0.9, commercial: 0.5, industrial: 0.5 },
      false,
      world.services,
      {
        upgradeSpeedMult: world.milestones.getPolicyEffects().upgradeSpeedMult,
        lv5LandValueThreshold: world.milestones.getPolicyEffects().lv5LandValueThreshold,
      },
    );

    const lv5 = Array.from(world.zones.buildings.values()).find((b) => b.level === 5);
    expect(lv5).toBeDefined();
    expect(lv5?.residents).toBe(165);
  });

  it('persists bridge styles across buildRoad, setBridgeStyle, and serialize/deserialize', () => {
    const world = createFlatWorld();

    const res = world.buildRoad(
      { x: -30, z: 0 },
      { x: 0, z: 0 },
      { x: 30, z: 0 },
      'road_2lane',
      3,
      'suspension',
    );
    expect(res.ok).toBe(true);
    const seg = Array.from(world.roads.segments.values())[0];
    expect(seg.bridgeStyle).toBe('suspension');

    for (const style of BRIDGE_STYLES) {
      expect(world.setBridgeStyle(seg.id, style)).toBe(true);
      expect(world.roads.segments.get(seg.id)?.bridgeStyle ?? 'cable_stayed').toBe(style);
    }

    world.setBridgeStyle(seg.id, 'arch');
    const saved = world.serialize();
    const restored = new WorldState();
    restored.deserialize(saved);
    expect(restored.roads.segments.get(seg.id)?.bridgeStyle).toBe('arch');
  });

  it('dispatches first responders to car accidents and queues siren audio even without a hospital', () => {
    const world = createFlatWorld();
    const roadRes = world.buildRoad({ x: -36, z: 0 }, { x: 0, z: 0 }, { x: 36, z: 0 }, 'road_2lane');
    expect(roadRes.ok).toBe(true);

    // Place only a fire station (no clinic/hospital)
    const placed = world.placeService({ x: 0, z: 12 }, 'fire');
    expect(placed.ok).toBe(true);

    world.triggerIncident('accident');
    const snap = world.emergency.getSnapshot();
    expect(snap.activeIncidents.length).toBe(1);
    expect(snap.activeIncidents[0].kind).toBe('accident');
    expect(snap.activeIncidents[0].assignedVehicleId).toBeTruthy();

    const sirens = world.emergency.drainDispatchedSirens();
    expect(sirens).toContain('fire');
  });

  it('connects landmarks and transit hubs to external R/C/I demand boost', () => {
    const world = createFlatWorld();
    const roadRes = world.buildRoad({ x: -50, z: 0 }, { x: 0, z: 0 }, { x: 50, z: 0 }, 'road_4lane');
    expect(roadRes.ok).toBe(true);

    const before = world.services.computeExternalDemandBoost();
    expect(before.residential).toBe(0);
    expect(before.commercial).toBe(0);

    const uni = world.placeService({ x: -16, z: 18 }, 'university');
    const stad = world.placeService({ x: 18, z: 20 }, 'stadium');
    expect(uni.ok).toBe(true);
    expect(stad.ok).toBe(true);

    const after = world.services.computeExternalDemandBoost();
    expect(after.residential).toBeGreaterThan(0);
    expect(after.commercial).toBeGreaterThan(0);
  });

  it('awards milestone treasury bonuses and applies municipal policy effects + serialization', () => {
    const world = createFlatWorld();
    const startTreasury = world.treasury;

    // Evaluate milestone unlock at population 30 (>= 25 hamlet)
    const evalRes = world.milestones.evaluate(30, 0.5);
    expect(evalRes.unlocked.length).toBe(1);
    expect(evalRes.unlocked[0].id).toBe('hamlet');
    expect(evalRes.rewardTreasury).toBe(8000);
    expect(world.milestones.consumeUnlockChime()).toBe(true);
    expect(world.milestones.consumeUnlockChime()).toBe(false);

    // Toggle smart_utility_grid policy
    world.togglePolicy('smart_utility_grid');
    const fx = world.milestones.getPolicyEffects();
    expect(fx.utilitySupplyMult).toBeGreaterThan(1);
    expect(fx.utilityRadiusMult).toBeGreaterThan(1);
    expect(fx.weeklyPolicyUpkeep).toBeGreaterThan(0);

    // Save/load roundtrip preserves unlocked milestones & active policies
    const saved = world.serialize();
    const restored = new WorldState();
    restored.deserialize(saved);
    const snap = restored.milestones.getSnapshot();
    expect(snap.unlockedIds).toContain('hamlet');
    expect(snap.activePolicies).toContain('smart_utility_grid');
    expect(startTreasury).toBeGreaterThan(0);
  });

  it('places coastal lighthouses near water and steers boats clear of lighthouse zones', () => {
    const world = new WorldState(); // valley preset with river
    world.setCheatState({ enabled: true, unlimitedMoney: true, infiniteUtilities: true });

    // Find a dry waterfront tile near the river
    let shorePos: { x: number; z: number } | null = null;
    for (let x = -80; x <= 80 && !shorePos; x += 4) {
      for (let z = -80; z <= 80 && !shorePos; z += 4) {
        if (!world.terrain.isWater(x, z) && world.terrain.isNearWater(x, z, 20)) {
          const check = world.placeService({ x, z }, 'lighthouse');
          if (check.ok) {
            shorePos = { x, z };
          }
        }
      }
    }
    expect(shorePos).not.toBeNull();

    // Advance boat simulation and verify boats respect the lighthouse avoidance radius
    for (let i = 0; i < 120; i++) {
      world.boats.tick(0.25, i, world.terrain, world.services, 200, world.roads, 0);
    }
    expect(world.boats.boats.size).toBeGreaterThan(0);
    for (const b of world.boats.boats.values()) {
      const dist = Math.hypot(b.x - shorePos!.x, b.z - shorePos!.z);
      expect(dist).toBeGreaterThanOrEqual(17.5);
    }
  });

  it('supports all 9 bridge styles and scales pedestrian crowd closely with population', () => {
    expect(BRIDGE_STYLES.length).toBe(10);
    expect(BRIDGE_STYLES).toContain('tied_arch');
    expect(BRIDGE_STYLES).toContain('bascule');
    expect(BRIDGE_STYLES).toContain('cantilever');
    expect(BRIDGE_STYLES).toContain('extradosed');
    expect(BRIDGE_STYLES).toContain('covered_timber');

    const world = createFlatWorld();
    world.buildRoad({ x: -70, z: 0 }, { x: 0, z: 0 }, { x: 70, z: 0 }, 'road_4lane');
    world.buildRoad({ x: -70, z: 24 }, { x: 0, z: 24 }, { x: 70, z: 24 }, 'road_2lane');
    world.paintZone({ x: 0, z: 0 }, 55, 'residential');
    world.paintZone({ x: 0, z: 24 }, 55, 'residential');
    world.cheatFillEmptyZones();
    world.cheatUpgradeAllBuildings();
    world.cheatUpgradeAllBuildings();

    const pop = world.zones.getTotals().population;
    expect(pop).toBeGreaterThan(350);

    for (let t = 0; t < 80; t++) {
      world.pedestrians.tick(0.2, t, world.roads, world.zones, world.services, world.terrain);
    }
    // Pedestrian crowd should exceed the old 180 cap and reflect high population
    expect(world.pedestrians.pedestrians.size).toBeGreaterThan(220);
  });

  it('generates multi-row zoneable lots across open interior block land', () => {
    const world = createFlatWorld();
    world.buildRoad({ x: -40, z: 0 }, { x: 0, z: 0 }, { x: 40, z: 0 }, 'road_2lane');

    // Should generate 2 rows deep on both sides (lots well beyond the first 10m curbside strip)
    const farLots = Array.from(world.zones.lots.values()).filter((l) => Math.abs(l.z) >= 14);
    expect(farLots.length).toBeGreaterThan(10);
    expect(world.zones.lots.size).toBeGreaterThanOrEqual(40);
  });
});
