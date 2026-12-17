import { describe, expect, it } from 'vitest';
import { LaneGraph } from '../road/LaneGraph';
import { ZoneSystem } from '../zoning/ZoneSystem';
import { ServiceSystem } from '../services/ServiceSystem';
import type { ActiveZoneType } from '../zoning/ZoneTypes';
import { planCommutes } from './CommutePlanner';

function city() {
  const graph = new LaneGraph();
  const zones = new ZoneSystem();
  const services = new ServiceSystem();
  function lane(id: string, outgoing: string[], segmentId = id, isMetro = false) {
    graph.lanes.set(id, {
      id, segmentId, isMetro, outgoing, incoming: [], kind: 'segment',
      speedLimit: 10, length: 10, samples: [], congestion: 0,
      startPoint: { x: 0, z: 0 }, endPoint: { x: 10, z: 0 },
    });
  }
  function add(id: string, zone: ActiveZoneType, segmentId: string, x: number, amount: number) {
    const geo = { id, x, z: 0, y: 0, angle: 0, width: 6, depth: 6, zone };
    zones.lots.set(id, { ...geo, segmentId, side: 1, buildingId: id });
    zones.buildings.set(id, {
      ...geo, lotId: id, variant: 0, level: 1, ageTicks: 50, progress: 1,
      residents: zone === 'residential' ? amount : 0, jobs: zone === 'residential' ? 0 : amount,
    });
  }
  function stop(id: string, nearestSegmentId: string, x: number) {
    services.buildings.set(id, { id, type: 'bus_stop', x, y: 0, z: 0, angle: 0, size: 6, nearestSegmentId });
  }
  lane('a', ['mid']);
  lane('mid', ['a', 'b']);
  lane('b', ['mid']);
  lane('island', []);
  const plan = (...blocked: string[]) => planCommutes(zones, services, graph, new Set(blocked));
  return { add, lane, stop, plan, graph, zones, services };
}

describe('CommutePlanner', () => {
  it('preserves reachable incumbents before filling vacancies, respecting closures and cuts', () => {
    const { add, zones, services, graph } = city();
    add('a', 'residential', 'a', 0, 6);
    add('moved', 'residential', 'b', 40, 6);
    add('firm', 'commercial', 'a', 10, 5);
    const plan = (jobs: number, blocked: string[] = []) =>
      planCommutes(zones, services, graph, new Set(blocked), undefined, undefined, false,
        new Map([['a', 4], ['moved', 4]]), new Map([['firm', jobs]]),
        id => new Map([['firm', id === 'moved' ? 3 : 0]])).pairs;
    expect(plan(5).map(p => [p.homeId, p.workers])).toEqual([['a', 2], ['moved', 3]]);
    expect(plan(2).map(p => [p.homeId, p.workers])).toEqual([['moved', 2]]);
    expect(plan(3, ['mid']).map(p => [p.homeId, p.workers])).toEqual([['a', 3]]);
    expect(plan(0)).toHaveLength(0);
  });

  it('does not count the outward trip alone on a one-way dead end', () => {
    const { graph, add, plan } = city();
    graph.lanesBySegment.set('island', ['island']);
    graph.lanes.get('island')!.direction = 1;
    add('home', 'residential', 'island', 0, 6);
    add('shop', 'commercial', 'island', 80, 5);
    expect(plan().pairs).toHaveLength(0);
  });

  it('shares a small workforce between nearby shops and industry', () => {
    const { add, plan } = city();
    add('home', 'residential', 'a', 0, 6);
    add('shop', 'commercial', 'a', 15, 5);
    add('plant', 'industrial', 'b', 90, 7);
    const result = plan();
    expect(result).toEqual(plan());
    expect(result.workers).toBe(4);
    expect(result.jobs).toBe(12);
    expect(result.pairs.map(p => p.workId)).toEqual(['shop', 'plant']);
    expect(result.pairs[0].walk).toBeGreaterThan(0);
    expect(result.pairs[1].walk).toBe(0);
    expect(result.pairs.reduce((n, p) => n + p.workers, 0)).toBe(4);
  });

  it('requires round-trip lane access and ignores metro and flooded links', () => {
    const { add, lane, plan } = city();
    add('a', 'residential', 'a', 0, 29);
    add('b', 'industrial', 'b', 60, 12);
    add('near', 'commercial', 'island', 1, 4);
    expect(plan().pairs).toMatchObject([{ workers: 12, workId: 'b' }]);
    expect(plan('mid')).toEqual({ workers: 20, jobs: 16, pairs: [] });
    expect(plan('a').pairs).toHaveLength(0);
    lane('b', []);
    expect(plan().pairs).toHaveLength(0);
    lane('b', ['mid']);
    lane('mid', ['a', 'b'], 'mid', true);
    expect(plan().pairs).toHaveLength(0);
  });

  it('counts only distinct reachable local stops and always retains cars', () => {
    const { add, stop, plan } = city();
    add('home', 'residential', 'a', 0, 29);
    add('shop', 'commercial', 'b', 60, 25);
    stop('center', 'mid', 30);
    stop('island', 'island', 60);
    stop('far', 'b', 150);
    expect(plan().pairs[0].bus).toBe(0);
    stop('start', 'a', 2);
    stop('end', 'b', 62);
    const p = plan().pairs[0];
    expect(p).toMatchObject({ homeStopId: 'start', workStopId: 'end', workers: 20 });
    expect(p.bus).toBeGreaterThan(0);
    expect(p.car).toBeGreaterThan(0);
    expect(p.walk + p.bus + p.car).toBe(20);
  });

  it('prefers the nearest jobs and shares capacity across parallel lanes', () => {
    const { add, lane, plan } = city();
    lane('otherA', ['otherB'], 'a');
    lane('otherB', ['otherA'], 'b');
    add('home1', 'residential', 'a', 0, 8);
    add('home2', 'residential', 'a', 0, 8);
    add('far', 'commercial', 'b', 80, 4);
    add('near', 'commercial', 'b', 20, 3);
    const result = plan();
    expect(result.workers).toBe(11);
    expect(result.pairs[0]).toMatchObject({ workId: 'near', workers: 3 });
    expect(result.pairs.reduce((n, p) => n + p.workers, 0)).toBe(7);
  });
});
