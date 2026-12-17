import { expect, it } from 'vitest';
import { WorldState } from './WorldState';
import { commandFacility } from './traffic/FacilityCommand';
import { footRoute } from './RescueRoute';

const p = (x: number,z: number) => ({x,z});
function city() {
  const w = new WorldState();
  w.configureNewCity({terrainType:'plains',mapSize:320,seed:42,cityName:'Rescue',startingTreasury:500000});
  w.emergency.autoEventsEnabled=false;
  w.setWeatherMode('clear');
  expect(w.buildRoad(p(-60,0),p(0,0),p(60,0),'road_2lane').ok).toBe(true);
  return w;
}

it('parks on the reachable street, walks to a fire, resumes after loading and returns to the station',()=>{
  const w=city();
  w.buildRoad(p(-40,30),p(0,30),p(40,30),'road_2lane');
  const fire=w.placeService(p(-36,-15),'fire').building!;
  const inc=w.emergency.triggerIncident('fire',w,p(18,42))!;
  const team=inc.teams![0];
  expect(team.base).toBe(fire.id);
  expect(team.stop.z).toBeCloseTo(0);
  for(let i=0;i<90;i++)w.step(0.1);
  expect(team.phase).toBe('walking');
  expect(team.z).toBeGreaterThan(5);
  expect(inc.progress).toBe(0);
  const car=w.traffic.vehicles.get(team.id)!;
  expect(car.speed).toBe(0);
  expect(commandFacility(w,car.id,fire.id).ok).toBe(false);
  w.deserialize(JSON.parse(JSON.stringify(w.serialize())));
  const restored=w.emergency.incidents.get(inc.id)!.teams![0];
  expect(restored.z).toBeCloseTo(team.z);
  const seen=new Set<string>();
  for(let i=0;i<700 && w.emergency.incidents.size;i++){
    seen.add(restored.phase);
    w.step(0.1);
  }
  expect([...seen]).toEqual(['walking','working','boarding','returning']);
  expect(w.emergency.resolvedCount).toBe(1);
  expect(w.traffic.vehicles.has(team.id)).toBe(false);
});

it('separates parked units and brings the patient back on foot before travelling to hospital',()=>{
  const w=city();
  w.placeService(p(-36,-15),'police');
  w.placeService(p(0,-15),'hospital');
  const inc=w.emergency.triggerIncident('accident',w,p(20,42))!;
  const [police,medic]=inc.teams!;
  expect(police.path[0]).not.toEqual(medic.path[0]);
  let carried=false, onScene=false, transported=false;
  for(let i=0;i<900 && w.emergency.incidents.size;i++){
    w.step(0.1);
    if (inc.policeOnScene) onScene=true;
    if (medic.phase==='boarding'){
      carried=true;
      expect(inc.patientLoaded).toBe(false);
      expect(w.traffic.vehicles.get(medic.id)?.speed).toBe(0);
    }
    if(inc.ambulancePhase==='transporting'){
      expect(carried).toBe(true);
      expect(inc.patientLoaded).toBe(true);
      transported=true;
    }
  }
  expect(onScene && transported).toBe(true);
  expect(inc.ambulancePhase).toBe('delivered');
  expect(w.emergency.resolvedCount).toBe(1);
  expect(w.traffic.vehicles.has(police.id)).toBe(false);
});

it('does not create a phantom unit without a station and retries after construction',()=>{
  const w=city();
  const inc=w.emergency.triggerIncident('crime',w,p(-20,38))!;
  expect(inc.teams).toEqual([]);
  w.placeService(p(15,-15),'police');
  for(let i=0;i<700 && w.emergency.incidents.size;i++)w.step(0.1);
  expect(inc.teams?.[0].phase).toBe('done');
  expect(w.emergency.resolvedCount).toBe(1);
});

it('routes pedestrians around water and rejects an underwater destination',()=>{
  const w=city();
  w.terrain.isWater=(x,z)=>Math.abs(x)<5 && z>10 && z<20;
  const route=footRoute(w,p(0,3),p(0,34))!;
  expect(route.some(pt=>Math.abs(pt.x)>=5)).toBe(true);
  expect(w.emergency.triggerIncident('fire',w,p(0,15))).toBeNull();
});
