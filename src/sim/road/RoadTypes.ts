export interface Vec2 {
  x: number;
  z: number;
}

export type RoadType =
  | 'road_2lane'
  | 'road_4lane'
  | 'road_bridge'
  | 'road_elevated'
  | 'road_ramp'
  | 'road_tunnel'
  | 'road_mountain_tunnel'
  | 'metro_track';
export type RoadDrawMode = 'straight' | 'curve';

export interface RoadSpec {
  label: string;
  totalWidth: number;
  asphaltWidth: number;
  sidewalkWidth: number;
  lanesPerDir: number;
  costPerMeter: number;
  speedLimit: number;
}

export const ROAD_SPECS: Record<RoadType, RoadSpec> = {
  road_2lane: {
    label: '雙線道路',
    totalWidth: 7.0,
    asphaltWidth: 5.0,
    sidewalkWidth: 1.0,
    lanesPerDir: 1,
    costPerMeter: 18,
    speedLimit: 12,
  },
  road_4lane: {
    label: '四線大道',
    totalWidth: 11.4,
    asphaltWidth: 9.0,
    sidewalkWidth: 1.2,
    lanesPerDir: 2,
    costPerMeter: 36,
    speedLimit: 18,
  },
  road_bridge: {
    label: '景觀大橋',
    totalWidth: 10.2,
    asphaltWidth: 7.8,
    sidewalkWidth: 1.2,
    lanesPerDir: 2,
    costPerMeter: 64,
    speedLimit: 20,
  },
  road_elevated: {
    label: '高架橋',
    totalWidth: 10.6,
    asphaltWidth: 8.6,
    sidewalkWidth: 1.0,
    lanesPerDir: 2,
    costPerMeter: 58,
    speedLimit: 24,
  },
  road_ramp: {
    label: '高架匝道',
    totalWidth: 7.4,
    asphaltWidth: 5.4,
    sidewalkWidth: 1.0,
    lanesPerDir: 1,
    costPerMeter: 44,
    speedLimit: 18,
  },
  road_tunnel: {
    label: '地下隧道',
    totalWidth: 8.6,
    asphaltWidth: 6.4,
    sidewalkWidth: 1.1,
    lanesPerDir: 1,
    costPerMeter: 72,
    speedLimit: 22,
  },
  road_mountain_tunnel: {
    label: '穿山隧道',
    totalWidth: 8.6,
    asphaltWidth: 6.4,
    sidewalkWidth: 1.1,
    lanesPerDir: 1,
    costPerMeter: 84,
    speedLimit: 24,
  },
  metro_track: {
    label: '捷運軌道',
    totalWidth: 6.4,
    asphaltWidth: 5.0,
    sidewalkWidth: 0.7,
    lanesPerDir: 1,
    costPerMeter: 75,
    speedLimit: 30,
  },
};

export interface RoadNode {
  id: string;
  x: number;
  z: number;
  elevation: number;
}

export interface RoadSegment {
  id: string;
  startNodeId: string;
  endNodeId: string;
  control: Vec2;
  type: RoadType;
  length: number;
  bridgeHeightOffset?: number;
}

export interface QuadCurve {
  p0: Vec2;
  p1: Vec2;
  p2: Vec2;
}

export interface SnapResult {
  kind: 'node' | 'segment' | 'ground';
  point: Vec2;
  nodeId?: string;
  segmentId?: string;
  t?: number;
}

export interface RoadDraftValidation {
  valid: boolean;
  reason?: string;
  length: number;
  cost: number;
  isBridge: boolean;
}
