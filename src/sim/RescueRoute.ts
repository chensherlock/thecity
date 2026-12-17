import type { WorldState } from './WorldState';
import { ROAD_SPECS, type Vec2 } from './road/RoadTypes';
import { evalQuadBezier } from './road/BezierMath';
import { findLanePath } from './traffic/Pathfinder';
import { SERVICE_SPECS } from './services/ServiceTypes';
import type { Vehicle } from './traffic/TrafficSystem';

export type RescueKind = 'police_car' | 'fire_truck' | 'ambulance';
const stations = { police_car: ['police'], fire_truck: ['fire'], ambulance: ['hospital','clinic'] };
const distance = (a: Vec2, b: Vec2) => Math.hypot(a.x - b.x, a.z - b.z);

export function dry(w: WorldState, p: Vec2) {
  return Math.max(Math.abs(p.x), Math.abs(p.z)) < w.terrain.halfSize &&
    !w.terrain.isWater(p.x, p.z) && w.surfaceWater.getDepthAt(p.x, p.z, w.terrain) < 0.35;
}

// Test the direct approach first, then route around water, steep slopes and building footprints.
export function footRoute(w: WorldState, start: Vec2, goal: Vec2): Vec2[] | undefined {
  const obstacles: (Vec2 & {r: number})[] = [];
  for (const b of w.zones.buildings.values()) obstacles.push({x:b.x,z:b.z,r:Math.min(b.width,b.depth)*0.48});
  for (const b of w.services.buildings.values()) obstacles.push({x:b.x,z:b.z,r:SERVICE_SPECS[b.type].size*0.46});
  const blocks = obstacles.filter(b => distance(b, goal) > b.r && distance(b,start) > b.r);
  function clear(a: Vec2, b: Vec2) {
    const steps = Math.ceil(distance(a, b));
    let height = w.terrain.getHeightAt(a.x,a.z);
    for (let i=1; i<=steps; i++) {
      const p = { x: a.x+(b.x-a.x)*i/steps, z:a.z+(b.z-a.z)*i/steps };
      if (!dry(w,p) || blocks.some(o => distance(o,p) < o.r)) return false;
      const next = w.terrain.getHeightAt(p.x,p.z);
      if (Math.abs(next-height)>1.2) return false;
      height = next;
    }
    return true;
  }
  if (!dry(w,start) || !dry(w,goal)) return;
  const end = {x:goal.x,z:goal.z};
  if (clear(start,end)) return [start,end];
  const queue = [start];
  const parent = [-1];
  const seen = new Set(['0/0']);
  for (let i=0; i<queue.length && i<6500; i++) {
    const p = queue[i];
    if (distance(p,end)<5 && clear(p,end)) {
      const path = [end];
      for (let j=i; j>=0; j=parent[j]) path.push(queue[j]);
      return path.reverse();
    }
    for (const [dx,dz] of [[3,0],[-3,0],[0,3],[0,-3],[3,3],[3,-3],[-3,3],[-3,-3]]) {
      const next = {x:p.x+dx,z:p.z+dz};
      const key = Math.round(next.x-start.x)+'/'+Math.round(next.z-start.z);
      if (seen.has(key) || !clear(p,next)) continue;
      seen.add(key);
      parent.push(i);
      queue.push(next);
    }
  }
}

export function rescueRoute(w: WorldState, goal: Vec2, kind: RescueKind, other: Vec2[], vehicle?: Vehicle) {
  const graph = w.traffic.laneGraph;
  if (graph.builtRoadVersion !== w.roads.version) w.traffic.syncWithRoads(w.roads,w.terrain);
  const blocked = new Set(w.floodedSegments.keys());
  const bases = [...w.services.buildings.values()].filter(b => stations[kind].includes(b.type) &&
    b.nearestSegmentId && !blocked.has(b.nearestSegmentId)).sort((a,b) =>
      Number(b.id===vehicle?.originBuildingId)-Number(a.id===vehicle?.originBuildingId) ||
      distance(a,goal)-distance(b,goal));
  if (!bases.length || !dry(w,goal)) return;
  const candidates: {segment:string; point:Vec2; curb:Vec2; dist:number}[] = [];
  for (const seg of w.roads.segments.values()) {
    if (blocked.has(seg.id) || (seg.type !== 'road_2lane' && seg.type !== 'road_4lane')) continue;
    const curve = w.roads.getSegmentCurve(seg);
    const steps = Math.max(2,Math.ceil(seg.length/3));
    for (let i=1;i<steps;i++) {
      const point = evalQuadBezier(curve.p0,curve.p1,curve.p2,i/steps);
      const ahead = evalQuadBezier(curve.p0,curve.p1,curve.p2,(i+1)/steps);
      const scale = (ROAD_SPECS[seg.type].totalWidth/2-0.65)/Math.max(0.01,distance(point,ahead));
      for (const side of [1,-1]) {
        const curb = {x:point.x+(ahead.z-point.z)*scale*side,z:point.z-(ahead.x-point.x)*scale*side};
        if (other.some(o=>distance(o,curb)<5) || !dry(w,curb)) continue;
        candidates.push({segment:seg.id,point,curb,dist:distance(curb,goal)});
      }
    }
  }
  candidates.sort((a,b)=>a.dist-b.dist);
  const unreachable = new Set<string>();
  let attempts = 0;
  for (const stop of candidates) {
    if (unreachable.has(stop.segment)) continue;
    let connected = false;
    for (const base of bases) {
      const home = base.nearestSegmentId!;
      const starts = vehicle ? [vehicle.route[vehicle.routeIndex]] : graph.lanesBySegment.get(home) ?? [];
      const routes = starts.map(id=>findLanePath(graph,id,stop.segment,1500,blocked)).filter(r=>!!r);
      if (!routes.length || !graph.lanesBySegment.get(stop.segment)?.some(id=>findLanePath(graph,id,home,1500,blocked))) continue;
      connected = true;
      const route = routes.find(r=>{
        const samples = graph.lanes.get(r[0])!.samples;
        const nearest = (p:Vec2) => samples.reduce((a,b)=>distance(a,p)<distance(b,p)?a:b).dist;
        return r.length>1 || nearest(stop.point)>=(vehicle?.distOnLane ?? nearest(base))-1;
      });
      if (!route) continue;
      const path = footRoute(w,stop.curb,goal);
      if (path) return {base,route,path,stop};
      if (++attempts>=4) return;
      break;
    }
    if (!connected) unreachable.add(stop.segment);
  }
}
