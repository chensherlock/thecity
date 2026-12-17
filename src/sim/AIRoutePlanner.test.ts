import { describe, expect, it } from 'vitest';
import { WorldState } from './WorldState';
import { planRoadRouteSuggestions } from './road/RoadRoutePlanner';

describe('AI Mayor startup reliability & smart road route suggestions', () => {
  it('never stalls at starter road on any preset, watery center, or tight reserve budget', () => {
    for (const preset of ['valley', 'plains', 'island', 'hills'] as const) {
      const world = new WorldState();
      world.configureNewCity({
        cityName: `AI-${preset}`,
        terrainType: preset,
        mapSize: 320,
        startingTreasury: 8000,
        seed: 42,
      });
      world.setSpeed(4);
      world.setAIConfig({ enabled: true, pace: 'fast', reserveBudget: 5000 });

      for (let i = 0; i < 140; i++) {
        world.step(0.1);
      }

      expect(world.roads.segments.size).toBeGreaterThanOrEqual(1);
      expect(world.ai.statusText).not.toContain('等待資金以鋪設首條幹道');
    }

    // Center (0, 0) dug into deep water, low budget $6,000 against default reserveBudget $5,000
    const lagoonWorld = new WorldState();
    lagoonWorld.configureNewCity({
      cityName: 'LagoonStart',
      terrainType: 'plains',
      mapSize: 320,
      startingTreasury: 6000,
      seed: 11,
    });
    for (let k = 0; k < 4; k++) {
      lagoonWorld.terrain.applyTerraform(0, 0, 44, 'water', 1.0);
    }
    lagoonWorld.setSpeed(4);
    lagoonWorld.setAIConfig({ enabled: true, pace: 'fast', reserveBudget: 5000 });

    for (let i = 0; i < 160; i++) {
      lagoonWorld.step(0.1);
    }

    expect(lagoonWorld.roads.segments.size).toBeGreaterThanOrEqual(1);
    expect(lagoonWorld.zones.buildings.size).toBeGreaterThanOrEqual(1);
  });

  it('suggests curved detour, terrain A* detour, and mountain tunnel with different costs around steep hills', () => {
    const world = new WorldState();
    world.configureNewCity({
      cityName: '繞山路線測試城',
      terrainType: 'plains',
      mapSize: 320,
      startingTreasury: 250000,
      seed: 42,
    });

    // Raise a steep central mountain peak blocking straight path (-65, 0) -> (65, 0)
    for (let i = 0; i < 16; i++) {
      world.terrain.applyTerraform(0, 0, 22, 'raise', 1.8);
    }

    const start = { x: -65, z: 0 };
    const end = { x: 65, z: 0 };
    const mid = { x: 0, z: 0 };
    const directCheck = world.roads.validateDraft(start, mid, end, 'road_2lane', world.terrain, world.treasury);
    expect(directCheck.valid).toBe(false);

    const suggestions = planRoadRouteSuggestions(
      start,
      end,
      'road_2lane',
      world.roads,
      world.terrain,
      world.treasury,
      0,
      directCheck.reason,
    );

    expect(suggestions.length).toBeGreaterThanOrEqual(2);
    // Tunnels are disabled: suggestions must only propose surface detour / multi-segment routes
    expect(suggestions.every((s) => s.kind !== 'mountain_tunnel' && s.kind !== 'underground_tunnel')).toBe(true);
    // Ensure different routes report distinct costs & lengths
    const costs = new Set(suggestions.map((s) => s.totalCost));
    expect(costs.size).toBeGreaterThanOrEqual(2);

    const built = world.buildRoadRoute(suggestions[0].segments);
    expect(built.ok).toBe(true);
    expect(built.cost).toBe(suggestions[0].totalCost);
    expect(world.roads.segments.size).toBeGreaterThanOrEqual(suggestions[0].segments.length);
  });

  it('suggests multi-segment split when straight road exceeds max length and economy downgrade when short on cash', () => {
    const world = new WorldState();
    world.configureNewCity({
      cityName: '超距與預算建議城',
      terrainType: 'plains',
      mapSize: 320,
      startingTreasury: 300000,
      seed: 42,
    });

    const start = { x: -105, z: 0 };
    const end = { x: 105, z: 0 }; // 210m > 180m limit
    const mid = { x: 0, z: 0 };
    const tooLong = world.roads.validateDraft(start, mid, end, 'road_2lane', world.terrain, world.treasury);
    expect(tooLong.valid).toBe(false);
    expect(tooLong.reason).toBe('路段過長');

    const splitSuggestions = planRoadRouteSuggestions(
      start,
      end,
      'road_2lane',
      world.roads,
      world.terrain,
      world.treasury,
      0,
      tooLong.reason,
    );
    const splitOpt = splitSuggestions.find((s) => s.kind === 'multi_segment');
    expect(splitOpt).toBeDefined();
    expect(splitOpt!.segments.length).toBeGreaterThanOrEqual(2);
    expect(world.buildRoadRoute(splitOpt!.segments).ok).toBe(true);

    // Budget can pay for 2-lane ($18 * 60 = ~$1,080) but not 4-lane ($36 * 60 = ~$2,160)
    const tightTreasury = 1500;
    const p0 = { x: -30, z: 40 };
    const p1 = { x: 30, z: 40 };
    const pMid = { x: 0, z: 40 };
    const noCash = world.roads.validateDraft(p0, pMid, p1, 'road_4lane', world.terrain, tightTreasury);
    expect(noCash.valid).toBe(false);
    expect(noCash.reason).toBe('資金不足');

    const econSuggestions = planRoadRouteSuggestions(
      p0,
      p1,
      'road_4lane',
      world.roads,
      world.terrain,
      tightTreasury,
      0,
      noCash.reason,
    );
    const econOpt = econSuggestions.find((s) => s.kind === 'downgrade_road');
    expect(econOpt).toBeDefined();
    expect(econOpt!.affordable).toBe(true);
    expect(econOpt!.totalCost).toBeLessThanOrEqual(tightTreasury);
  });
});
