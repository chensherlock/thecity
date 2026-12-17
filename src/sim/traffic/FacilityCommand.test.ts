import { expect, it } from 'vitest';
import { WorldState } from '../WorldState';
import { commandFacility, facilities } from './FacilityCommand';
import { getParkingSlotsForService } from '../services/ParkingSlots';

function setup() {
  const w = new WorldState();
  w.configureNewCity({terrainType:'plains', mapSize:320, cityName:'Depot', seed:42, startingTreasury:200000});
  w.emergency.autoEventsEnabled = false;
  w.setWeatherMode('clear');
  w.buildRoad({x:-65,z:0},{x:0,z:0},{x:65,z:0},'road_2lane');
  const police = w.placeService({x:-35,z:12},'police').building!;
  const lot = w.placeService({x:30,z:12},'parking_lot').building!;
  const v = w.traffic.dispatchEmergencyVehicle('police_car',police,police.nearestSegmentId!,
    'manual_test',{x:55,z:0},w.roads)!;
  return {w, police, lot, v};
}

it('drives back to the station behind the car and enters the driveway after reloading', () => {
  const {w,police,lot,v} = setup();
  for (let i=0;i<24;i++) w.step(0.1);
  expect(v.x).toBeGreaterThan(police.x + 5);
  expect(commandFacility(w,v.id,lot.id).ok).toBe(false);
  expect(v.emergencyIncidentId).toBe('manual_test');
  expect(commandFacility(w,v.id,police.id).ok).toBe(true);
  w.deserialize(JSON.parse(JSON.stringify(w.serialize())));
  let entered = false;
  for (let i=0;i<150;i++) {
    w.step(0.1);
    const car = w.traffic.vehicles.get(v.id);
    if (!car) break;
    if (car.parkingManeuver?.mode === 'returning') entered = true;
  }
  expect(entered).toBe(true);
  expect(w.traffic.vehicles.has(v.id)).toBe(false);
});

it('reserves a real stall, refuses overbooking, then completes the entry maneuver', () => {
  const {w,lot,v} = setup();
  v.kind='sedan';
  v.emergencyIncidentId=undefined;
  v.purpose='visit';
  lot.parkedCars = getParkingSlotsForService(lot.type).slice(1).map(s =>
    ({slotIndex:s.index,kind:'sedan',colorIndex:1}));
  expect(commandFacility(w,v.id,lot.id).ok).toBe(true);
  const other = {...v,id:'other',parkingTargetId:undefined};
  w.traffic.vehicles.set(other.id,other);
  expect(facilities(w,other)?.sites[0].free).toBe(0);
  expect(commandFacility(w,other.id,lot.id).ok).toBe(false);
  w.traffic.vehicles.delete(other.id);
  let entered = false;
  for (let i=0;i<160 && w.traffic.vehicles.has(v.id);i++) {
    w.step(0.1);
    if (v.parkingManeuver?.mode==='entering') entered=true;
  }
  expect(entered).toBe(true);
  expect(w.traffic.vehicles.has(v.id)).toBe(false);
  expect(lot.parkedCars.some(c=>c.slotIndex===0)).toBe(true);
});

it('keeps a loaded ambulance assigned and allows recall after handoff', () => {
  const {w,v} = setup();
  const hospital = w.placeService({x:0,z:-14}, 'hospital').building!;
  v.kind='ambulance';
  const incident = {id:'test',kind:'accident' as const, segmentId:hospital.nearestSegmentId,
    label:'test', x:5,y:0,z:0, ageSeconds:1, progress:0, status:'on_scene' as const,
    assignedStationId:hospital.id,assignedVehicleId:v.id,ambulanceVehicleId:v.id, patientLoaded:true};
  w.emergency.incidents.set('test',incident);
  expect(commandFacility(w,v.id,hospital.id).ok).toBe(false);
  expect(incident.assignedVehicleId).toBe(v.id);
  incident.patientLoaded=false;
  expect(commandFacility(w,v.id,hospital.id).ok).toBe(true);
  expect(incident.assignedVehicleId).toBeNull();
});
