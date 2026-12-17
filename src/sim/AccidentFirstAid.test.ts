import { describe, expect, it } from 'vitest';
import { WorldState } from './WorldState';

function accident() {
  const world = new WorldState();
  world.emergency.autoEventsEnabled = false;
  expect(world.buildRoad({ x: -55, z: 0 }, { x: -15, z: 0 }, { x: 25, z: 0 }, 'road_2lane').ok).toBe(true);
  expect(world.placeService({ x: -20, z: 12 }, 'fire').ok).toBe(true);
  const incident = world.emergency.triggerIncident('accident', world)!;
  const crew = world.traffic.vehicles.get(incident.firstResponderId!)!;
  expect(crew.kind).toBe('fire_truck');
  return { world, incident, crew };
}

describe('Accident first aid', () => {
  it('finishes treatment and releases the fire crew without a hospital', () => {
    const { world, incident, crew } = accident();
    for (let i = 0; i < 400; i++) world.step(0.1);
    expect(world.emergency.resolvedCount).toBe(1);
    expect(world.emergency.incidents.has(incident.id)).toBe(false);
    expect(world.traffic.vehicles.has(crew.id)).toBe(false);
  });

  it('does not expire a late-arriving crew during treatment', () => {
    const { world, incident, crew } = accident();
    incident.ageSeconds = 79.95;
    crew.x = incident.x;
    crew.z = incident.z;
    world.emergency.tick(0.1, world);
    expect(incident.progress).toBeGreaterThan(0);
    expect(world.emergency.incidents.has(incident.id)).toBe(true);
    expect(world.traffic.vehicles.has(crew.id)).toBe(true);
  });

  it('expires an unreachable scene without awarding successful treatment', () => {
    const { world, incident, crew } = accident();
    crew.x = incident.x + 70;
    incident.ageSeconds = 79.95;
    world.emergency.tick(0.1, world);
    expect(world.emergency.resolvedCount).toBe(0);
    expect(world.emergency.incidents.has(incident.id)).toBe(false);
    expect(world.traffic.vehicles.has(crew.id)).toBe(false);
  });

  it('keeps the crew until ambulance handover, then releases it', () => {
    const { world, incident, crew } = accident();
    crew.x = incident.x;
    crew.z = incident.z;
    world.emergency.tick(0.1, world);
    expect(world.placeService({ x: -48, z: -12 }, 'clinic').ok).toBe(true);
    world.emergency.dispatchPending(world);
    const ambulance = world.traffic.vehicles.get(incident.ambulanceVehicleId!)!;
    ambulance.x = incident.x - 40;
    world.emergency.tick(0.1, world);
    expect(world.traffic.vehicles.has(crew.id)).toBe(true);
    ambulance.x = incident.x;
    ambulance.z = incident.z;
    world.emergency.tick(0.1, world);
    expect(incident.ambulancePhase).toBe('loading');
    expect(world.traffic.vehicles.has(crew.id)).toBe(false);
    expect(incident.assignedVehicleId).toBe(ambulance.id);
    expect(incident.firstResponderId).toBeNull();
  });
});
