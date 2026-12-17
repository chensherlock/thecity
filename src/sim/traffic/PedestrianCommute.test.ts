import { describe, expect, it } from 'vitest';
import { TerrainData } from '../TerrainData';
import { RoadGraph } from '../road/RoadGraph';
import { ServiceSystem } from '../services/ServiceSystem';
import { ZoneSystem } from '../zoning/ZoneSystem';
import type { CommuteFlow } from './CommuteTypes';
import { PedestrianSystem } from './PedestrianSystem';

const terrain = new TerrainData(320, 7, 'plains');

function fixture(adjacent = false) {
  const roads = new RoadGraph();
  const zones = new ZoneSystem();
  const services = new ServiceSystem();
  const system = new PedestrianSystem();
  const flooded = new Map<string, { depth: number; reason: string }>();
  for (const x of [-30, 0, 30]) roads.nodes.set(String(x), { id: String(x), x, z: 0, elevation: 1 });
  roads.segments.set('a', {
    id: 'a', type: 'road_2lane', startNodeId: '-30', endNodeId: '0',
    length: 30, control: { x: -15, z: 0 },
  });
  // Reversed segment orientation exercises the transition at a shared end node.
  roads.segments.set('b', {
    id: 'b', type: 'road_2lane', startNodeId: '30', endNodeId: '0',
    length: 30, control: { x: 15, z: 0 },
  });
  for (const id of ['home', 'work']) {
    const home = id === 'home';
    const second = !home && adjacent;
    const geo = { id, x: home ? -20 : second ? 10 : -5, y: 1, z: 8, width: 6, depth: 6, angle: 0 };
    const zone = home ? 'residential' : 'commercial';
    zones.lots.set(id, {
      ...geo, zone, buildingId: id, side: second ? -1 : 1, segmentId: second ? 'b' : 'a',
    });
    zones.buildings.set(id, {
      ...geo, zone, lotId: id, variant: 0, level: 1, ageTicks: 100,
      progress: 1, residents: home ? 6 : 0, jobs: home ? 0 : 5,
    });
  }
  const flow: CommuteFlow = {
    period: 'morning', intensity: 1,
    pairs: [{ homeId: 'home', workId: 'work', workers: 3, walk: 1, bus: 0, car: 2, distance: 30 }],
  };
  let tick = 0;
  function step(count: number) {
    for (let i = 0; i < count; i++) {
      system.tick(0.1, ++tick, roads, zones, services, terrain, flooded, flow);
    }
  }
  const walkers = () => [...system.pedestrians.values()].filter(p => p.commute);
  return { system, flow, step, walkers, roads, flooded, services };
}

describe('pedestrian commutes', () => {
  it('departs once per peak, restores the trip and reverses direction after work', () => {
    const { system, flow, step, walkers } = fixture();
    step(5);
    const outbound = walkers()[0];
    expect(outbound.commute).toMatchObject({ originId: 'home', destinationId: 'work' });
    expect(outbound.x).toBeGreaterThan(outbound.prevX);
    const state = system.saveState();
    system.clear();
    system.loadState(state);
    step(10);
    expect(walkers()).toHaveLength(1);
    expect(walkers()[0].id).toBe(outbound.id);
    step(100);
    expect(walkers()).toHaveLength(0);
    flow.period = 'offpeak';
    step(10);
    expect(walkers()).toHaveLength(0);
    flow.period = 'evening';
    step(5);
    const inbound = walkers()[0];
    expect(inbound.commute).toMatchObject({ originId: 'work', destinationId: 'home' });
    expect(inbound.x).toBeLessThan(inbound.prevX);
    step(100);
    expect(walkers()).toHaveLength(0);
  });

  it('follows an adjacent sidewalk to the workplace and preserves the local crowd', () => {
    const { services, system, step, walkers } = fixture(true);
    services.buildings.set('dome', {
      id: 'dome', type: 'dome', x: -10, y: 0, z: 10, size: 10, angle: 0,
      nearestSegmentId: 'a', domeCrowdPhase: 'active', domeEvent: 'concert',
    });
    step(5);
    const localCount = system.pedestrians.size - walkers().length;
    step(135);
    expect(walkers()[0]).toMatchObject({ segmentId: 'b', direction: -1, side: -1 });
    expect(walkers()[0].x).toBeGreaterThan(0);
    step(60);
    expect(walkers()).toHaveLength(0);
    expect(system.pedestrians.size).toBeGreaterThanOrEqual(localCount);
    expect([...system.pedestrians.values()].some(p => p.domeRole === 'attending')).toBe(true);
  });

  it('rejects closed or disconnected destinations and stops when a flood arrives', () => {
    const { roads, step, walkers, flooded } = fixture(true);
    const dest = roads.segments.get('b')!;
    dest.type = 'road_tunnel';
    step(5);
    expect(walkers()).toHaveLength(0);
    dest.type = 'road_2lane';
    dest.endNodeId = '30';
    step(5);
    expect(walkers()).toHaveLength(0);
    dest.endNodeId = '0';
    step(5);
    expect(walkers()).toHaveLength(1);
    flooded.set('b', { depth: 3, reason: 'storm' });
    step(1);
    expect(walkers()).toHaveLength(0);
  });
});
