import { describe, expect, it } from 'vitest';
import { WorldState } from '../WorldState';
import { sampleLaneAt, type DirectedLane } from '../road/LaneGraph';
import { accidentDelaySeconds } from './AccidentTraffic';
import { findLanePath } from './Pathfinder';
import type { Vehicle } from './TrafficSystem';

function corridor() {
  const city = new WorldState();
  city.configureNewCity({ terrainType: 'plains', mapSize: 320, seed: 42, startingTreasury: 100000, cityName: 'Traffic' });
  const { traffic, roads, zones } = city;
  const graph = traffic.laneGraph;
  const road = (a: number, b: number) => {
    expect(city.buildRoad({ x: a, z: 0 }, { x: (a + b) / 2, z: 0 }, { x: b, z: 0 }, 'road_2lane').ok).toBe(true);
    const id = roads.findSegmentNear({ x: (a + b) / 2, z: 0 }, 2)!.id;
    return graph.lanesBySegment.get(id)![0];
  };
  const first = road(-64, 0);
  const second = road(0, 64);
  const upstream = graph.lanes.get(first)!;
  const downstream = graph.lanes.get(second)!;
  const id = downstream.segmentId!;
  const crashes = new Set([id]);
  const police = new Set<string>();
  const site = { kind: 'accident', segmentId: id, ...sampleLaneAt(downstream, 8) };
  const add = (lane: DirectedLane, dist: number, speed: number) => {
    const pose = sampleLaneAt(lane, dist);
    const v: Vehicle = {
      id: 'car' + traffic.vehicles.size, purpose: 'commute', kind: 'sedan', state: 'moving',
      originBuildingId: 'a', destBuildingId: 'b', route: findLanePath(graph, lane.id, id)!,
      routeIndex: 0, distOnLane: dist, speed, maxSpeed: 14, length: 3.4, colorIndex: 0,
      passengers: 1, capacity: 4, stuckSeconds: 0, ageSeconds: 0,
      ...pose, prevX: pose.x, prevY: pose.y, prevZ: pose.z, prevAngle: pose.angle,
    };
    traffic.vehicles.set(v.id, v);
    return v;
  };
  function step(n: number) {
    for (let i = 1; i <= n; i++) {
      traffic.tick(0.1, i, roads, zones, undefined, city.terrain, undefined, crashes, police, undefined, [], [site]);
    }
  }
  return { upstream, downstream, id, crashes, police, add, step, traffic };
}

describe('Accident traffic', () => {
  it('slows the first driver at the scene but leaves drivers past it and responders free', () => {
    const { id, downstream, add, step } = corridor();
    const lead = add(downstream, 5, 8);
    const past = add(downstream, 26, 8);
    step(1);
    expect(lead.speed).toBeGreaterThanOrEqual(6.9);
    expect(lead.speed).toBeLessThan(8);
    step(9);
    expect(lead.speed).toBeLessThan(1.5);
    expect(lead.accidentSegmentId).toBe(id);
    expect(past.speed).toBeGreaterThan(7);
    expect(past.accidentSegmentId).toBeUndefined();
    lead.emergencyIncidentId = 'ambulance';
    step(10);
    expect(lead.speed).toBeGreaterThan(4);
    expect(lead.accidentSegmentId).toBeUndefined();
  });

  it('backs up through an intersection, keeps the box clear and recovers after clearance', () => {
    const { id, upstream, downstream, add, step, crashes, traffic } = corridor();
    add(downstream, 3, 1);
    const front = add(upstream, upstream.length - 4.5, 0);
    const tail = add(upstream, upstream.length - 10, 0);
    step(10);
    expect(front.routeIndex).toBe(0);
    expect(front.state).toBe('queued');
    expect(tail.accidentSegmentId).toBe(id);
    expect(tail.stuckSeconds).toBe(0);
    expect(traffic.vehicles.size).toBe(3);
    crashes.clear();
    step(40);
    expect(front.routeIndex).toBeGreaterThan(0);
    expect(tail.accidentSegmentId).toBeUndefined();
    expect(tail.speed).toBeGreaterThan(2);
  });

  it('reduces physical delay and route cost when police direct traffic', () => {
    const { id, downstream, add, step, crashes, police } = corridor();
    const car = add(downstream, 4, 1);
    const officer = add(downstream, 9, 0);
    officer.emergencyIncidentId = 'traffic_control';
    officer.state = 'on_scene';
    const delay = accidentDelaySeconds(id, crashes, police);
    police.add(id);
    step(18);
    expect(car.distOnLane).toBeGreaterThan(10);
    expect(car.speed).toBeGreaterThan(4);
    expect(accidentDelaySeconds(id, crashes, police)).toBeLessThan(delay);
    expect(accidentDelaySeconds('other', crashes, police)).toBe(0);
  });
});
