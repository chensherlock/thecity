import {
  EmergencySystem,
  type DisasterKind,
  type EmergencySnapshot,
  type IncidentKind,
} from './EmergencySystem';
import {
  MilestonePolicySystem,
  type MilestonePolicySnapshot,
  type PolicyId,
} from './MilestonePolicySystem';
import { SimClock, type SimClockSnapshot, type SimSpeed } from './SimClock';
import {
  TerrainData,
  inferBiomeFromPreset,
  type MapSizeOption,
  type TerrainBiome,
  type TerrainPreset,
  type TerraformMode,
} from './TerrainData';
import { SurfaceWaterSystem } from './SurfaceWaterSystem';
import { WeatherSystem, type WeatherMode, type WeatherSnapshot } from './WeatherSystem';
import { CityAIAgent, type AIAgentSnapshot, type AIConfig } from './ai/CityAIAgent';
import { closestPointOnQuadBezier, evalQuadBezier } from './road/BezierMath';
import {
  TUNNEL_PORTAL_APPROACH,
  getGroundRoadDeckY,
  getSegmentSampleY,
  isGroundRoadType,
  isTunnelRoadType,
} from './road/RoadElevation';
import { RoadGraph } from './road/RoadGraph';
import type { RoadRouteSegmentSpec } from './road/RoadRoutePlanner';
import {
  ROAD_SPECS,
  type BridgeStyle,
  type RoadNode,
  type RoadSegment,
  type RoadType,
  type Vec2,
} from './road/RoadTypes';
import { EconomySystem } from './services/EconomySystem';
import { ServiceSystem } from './services/ServiceSystem';
import type {
  BudgetSummary,
  ServiceBuilding,
  ServiceType,
  TaxRates,
  UtilitySummary,
} from './services/ServiceTypes';
import { AirTrafficSystem } from './traffic/AirTrafficSystem';
import { BoatSystem } from './traffic/BoatSystem';
import { CableCarSystem } from './traffic/CableCarSystem';
import { PedestrianSystem } from './traffic/PedestrianSystem';
import { BusRoutes, type BusRoute, type TransitSnapshot } from './traffic/BusRoutes';
import { CommuteSystem } from './traffic/CommuteSystem';
import type { CommuteSummary } from './traffic/CommuteTypes';
import type { TrafficRule } from './traffic/TrafficRules';
import { TrafficSystem } from './traffic/TrafficSystem';
import { ZoneSystem, type SerializedBuilding, type SerializedLot } from './zoning/ZoneSystem';
import { getBuildingStats, type ZoneType } from './zoning/ZoneTypes';
import { updatePopulation } from './PopulationSystem';
import type { RealCityMapData } from './realworld/OsmParser';
import {
  applyRealCityToWorld,
  type RealCityImportConfig,
  type RealCityImportSummary,
} from './realworld/RealCityBuilder';

export interface NewCityConfig {
  cityName: string;
  terrainType: TerrainPreset;
  mapSize: MapSizeOption;
  startingTreasury: number;
  seed?: number;
}

export interface CheatState {
  enabled: boolean;
  unlimitedMoney: boolean;
  infiniteUtilities: boolean;
  maxDemand: boolean;
  instantGrowth: boolean;
}

export interface SerializedWorldV1 {
  version: 1;
  savedAt: string;
  cityName: string;
  terrainType?: TerrainPreset;
  terrainBiome?: TerrainBiome;
  isRealWorld?: boolean;
  mapSize?: number;
  terrainSeed?: number;
  terrainDelta?: number[];
  aiConfig?: AIConfig;
  cheat?: CheatState;
  milestones?: { unlockedIds: string[]; activePolicies: PolicyId[] };
  treasury: number;
  clockTick: number;
  budgetRemainder?: number;
  peakPopulation?: number;
  netMigration?: number;
  weather?: ReturnType<WeatherSystem['saveState']>;
  surfaceWater?: ReturnType<SurfaceWaterSystem['saveState']>;
  emergency?: ReturnType<EmergencySystem['saveState']>;
  metroEnabled?: boolean;
  busRoutes?: BusRoute[];
  traffic?: ReturnType<TrafficSystem['saveState']>;
  pedestrians?: ReturnType<PedestrianSystem['saveState']>;
  boats?: ReturnType<BoatSystem['saveState']>;
  airTraffic?: ReturnType<AirTrafficSystem['saveState']>;
  cableCars?: ReturnType<CableCarSystem['saveState']>;
  taxRates: TaxRates;
  roads: { nodes: RoadNode[]; segments: RoadSegment[] };
  zones: { lots: SerializedLot[]; buildings: SerializedBuilding[] };
  services: ServiceBuilding[];
}

export type ActiveTool =
  | 'select'
  | 'road_2lane'
  | 'road_4lane'
  | 'road_ramp'
  | 'road_elevated'
  | 'road_smooth'
  | 'road_tunnel'
  | 'road_mountain_tunnel'
  | 'zone_r'
  | 'zone_c'
  | 'zone_i'
  | 'service_power'
  | 'service_power_solar'
  | 'service_power_coal'
  | 'service_power_hydro'
  | 'service_power_nuclear'
  | 'service_water'
  | 'service_water_treatment'
  | 'service_desalination_plant'
  | 'service_water_well'
  | 'service_moisture_collector'
  | 'service_incinerator'
  | 'metro_track'
  | 'service_metro_station'
  | 'service_bus_stop'
  | 'service_parking_lot'
  | 'service_parking_garage'
  | 'service_ferry_pier'
  | 'service_lighthouse'
  | 'service_cable_car_station'
  | 'service_helipad'
  | 'service_airport'
  | 'service_airport_runway'
  | 'service_airport_terminal'
  | 'service_airport_tower'
  | 'service_fire'
  | 'service_police'
  | 'service_clinic'
  | 'service_hospital'
  | 'service_school'
  | 'service_university'
  | 'service_stadium'
  | 'service_dome'
  | 'service_city_hall'
  | 'service_skyscraper'
  | 'service_skyscraper_twin'
  | 'service_shop'
  | 'service_convenience_store'
  | 'service_park'
  | 'terraform_raise'
  | 'terraform_lower'
  | 'terraform_flatten'
  | 'terraform_water'
  | 'terraform_smooth'
  | 'bulldoze';

export interface RCIDemand {
  residential: number; // -1..1
  commercial: number; // -1..1
  industrial: number; // -1..1
}

export interface SegmentFloodInfo {
  depth: number;
  reason: 'rain' | 'tide' | 'tunnel_flood';
}

export interface WorldSnapshot {
  cityName: string;
  terrainType: TerrainPreset;
  terrainBiome: TerrainBiome;
  isRealWorld: boolean;
  mapSize: number;
  terrainSeed: number;
  treasury: number;
  weeklyIncome: number;
  population: number;
  happiness: number; // 0..100
  congestion: number;
  metroEnabled: boolean;
  activities: ReturnType<TrafficSystem['activities']['snapshot']>;
  commute: CommuteSummary;
  parking: CommuteSystem['parking'];
  travel: TrafficSystem['travel'];
  transit: TransitSnapshot;
  housing: {
    capacity: number;
    vacant: number;
    abandoned: number;
    declining: number;
    netMigration: number;
  };
  roadCount: number;
  floodedRoadCount: number;
  floodedTunnelCount: number;
  buildingCount: number;
  serviceCount: number;
  vehicleCount: number;
  roadPassengerCount: number;
  pedestrianCount: number;
  boatCount: number;
  boatPassengerCount: number;
  aircraftCount: number;
  airPassengerCount: number;
  cableCarCount: number;
  cableCarPassengerCount: number;
  demand: RCIDemand;
  utilities: UtilitySummary;
  budget: BudgetSummary;
  clock: SimClockSnapshot;
  weather: WeatherSnapshot;
  emergency: EmergencySnapshot;
  milestones: MilestonePolicySnapshot;
  ai: AIAgentSnapshot;
  cheat: CheatState;
}

