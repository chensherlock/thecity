import { describe, expect, it } from 'vitest';
import { TerrainData } from '../TerrainData';
import { RoadGraph } from './RoadGraph';
import { LaneGraph } from './LaneGraph';
import type { RoadType } from './RoadTypes';

const terrain = new TerrainData(320, 7, 'plains');

function junction() {
  const roads = new RoadGraph();
  function add(x1: number, z1: number, x2: number, z2: number, type: RoadType = 'road_2lane') {
    const result = roads.addRoad(
      { x: x1, z: z1 }, { x: (x1 + x2) / 2, z: (z1 + z2) / 2 }, { x: x2, z: z2 }, type, terrain,
    )!;
    return roads.segments.get(result.segmentIds[0])!;
  }
  const west = add(-60, 0, -30, 0);
  const main = add(-30, 0, 30, 0);
  const east = add(30, 0, 60, 0);
  const north = add(30, 0, 30, 30, 'road_4lane');
  const lanes = new LaneGraph();
  function connects(from: string, to: string) {
    lanes.rebuild(roads);
    return lanes.lanesBySegment.get(from)!.some(id =>
      lanes.lanes.get(id)!.outgoing.some(turn =>
        lanes.lanes.get(turn)!.outgoing.some(next => lanes.lanes.get(next)!.segmentId === to),
      ),
    );
  }
  return { roads, west, main, east, north, add, lanes, connects };
}

describe('road direction, turns and signal controls', () => {
  it('builds only permitted lanes and connectors and restores two-way traffic', () => {
    const { roads, main, north, east, lanes, connects } = junction();
    expect(roads.setOneWay(north.id, 1)).toBe(true);
    expect(connects(main.id, north.id)).toBe(true);
    expect(connects(north.id, main.id)).toBe(false);
    expect(lanes.lanesBySegment.get(north.id)).toHaveLength(2);
    roads.setOneWay(north.id, -1);
    expect(connects(main.id, north.id)).toBe(false);
    expect(connects(north.id, main.id)).toBe(true);
    roads.setOneWay(north.id, 0);
    expect(roads.setTurnAllowed(main.id, 'end', north.id, false)).toBe(true);
    expect(connects(main.id, north.id)).toBe(false);
    expect(connects(north.id, main.id)).toBe(true);
    expect(connects(main.id, east.id)).toBe(true);
    expect(roads.setTurnAllowed(main.id, 'end', north.id, true)).toBe(true);
    expect(connects(main.id, north.id)).toBe(true);
    expect(lanes.lanesBySegment.get(north.id)).toHaveLength(4);
  });

  it('rejects invalid edits and increments version only for actual changes', () => {
    const { roads, main, north, west, add } = junction();
    const metro = add(-40, 50, 40, 50, 'metro_track');
    const version = roads.version;
    expect(roads.setOneWay(metro.id, 1)).toBe(false);
    expect(roads.setOneWay(main.id, 0)).toBe(false);
    expect(roads.setTurnAllowed(main.id, 'start', north.id, false)).toBe(false);
    expect(roads.setTurnAllowed(main.id, 'end', main.id, false)).toBe(false);
    expect(roads.setSignal(west.startNodeId, 'off', 8)).toBe(false);
    expect(roads.setSignal(main.endNodeId, 'fixed', NaN)).toBe(false);
    expect(roads.version).toBe(version);
    expect(roads.setSignal(main.endNodeId, 'fixed', 45)).toBe(true);
    expect(roads.setSignal(main.endNodeId, 'fixed', 30)).toBe(false);
    expect(roads.nodes.get(main.endNodeId)?.greenSeconds).toBe(30);
    expect(roads.setSignal(main.endNodeId, 'off', 8)).toBe(true);
    expect(roads.nodes.get(main.endNodeId)?.greenSeconds).toBeUndefined();
    expect(roads.setSignal(main.endNodeId, 'auto', 8)).toBe(true);
    expect(roads.version).toBe(version + 3);
  });

  it('remaps inbound and outbound bans on both sides after a split and merge', () => {
    const { roads, main, west, east, north, add } = junction();
    roads.setOneWay(main.id, -1);
    roads.setTurnAllowed(main.id, 'start', west.id, false);
    roads.setTurnAllowed(main.id, 'end', north.id, false);
    roads.setTurnAllowed(west.id, 'end', main.id, false);
    roads.setTurnAllowed(east.id, 'start', main.id, false);
    roads.setSignal(main.endNodeId, 'fixed', 12);
    const branch = add(0, 0, 0, 30);
    const left = [...roads.segments.values()].find(s => s.startNodeId === main.startNodeId)!;
    const right = [...roads.segments.values()].find(s => s.endNodeId === main.endNodeId)!;
    expect(left.oneWay).toBe(-1);
    expect(right.oneWay).toBe(-1);
    expect(left.bannedTurns).toEqual({ start: [west.id] });
    expect(right.bannedTurns).toEqual({ end: [north.id] });
    expect(west.bannedTurns?.end).toEqual([left.id]);
    expect(east.bannedTurns?.start).toEqual([right.id]);
    roads.removeSegment(branch.id);
    const merged = [...roads.segments.values()].find(s => s.startNodeId === main.startNodeId)!;
    expect(merged.oneWay).toBe(-1);
    expect(merged.bannedTurns).toEqual(main.bannedTurns);
    expect(west.bannedTurns?.end).toEqual([merged.id]);
    expect(east.bannedTurns?.start).toEqual([merged.id]);
    expect(roads.nodes.get(main.endNodeId)?.greenSeconds).toBe(12);
  });

  it('does not alias snapshots or merge through a conflicting rule after demolition', () => {
    const { roads, main, north, east } = junction();
    roads.setTurnAllowed(main.id, 'end', north.id, false);
    roads.setTurnAllowed(main.id, 'end', east.id, false);
    const copy = new RoadGraph();
    copy.loadSnapshot([...roads.nodes.values()], [...roads.segments.values()]);
    copy.segments.get(main.id)!.bannedTurns!.end!.pop();
    expect(main.bannedTurns?.end).toEqual([north.id, east.id]);
    roads.removeSegment(north.id);
    expect(roads.segments.get(main.id)?.bannedTurns).toEqual({ end: [east.id] });
    expect(roads.segments.has(east.id)).toBe(true);
  });
});
