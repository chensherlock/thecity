export type ServiceType =
  | 'power'
  | 'power_solar'
  | 'power_coal'
  | 'power_hydro'
  | 'power_nuclear'
  | 'water'
  | 'water_treatment'
  | 'desalination_plant'
  | 'water_well'
  | 'moisture_collector'
  | 'incinerator'
  | 'bus_stop'
  | 'parking_lot'
  | 'parking_garage'
  | 'metro_station'
  | 'ferry_pier'
  | 'lighthouse'
  | 'cable_car_station'
  | 'helipad'
  | 'airport'
  | 'airport_runway'
  | 'airport_terminal'
  | 'airport_tower'
  | 'fire'
  | 'police'
  | 'clinic'
  | 'hospital'
  | 'school'
  | 'university'
  | 'stadium'
  | 'dome'
  | 'city_hall'
  | 'skyscraper'
  | 'skyscraper_twin'
  | 'shop'
  | 'convenience_store'
  | 'park';

export type PowerServiceType =
  | 'power'
  | 'power_solar'
  | 'power_coal'
  | 'power_hydro'
  | 'power_nuclear';

export type OverlayMode = 'none' | 'traffic' | 'land_value' | 'services' | 'power' | 'water';

export interface ServiceSpec {
  label: string;
  cost: number;
  upkeep: number;
  coverageRadius: number;
  utilityRadius?: number;
  powerOutput: number;
  waterOutput: number;
  waterStorage?: number;
  wasteOutput?: number;
  size: number;
  landValueBonus: number;
  requiresRoad: boolean;
  requiresNearWater?: boolean;
  pollutionRadius?: number;
  category: 'power' | 'utility' | 'transit' | 'civic';
}