function clamp(v: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, v));
}

const TERRAFORM_COST = 20;

/**
 * Pure TypeScript authoritative city state (zero Three.js / DOM dependencies).
 */
export class WorldState {
  public readonly clock = new SimClock();
  public readonly weather = new WeatherSystem();
  public readonly surfaceWater = new SurfaceWaterSystem();
  constructor(public terrain = new TerrainData(320, 42, 'valley')) {}
  public readonly roads = new RoadGraph();
  public readonly zones = new ZoneSystem();
  public readonly traffic = new TrafficSystem();
  public metroEnabled = false;
  private readonly commutes = new CommuteSystem();
  private readonly buses = new BusRoutes();
  public readonly pedestrians = new PedestrianSystem();
  public readonly boats = new BoatSystem();
  public readonly airTraffic = new AirTrafficSystem();
  public readonly cableCars = new CableCarSystem();
  public readonly services = new ServiceSystem();
  public readonly economy = new EconomySystem();
  public readonly emergency = new EmergencySystem();
  public readonly milestones = new MilestonePolicySystem();
  public readonly ai = new CityAIAgent();
  public readonly floodedSegments = new Map<string, SegmentFloodInfo>();
  public floodedBuildingCount = 0;

  public cheat: CheatState = {
    enabled: false,
    unlimitedMoney: false,
    infiniteUtilities: false,
    maxDemand: false,
    instantGrowth: false,
  };

  public cityName = '晨曦河谷';
  public treasury = 100000;
  public weeklyIncome = 0;
  // Numerator in units of 1 / TICKS_PER_WEEK dollars.
  private budgetRemainder = 0;
  private static readonly TICKS_PER_WEEK = SimClock.TICKS_PER_DAY * 7;
  public population = 0;
  private peakPopulation = 0;
  private netMigration = 0;
  public happiness = 76;
  public demand: RCIDemand = {
    residential: 0.65,
    commercial: 0.35,
    industrial: 0.45,
  };
  private spawnedBuildingQueue: Vec2[] = [];
  private natureClearQueue: Array<{ points: Vec2[]; radius: number }> = [];
  private lastCoverageKey = '';
  public readonly basculeStates = new Map<
    string,
    { state: 'closed' | 'clearing' | 'open' | 'closing'; openRatio: number }
  >();
  private readonly basculeBlockedSegments = new Set<string>();

  public setSpeed(speed: SimSpeed): void {
    this.clock.setSpeed(speed);
  }

  public setWeatherMode(mode: WeatherMode): void {
    this.weather.setMode(mode);
  }

  public setCityName(name: string): void {
    const trimmed = name.trim();
    if (trimmed.length > 0) {
      this.cityName = trimmed.slice(0, 24);
    }
  }

  public setAIConfig(partial: Partial<AIConfig>): void {
    this.ai.setConfig(partial);
  }

  public stepAINow(): boolean {
    return this.ai.executeStep(this);
  }

  public queueNatureClear(points: Vec2[], radius: number): void {
    if (points.length === 0) return;
    this.natureClearQueue.push({ points, radius });
  }

  public drainNatureClearQueue(): Array<{ points: Vec2[]; radius: number }> {
    if (this.natureClearQueue.length === 0) return [];
    const out = this.natureClearQueue;
    this.natureClearQueue = [];
    return out;
  }

  public isUnlimitedMoney(): boolean {
    return this.cheat.enabled && this.cheat.unlimitedMoney;
  }

  public isInfiniteUtilities(): boolean {
    return this.cheat.enabled && this.cheat.infiniteUtilities;
  }

  private recomputeServiceCoverage(): void {
    const policyFx = this.milestones.getPolicyEffects();
    this.services.recomputeCoverage(this.roads, this.terrain, this.zones, {
      infiniteUtilities: this.isInfiniteUtilities(),
      utilityRadiusMult: policyFx.utilityRadiusMult,
      utilitySupplyMult: policyFx.utilitySupplyMult,
    });
  }

  private refreshCommutes(): void {
    if (this.traffic.laneGraph.builtRoadVersion !== this.roads.version) {
      this.traffic.syncWithRoads(this.roads, this.terrain);
    }
    this.buses.update(this.traffic.laneGraph, this.services, this.floodedSegments);
    const freeTransit = this.milestones.activePolicies.has('free_public_transit');
    this.commutes.update(
      this.traffic.laneGraph, this.zones, this.services, this.floodedSegments,
      freeTransit, this.buses, this.metroEnabled,
    );
    this.traffic.activities.update(this.zones, this.services, this.commutes.components);
  }

  public setTrafficRule(id: string, rule: TrafficRule): boolean {
    const seg = this.roads.segments.get(id);
    if (!seg) return false;
    const ok = rule.type === 'direction'
      ? this.roads.setOneWay(id, rule.direction)
      : rule.type === 'turn'
        ? this.roads.setTurnAllowed(id, rule.end, rule.target, rule.allowed)
        : this.roads.setSignal(rule.end === 'start' ? seg.startNodeId : seg.endNodeId, rule.mode, rule.seconds);
    if (!ok) return false;
    this.traffic.syncWithRoads(this.roads, this.terrain);
    this.refreshTotalsAndEconomy();
    return true;
  }

  public saveBusRoute(route: BusRoute): boolean {
    if (!this.buses.save(route, this.services)) return false;
    this.commutes.invalidate();
    this.refreshTotalsAndEconomy();
    return true;
  }

  public deleteBusRoute(id: string): void {
    if (!this.buses.delete(id)) return;
    this.commutes.invalidate();
    this.refreshTotalsAndEconomy();
  }

  public getBuildingCommute(id: string) {
    this.refreshCommutes();
    return this.commutes.forBuilding(id, this.zones);
  }

  private tourismPassengers() {
    return this.boats.getActivePassengers(this.services) +
      this.airTraffic.getActivePassengers() + this.cableCars.getActivePassengers();
  }

  private computeBudgetNow(): BudgetSummary {
    this.refreshCommutes();
    const policyFx = this.milestones.getPolicyEffects();
    const activeTourismPassengers = this.tourismPassengers();
    return this.economy.computeBudget(this.roads, this.zones, this.services, {
      taxBonusMult: policyFx.taxBonusMult,
      tourismBonusMult: policyFx.tourismBonusMult,
      weeklyPolicyUpkeep: policyFx.weeklyPolicyUpkeep,
      activeTourismPassengers,
      employment: this.commutes.employment,
      activeJobs: this.commutes.jobCount,
    });
  }

  public togglePolicy(id: PolicyId): boolean {
    const active = this.milestones.togglePolicy(id);
    this.recomputeServiceCoverage();
    this.refreshTotalsAndEconomy();
    return active;
  }

  public setCheatState(partial: Partial<CheatState>): void {
    this.cheat = { ...this.cheat, ...partial };
    this.recomputeServiceCoverage();
    this.refreshTotalsAndEconomy();
  }

  public cheatAddMoney(amount: number): void {
    if (!Number.isFinite(amount) || amount === 0) return;
    this.treasury = clamp(Math.round(this.treasury + amount), 0, 99_999_999);
    this.refreshTotalsAndEconomy();
  }

