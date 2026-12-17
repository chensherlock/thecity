import type { EmergencyIncident } from './EmergencySystem';
import type { WorldState } from './WorldState';
import type { Vec2 } from './road/RoadTypes';
import type { Vehicle } from './traffic/TrafficSystem';
import { commandFacility } from './traffic/FacilityCommand';
import { dry, footRoute, rescueRoute, type RescueKind } from './RescueRoute';

export const stages = { driving:'前往停靠點', parking:'路邊停靠', walking:'步行前往現場',
  working:'現場處理', boarding:'步行返回車輛', returning:'返站中', done:'已返站' };
export interface Team extends Vec2 {
  kind: RescueKind;
  id: string;
  base: string;
  phase: keyof typeof stages;
  stop: Vec2;
  path: Vec2[];
  index: number;
  angle: number;
  work: number;
  stride: number;
  entered?: boolean;
  blocked?: boolean;
  retryAt?: number;
  hose?: {length:number; charge:number; flow:number};
}
export function stageLabel(t: Team) {
  if (t.blocked) return '道路或步道中斷';
  if (t.kind === 'ambulance' && t.phase==='boarding') return '抬送傷患回車';
  if (t.kind === 'ambulance' && t.phase==='returning') return '送醫中';
  if (t.hose && ['walking','working','boarding'].includes(t.phase)) {
    const action=t.phase==='boarding'?'回收水帶':t.phase==='walking'?'鋪設水帶':t.hose.flow?'噴水滅火':'水帶加壓';
    return action+' · '+Math.round(t.hose.length)+' 公尺';
  }
  return stages[t.phase];
}

export function sendTeam(w:WorldState, inc:EmergencyIncident, kind:RescueKind, v?:Vehicle) {
  const teams = inc.teams!;
  if (teams.some(t=>t.kind===kind) || (v && (v.parkingManeuver || v.emergencyIncidentId))) return;
  const plan = rescueRoute(w,inc,kind,teams.map(t=>t.path[0]),v);
  if (!plan) return;
  const {base,route,path,stop} = plan;
  const car = v ?? w.traffic.dispatchEmergencyVehicle(kind,base,stop.segment,inc.id,stop.point,w.roads,route);
  if (!car) return;
  if (v) {
    car.route = route;
    car.routeIndex = 0;
    car.emergencyIncidentId = inc.id;
    car.emergencyTargetX = stop.point.x;
    car.emergencyTargetZ = stop.point.z;
    car.emergencyRole = 'respond';
    car.purpose = 'emergency';
    car.state = 'moving';
    car.destBuildingId = stop.segment;
    delete car.returnStationId;
    delete car.commuteDestination;
  }
  const fire=kind==='fire_truck' && inc.kind==='fire';
  if (fire && path.length>=2) {
    const a=path[path.length-2];
    const d=Math.hypot(a.x-inc.x,a.z-inc.z);
    const f=Math.min(0.8,5/Math.max(d,0.01));
    path[path.length-1]={x:inc.x+(a.x-inc.x)*f,z:inc.z+(a.z-inc.z)*f};
  }
  teams.push({hose:fire?{length:0,charge:0,flow:0}:undefined,id:car.id,base:base.id,kind,phase:'driving',stop:stop.point,path,index:1,
    x:path[0].x,z:path[0].z,angle:0,work:0,stride:0});
  if (kind==='police_car') {
    inc.policeVehicleId=car.id;
    inc.policeStationId=base.id;
  } else if (kind==='ambulance') {
    inc.ambulanceVehicleId=car.id;
    inc.ambulanceStationId=base.id;
    inc.ambulancePhase='en_route';
    inc.hospitalLabel=base.type==='hospital'?'綜合醫院':'社區診所';
  } else {
    inc.firstResponderId=car.id;
    inc.firstResponderStationId=base.id;
  }
  inc.assignedVehicleId=inc.ambulanceVehicleId ?? inc.policeVehicleId ?? car.id;
  inc.assignedStationId=inc.ambulanceStationId ?? inc.policeStationId ?? base.id;
  inc.status='dispatched';
  return car;
}

export function hosePath(t:Team):Vec2[] {
  const end=t.phase==='boarding'?t.index+1:t.index;
  return [...t.path.slice(0,end),{x:t.x,z:t.z}];
}