export const SERVICE_SPECS: Record<ServiceType, ServiceSpec> = {
  power: {
    label: '風力發電',
    cost: 2800,
    upkeep: 65,
    coverageRadius: 0,
    utilityRadius: 95,
    powerOutput: 120,
    waterOutput: 0,
    size: 8.6,
    landValueBonus: -4,
    requiresRoad: false,
    category: 'power',
  },
  power_solar: {
    label: '太陽能電廠',
    cost: 4200,
    upkeep: 55,
    coverageRadius: 0,
    utilityRadius: 110,
    powerOutput: 180,
    waterOutput: 0,
    size: 10.0,
    landValueBonus: 2,
    requiresRoad: false,
    category: 'power',
  },
  power_coal: {
    label: '火力發電廠',
    cost: 5000,
    upkeep: 140,
    coverageRadius: 0,
    utilityRadius: 145,
    powerOutput: 360,
    waterOutput: 0,
    size: 10.8,
    landValueBonus: -24,
    requiresRoad: true,
    pollutionRadius: 42,
    category: 'power',
  },
  power_hydro: {
    label: '水力發電廠',
    cost: 6800,
    upkeep: 90,
    coverageRadius: 0,
    utilityRadius: 135,
    powerOutput: 320,
    waterOutput: 0,
    size: 10.0,
    landValueBonus: 4,
    requiresRoad: false,
    requiresNearWater: true,
    category: 'power',
  },
  power_nuclear: {
    label: '核能發電廠',
    cost: 14000,
    upkeep: 320,
    coverageRadius: 0,
    utilityRadius: 220,
    powerOutput: 950,
    waterOutput: 0,
    size: 17.0,
    landValueBonus: -16,
    requiresRoad: true,
    pollutionRadius: 34,
    category: 'power',
  },
  water: {
    label: '水塔（僅儲水）',
    cost: 2200,
    upkeep: 45,
    coverageRadius: 0,
    utilityRadius: 125,
    powerOutput: 0,
    waterOutput: 0,
    waterStorage: 240,
    size: 7.4,
    landValueBonus: 0,
    requiresRoad: false,
    category: 'utility',
  },
  water_treatment: {
    label: '淨水場',
    cost: 6200,
    upkeep: 115,
    coverageRadius: 0,
    utilityRadius: 190,
    powerOutput: 0,
    waterOutput: 420,
    size: 11.4,
    landValueBonus: 8,
    requiresRoad: true,
    requiresNearWater: true,
    category: 'utility',
  },
  desalination_plant: {
    label: '海水淡化廠',
    cost: 7800,
    upkeep: 145,
    coverageRadius: 0,
    utilityRadius: 210,
    powerOutput: 0,
    waterOutput: 520,
    size: 11.6,
    landValueBonus: 4,
    requiresRoad: true,
    requiresNearWater: true,
    category: 'utility',
  },
  water_well: {
    label: '地下水井',
    cost: 950,
    upkeep: 18,
    coverageRadius: 0,
    utilityRadius: 85,
    powerOutput: 0,
    waterOutput: 75,
    size: 5.4,
    landValueBonus: 2,
    requiresRoad: false,
    category: 'utility',
  },
  moisture_collector: {
    label: '水分收集器',
    cost: 1650,
    upkeep: 32,
    coverageRadius: 0,
    utilityRadius: 95,
    powerOutput: 0,
    waterOutput: 90,
    size: 6.4,
    landValueBonus: 3,
    requiresRoad: false,
    category: 'utility',
  },
  incinerator: {
    label: '焚化爐',
    cost: 4400,
    upkeep: 110,
    coverageRadius: 115,
    utilityRadius: 85,
    powerOutput: 45,
    waterOutput: 0,
    wasteOutput: 180,
    size: 9.6,
    landValueBonus: -20,
    requiresRoad: true,
    pollutionRadius: 36,
    category: 'utility',
  },
  bus_stop: {
    label: '公車站',
    cost: 1200,
    upkeep: 25,
    coverageRadius: 85,
    powerOutput: 0,
    waterOutput: 0,
    size: 6.0,
    landValueBonus: 10,
    requiresRoad: true,
    category: 'transit',
  },
  parking_lot: {
    label: '平面停車場',
    cost: 1400,
    upkeep: 22,
    coverageRadius: 78,
    powerOutput: 0,
    waterOutput: 0,
    size: 12.0,
    landValueBonus: 10,
    requiresRoad: true,
    category: 'transit',
  },
  parking_garage: {
    label: '立體停車場',
    cost: 4200,
    upkeep: 65,
    coverageRadius: 128,
    powerOutput: 0,
    waterOutput: 0,
    size: 11.2,
    landValueBonus: 18,
    requiresRoad: true,
    category: 'transit',
  },
  metro_station: {
    label: '捷運站',
    cost: 6500,
    upkeep: 150,
    coverageRadius: 140,
    powerOutput: 0,
    waterOutput: 0,
    size: 10.0,
    landValueBonus: 28,
    requiresRoad: false,
    category: 'transit',
  },
  ferry_pier: {
    label: '渡輪碼頭',
    cost: 3200,
    upkeep: 65,
    coverageRadius: 120,
    powerOutput: 0,
    waterOutput: 0,
    size: 9.2,
    landValueBonus: 18,
    requiresRoad: false,
    requiresNearWater: true,
    category: 'transit',
  },
  cable_car_station: {
    label: '纜車站',
    cost: 4800,
    upkeep: 95,
    coverageRadius: 135,
    powerOutput: 0,
    waterOutput: 0,
    size: 8.6,
    landValueBonus: 22,
    requiresRoad: false,
    category: 'transit',
  },
  helipad: {
    label: '直升機坪',
    cost: 5200,
    upkeep: 110,
    coverageRadius: 130,
    powerOutput: 0,
    waterOutput: 0,
    size: 9.2,
    landValueBonus: 14,
    requiresRoad: false,
    category: 'transit',
  },
  airport: {
    label: '城市機場',
    cost: 18000,
    upkeep: 340,
    coverageRadius: 240,
    powerOutput: 0,
    waterOutput: 0,
    size: 28.0,
    landValueBonus: 24,
    requiresRoad: true,
    pollutionRadius: 28,
    category: 'transit',
  },
  airport_runway: {
    label: '機場跑道',
    cost: 9000,
    upkeep: 140,
    coverageRadius: 160,
    powerOutput: 0,
    waterOutput: 0,
    size: 16.0,
    landValueBonus: 12,
    requiresRoad: false,
    pollutionRadius: 24,
    category: 'transit',
  },
  airport_terminal: {
    label: '機場航廈',
    cost: 7500,
    upkeep: 120,
    coverageRadius: 220,
    powerOutput: 0,
    waterOutput: 0,
    size: 18.0,
    landValueBonus: 26,
    requiresRoad: true,
    category: 'transit',
  },
  airport_tower: {
    label: '機場塔台',
    cost: 4800,
    upkeep: 80,
    coverageRadius: 240,
    powerOutput: 0,
    waterOutput: 0,
    size: 9.0,
    landValueBonus: 14,
    requiresRoad: false,
    category: 'transit',
  },
  fire: {
    label: '消防局',
    cost: 3600,
    upkeep: 90,
    coverageRadius: 95,
    powerOutput: 0,
    waterOutput: 0,
    size: 9.0,
    landValueBonus: 8,
    requiresRoad: true,
    category: 'civic',
  },
  police: {
    label: '警察局',
    cost: 3400,
    upkeep: 85,
    coverageRadius: 95,
    powerOutput: 0,
    waterOutput: 0,
    size: 9.0,
    landValueBonus: 10,
    requiresRoad: true,
    category: 'civic',
  },
  clinic: {
    label: '診所',
    cost: 3800,
    upkeep: 95,
    coverageRadius: 90,
    powerOutput: 0,
    waterOutput: 0,
    size: 8.6,
    landValueBonus: 12,
    requiresRoad: true,
    category: 'civic',
  },
  hospital: {
    label: '大型醫院',
    cost: 8400,
    upkeep: 200,
    coverageRadius: 165,
    powerOutput: 0,
    waterOutput: 0,
    size: 16.0,
    landValueBonus: 20,
    requiresRoad: true,
    category: 'civic',
  },
  school: {
    label: '市立學校',
    cost: 4200,
    upkeep: 105,
    coverageRadius: 115,
    powerOutput: 0,
    waterOutput: 0,
    size: 10.0,
    landValueBonus: 18,
    requiresRoad: true,
    category: 'civic',
  },
  university: {
    label: '國立大學',
    cost: 9500,
    upkeep: 210,
    coverageRadius: 185,
    powerOutput: 0,
    waterOutput: 0,
    size: 18.0,
    landValueBonus: 32,
    requiresRoad: true,
    category: 'civic',
  },
  stadium: {
    label: '市民體育場',
    cost: 12000,
    upkeep: 240,
    coverageRadius: 210,
    powerOutput: 0,
    waterOutput: 0,
    size: 22.0,
    landValueBonus: 36,
    requiresRoad: true,
    category: 'civic',
  },
  dome: {
    label: '城市巨蛋',
    cost: 16500,
    upkeep: 300,
    coverageRadius: 245,
    powerOutput: 0,
    waterOutput: 0,
    size: 24.0,
    landValueBonus: 48,
    requiresRoad: true,
    category: 'civic',
  },
  city_hall: {
    label: '市政廳',
    cost: 11000,
    upkeep: 180,
    coverageRadius: 210,
    powerOutput: 0,
    waterOutput: 0,
    size: 12.6,
    landValueBonus: 38,
    requiresRoad: true,
    category: 'civic',
  },
  skyscraper: {
    label: '摩天大樓',
    cost: 15000,
    upkeep: 260,
    coverageRadius: 210,
    powerOutput: 0,
    waterOutput: 0,
    size: 12.0,
    landValueBonus: 42,
    requiresRoad: true,
    category: 'civic',
  },
  skyscraper_twin: {
    label: '雙子星摩天塔',
    cost: 22000,
    upkeep: 340,
    coverageRadius: 230,
    powerOutput: 0,
    waterOutput: 0,
    size: 14.0,
    landValueBonus: 48,
    requiresRoad: true,
    category: 'civic',
  },
  shop: {
    label: '街角商店',
    cost: 1600,
    upkeep: 18,
    coverageRadius: 70,
    powerOutput: 0,
    waterOutput: 0,
    size: 7.4,
    landValueBonus: 14,
    requiresRoad: true,
    category: 'civic',
  },
  convenience_store: {
    label: '便利商店',
    cost: 2400,
    upkeep: 28,
    coverageRadius: 80,
    powerOutput: 0,
    waterOutput: 0,
    size: 7.6,
    landValueBonus: 16,
    requiresRoad: true,
    category: 'civic',
  },
  park: {
    label: '市民公園',
    cost: 1200,
    upkeep: 25,
    coverageRadius: 65,
    powerOutput: 0,
    waterOutput: 0,
    size: 8.8,
    landValueBonus: 26,
    requiresRoad: false,
    category: 'civic',
  },
  lighthouse: {
    label: '海岸燈塔',
    cost: 3600,
    upkeep: 45,
    coverageRadius: 52,
    powerOutput: 0,
    waterOutput: 0,
    size: 7.4,
    landValueBonus: 24,
    requiresRoad: false,
    requiresNearWater: true,
    category: 'transit',
  },
};