  public cheatFillEmptyZones(): number {
    const spawned = this.zones.spawnAllEmptyZonedLots(60);
    if (spawned.length > 0) {
      this.spawnedBuildingQueue.push(...spawned);
      this.recomputeServiceCoverage();
      this.refreshTotalsAndEconomy();
    }
    return spawned.length;
  }

  public cheatUpgradeAllBuildings(): number {
    const upgraded = this.zones.upgradeAllBuildings();
    if (upgraded > 0) {
      this.recomputeServiceCoverage();
      this.refreshTotalsAndEconomy();
    }
    return upgraded;
  }

  public serialize(): SerializedWorldV1 {
    this.refreshCommutes();
    return {
      version: 1,
      savedAt: new Date().toISOString(),
      cityName: this.cityName,
      terrainType: this.terrain.preset,
      terrainBiome: this.terrain.biome,
      isRealWorld: this.terrain.isRealWorld,
      mapSize: this.terrain.size,
      terrainSeed: this.terrain.seed,
      terrainDelta: this.terrain.exportHeightDeltas(),
      aiConfig: { ...this.ai.config },
      cheat: { ...this.cheat },
      milestones: this.milestones.exportState(),
      treasury: this.treasury,
      clockTick: this.clock.getTick(),
      budgetRemainder: this.budgetRemainder,
      peakPopulation: this.peakPopulation,
      netMigration: this.netMigration,
      weather: this.weather.saveState(),
      surfaceWater: this.surfaceWater.saveState(),
      emergency: this.emergency.saveState(),
      metroEnabled: this.metroEnabled,
      busRoutes: structuredClone([...this.buses.routes]),
      traffic: this.traffic.saveState(),
      pedestrians: this.pedestrians.saveState(),
      boats: this.boats.saveState(),
      airTraffic: this.airTraffic.saveState(),
      cableCars: this.cableCars.saveState(),
      taxRates: { ...this.economy.taxRates },
      roads: {
        nodes: Array.from(this.roads.nodes.values()).map((n) => ({ ...n })),
        segments: structuredClone(Array.from(this.roads.segments.values())),
      },
      zones: this.zones.serialize(),
      services: this.services.serialize(),
    };
  }

  public deserialize(data: SerializedWorldV1): void {
    if (data.version !== 1) {
      throw new Error('不支援的存檔版本');
    }
    const preset: TerrainPreset = data.terrainType ?? 'valley';
    const mapSize = data.mapSize ?? 320;
    const seed = data.terrainSeed ?? 42;
    if (
      this.terrain.preset !== preset ||
      this.terrain.size !== mapSize ||
      this.terrain.seed !== seed
    ) {
      this.terrain = new TerrainData(mapSize, seed, preset);
    }
    this.terrain.importHeightDeltas(data.terrainDelta);
    this.terrain.biome = data.terrainBiome ?? inferBiomeFromPreset(preset);
    this.terrain.isRealWorld = Boolean(data.isRealWorld);

    this.cityName = data.cityName || '晨曦河谷';
    this.treasury = Math.max(0, Math.round(data.treasury));
    this.clock.setTick(data.clockTick);
    this.peakPopulation = data.peakPopulation ?? 0;
    this.netMigration = data.netMigration ?? 0;
    this.budgetRemainder = Number.isSafeInteger(data.budgetRemainder)
      ? (data.budgetRemainder ?? 0) % WorldState.TICKS_PER_WEEK : 0;
    this.economy.setTaxRate('residential', data.taxRates.residential);
    this.economy.setTaxRate('commercial', data.taxRates.commercial);
    this.economy.setTaxRate('industrial', data.taxRates.industrial);

    if (data.aiConfig) {
      this.ai.setConfig(data.aiConfig);
    } else {
      this.ai.setConfig({ enabled: false });
    }
    this.ai.clear();

    if (data.cheat) {
      this.cheat = { ...data.cheat };
    } else {
      this.cheat = {
        enabled: false,
        unlimitedMoney: false,
        infiniteUtilities: false,
        maxDemand: false,
        instantGrowth: false,
      };
    }

    this.roads.loadSnapshot(data.roads.nodes, data.roads.segments);
    this.services.loadSnapshot(data.services, this.roads, this.terrain, this.zones);
    this.zones.loadSnapshot(data.zones, this.roads, this.terrain, this.services);
    this.relocateRoadOverlappingServices();
    if (!data.terrainDelta || data.terrainDelta.length === 0) {
      this.gradeTerrainForRoadSegments(Array.from(this.roads.segments.keys()));
      for (const sb of this.services.buildings.values()) {
        if (sb.type === 'helipad' || sb.type === 'airport' || sb.type === 'airport_runway') continue;
        this.terrain.gradeBuildingFootprint(sb.x, sb.z, sb.size * 0.55, sb.y);
      }
      for (const zb of this.zones.buildings.values()) {
        this.terrain.gradeBuildingFootprint(zb.x, zb.z, 3.8, zb.y);
      }
    }
    this.milestones.loadState(data.milestones);
    this.recomputeServiceCoverage();
    this.traffic.clear(this.roads, this.terrain);
    this.commutes.invalidate();
    this.pedestrians.clear();
    this.boats.clear();
    this.airTraffic.clear();
    this.cableCars.clear();
    this.cableCars.syncWithServices(this.services, this.terrain);
    this.weather.reset();
    this.surfaceWater.reset(this.terrain);
    this.emergency.reset();
    if (data.weather) this.weather.loadState(data.weather);
    if (data.surfaceWater) this.surfaceWater.loadState(data.surfaceWater);
    if (data.emergency) this.emergency.loadState(data.emergency);
    this.metroEnabled = data.metroEnabled === true;
    this.buses.load(data.busRoutes);
    if (data.traffic) this.traffic.loadState(data.traffic);
    if (data.pedestrians) this.pedestrians.loadState(data.pedestrians);
    if (data.boats) this.boats.loadState(data.boats);
    if (data.airTraffic) this.airTraffic.loadState(data.airTraffic);
    if (data.cableCars) this.cableCars.loadState(data.cableCars);
    this.floodedSegments.clear();
    this.floodedBuildingCount = 0;
    this.spawnedBuildingQueue = [];
    this.natureClearQueue = [];
    this.refreshTotalsAndEconomy();
  }

  public configureNewCity(config: NewCityConfig): void {
    const seed = config.seed ?? 42;
    this.terrain = new TerrainData(config.mapSize, seed, config.terrainType);
    const trimmed = config.cityName.trim().slice(0, 24);
    this.cityName = trimmed || '晨曦河谷';
    this.treasury = Math.max(0, Math.round(config.startingTreasury));
    this.clock.setTick(0);
    this.metroEnabled = false;
    this.buses.load();
    this.peakPopulation = 0;
    this.netMigration = 0;
    this.budgetRemainder = 0;
    this.economy.setTaxRate('residential', 9);
    this.economy.setTaxRate('commercial', 9);
    this.economy.setTaxRate('industrial', 9);
    this.roads.clear();
    this.zones.clear();
    this.services.clear(this.roads, this.terrain, this.zones);
    this.traffic.clear(this.roads, this.terrain);
    this.commutes.invalidate();
    this.pedestrians.clear();
    this.boats.clear();
    this.airTraffic.clear();
    this.cableCars.clear();
    this.weather.reset();
    this.surfaceWater.reset(this.terrain);
    this.emergency.reset();
    this.milestones.reset();
    this.floodedSegments.clear();
    this.floodedBuildingCount = 0;
    this.ai.setConfig({ enabled: false });
    this.ai.clear();
    this.cheat = {
      enabled: false,
      unlimitedMoney: false,
      infiniteUtilities: false,
      maxDemand: false,
      instantGrowth: false,
    };
    this.spawnedBuildingQueue = [];
    this.natureClearQueue = [];
    this.refreshTotalsAndEconomy();
  }

