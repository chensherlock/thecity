import { expect, it } from 'vitest';
import { WorldState } from './WorldState';

const p=(x:number,z:number)=>({x,z});
function city(island=false) {
  const w=new WorldState();
  w.configureNewCity({terrainType:island?'island':'plains',mapSize:320,seed:42,cityName:'Rescue',startingTreasury:900000});
  w.emergency.autoEventsEnabled=false;
  w.setWeatherMode('clear');
  if (island) expect(w.placeService(p(-92,-20),'ferry_pier').ok).toBe(true);
  expect(w.placeService(p(32,-28),'helipad').ok).toBe(true);
  return w;
}

it('prioritizes the pier, reserves each base once and restores both rescue trips',()=>{
  const w=city(true);
  const a=w.emergency.triggerIncident('accident',w,p(-144,-112))!;
  const b=w.emergency.triggerIncident('accident',w,p(136,120))!;
  expect(a.support?.mode).toBe('boat');
  expect(b.support?.mode).toBe('air');
  for(let i=0;i<50;i++)w.step(0.1);
  w.deserialize(JSON.parse(JSON.stringify(w.serialize())));
  const saved=[...w.emergency.incidents.values()];
  const returned=new Set<string>();
  for(let i=0;i<600 && w.emergency.incidents.size;i++) {
    w.step(0.1);
    for(const c of saved) {
      if (c.support!.phase==='returning') {
        expect(c.patientLoaded).toBe(true);
        const unit=w.boats.boats.get(c.support!.id) ?? w.airTraffic.aircraft.get(c.support!.id);
        expect(unit?.passengers).toBe(1);
        returned.add(c.id);
      }
    }
  }
  expect(returned.size).toBe(2);
  expect(w.emergency.resolvedCount).toBe(2);
  expect([...w.boats.boats.values(),...w.airTraffic.aircraft.values()].some(v=>v.rescueId)).toBe(false);
});

it('requests patient evacuation when only traffic police can reach a road accident',()=>{
  const w=city();
  w.buildRoad(p(-60,0),p(0,0),p(60,0),'road_2lane');
  w.placeService(p(-36,-15),'police');
  const inc=w.emergency.triggerIncident('accident',w,p(5,0))!;
  expect(inc.policeVehicleId).toBeTruthy();
  for(let i=0;i<600 && w.emergency.incidents.size;i++)w.step(.1);
  expect(inc.support?.mode).toBe('air');
  expect(inc.ambulancePhase).toBe('delivered');
  expect(w.emergency.resolvedCount).toBe(1);
});

it('switches to a helicopter after losing the pier and rejects out-of-bounds incidents',()=>{
  const w=city(true);
  expect(w.emergency.triggerIncident('accident',w,p(180,0))).toBeNull();
  const inc=w.emergency.triggerIncident('accident',w,p(-144,-112))!;
  const boat=inc.support!;
  w.services.buildings.delete(boat.base);
  for(let i=0;i<10;i++)w.step(0.1);
  expect(w.boats.boats.has(boat.id)).toBe(false);
  expect(inc.support?.mode).toBe('air');
});

it('uses water flow for suppression and reels the hose back to the parked truck',()=>{
  const w=city();
  w.buildRoad(p(-60,0),p(0,0),p(60,0),'road_2lane');
  w.placeService(p(-36,-15),'fire');
  const inc=w.emergency.triggerIncident('fire',w,p(18,42))!;
  const t=inc.teams![0];
  let charged=false,sprayed=false,reeled=false;
  for(let i=0;i<800 && w.emergency.incidents.size;i++) {
    w.step(0.1);
    expect(inc.support).toBeUndefined();
    if(t.phase==='working' && !t.hose!.flow) {
      expect(t.work).toBe(0);
      expect(t.hose!.length).toBeGreaterThan(25);
      charged=true;
    }
    if(t.hose!.flow>0) {
      expect(t.work).toBeGreaterThan(0);
      sprayed=true;
    }
    if(t.phase==='returning') {
      expect(t.hose!.length).toBe(0);
      expect(t.hose!.flow).toBe(0);
      reeled=true;
    }
  }
  expect(charged && sprayed && reeled).toBe(true);
  expect(w.emergency.resolvedCount).toBe(1);
});

it('recalls a stranded walking crew while a helicopter completes the fire response',()=>{
  const w=city();
  w.buildRoad(p(-60,0),p(0,0),p(60,0),'road_2lane');
  w.placeService(p(-36,-15),'fire');
  const inc=w.emergency.triggerIncident('fire',w,p(18,42))!;
  for(let i=0;i<90;i++)w.step(.1);
  w.terrain.isWater=(_x,z)=>z>20;
  for(let i=0;i<700 && w.emergency.incidents.size;i++)w.step(.1);
  expect(inc.support?.mode).toBe('air');
  expect(inc.teams![0].work).toBe(0);
  expect(inc.teams![0].phase).toBe('done');
  expect(w.emergency.resolvedCount).toBe(1);
});
