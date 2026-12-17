import type { EmergencyIncident } from './EmergencySystem';
import type { WorldState } from './WorldState';
import type { Vec2 } from './road/RoadTypes';
import { BOAT_AIR_DRAFT } from './traffic/BoatSystem';

export interface Support {
  mode:'air'|'boat';
  id:string;
  base:string;
  phase:'outbound'|'working'|'returning'|'done';
  route:(Vec2 & {key?:string})[];
  index:number;
  work:number;
}

export function supportLabel(s:Support, fire:boolean) {
  const unit=s.mode==='air'?'直升機':'救援艇';
  if (s.phase==='working') return unit+(fire?'灑水滅火':s.mode==='air'?'吊掛救援':'水上救援');
  return unit+({outbound:'前往現場',returning:'返航中',done:'已返航'})[s.phase];
}

export function dispatchSupport(w:WorldState, inc:EmergencyIncident) {
  if (inc.support) return false;
  const id='rescue_'+inc.id;
  const distance=(p:Vec2)=>Math.hypot(p.x-inc.x,p.z-inc.z);
  const busy=new Set([...w.emergency.incidents.values()].map(i=>i.support?.base));
  const sources=[...w.services.buildings.values()].filter(b=>!busy.has(b.id)).sort((a,b)=>distance(a)-distance(b));
  for (const pier of sources) {
    if (pier.type!=='ferry_pier') continue;
    const route=w.boats.rescuePath(pier,inc,w.terrain,w.roads,w.weather.tideOffset);
    if (!route) continue;
    const {x,z,key}=route[0];
    w.boats.boats.set(id,{
      id,rescueId:inc.id,kind:'ferry',colorIndex:1,x,z,y:w.terrain.waterLevel+0.06,
      prevX:x,prevZ:z,angle:pier.angle,prevAngle:pier.angle,speed:0,cruiseSpeed:11,
      targetX:x,targetZ:z,currentCellKey:key,prevCellKey:null,bobPhase:0,
      airDraft:BOAT_AIR_DRAFT.ferry,blockedByBridge:false,passengers:0,capacity:4,
      state:'cruising',dockTimer:0,originPierId:pier.id,originPierLabel:'救援碼頭',
      targetPierId:null,targetPierLabel:null,completedTrips:0,pathKeys:[],
    });
    inc.support={id,base:pier.id,mode:'boat',route,index:0,phase:'outbound',work:0};
    break;
  }
  if (!inc.support) {
    const base=sources.find(b=>['helipad','hospital','airport'].includes(b.type));
    if (!base) return false;
    const {x,y,z}=w.airTraffic.getHomePadPosition(base);
    let altitude=Math.max(y,inc.y)+38;
    const steps=Math.ceil(distance({x,z})/5);
    for(let i=1;i<steps;i++) altitude=Math.max(altitude,w.terrain.getHeightAt(x+(inc.x-x)*i/steps,z+(inc.z-z)*i/steps)+38);
    w.airTraffic.aircraft.set(id,{
      id,rescueId:inc.id,kind:'helicopter',mission:'medical',homeServiceId:base.id,colorIndex:2,
      x,y,z,prevX:x,prevY:y,prevZ:z,angle:base.angle,prevAngle:base.angle,
      pitch:0,prevPitch:0,bank:0,prevBank:0,speed:0,cruiseSpeed:32,cruiseAltitude:altitude,
      targetX:inc.x,targetZ:inc.z,waypoints:[],waypointIndex:0,phase:'takeoff',phaseTimer:0,
      passengers:0,capacity:6,groundY:y,
    });
    inc.support={id,base:base.id,mode:'air',route:[{x,z},{x:inc.x,z:inc.z}],index:1,phase:'outbound',work:0};
  }
  inc.status='dispatched';
  if (inc.kind==='accident') inc.ambulancePhase='en_route';
  return true;
}

export function advanceSupport(w:WorldState,inc:EmergencyIncident,s:Support,dt:number) {
  if (s.phase==='done') return;
  const air=w.airTraffic.aircraft.get(s.id);
  const boat=w.boats.boats.get(s.id);
  const unit=air ?? boat;
  const release=()=>{
    w.airTraffic.aircraft.delete(s.id);
    w.boats.boats.delete(s.id);
  };
  const retry=()=>{
    release();
    delete inc.support;
    inc.nextDispatch=0;
    inc.status='reported';
    inc.patientLoaded=false;
    if (inc.kind==='accident') inc.ambulancePhase='pending';
  };
  const home=w.services.buildings.get(s.base);
  if (!unit || !home) return retry();
  unit.prevX=unit.x;
  unit.prevZ=unit.z;
  unit.prevAngle=unit.angle;
  if (air) {
    air.prevY=air.y;
    air.groundY=w.airTraffic.getHomePadPosition(home).y;
  }
  if (boat) {
    boat.y=w.terrain.waterLevel+0.06;
    boat.bobPhase+=dt;
  }
  if (s.phase==='working') {
    s.work=Math.min(1,s.work+dt/6);
    if (s.work===1) {
      s.phase='returning';
      s.index=Math.max(0,s.route.length-2);
      if (air) air.phase='takeoff';
      if (boat) boat.state='cruising';
      if (inc.kind==='accident') {
        unit.passengers=1;
        inc.patientLoaded=true;
        inc.ambulancePhase='transporting';
      }
    }
    return;
  }
  const returning=s.phase==='returning';
  const target=s.route[s.index];
  unit.targetX=target.x;
  unit.targetZ=target.z;
  const dx=target.x-unit.x,dz=target.z-unit.z,d=Math.hypot(dx,dz);
  if (air && air.phase==='takeoff') {
    air.y=Math.min(air.cruiseAltitude,air.y+dt*10);
    if (air.y===air.cruiseAltitude) air.phase='cruise';
    return;
  }
  if (d>0.001) {
    const step=Math.min(d,unit.cruiseSpeed*dt);
    unit.angle=Math.atan2(dx,dz);
    unit.speed=unit.cruiseSpeed;
    unit.x+=dx*step/d;
    unit.z+=dz*step/d;
    if (boat && (!w.terrain.isWater(boat.x,boat.z) ||
        w.boats.isBoatBlockedAt(boat.x,boat.z,boat.airDraft,w.roads,w.terrain,w.weather.tideOffset))) return retry();
    if (step<d) return;
  }
  if (boat && target.key) boat.currentCellKey=target.key;
  if (s.index!==(returning?0:s.route.length-1)) {
    s.index+=returning?-1:1;
    return;
  }
  unit.speed=0;
  if (air) {
    const y=returning?air.groundY:inc.y+14;
    air.phase='landing';
    air.y=Math.max(y,air.y-dt*9);
    if (air.y>y) return;
    air.phase='cruise';
  }
  if (!returning) {
    if (boat) boat.state='boarding';
    inc.status='on_scene';
    if (inc.kind==='accident') inc.ambulancePhase='loading';
    s.phase='working';
    return;
  }
  release();
  s.phase='done';
  if (inc.kind==='accident') inc.ambulancePhase='delivered';
}