  public importRealCity(
    data: RealCityMapData,
    config: RealCityImportConfig,
  ): RealCityImportSummary {
    const summary = applyRealCityToWorld(this, data, config);
    this.surfaceWater.reset(this.terrain);
    this.refreshTotalsAndEconomy();
    return {
      ...summary,
      population: this.population,
    };
  }

  public resetCity(): void {
    this.configureNewCity({
      cityName: '晨曦河谷',
      terrainType: 'valley',
      mapSize: 320,
      startingTreasury: 100000,
      seed: 42,
    });
  }

  public terraform(
    pos: Vec2,
    radius: number,
    mode: TerraformMode,
    targetHeight?: number,
  ): { ok: boolean; changed: boolean; cost: number; reason?: string } {
    const unlimited = this.isUnlimitedMoney();
    if (!unlimited && this.treasury < TERRAFORM_COST) {
      return { ok: false, changed: false, cost: TERRAFORM_COST, reason: '資金不足' };
    }
    const strength = mode === 'raise' || mode === 'lower' ? 0.65 : 0.7;
    const res = this.terrain.applyTerraform(pos.x, pos.z, radius, mode, strength, targetHeight);
    if (!res.changed) {
      return { ok: true, changed: false, cost: 0 };
    }

    const actualCost = unlimited ? 0 : TERRAFORM_COST;
    this.treasury -= actualCost;
    this.roads.refreshElevations(this.terrain);
    this.zones.refreshElevations(this.terrain);
    this.services.refreshElevations(this.terrain);
    this.recomputeServiceCoverage();
    this.traffic.syncWithRoads(this.roads, this.terrain);
    this.boats.rebuildWaterGrid(this.terrain);
    this.refreshTotalsAndEconomy();
    return { ok: true, changed: true, cost: actualCost };
  }

  private gradeTerrainForRoadSegments(segmentIds: string[]): void {
    let anyChanged = false;
    for (const segId of segmentIds) {
      const seg = this.roads.segments.get(segId);
      if (!seg) continue;

      if (seg.type === 'road_2lane' || seg.type === 'road_4lane') {
        const curve = this.roads.getSegmentCurve(seg);
        const steps = Math.max(6, Math.ceil(seg.length / 1.8));
        const samples: Array<{ x: number; z: number; deckY: number }> = [];
        for (let i = 0; i <= steps; i++) {
          const pt = evalQuadBezier(curve.p0, curve.p1, curve.p2, i / steps);
          samples.push({
            x: pt.x,
            z: pt.z,
            deckY: getGroundRoadDeckY(pt.x, pt.z, this.terrain),
          });
        }
        if (this.terrain.gradeRoadCorridor(samples, ROAD_SPECS[seg.type].totalWidth * 0.5)) {
          anyChanged = true;
        }
      } else if (seg.type === 'road_bridge') {
        const curve = this.roads.getSegmentCurve(seg);
        const approachFrac = Math.min(0.25, 5.0 / Math.max(1, seg.length));
        const samples: Array<{ x: number; z: number; deckY: number }> = [];
        for (const t of [0, approachFrac * 0.5, approachFrac, 1 - approachFrac, 1 - approachFrac * 0.5, 1]) {
          const pt = evalQuadBezier(curve.p0, curve.p1, curve.p2, t);
          samples.push({
            x: pt.x,
            z: pt.z,
            deckY: getGroundRoadDeckY(pt.x, pt.z, this.terrain),
          });
        }
        if (this.terrain.gradeRoadCorridor(samples, ROAD_SPECS[seg.type].totalWidth * 0.5)) {
          anyChanged = true;
        }
      } else if (isTunnelRoadType(seg.type)) {
        // Keep exterior tunnel approach aprons flush with surface roads without excavating mountain interiors
        const curve = this.roads.getSegmentCurve(seg);
        const approachFrac = Math.min(0.22, TUNNEL_PORTAL_APPROACH / Math.max(1, seg.length));
        const startSamples: Array<{ x: number; z: number; deckY: number }> = [];
        const endSamples: Array<{ x: number; z: number; deckY: number }> = [];
        for (const t of [0, approachFrac * 0.5, approachFrac]) {
          const pt = evalQuadBezier(curve.p0, curve.p1, curve.p2, t);
          if (!this.terrain.isWater(pt.x, pt.z)) {
            startSamples.push({ x: pt.x, z: pt.z, deckY: getGroundRoadDeckY(pt.x, pt.z, this.terrain) });
          }
        }
        for (const t of [1 - approachFrac, 1 - approachFrac * 0.5, 1]) {
          const pt = evalQuadBezier(curve.p0, curve.p1, curve.p2, t);
          if (!this.terrain.isWater(pt.x, pt.z)) {
            endSamples.push({ x: pt.x, z: pt.z, deckY: getGroundRoadDeckY(pt.x, pt.z, this.terrain) });
          }
        }
        const halfW = ROAD_SPECS[seg.type].totalWidth * 0.5;
        if (startSamples.length >= 2 && this.terrain.gradeRoadCorridor(startSamples, halfW)) {
          anyChanged = true;
        }
        if (endSamples.length >= 2 && this.terrain.gradeRoadCorridor(endSamples, halfW)) {
          anyChanged = true;
        }
      }
    }

    if (anyChanged) {
      this.roads.refreshElevations(this.terrain);
      this.zones.refreshElevations(this.terrain);
      this.services.refreshElevations(this.terrain);
    }
  }

  /**
   * Nudges any service building that overlaps a ground road (e.g. from a legacy save or road widening)
   * onto the nearest dry, clear roadside spot so buildings never sit inside asphalt lanes.
   */
  private relocateRoadOverlappingServices(): void {
    const bound = this.terrain.halfSize - 12;
    const overlapsAnyRoad = (x: number, z: number, size: number): { hitPt: Vec2; minClear: number } | null => {
      for (const seg of this.roads.segments.values()) {
        if (!isGroundRoadType(seg.type) && seg.type !== 'road_ramp') continue;
        const minClear = ROAD_SPECS[seg.type].totalWidth * 0.5 + size * 0.52 + 0.35;
        const curve = this.roads.getSegmentCurve(seg);
        const hit = closestPointOnQuadBezier(curve.p0, curve.p1, curve.p2, { x, z }, 20);
        if (hit.distSq < minClear * minClear) {
          return { hitPt: hit.point, minClear };
        }
      }
      return null;
    };

    const overlapsOtherService = (x: number, z: number, size: number, selfId: string): boolean => {
      for (const other of this.services.buildings.values()) {
        if (other.id === selfId) continue;
        const minD = (other.size + size) * 0.5 + 0.35;
        if (Math.hypot(other.x - x, other.z - z) < minD) return true;
      }
      return false;
    };

    let movedAny = false;
    for (const b of this.services.buildings.values()) {
      if (b.type === 'ferry_pier' || b.type === 'metro_station') continue;
      const overlap = overlapsAnyRoad(b.x, b.z, b.size);
      if (!overlap) continue;

      const baseDx = b.x - overlap.hitPt.x;
      const baseDz = b.z - overlap.hitPt.z;
      const baseAng = Math.hypot(baseDx, baseDz) > 0.1 ? Math.atan2(baseDz, baseDx) : 0;

      let bestPos: Vec2 | null = null;
      for (let dist = 2.5; dist <= 22 && !bestPos; dist += 2.0) {
        for (let k = 0; k < 12; k++) {
          const ang = baseAng + (k * Math.PI * 2) / 12;
          const cx = b.x + Math.cos(ang) * dist;
          const cz = b.z + Math.sin(ang) * dist;
          if (Math.abs(cx) > bound || Math.abs(cz) > bound) continue;
          if (this.terrain.getHeightAt(cx, cz) < this.terrain.waterLevel + 0.35) continue;
          if (this.terrain.isInVolcanoNoBuildZone(cx, cz, 2)) continue;
          if (overlapsAnyRoad(cx, cz, b.size)) continue;
          if (overlapsOtherService(cx, cz, b.size, b.id)) continue;
          bestPos = { x: cx, z: cz };
          break;
        }
      }

      if (bestPos) {
        b.x = bestPos.x;
        b.z = bestPos.z;
        b.y = this.terrain.getHeightAt(b.x, b.z);
        movedAny = true;
      }
    }

    if (movedAny) {
      this.services.refreshElevations(this.terrain);
      this.zones.syncWithRoads(this.roads, this.terrain, this.services);
    }
  }

