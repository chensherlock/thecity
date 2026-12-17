import { isZonableRoadType } from '../road/RoadElevation';
import type { RoadGraph } from '../road/RoadGraph';
import type { RoadSegment } from '../road/RoadTypes';
import type { TrafficSystem } from './TrafficSystem';

type End = 'start' | 'end';
type Mode = 'auto' | 'fixed' | 'off';
export type TrafficRule =
  | { type: 'direction'; direction: 0 | 1 | -1 }
  | { type: 'signal'; end: End; mode: Mode; seconds: number }
  | { type: 'turn'; end: End; target: string; allowed: boolean };

export function roadControls(roads: RoadGraph, traffic: TrafficSystem, segment: RoadSegment) {
  if (!isZonableRoadType(segment.type)) return null;
  function endpoint(end: End) {
    const first = end === 'start';
    const node = roads.nodes.get(first ? segment.startNodeId : segment.endNodeId)!;
    const arms = roads.getConnectedSegments(node.id);
    const incoming = segment.oneWay !== (first ? 1 : -1);
    const signal = traffic.signals.get(node.id);
    const turns = arms.filter(s => s.id !== segment.id && isZonableRoadType(s.type)).map(s => {
      const dx = node.x - segment.control.x;
      const dz = node.z - segment.control.z;
      const tx = s.control.x - node.x;
      const tz = s.control.z - node.z;
      const angle = Math.atan2(dx * tz - dz * tx, dx * tx + dz * tz);
      const other = roads.nodes.get(s.startNodeId === node.id ? s.endNodeId : s.startNodeId)!;
      return {
        id: s.id,
        label: Math.abs(angle) < 0.5 ? '直行' : angle > 0 ? '右轉' : '左轉',
        angle, x: other.x, z: other.z,
        blocked: s.oneWay === (s.startNodeId === node.id ? -1 : 1),
        allowed: !segment.bannedTurns?.[end]?.includes(s.id),
      };
    }).sort((a, b) => a.angle - b.angle);
    return {
      end, x: node.x, z: node.z, incoming, turns,
      canSignal: arms.length >= 3 && !arms.some(s => s.type === 'metro_track'),
      mode: node.signalMode ?? 'auto', seconds: node.greenSeconds ?? 8,
      light: signal && incoming ? traffic.getSignalState(node.id, segment.id) : null,
    };
  }
  return {
    id: segment.id, direction: segment.oneWay ?? 0,
    start: endpoint('start'), end: endpoint('end'),
  };
}
