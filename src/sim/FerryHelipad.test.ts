import { it, expect } from 'vitest';
import { WorldState } from './WorldState';
import { buildPassengerFerry } from '../assets/PassengerFerry';
import { BOAT_AIR_DRAFT } from './traffic/BoatSystem';

it('fits the double-deck ferry within its bridge clearance and colours all vertices', () => {
  const { cabin, hull } = buildPassengerFerry();
  cabin.computeBoundingBox();
  hull.computeBoundingBox();
  expect(cabin.getAttribute('color').count).toBe(cabin.getAttribute('position').count);
  expect(cabin.boundingBox!.max.y + 0.06).toBeLessThan(BOAT_AIR_DRAFT.ferry);
  expect(hull.boundingBox!.min.y).toBeLessThan(0);
  cabin.dispose();
  hull.dispose();
});

it('fits a level helipad to slopes on placement, terrain changes and legacy save loads', () => {
  const w = new WorldState();
  w.configureNewCity({terrainType:'island',mapSize:320,seed:42,cityName:'Pad',startingTreasury:900000});
  const b = w.placeService({x:32,z:-28},'helipad').building!;
  const deck = b.y;
  expect(deck).toBeGreaterThan(w.terrain.getHeightAt(b.x,b.z));
  expect(w.airTraffic.getHomePadPosition(b).y).toBeCloseTo(deck+0.45);
  const old = w.serialize();
  old.services[0].y = 0;
  delete old.services[0].foundationDepth;
  w.deserialize(old);
  const restored = w.services.buildings.get(b.id)!;
  expect(restored.y).toBeCloseTo(deck);
  restored.angle = Math.PI/4;
  w.terrain.getHeightAt = (x,z) => 10 + (x-b.x)*0.4 - (z-b.z)*0.1;
  w.services.refreshElevations(w.terrain);
  const heightDifference = 4.27*Math.SQRT2*0.4;
  expect(restored.y).toBeGreaterThan(10+heightDifference);
  expect(restored.y-restored.foundationDepth!).toBeLessThan(10-heightDifference);
  expect(w.airTraffic.getHomePadPosition(restored).y).toBeCloseTo(restored.y+0.45);
});