  public buildRoad(
    start: Vec2,
    control: Vec2,
    end: Vec2,
    type: RoadType,
    bridgeHeightOffset = 0,
    bridgeStyle?: BridgeStyle,
  ): { ok: boolean; cost: number; reason?: string; points: Vec2[] } {
    for (const t of [0, 0.25, 0.5, 0.75, 1]) {
      const pt = evalQuadBezier(start, control, end, t);
      if (this.terrain.isInVolcanoNoBuildZone(pt.x, pt.z, 2)) {
        return { ok: false, cost: 0, reason: '火山禁建區（火山口至山腳）禁止興建道路與建築物', points: [] };
      }
    }
    if (isGroundRoadType(type) || type === 'road_ramp') {
      const roadHalfW = ROAD_SPECS[type].totalWidth * 0.5;
      for (const b of this.services.buildings.values()) {
        if (b.type === 'metro_station' || b.type === 'ferry_pier') continue;
        const minClear = roadHalfW + b.size * 0.52 + 0.25;
        const hit = closestPointOnQuadBezier(start, control, end, { x: b.x, z: b.z }, 24);
        if (hit.distSq < minClear * minClear) {
          return { ok: false, cost: 0, reason: '道路不可穿越既有公共設施', points: [] };
        }
      }
    }
    const unlimited = this.isUnlimitedMoney();
    const available = unlimited ? 999_999_999 : this.treasury;
    const check = this.roads.validateDraft(start, control, end, type, this.terrain, available);
    if (!check.valid) {
      return { ok: false, cost: check.cost, reason: check.reason, points: [] };
    }

    const added = this.roads.addRoad(
      start,
      control,
      end,
      type,
      this.terrain,
      bridgeHeightOffset,
      bridgeStyle,
    );
    if (!added) {
      return { ok: false, cost: 0, reason: '無法建立重複或無效路段', points: [] };
    }

    const actualCost = unlimited ? 0 : check.cost;
    this.treasury -= actualCost;
    this.gradeTerrainForRoadSegments(added.segmentIds);
    this.zones.syncWithRoads(this.roads, this.terrain, this.services);
    this.traffic.syncWithRoads(this.roads, this.terrain);
    this.pedestrians.syncWithRoads(this.roads);
    this.recomputeServiceCoverage();
    this.refreshTotalsAndEconomy();

    const points: Vec2[] = [];
    if (isTunnelRoadType(type)) {
      points.push(start, end);
    } else {
      const sampleCount = Math.max(8, Math.ceil(added.totalLength / 2));
      for (let i = 0; i <= sampleCount; i++) {
        points.push(evalQuadBezier(start, control, end, i / sampleCount));
      }
    }

    return { ok: true, cost: actualCost, points };
  }

  public buildRoadRoute(
    segments: RoadRouteSegmentSpec[],
  ): { ok: boolean; cost: number; reason?: string; points: Vec2[] } {
    if (segments.length === 0) {
      return { ok: false, cost: 0, reason: '無效路線', points: [] };
    }
    const unlimited = this.isUnlimitedMoney();
    const estimatedTotal = segments.reduce((sum, s) => sum + s.cost, 0);
    if (!unlimited && this.treasury < estimatedTotal) {
      return { ok: false, cost: estimatedTotal, reason: '資金不足', points: [] };
    }

    // Validate the entire route with the same snapping, grading and cost rules.
    // A failed draft must not touch live terrain, buildings, traffic or funds.
    if (segments.length > 1) {
      const draft = new WorldState(this.terrain.clone());
      Object.assign(draft.roads, structuredClone(this.roads));
      draft.treasury = this.treasury;
      draft.cheat = { ...this.cheat };
      for (const [i, seg] of segments.entries()) {
        const result = draft.buildRoad(
          seg.start, seg.control, seg.end, seg.roadType, seg.bridgeHeightOffset,
        );
        if (!result.ok) {
          return { ok: false, cost: 0, points: [], reason: `第 ${i + 1} 段：${result.reason}` };
        }
      }
    }

    let totalCost = 0;
    const allPoints: Vec2[] = [];
    for (const seg of segments) {
      const res = this.buildRoad(
        seg.start,
        seg.control,
        seg.end,
        seg.roadType,
        seg.bridgeHeightOffset ?? 0,
      );
      if (!res.ok) {
        return {
          ok: false,
          cost: totalCost,
          reason: res.reason ?? '部分路段無法建造',
          points: allPoints,
        };
      }
      totalCost += res.cost;
      allPoints.push(...res.points);
    }

    return { ok: true, cost: totalCost, points: allPoints };
  }

  public setBridgeHeight(segmentId: string, heightOffset: number): boolean {
    if (!this.roads.setSegmentBridgeHeight(segmentId, heightOffset)) {
      return false;
    }
    this.traffic.syncWithRoads(this.roads, this.terrain);
    this.pedestrians.syncWithRoads(this.roads);
    this.refreshTotalsAndEconomy();
    return true;
  }

  public setBridgeStyle(segmentId: string, style: BridgeStyle): boolean {
    if (!this.roads.setSegmentBridgeStyle(segmentId, style)) {
      return false;
    }
    this.refreshTotalsAndEconomy();
    return true;
  }

  public smoothRoadJunctionAt(
    pos: Vec2,
  ): {
    ok: boolean;
    nodeId?: string;
    degree?: number;
    smoothedNodes?: number;
    mergedNodes?: number;
    removedSegments?: number;
    updatedCount?: number;
    reason?: string;
  } {
    const res = this.roads.smoothRoadArea(pos, this.terrain, 26);
    if (!res.ok) {
      return { ok: false, reason: res.reason };
    }
    this.gradeTerrainForRoadSegments(res.updatedSegments);
    this.zones.syncWithRoads(this.roads, this.terrain, this.services);
    this.traffic.syncWithRoads(this.roads, this.terrain);
    this.pedestrians.syncWithRoads(this.roads);
    this.services.recomputeCoverage(this.roads, this.terrain, this.zones, {
      infiniteUtilities: this.isInfiniteUtilities(),
    });
    this.refreshTotalsAndEconomy();
    const nearest = this.roads.findJunctionNodeNear(pos, 26);
    return {
      ok: true,
      nodeId: nearest?.node.id,
      degree: nearest?.degree ?? 2,
      smoothedNodes: res.smoothedNodes,
      mergedNodes: res.mergedNodes,
      removedSegments: res.removedSegments,
      updatedCount: res.updatedSegments.length,
    };
  }