export type DomeEventKind = 'none' | 'concert' | 'baseball' | 'esports' | 'expo';
export type DomeCrowdPhase = 'idle' | 'arriving' | 'active' | 'dispersing';

export const DOME_EVENT_LABELS: Record<DomeEventKind, string> = {
  none: '休館整備中',
  concert: '巨星巡迴演唱會',
  baseball: '職棒冠軍總決賽',
  esports: '國際電競總決賽',
  expo: '未來科技博覽會',
};

export const DOME_CROWD_PHASE_LABELS: Record<DomeCrowdPhase, string> = {
  idle: '無活動（夜間或休館中）',
  arriving: '活動開場・人潮湧入中',
  active: '活動進行中・人潮聚集',
  dispersing: '活動結束・散場人潮離開中',
};

export interface ParkedCarEntry {
  commuter?: { home: string; work: string; id: string };
  slotIndex: number;
  kind: 'sedan' | 'hatchback' | 'suv' | 'taxi';
  colorIndex: number;
}

export interface ServiceBuilding {
  foundationDepth?: number;
  id: string;
  type: ServiceType;
  x: number;
  y: number;
  z: number;
  angle: number;
  size: number;
  nearestSegmentId: string | null;
  domeEvent?: DomeEventKind;
  domeEventTimer?: number;
  domeCrowdPhase?: DomeCrowdPhase;
  domeAttendance?: number;
  domeDispersalTimer?: number;
  domeNextEventIndex?: number;
  domeManualOverride?: boolean;
  parkedCars?: ParkedCarEntry[];
  parkingServed?: number;
}

export interface SegmentCoverage {
  fire: number;
  police: number;
  clinic: number;
  education: number;
  park: number;
  transit: number;
  waste: number;
  power: number;
  water: number;
}

export interface BuildingUtilityStatus {
  hasPower: boolean;
  hasWater: boolean;
  powerReason?: 'no_coverage' | 'overload';
  waterReason?: 'no_coverage' | 'overload';
}

export interface UtilitySummary {
  powerSupply: number;
  powerDemand: number;
  waterSupply: number;
  waterDemand: number;
  waterStorage?: number;
  wasteCapacity: number;
  wasteProduced: number;
  unpoweredCount: number;
  unwateredCount: number;
}

export interface TaxRates {
  residential: number;
  commercial: number;
  industrial: number;
}

export interface BudgetSummary {
  taxRates: TaxRates;
  filledJobs: number;
  totalJobs: number;
  taxIncomeR: number;
  taxIncomeC: number;
  taxIncomeI: number;
  totalIncome: number;
  roadUpkeep: number;
  serviceUpkeep: number;
  totalExpenses: number;
  netIncome: number;
}
