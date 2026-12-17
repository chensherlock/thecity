import type { ServiceBuilding } from './ServiceTypes';

export interface ParkingSlotLocal {
  index: number;
  x: number;
  y: number;
  z: number;
  angle: number;
}

/**
 * 8 surface parking stalls (2 facing rows along the center drive aisle)
 * matching buildParkingLot() in CivicFactory.ts.
 */
export const PARKING_LOT_SLOTS: readonly ParkingSlotLocal[] = [
  { index: 0, x: -3.2, y: 0.22, z: -3.4, angle: 0 },
  { index: 1, x: -1.1, y: 0.22, z: -3.4, angle: 0 },
  { index: 2, x: 1.1, y: 0.22, z: -3.4, angle: 0 },
  { index: 3, x: 3.2, y: 0.22, z: -3.4, angle: 0 },
  { index: 4, x: -3.2, y: 0.22, z: 3.4, angle: Math.PI },
  { index: 5, x: -1.1, y: 0.22, z: 3.4, angle: Math.PI },
  { index: 6, x: 1.1, y: 0.22, z: 3.4, angle: Math.PI },
  { index: 7, x: 3.2, y: 0.22, z: 3.4, angle: Math.PI },
];

/**
 * 12 visible stalls across decks 2, 3, and the open rooftop of buildParkingGarage().
 */
export const PARKING_GARAGE_SLOTS: readonly ParkingSlotLocal[] = [
  // Floor 2 (open sides)
  { index: 0, x: -2.6, y: 2.55, z: 2.8, angle: Math.PI },
  { index: 1, x: 2.6, y: 2.55, z: 2.8, angle: Math.PI },
  { index: 2, x: 2.6, y: 2.55, z: -2.8, angle: 0 },
  // Floor 3 (open sides)
  { index: 3, x: -2.6, y: 4.6, z: 2.8, angle: Math.PI },
  { index: 4, x: 2.6, y: 4.6, z: 2.8, angle: Math.PI },
  { index: 5, x: 2.6, y: 4.6, z: -2.8, angle: 0 },
  // Rooftop deck (6 clearly visible rooftop stalls)
  { index: 6, x: -2.6, y: 6.65, z: 2.7, angle: Math.PI },
  { index: 7, x: -0.2, y: 6.65, z: 2.7, angle: Math.PI },
  { index: 8, x: 2.4, y: 6.65, z: 2.7, angle: Math.PI },
  { index: 9, x: 0.2, y: 6.65, z: -2.7, angle: 0 },
  { index: 10, x: 2.4, y: 6.65, z: -2.7, angle: 0 },
  { index: 11, x: 3.6, y: 6.65, z: 0.0, angle: -Math.PI / 2 },
];

export function getParkingSlotsForService(type: string): readonly ParkingSlotLocal[] {
  if (type === 'parking_lot') return PARKING_LOT_SLOTS;
  if (type === 'parking_garage') return PARKING_GARAGE_SLOTS;
  return [];
}

/**
 * Converts a parking lot/garage local point into world space using building (x, y, z, angle).
 */
export function parkingLocalToWorld(
  b: Pick<ServiceBuilding, 'x' | 'y' | 'z' | 'angle'>,
  localX: number,
  localY: number,
  localZ: number,
): { x: number; y: number; z: number } {
  const cos = Math.cos(b.angle);
  const sin = Math.sin(b.angle);
  return {
    x: b.x + localX * cos + localZ * sin,
    y: b.y + localY,
    z: b.z - localX * sin + localZ * cos,
  };
}

/**
 * World-space entrance gate coordinate at the +Z front edge of a parking lot or garage.
 */
export function getParkingEntranceWorld(b: Pick<ServiceBuilding, 'x' | 'y' | 'z' | 'angle' | 'type'>): {
  x: number;
  y: number;
  z: number;
} {
  const frontZ = b.type === 'parking_lot' ? 5.6 : 5.2;
  return parkingLocalToWorld(b, 0, 0.22, frontZ);
}