  public smoothRoadSegmentEndpoints(segmentId: string): { ok: boolean; smoothedCount: number } {
    const seg = this.roads.segments.get(segmentId);
    if (!seg) return { ok: false, smoothedCount: 0 };
    const updatedAll = new Set<string>();
    let smoothedCount = 0;
    for (const nid of [seg.startNodeId, seg.endNodeId]) {
      const res = this.roads.smoothJunction(nid, this.terrain);
      if (res.ok) {
        smoothedCount += 1;
        for (const sid of res.updatedSegments) updatedAll.add(sid);
      }
    }
    if (smoothedCount === 0) return { ok: false, smoothedCount: 0 };
    this.gradeTerrainForRoadSegments(Array.from(updatedAll));
    this.zones.syncWithRoads(this.roads, this.terrain, this.services);
    this.traffic.syncWithRoads(this.roads, this.terrain);
    this.pedestrians.syncWithRoads(this.roads);
    this.services.recomputeCoverage(this.roads, this.terrain, this.zones, {
      infiniteUtilities: this.isInfiniteUtilities(),
    });
    this.refreshTotalsAndEconomy();
    return { ok: true, smoothedCount };
  }

  public triggerIncident(kind: IncidentKind): void {
    this.emergency.triggerIncident(kind, this);
    this.refreshTotalsAndEconomy();
  }

  public triggerDisaster(kind: DisasterKind): void {
    this.emergency.triggerDisaster(kind, this);
    this.recomputeFloodStatus();
    this.refreshTotalsAndEconomy();
  }

  public setAutoEventsEnabled(enabled: boolean): void {
    this.emergency.autoEventsEnabled = enabled;
  }

  public deployEmergencyDrainage(): { ok: boolean; cost: number; cleared: number } {
    const drainCost = this.isUnlimitedMoney() ? 0 : 220;
    if (!this.isUnlimitedMoney() && this.treasury < drainCost) {
      return { ok: false, cost: drainCost, cleared: 0 };
    }
    const prevFlooded = this.floodedSegments.size;
    const drained = this.surfaceWater.emergencyPumpDrain();
    this.recomputeFloodStatus();
    const cleared = Math.max(0, prevFlooded - this.floodedSegments.size);
    if (!drained && cleared === 0) {
      return { ok: false, cost: 0, cleared: 0 };
    }
    this.treasury = Math.max(0, this.treasury - drainCost);
    this.refreshTotalsAndEconomy();
    return { ok: true, cost: drainCost, cleared };
  }

  public recomputeFloodStatus(): void {
    this.floodedSegments.clear();
    let floodedBuildings = 0;
    const liveSeaY = this.terrain.waterLevel + this.weather.tideOffset;

    for (const seg of this.roads.segments.values()) {
      const curve = this.roads.getSegmentCurve(seg);
      if (seg.type === 'road_tunnel') {
        const tunnelDepth = this.surfaceWater.getTunnelDepth(seg.id);
        const y0 = getGroundRoadDeckY(curve.p0.x, curve.p0.z, this.terrain);
        const y2 = getGroundRoadDeckY(curve.p2.x, curve.p2.z, this.terrain);
        if (liveSeaY >= y0 - 0.08 || liveSeaY >= y2 - 0.08) {
          this.floodedSegments.set(seg.id, {
            depth: Math.max(0.35, liveSeaY - Math.min(y0, y2) + 0.15, tunnelDepth),
            reason: 'tide',
          });
        } else if (tunnelDepth >= 0.28) {
          this.floodedSegments.set(seg.id, { depth: tunnelDepth, reason: 'tunnel_flood' });
        }
        continue;
      }

      if (seg.type === 'road_mountain_tunnel') {
        const y0 = getGroundRoadDeckY(curve.p0.x, curve.p0.z, this.terrain);
        const y2 = getGroundRoadDeckY(curve.p2.x, curve.p2.z, this.terrain);
        const d0 = this.surfaceWater.getDepthAt(curve.p0.x, curve.p0.z, this.terrain);
        const d2 = this.surfaceWater.getDepthAt(curve.p2.x, curve.p2.z, this.terrain);
        if (liveSeaY >= y0 - 0.08 || liveSeaY >= y2 - 0.08) {
          this.floodedSegments.set(seg.id, { depth: 0.4, reason: 'tide' });
        } else if (Math.max(d0, d2) >= 0.35) {
          this.floodedSegments.set(seg.id, { depth: Math.max(d0, d2), reason: 'rain' });
        }
        continue;
      }

      let maxRain = 0;
      let maxTide = 0;
      for (let i = 1; i <= 5; i++) {
        const t = i / 6;
        const pt = evalQuadBezier(curve.p0, curve.p1, curve.p2, t);
        const deckY = getSegmentSampleY(seg, t, pt, this.roads, this.terrain);
        const groundH = this.terrain.getHeightAt(pt.x, pt.z);
        if (liveSeaY >= deckY - 0.08) {
          maxTide = Math.max(maxTide, liveSeaY - deckY + 0.12);
        } else if (deckY - groundH <= 0.85) {
          const sw = this.surfaceWater.getDepthAt(pt.x, pt.z, this.terrain);
          if (sw >= 0.32 || groundH + sw - deckY >= 0.24) {
            maxRain = Math.max(maxRain, sw);
          }
        }
      }

      if (maxTide > 0) {
        this.floodedSegments.set(seg.id, { depth: maxTide, reason: 'tide' });
      } else if (maxRain > 0) {
        this.floodedSegments.set(seg.id, { depth: maxRain, reason: 'rain' });
      }
    }

    for (const b of this.zones.buildings.values()) {
      const sw = this.surfaceWater.getDepthAt(b.x, b.z, this.terrain);
      if (sw >= 0.26 || liveSeaY >= b.y - 0.05) {
        floodedBuildings += 1;
      }
    }
    this.floodedBuildingCount = floodedBuildings;
  }

  public upgradeRoad(
    segmentId: string,
    targetType: RoadType,
  ): { ok: boolean; cost: number; reason?: string } {
    const seg = this.roads.segments.get(segmentId);
    if (!seg) {
      return { ok: false, cost: 0, reason: '找不到指定路段' };
    }
    if (seg.type === targetType) {
      return { ok: false, cost: 0, reason: '已經是該道路等級' };
    }
    const costDiff = Math.max(
      8,
      ROAD_SPECS[targetType].costPerMeter - ROAD_SPECS[seg.type].costPerMeter,
    );
    const cost = Math.max(50, Math.round(seg.length * costDiff));
    const unlimited = this.isUnlimitedMoney();
    if (!unlimited && this.treasury < cost) {
      return { ok: false, cost, reason: '資金不足' };
    }

    const upg = this.roads.upgradeSegment(segmentId, targetType);
    if (!upg.ok) {
      return { ok: false, cost: 0, reason: '升級失敗' };
    }

    const actualCost = unlimited ? 0 : cost;
    this.treasury -= actualCost;
    this.gradeTerrainForRoadSegments([segmentId]);
    this.relocateRoadOverlappingServices();
    this.zones.syncWithRoads(this.roads, this.terrain, this.services);
    this.traffic.syncWithRoads(this.roads, this.terrain);
    this.pedestrians.syncWithRoads(this.roads);
    this.recomputeServiceCoverage();
    this.refreshTotalsAndEconomy();
    return { ok: true, cost: actualCost };
  }

  public bulldozeSegment(segmentId: string): { ok: boolean; refund: number } {
    const res = this.roads.removeSegment(segmentId);
    if (!res.removed || !res.type) {
      return { ok: false, refund: 0 };
    }
    const spec = ROAD_SPECS[res.type];
    const refund = Math.round(res.length * spec.costPerMeter * 0.5);
    this.treasury += refund;
    this.zones.syncWithRoads(this.roads, this.terrain, this.services);
    this.traffic.syncWithRoads(this.roads, this.terrain);
    this.pedestrians.syncWithRoads(this.roads);
    this.recomputeServiceCoverage();
    this.refreshTotalsAndEconomy();
    return { ok: true, refund };
  }