function walk(t:Team, w:WorldState, dt:number) {
  const returning = t.phase==='boarding';
  const dest = t.path[t.index];
  const dx=dest.x-t.x, dz=dest.z-t.z;
  const d=Math.hypot(dx,dz);
  const step=Math.min(d,dt*(returning && t.kind==='ambulance'?1.55:2.65));
  const next={x:t.x+dx*step/(d||1),z:t.z+dz*step/(d||1)};
  if (!dry(w,next)) {
    t.blocked=true;
    if (w.clock.getTick()>=(t.retryAt ?? 0)) {
      t.retryAt=w.clock.getTick()+30;
      const goal=returning?t.path[0]:t.path[t.path.length-1];
      const detour=footRoute(w,{x:t.x,z:t.z},goal);
      if (detour) {
        if (returning) {
          t.path=detour.reverse();
          t.index=t.path.length-2;
        } else {
          t.path=[...t.path.slice(0,t.index),...detour];
        }
      }
    }
    return false;
  }
  t.blocked=false;
  t.angle=Math.atan2(dx,dz);
  t.x=next.x;
  t.z=next.z;
  t.stride+=step;
  if (t.hose) t.hose.length=returning && t.index===0 && step>=d ? 0 : Math.max(0,t.hose.length+(returning?-step:step));
  if (d>step) return false;
  if (t.index===(returning?0:t.path.length-1)) return true;
  t.index+=returning?-1:1;
  return false;
}

export function advanceTeam(w:WorldState,inc:EmergencyIncident,t:Team,dt:number) {
  const car=w.traffic.vehicles.get(t.id);
  if (t.phase==='done') return;
  if (!car) {
    if (t.entered) {
      t.phase='done';
      if (t.kind==='ambulance' && t.work>=1) {
        inc.ambulancePhase='delivered';
        w.traffic.totalPassengersCarried++;
        return 'hospital_arrival';
      }
    } else t.blocked=true;
    return;
  }
  if (t.phase==='returning') {
    if (car.parkingManeuver?.mode==='returning') t.entered=true;
    return;
  }
  if (t.phase==='driving') {
    if (car.routeIndex!==car.route.length-1) return;
    const lane=w.traffic.laneGraph.lanes.get(car.route[car.routeIndex]);
    if (!lane?.samples.length) return;
    const offset=(p:Vec2)=>Math.hypot(p.x-t.stop.x,p.z-t.stop.z);
    const stop=lane.samples.reduce((a,b)=>offset(a)<offset(b)?a:b);
    if (car.distOnLane+1.5<stop.dist) return;
    car.state='on_scene';
    car.speed=0;
    t.phase='parking';
  }
  if (t.phase==='parking') {
    const curb=t.path[0];
    const d=Math.hypot(car.x-curb.x,car.z-curb.z);
    const f=Math.min(1,dt*4/Math.max(0.01,d));
    car.x+=(curb.x-car.x)*f;
    car.z+=(curb.z-car.z)*f;
    car.y+=(w.terrain.getHeightAt(curb.x,curb.z)+0.25-car.y)*f;
    if (f===1) t.phase='walking';
    return;
  }
  // Rebuilding the road graph can resnap stopped vehicles to the travel lane.
  car.x=t.path[0].x;
  car.z=t.path[0].z;
  car.speed=0;
  car.state='on_scene';
  if (inc.kind==='fire' && t.kind==='fire_truck') t.hose ??= {length:0,charge:0,flow:0};
  if (inc.support && t.phase==='walking' && t.blocked) {
    // Retrace only the part of the path the crew actually covered.
    t.path=[...t.path.slice(0,t.index),{x:t.x,z:t.z}];
    t.phase='boarding';
    t.index=t.path.length-2;
    t.blocked=false;
  }
  if (t.phase==='walking') {
    if (!walk(t,w,dt)) return;
    t.phase='working';
    inc.status='on_scene';
    if (t.kind==='ambulance') inc.ambulancePhase='loading';
    if (t.kind==='police_car') { inc.policeOnScene=true; return 'police_whistle'; }
  }
  if (t.phase==='working') {
    const firstAid=t.kind==='fire_truck' && inc.kind==='accident';
    if (t.hose) {
      t.angle=Math.atan2(inc.x-t.x,inc.z-t.z);
      t.hose.charge=Math.min(1,t.hose.charge+dt/(0.6+t.hose.length/25));
      t.hose.flow=t.hose.charge===1?1/(1+t.hose.length/180):0;
    }
    t.work=Math.min(1,t.work+dt*(t.hose?.flow ?? 1)/(firstAid?30:4.2));
    if (t.kind==='ambulance') inc.ambulanceLoadingProgress=t.work;
    if (t.work<1) return;
    if (t.kind==='police_car') inc.policeOnScene=false;
    if (t.hose) t.hose.flow=0;
    t.phase='boarding';
    t.index=t.path.length-2;
    if (t.kind==='ambulance') return 'stretcher_load';
  }
  if (t.phase==='boarding' && walk(t,w,dt)) {
    const destinations=[t.base,...[...w.services.buildings.keys()].filter(id=>id!==t.base)];
    const destination=destinations.find(id=>commandFacility(w,t.id,id,true).ok);
    if (!destination) { t.blocked=true; return; }
    t.base=destination;
    t.phase='returning';
    t.blocked=false;
    if (t.kind==='ambulance' && t.work>=1) {
      inc.patientLoaded=true;
      inc.ambulancePhase='transporting';
      car.passengers=1;
    }
  }
}
