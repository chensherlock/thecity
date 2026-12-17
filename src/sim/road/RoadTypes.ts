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
export type BridgeStyle =
  | 'cable_stayed'
  | 'suspension'
  | 'arch'
  | 'tied_arch'
  | 'truss'
  | 'cantilever'
  | 'extradosed'
  | 'covered_timber'
  | 'bascule'
  | 'girder';

export const BRIDGE_STYLES: BridgeStyle[] = [
  'cable_stayed',
  'suspension',
  'arch',
  'tied_arch',
  'bascule',
  'truss',
  'cantilever',
  'extradosed',
  'covered_timber',
  'girder',
];

export const BRIDGE_STYLE_LABELS: Record<BridgeStyle, string> = {
  cable_stayed: '斜張橋',
  suspension: '懸索吊橋',
  arch: '鋼拱橋',
  tied_arch: '繫桿拱橋',
  bascule: '活動開啟橋',
  truss: '桁架鋼橋',
  cantilever: '懸臂桁架',
  extradosed: '脊背橋',
  covered_timber: '木造廊橋',
  girder: '簡支梁橋',
};

export interface BridgeStyleSpec {
  costMultiplier: number;
  speedMultiplier: number;
  clearanceBonusM: number;
  landValueBonus: number;
  traitLabel: string;
}

export const BRIDGE_STYLE_SPECS: Record<BridgeStyle, BridgeStyleSpec> = {
  cable_stayed: {
    costMultiplier: 1.35,
    speedMultiplier: 1.15,
    clearanceBonusM: 1.4,
    landValueBonus: 18,
    traitLabel: '高速大跨距・車速+15%・淨高+1.4m・地價+18',
  },
  suspension: {
    costMultiplier: 1.55,
    speedMultiplier: 1.2,
    clearanceBonusM: 2.2,
    landValueBonus: 24,
    traitLabel: '極高航道淨高+2.2m・極速+20%・地價+24',
  },
  arch: {
    costMultiplier: 1.18,
    speedMultiplier: 1.05,
    clearanceBonusM: 1.6,
    landValueBonus: 16,
    traitLabel: '優雅鋼拱・淨高+1.6m・地價+16',
  },
  tied_arch: {
    costMultiplier: 1.15,
    speedMultiplier: 1.08,
    clearanceBonusM: 1.0,
    landValueBonus: 14,
    traitLabel: '結構穩固・車速+8%・淨高+1.0m',
  },
  truss: {
    costMultiplier: 0.92,
    speedMultiplier: 1.0,
    clearanceBonusM: 0.4,
    landValueBonus: 4,
    traitLabel: '高承重經濟鋼橋・造價-8%',
  },
  cantilever: {
    costMultiplier: 1.12,
    speedMultiplier: 1.05,
    clearanceBonusM: 1.2,
    landValueBonus: 8,
    traitLabel: '大跨度承重・淨高+1.2m',
  },
  extradosed: {
    costMultiplier: 1.22,
    speedMultiplier: 1.12,
    clearanceBonusM: 1.1,
    landValueBonus: 15,
    traitLabel: '現代斜纜・車速+12%・地價+15',
  },
  covered_timber: {
    costMultiplier: 0.78,
    speedMultiplier: 0.78,
    clearanceBonusM: 0.0,
    landValueBonus: 20,
    traitLabel: '古風觀光地標・造價-22%・地價+20（慢速）',
  },
  bascule: {
    costMultiplier: 1.45,
    speedMultiplier: 0.92,
    clearanceBonusM: 0.6,
    landValueBonus: 22,
    traitLabel: '船隻自動開合・全船種無限淨高・無水中柱・地價+22',
  },
  girder: {
    costMultiplier: 0.82,
    speedMultiplier: 0.95,
    clearanceBonusM: -0.2,
    landValueBonus: 0,
    traitLabel: '經濟實用梁橋・造價-18%',
  },
};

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
  signalMode?: 'auto' | 'fixed' | 'off';
  greenSeconds?: number;
}

export interface RoadSegment {
  id: string;
  startNodeId: string;
  endNodeId: string;
  control: Vec2;
  type: RoadType;
  length: number;
  bridgeHeightOffset?: number;
  bridgeStyle?: BridgeStyle;
  /** 1 follows the curve, -1 runs from end to start. Omit for two-way traffic. */
  oneWay?: 1 | -1;
  /** Outgoing segment IDs forbidden to vehicles arriving at each endpoint. */
  bannedTurns?: { start?: string[]; end?: string[] };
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