  public paintZone(
    pos: Vec2,
    radius: number,
    zone: ZoneType,
  ): { changed: number; clearedPoints: Vec2[] } {
    const res = this.zones.paintZoneAt(pos, radius, zone);
    if (res.changed > 0) {
      this.recomputeServiceCoverage();
      this.refreshTotalsAndEconomy();
    }
    return res;
  }

  public bulldozeBuilding(buildingId: string): boolean {
    const removed = this.zones.removeBuilding(buildingId);
    if (removed) {
      this.recomputeServiceCoverage();
      this.refreshTotalsAndEconomy();
    }
    return removed;
  }

  public cycleBuildingVariant(buildingId: string): boolean {
    return this.zones.cycleBuildingVariant(buildingId);
  }

  public placeService(
    pos: Vec2,
    type: ServiceType,
  ): { ok: boolean; cost: number; building?: ServiceBuilding; reason?: string } {
    const unlimited = this.isUnlimitedMoney();
    const available = unlimited ? 999_999_999 : this.treasury;
    const res = this.services.placeService(
      pos,
      type,
      this.roads,
      this.terrain,
      this.zones,
      available,
    );
    if (res.ok) {
      const actualCost = unlimited ? 0 : res.cost;
      this.treasury -= actualCost;
      if (
        res.building &&
        res.building.type !== 'helipad' &&
        res.building.type !== 'airport' &&
        res.building.type !== 'airport_runway'
      ) {
        this.terrain.gradeBuildingFootprint(
          res.building.x,
          res.building.z,
          res.building.size * 0.55,
          res.building.y,
        );
      }
      this.zones.syncWithRoads(this.roads, this.terrain, this.services);
      this.recomputeServiceCoverage();
      this.cableCars.syncWithServices(this.services, this.terrain);
      this.refreshTotalsAndEconomy();
      return { ...res, cost: actualCost };
    }
    return res;
  }

  public bulldozeService(id: string): { ok: boolean; refund: number } {
    const res = this.services.removeService(id, this.roads, this.terrain, this.zones);
    if (res.ok) {
      this.treasury += res.refund;
      this.zones.syncWithRoads(this.roads, this.terrain, this.services);
      this.recomputeServiceCoverage();
      this.cableCars.syncWithServices(this.services, this.terrain);
      this.refreshTotalsAndEconomy();
    }
    return res;
  }

  public setTaxRate(zone: keyof TaxRates, rate: number): void {
    this.economy.setTaxRate(zone, rate);
    this.refreshTotalsAndEconomy();
  }

  public drainSpawnedBuildingPositions(): Vec2[] {
    if (this.spawnedBuildingQueue.length === 0) return [];
    const out = this.spawnedBuildingQueue;
    this.spawnedBuildingQueue = [];
    return out;
  }

  private refreshTotalsAndEconomy(): void {
    const totals = this.zones.getTotals();
    this.population = totals.population;
    this.peakPopulation = Math.max(this.peakPopulation, this.population);

    const baseDemand = this.zones.computeDemand();
    const extBoost = this.services.computeExternalDemandBoost();
    const policyFx = this.milestones.getPolicyEffects();
    const util = this.services.utilities;
    let utilPenalty = 0;
    if (util.powerDemand > util.powerSupply) utilPenalty += 0.25;
    if (util.waterDemand > util.waterSupply) utilPenalty += 0.25;
    if (util.wasteProduced > util.wasteCapacity) utilPenalty += 0.18;

    if (this.cheat.enabled && this.cheat.maxDemand) {
      this.demand = { residential: 1, commercial: 1, industrial: 1 };
    } else {
      this.demand = {
        residential: clamp(
          baseDemand.residential +
            extBoost.residential +
            policyFx.demandBonusR +
            this.economy.getDemandTaxOffset('residential') -
            utilPenalty,
          -0.4,
          1,
        ),
        commercial: clamp(
          baseDemand.commercial +
            extBoost.commercial +
            policyFx.demandBonusC +
            this.economy.getDemandTaxOffset('commercial') -
            utilPenalty,
          -0.4,
          1,
        ),
        industrial: clamp(
          baseDemand.industrial +
            extBoost.industrial +
            policyFx.demandBonusI +
            this.economy.getDemandTaxOffset('industrial') -
            utilPenalty,
          -0.4,
          1,
        ),
      };
    }

    this.recomputeFloodStatus();
    const floodPenalty = Math.min(
      22,
      this.floodedSegments.size * 3.5 + this.floodedBuildingCount * 1.5,
    );
    const emergencyPenalty = this.emergency.getHappinessPenalty();
    const budget = this.computeBudgetNow();
    this.weeklyIncome = budget.netIncome;
    this.happiness = clamp(
      this.services.computeHappiness(
        this.economy.taxRates,
        this.traffic.getAverageCongestion(),
        floodPenalty + emergencyPenalty,
      ) + policyFx.happinessBonus,
      5,
      100,
    );
  }

  private updateBasculeBridgeStates(dt: number): void {
    this.basculeBlockedSegments.clear();
    const activeIds = new Set<string>();

    for (const seg of this.roads.segments.values()) {
      if (seg.bridgeStyle !== 'bascule') continue;
      activeIds.add(seg.id);
      let entry = this.basculeStates.get(seg.id);
      if (!entry) {
        entry = { state: 'closed', openRatio: 0 };
        this.basculeStates.set(seg.id, entry);
      }

      const curve = this.roads.getSegmentCurve(seg);
      const mid = evalQuadBezier(curve.p0, curve.p1, curve.p2, 0.5);

      let boatNear = false;
      for (const b of this.boats.boats.values()) {
        const dx = b.x - mid.x;
        const dz = b.z - mid.z;
        if (dx * dx + dz * dz < 34 * 34) {
          boatNear = true;
          break;
        }
      }

      let vehicleOnSpan = false;
      for (const v of this.traffic.vehicles.values()) {
        const laneId = v.route[v.routeIndex];
        if (!laneId) continue;
        const lane = this.traffic.laneGraph.lanes.get(laneId);
        if (!lane || lane.segmentId !== seg.id) continue;
        // Wait until all vehicles (including buses near the hinge) have completely cleared [0.16, 0.86]
        if (v.distOnLane >= lane.length * 0.16 && v.distOnLane <= lane.length * 0.86) {
          vehicleOnSpan = true;
          break;
        }
      }
      if (!vehicleOnSpan) {
        for (const p of this.pedestrians.pedestrians.values()) {
          if (p.segmentId === seg.id && p.t >= 0.24 && p.t <= 0.76) {
            vehicleOnSpan = true;
            break;
          }
        }
      }

      if (entry.state === 'closed') {
        entry.openRatio = 0;
        if (boatNear) {
          entry.state = vehicleOnSpan ? 'clearing' : 'open';
        }
      } else if (entry.state === 'clearing') {
        entry.openRatio = 0;
        if (!boatNear) {
          entry.state = 'closed';
        } else if (!vehicleOnSpan) {
          entry.state = 'open';
        }
      } else if (entry.state === 'open') {
        entry.openRatio = Math.min(1, entry.openRatio + 0.85 * dt);
        if (!boatNear) {
          entry.state = 'closing';
        }
      } else if (entry.state === 'closing') {
        if (boatNear) {
          entry.state = 'open';
        } else {
          entry.openRatio = Math.max(0, entry.openRatio - 0.75 * dt);
          if (entry.openRatio <= 0.001) {
            entry.openRatio = 0;
            entry.state = 'closed';
          }
        }
      }

      if (entry.state !== 'closed') {
        this.basculeBlockedSegments.add(seg.id);
      }
    }

    for (const id of this.basculeStates.keys()) {
      if (!activeIds.has(id)) {
        this.basculeStates.delete(id);
      }
    }
  }

  public step(realDeltaSeconds: number): number {
    return this.clock.advance(realDeltaSeconds, (dt, tick) => {
      const fastGrowth = this.cheat.enabled && this.cheat.instantGrowth;
      const policyFx = this.milestones.getPolicyEffects();

      const clock = this.clock.getSnapshot();
      const res = this.zones.tick(dt, tick, this.demand, fastGrowth, this.services, {
        upgradeSpeedMult: policyFx.upgradeSpeedMult,
        lv5LandValueThreshold: policyFx.lv5LandValueThreshold,
      });
      if (res.spawnedPositions.length > 0) {
        this.spawnedBuildingQueue.push(...res.spawnedPositions);
        this.recomputeServiceCoverage();
      } else if (tick % 12 === 0) {
        const covKey = `${this.roads.version}_${this.zones.buildingVersion}_${this.services.version}_${this.terrain.version}_${this.cheat.enabled && this.cheat.infiniteUtilities ? 1 : 0}`;
        if (covKey !== this.lastCoverageKey) {
          this.lastCoverageKey = covKey;
          this.recomputeServiceCoverage();
        }
      }

      if (tick % 120 === 0) {
        const before = this.zones.getTotals().population;
        this.peakPopulation = Math.max(this.peakPopulation, before);
        updatePopulation(
          this.zones.buildings.values(),
          this.services.buildingUtilityStatus,
          this.happiness,
          this.demand.residential,
          this.peakPopulation,
        );
        const version = this.zones.buildingVersion;
        this.zones.updateDecline();
        this.commutes.invalidate();
        this.netMigration = this.zones.getTotals().population - before;
        if (version !== this.zones.buildingVersion) this.recomputeServiceCoverage();
      }

      this.weather.tick(dt);

      if (tick % 2 === 0) {
        this.surfaceWater.tick(
          dt * 2,
          this.weather.rainIntensity,
          this.weather.heatHaze,
          this.terrain,
          this.weather.tideOffset,
        );
        this.surfaceWater.tickTunnels(
          dt * 2,
          this.weather.rainIntensity,
          this.weather.heatHaze,
          this.roads,
          this.terrain,
          this.weather.tideOffset,
        );
        this.recomputeFloodStatus();
      }
      this.emergency.tick(dt, this);
      this.services.tickDomeEvents(dt, clock.hour, this.population);
      this.refreshCommutes();
      const flow = this.commutes.flow(clock.hour + clock.minute / 60);
      this.traffic.daily.clock(clock, this.services);
      this.updateBasculeBridgeStates(dt);
      this.traffic.tick(
        dt,
        tick,
        this.roads,
        this.zones,
        this.services,
        this.terrain,
        this.floodedSegments,
        this.emergency.getAccidentSegmentIds(),
        this.emergency.getPoliceDirectedSegmentIds(),
        flow,
        this.buses.dispatchRoutes(),
        this.emergency.incidents.values(),
        this.basculeBlockedSegments,
      );
      this.pedestrians.tick(
        dt,
        tick,
        this.roads,
        this.zones,
        this.services,
        this.terrain,
        this.floodedSegments,
        flow,
        this.basculeBlockedSegments,
      );
      this.boats.tick(
        dt,
        tick,
        this.terrain,
        this.services,
        this.population,
        this.roads,
        this.weather.tideOffset,
      );
      this.airTraffic.tick(dt, tick, this.terrain, this.services, this.zones, this.population, this.roads);
      for (const crash of this.airTraffic.drainPendingCrashes()) {
        this.emergency.triggerAirCrash(crash, this);
      }
      this.cableCars.tick(dt, this.services, this.terrain, this.population);
      this.ai.tick(this, tick);

      if (tick % 6 === 0) {
        this.refreshTotalsAndEconomy();
      }

      const milestoneRes = this.milestones.evaluate(this.population, dt);
      if (milestoneRes.rewardTreasury > 0 && !this.isUnlimitedMoney()) {
        this.treasury = clamp(this.treasury + milestoneRes.rewardTreasury, 0, 99_999_999);
      }

      if (!this.isUnlimitedMoney()) {
        this.budgetRemainder += this.weeklyIncome;
        const change = Math.trunc(this.budgetRemainder / WorldState.TICKS_PER_WEEK);
        this.treasury = Math.max(0, this.treasury + change);
        this.budgetRemainder -= change * WorldState.TICKS_PER_WEEK;
        if (this.treasury === 0 && this.budgetRemainder < 0) this.budgetRemainder = 0;
      }
    });
  }

  private getHousingSummary(): WorldSnapshot['housing'] {
    let capacity = 0;
    let vacant = 0;
    let abandoned = 0;
    let declining = 0;
    for (const b of this.zones.buildings.values()) {
      if (b.zone !== 'residential') continue;
      const places = getBuildingStats(b.zone, b.level).residents;
      capacity += places;
      vacant += Math.max(0, places - b.residents);
      if (b.abandoned) abandoned++;
      else if (b.declineTicks) declining++;
    }
    return { capacity, vacant, abandoned, declining, netMigration: this.netMigration };
  }

  public getSnapshot(): WorldSnapshot {
    const clock = this.clock.getSnapshot();
    const budget = this.computeBudgetNow();
    let floodedTunnelCount = 0;
    for (const segId of this.floodedSegments.keys()) {
      const seg = this.roads.segments.get(segId);
      if (seg && isTunnelRoadType(seg.type)) floodedTunnelCount += 1;
    }
    return {
      cityName: this.cityName,
      terrainType: this.terrain.preset,
      terrainBiome: this.terrain.biome,
      isRealWorld: this.terrain.isRealWorld,
      mapSize: this.terrain.size,
      terrainSeed: this.terrain.seed,
      treasury: this.treasury,
      weeklyIncome: budget.netIncome,
      population: this.population,
      happiness: this.happiness,
      congestion: this.traffic.getAverageCongestion(),
      parking: this.commutes.parking,
      activities: this.traffic.activities.snapshot(this.traffic.vehicles),
      metroEnabled: this.metroEnabled,
      travel: this.traffic.travel,
      commute: this.commutes.snapshot(clock.hour + clock.minute / 60, this.traffic, this.pedestrians),
      transit: this.buses.snapshot(this.services, this.traffic, this.roads),
      housing: this.getHousingSummary(),
      roadCount: this.roads.segments.size,
      floodedRoadCount: this.floodedSegments.size,
      floodedTunnelCount,
      buildingCount: this.zones.buildings.size,
      serviceCount: this.services.buildings.size,
      vehicleCount: this.traffic.vehicles.size,
      roadPassengerCount: this.traffic.getActivePassengers(),
      pedestrianCount: this.pedestrians.pedestrians.size,
      boatCount: this.boats.boats.size,
      boatPassengerCount: this.boats.getActivePassengers(),
      aircraftCount: this.airTraffic.aircraft.size,
      airPassengerCount: this.airTraffic.getActivePassengers(),
      cableCarCount: this.cableCars.cabins.size,
      cableCarPassengerCount: this.cableCars.getActivePassengers(),
      demand: { ...this.demand },
      utilities: { ...this.services.utilities },
      budget,
      clock,
      weather: this.weather.getSnapshot(),
      emergency: this.emergency.getSnapshot(),
      milestones: this.milestones.getSnapshot(),
      ai: this.ai.getSnapshot(),
      cheat: { ...this.cheat },
    };
  }
}
