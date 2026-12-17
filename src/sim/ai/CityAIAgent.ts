import type { WorldState } from '../WorldState';
import { closestPointOnQuadBezier, evalQuadBezier, evalQuadBezierTangent } from '../road/BezierMath';
import { isGroundRoadType } from '../road/RoadElevation';
import { planRoadRouteSuggestions } from '../road/RoadRoutePlanner';
import { ROAD_SPECS, type RoadType, type Vec2 } from '../road/RoadTypes';
import { SERVICE_SPECS, type ServiceType } from '../services/ServiceTypes';
import type { ActiveZoneType } from '../zoning/ZoneTypes';

export type AIStrategy = 'balanced' | 'green_eco' | 'industrial_boom' | 'transit_metro';
export type AIPace = 'slow' | 'normal' | 'fast';

export interface AIConfig {
  enabled: boolean;
  strategy: AIStrategy;
  pace: AIPace;
  reserveBudget: number;
  allowTransit: boolean;
  allowTerraform: boolean;
  autoTax: boolean;
}

export interface AIActionLog {
  id: number;
  day: number;
  time: string;
  message: string;
  category: 'road' | 'zone' | 'utility' | 'civic' | 'transit' | 'terraform' | 'tax';
}

export interface AIAgentSnapshot {
  config: AIConfig;
  statusText: string;
  actionsCount: number;
  recentLogs: AIActionLog[];
}

export interface AIStrategyMeta {
  id: AIStrategy;
  label: string;
  subtitle: string;
  accent: string;
}

export const AI_STRATEGY_META: AIStrategyMeta[] = [
  {
    id: 'balanced',
    label: '均衡發展',
    subtitle: '穩健擴張住商工與基礎公共服務',
    accent: 'text-amber-300',
  },
  {
    id: 'green_eco',
    label: '綠色生態',
    subtitle: '綠能電廠、公園覆蓋與大眾運輸優先',
    accent: 'text-emerald-300',
  },
  {
    id: 'industrial_boom',
    label: '工業經濟',
    subtitle: '高產能電廠、重工出口與主幹道貨運路網',
    accent: 'text-orange-300',
  },
  {
    id: 'transit_metro',
    label: '立體聯運',
    subtitle: '四線大道、自動跨河大橋與渡輪航空樞紐',
    accent: 'text-sky-300',
  },
];

const PACE_TICKS: Record<AIPace, number> = {
  slow: 60,
  normal: 30,
  fast: 14,
};

/**
 * Autonomous AI City Mayor that plans roads, zones, power, water, waste,
 * civic coverage, elevated viaducts, buses, metro lines, and tax policy
 * according to the player's chosen strategy.
 */
export class CityAIAgent {
  public config: AIConfig = {
    enabled: false,
    strategy: 'balanced',
    pace: 'normal',
    reserveBudget: 5000,
    allowTransit: true,
    allowTerraform: true,
    autoTax: true,
  };

  public statusText = '待機中（未啟用）';
  public actionsCount = 0;
  public recentLogs: AIActionLog[] = [];

  private nextLogId = 1;
  private rngState = 202612;
  private lastTaxTick = -120;
  private lastDrainTick = -60;
  private currentTickCount = 0;

  private rand(): number {
    this.rngState = (this.rngState * 1664525 + 1013904223) >>> 0;
    return this.rngState / 4294967296;
  }

  public setConfig(partial: Partial<AIConfig>): void {
    this.config = { ...this.config, ...partial };
    if (!this.config.enabled) {
      this.statusText = '待機中（已暫停）';
    } else if (this.statusText.startsWith('待機')) {
      this.statusText = '已啟動，評估城市現況中...';
    }
  }

  public clear(): void {
    this.actionsCount = 0;
    this.recentLogs = [];
    this.lastTaxTick = -120;
    this.lastDrainTick = -60;
    this.currentTickCount = 0;
    this.statusText = this.config.enabled ? '準備規劃新城市...' : '待機中（未啟用）';
  }

  private pushLog(
    world: WorldState,
    category: AIActionLog['category'],
    message: string,
  ): void {
    const clock = world.clock.getSnapshot();
    this.actionsCount += 1;
    this.statusText = message;
    this.recentLogs = [
      {
        id: this.nextLogId++,
        day: clock.day,
        time: clock.formattedTime,
        message,
        category,
      },
      ...this.recentLogs.slice(0, 14),
    ];
  }

  public tick(world: WorldState, tickCount: number): boolean {
    if (!this.config.enabled) return false;
    this.currentTickCount = tickCount;

    if (this.config.autoTax && tickCount - this.lastTaxTick >= 120) {
      this.lastTaxTick = tickCount;
      this.maybeTuneTaxes(world);
    }

    const hasEmergency =
      world.emergency.incidents.size > 0 ||
      world.emergency.activeDisaster !== null ||
      world.floodedSegments.size > 0;
    const interval = hasEmergency
      ? Math.min(PACE_TICKS[this.config.pace], 10)
      : PACE_TICKS[this.config.pace];
    if (tickCount % interval !== 0) return false;
    return this.executeStep(world);
  }

  public executeStep(world: WorldState): boolean {
    const spendable = Math.max(0, world.treasury - this.config.reserveBudget);
    const effectiveUtilityBudget = world.isUnlimitedMoney()
      ? 999_999_999
      : Math.max(spendable, world.treasury);
    // Allow bootstrap construction down to a $400 safety floor before buildings generate tax income
    const bootstrapSpendable =
      world.zones.buildings.size < 6
        ? Math.max(spendable, Math.max(0, world.treasury - 400))
        : spendable;
    const effectiveBuildBudget = world.isUnlimitedMoney() ? 999_999_999 : bootstrapSpendable;
    const util = world.services.utilities;

    // 0) Active disasters, fires, accidents, crimes & road/tunnel flooding take top priority
    if (world.roads.segments.size > 0 && this.handleEmergenciesAndDisasters(world, effectiveUtilityBudget)) {
      return true;
    }

    // 1) Critical power, water, and waste infrastructure (can dip into reserve when needed)
    if (util.powerDemand >= util.powerSupply * 0.85 || util.unpoweredCount > 0) {
      const anchor = this.findFirstShortagePos(world, 'power');
      if (this.tryBuildPowerPlant(world, effectiveUtilityBudget, anchor)) {
        return true;
      }
    }
    if (util.waterDemand >= util.waterSupply * 0.85 || util.unwateredCount > 0) {
      const anchor = this.findFirstShortagePos(world, 'water');
      if (
        util.waterDemand > 180 &&
        effectiveUtilityBudget >= SERVICE_SPECS.desalination_plant.cost &&
        this.tryPlaceServiceNearCity(world, 'desalination_plant', effectiveUtilityBudget, false, anchor)
      ) {
        this.pushLog(world, 'utility', '興建海水淡化廠提供大量穩定自來水');
        return true;
      }
      const preferPlant =
        util.waterDemand > 110 && effectiveUtilityBudget >= SERVICE_SPECS.water_treatment.cost;
      if (
        preferPlant &&
        this.tryPlaceServiceNearCity(world, 'water_treatment', effectiveUtilityBudget, false, anchor)
      ) {
        this.pushLog(world, 'utility', '興建大型淨水場大幅提升全市供水');
        return true;
      }
      if (
        this.tryPlaceServiceNearCity(world, 'moisture_collector', effectiveUtilityBudget, false, anchor)
      ) {
        this.pushLog(world, 'utility', '興建水分收集器自空氣取水補充供水');
        return true;
      }
      if (this.tryPlaceServiceNearCity(world, 'water_well', effectiveUtilityBudget, false, anchor)) {
        this.pushLog(world, 'utility', '開鑿地下水井補充區域供水');
        return true;
      }
    }
    if (util.wasteProduced >= util.wasteCapacity * 0.85 && world.zones.buildings.size >= 4) {
      if (
        this.tryPlaceServiceNearCity(
          world,
          'incinerator',
          effectiveUtilityBudget,
          true,
        )
      ) {
        this.pushLog(world, 'utility', '興建焚化爐處理城市垃圾並回收發電');
        return true;
      }
    }

    // 2) Starter road if map is empty
    if (world.roads.segments.size === 0) {
      const starterResult = this.tryBuildStarterRoad(world, effectiveUtilityBudget);
      if (starterResult === 'built') {
        return true;
      }
      this.statusText =
        starterResult === 'no_funds'
          ? '等待資金以鋪設首條幹道'
          : '尋找並整平地形以鋪設首條幹道';
      return false;
    }

    // 3) Check unzoned lot supply & upgrade congested 2-lane roads to 4-lane avenues
    if (world.roads.segments.size >= 4 && effectiveBuildBudget >= 800) {
      if (this.tryUpgradeCongestedRoad(world, effectiveBuildBudget)) {
        return true;
      }
    }

    let unzonedCount = 0;
    for (const lot of world.zones.lots.values()) {
      if (lot.zone === 'none') unzonedCount += 1;
    }
    const minLotReserve = this.config.strategy === 'industrial_boom' ? 12 : 8;
    if (unzonedCount < minLotReserve && effectiveBuildBudget >= 600) {
      if (this.tryExpandRoadNetwork(world, effectiveBuildBudget)) {
        return true;
      }
    }

    // 4) Zone R/C/I according to demand and strategy
    if (unzonedCount > 0 && this.tryZoneBestCluster(world)) {
      return true;
    }

    // 5) Water/air/bus transit (bus stops, ferry pier, helipad, airport)
    if (this.config.allowTransit && effectiveBuildBudget >= SERVICE_SPECS.bus_stop.cost) {
      if (this.tryExpandTransit(world, effectiveBuildBudget)) {
        return true;
      }
    }

    // 7) Civic services (parks, fire, police, clinic)
    if (world.zones.buildings.size >= 4 && effectiveBuildBudget >= SERVICE_SPECS.park.cost) {
      if (this.tryBuildCivicService(world, effectiveBuildBudget)) {
        return true;
      }
    }

    // 8) Fallback: expand roads proactively across the full map without a low hardcoded cap
    const maxAutoRoads = Math.max(80, Math.round(world.terrain.size * 0.45));
    if (effectiveBuildBudget >= 900 && world.roads.segments.size < maxAutoRoads) {
      if (this.tryExpandRoadNetwork(world, effectiveBuildBudget)) {
        return true;
      }
    }

    const activeEmergency =
      world.emergency.incidents.size > 0 || world.emergency.activeDisaster !== null;
    this.statusText = activeEmergency
      ? '災害應變中：警消救護單位已出動處理'
      : effectiveBuildBudget <= 0
        ? `保留資金 $${this.config.reserveBudget.toLocaleString()}，等待稅收累積`
        : '城市運作平穩，持續觀察需求變化';
    return false;
  }

  private handleEmergenciesAndDisasters(world: WorldState, budget: number): boolean {
    // 1) Drain road/tunnel floodwaters automatically (rain, storm surge, or tunnel flooding)
    if (
      world.floodedSegments.size > 0 &&
      this.currentTickCount - this.lastDrainTick >= 16 &&
      (world.isUnlimitedMoney() || budget >= 220)
    ) {
      const drainRes = world.deployEmergencyDrainage();
      if (drainRes.ok) {
        this.lastDrainTick = this.currentTickCount;
        this.pushLog(world, 'civic', '啟動緊急抽水機組排除道路與隧道積水');
        return true;
      }
    }

    // 2) Dispatch any waiting incidents using existing emergency stations
    if (world.emergency.incidents.size > 0) {
      world.emergency.dispatchPending(world);

      for (const inc of world.emergency.incidents.values()) {
        const needsDedicatedMedical =
          inc.kind === 'accident' &&
          this.countServices(world, 'clinic') + this.countServices(world, 'hospital') === 0;
        const needsAccidentPolice =
          inc.kind === 'accident' && this.countServices(world, 'police') === 0;
        if (inc.status !== 'reported' && !needsDedicatedMedical && !needsAccidentPolice) continue;
        const candidates: ServiceType[] =
          inc.kind === 'fire'
            ? ['fire']
            : inc.kind === 'accident'
              ? needsDedicatedMedical
                ? world.population >= 60 && budget >= SERVICE_SPECS.hospital.cost
                  ? ['hospital', 'clinic']
                  : ['clinic', 'hospital']
                : ['police']
              : ['police'];

        for (const svcType of candidates) {
          if (budget < SERVICE_SPECS[svcType].cost) continue;
          if (
            this.tryPlaceServiceNearCity(world, svcType, budget, false, { x: inc.x, z: inc.z })
          ) {
            world.emergency.dispatchPending(world);
            const actionMsg =
              inc.kind === 'fire'
                ? '緊急興建消防局並派遣消防車搶救火災'
                : inc.kind === 'accident'
                  ? svcType === 'police'
                    ? '緊急興建警察局並派遣警車至車禍現場指揮交通'
                    : `緊急興建${SERVICE_SPECS[svcType].label}並派遣救護車載運傷患`
                  : '緊急興建警察局並派遣警車處理治安事件';
            this.pushLog(world, 'civic', actionMsg);
            return true;
          }
        }
      }
    }

    // 3) Proactive defense when a natural disaster is active (earthquake / wildfire / tornado / typhoon)
    const disaster = world.emergency.activeDisaster;
    if (disaster) {
      const needFire =
        (disaster.kind === 'wildfire' ||
          disaster.kind === 'earthquake' ||
          disaster.kind === 'tornado') &&
        this.countServices(world, 'fire') === 0;
      if (needFire && budget >= SERVICE_SPECS.fire.cost) {
        if (this.tryPlaceServiceNearCity(world, 'fire', budget, false)) {
          world.emergency.dispatchPending(world);
          this.pushLog(world, 'civic', `因應${disaster.label}，緊急增設消防局待命救災`);
          return true;
        }
      }

      const needMed =
        (disaster.kind === 'earthquake' || disaster.kind === 'tornado') &&
        this.countServices(world, 'clinic') === 0 &&
        this.countServices(world, 'hospital') === 0;
      if (needMed && budget >= SERVICE_SPECS.clinic.cost) {
        if (this.tryPlaceServiceNearCity(world, 'clinic', budget, false)) {
          world.emergency.dispatchPending(world);
          this.pushLog(world, 'civic', `因應${disaster.label}，增設醫療診所收治傷患`);
          return true;
        }
      }

      const needPolice =
        (disaster.kind === 'earthquake' || disaster.kind === 'tornado') &&
        this.countServices(world, 'police') === 0;
      if (needPolice && budget >= SERVICE_SPECS.police.cost) {
        if (this.tryPlaceServiceNearCity(world, 'police', budget, false)) {
          world.emergency.dispatchPending(world);
          this.pushLog(world, 'civic', `因應${disaster.label}，增設警察局維持災區秩序`);
          return true;
        }
      }
    }

    return false;
  }

  private findFirstShortagePos(world: WorldState, kind: 'power' | 'water'): Vec2 | undefined {
    for (const [id, st] of world.services.buildingUtilityStatus) {
      if ((kind === 'power' && !st.hasPower) || (kind === 'water' && !st.hasWater)) {
        const b = world.zones.buildings.get(id);
        if (b) return { x: b.x, z: b.z };
      }
    }
    return undefined;
  }

  private maybeTuneTaxes(world: WorldState): void {
    const rates = world.economy.taxRates;
    const net = world.weeklyIncome;
    let targetR = 9;
    let targetC = 9;
    let targetI = 9;

    if (this.config.strategy === 'green_eco') {
      targetR = 8;
      targetC = 9;
      targetI = 12;
    } else if (this.config.strategy === 'industrial_boom') {
      targetR = 10;
      targetC = 9;
      targetI = 7;
    } else if (this.config.strategy === 'transit_metro') {
      targetR = 9;
      targetC = 8;
      targetI = 10;
    }

    if (net < -40) {
      targetR = Math.min(13, targetR + 2);
      targetC = Math.min(13, targetC + 2);
      targetI = Math.min(14, targetI + 2);
    } else if (net > 260 && world.treasury > this.config.reserveBudget + 12000) {
      targetR = Math.max(7, targetR - 1);
      targetC = Math.max(7, targetC - 1);
    }

    if (
      rates.residential !== targetR ||
      rates.commercial !== targetC ||
      rates.industrial !== targetI
    ) {
      world.setTaxRate('residential', targetR);
      world.setTaxRate('commercial', targetC);
      world.setTaxRate('industrial', targetI);
      this.pushLog(world, 'tax', `調整稅率為 住${targetR}% / 商${targetC}% / 工${targetI}%`);
    }
  }

  private countServices(world: WorldState, type: ServiceType): number {
    let count = 0;
    for (const s of world.services.buildings.values()) {
      if (s.type === type) count += 1;
    }
    return count;
  }

  private tryBuildPowerPlant(world: WorldState, budget: number, anchor?: Vec2): boolean {
    const demand = world.services.utilities.powerDemand;
    let candidates: ServiceType[];

    if (this.config.strategy === 'green_eco') {
      candidates = ['power_hydro', 'power_solar', 'power'];
    } else if (this.config.strategy === 'industrial_boom') {
      candidates =
        demand > 180
          ? ['power_nuclear', 'power_coal', 'power']
          : ['power_coal', 'power_solar', 'power'];
    } else if (this.config.strategy === 'transit_metro') {
      candidates =
        demand > 220
          ? ['power_nuclear', 'power_solar', 'power_hydro', 'power']
          : ['power_solar', 'power_hydro', 'power'];
    } else {
      candidates =
        demand > 260
          ? ['power_nuclear', 'power_hydro', 'power_solar', 'power_coal', 'power']
          : ['power_solar', 'power_hydro', 'power', 'power_coal'];
    }

    for (const type of candidates) {
      const spec = SERVICE_SPECS[type];
      if (budget < spec.cost) continue;
      const avoidRes = (spec.pollutionRadius ?? 0) > 0;
      if (this.tryPlaceServiceNearCity(world, type, budget, avoidRes, anchor)) {
        this.pushLog(world, 'utility', `興建${spec.label} (+${spec.powerOutput} MW)`);
        return true;
      }
    }
    return false;
  }

  private isTooCloseToVolcano(
    world: WorldState,
    x: number,
    z: number,
    extraMargin = 0,
  ): boolean {
    return world.terrain.isInVolcanoNoBuildZone(x, z, extraMargin + 4);
  }

  private tryPlaceServiceNearCity(
    world: WorldState,
    type: ServiceType,
    budget: number,
    preferAwayFromRes = false,
    anchorPoint?: Vec2,
  ): boolean {
    const spec = SERVICE_SPECS[type];
    if (budget < spec.cost) return false;

    const anchors: Vec2[] = [];
    if (anchorPoint) {
      anchors.push(anchorPoint);
    } else {
      for (const seg of world.roads.segments.values()) {
        if (!isGroundRoadType(seg.type)) {
          continue;
        }
        const curve = world.roads.getSegmentCurve(seg);
        anchors.push(evalQuadBezier(curve.p0, curve.p1, curve.p2, 0.5));
      }
      if (anchors.length === 0) anchors.push({ x: 0, z: 0 });
    }

    // Collect residential centroids when placing polluting utilities
    const resPoints: Vec2[] = [];
    if (preferAwayFromRes) {
      for (const b of world.zones.buildings.values()) {
        if (b.zone === 'residential') resPoints.push({ x: b.x, z: b.z });
      }
    }

    let bestPos: Vec2 | null = null;
    let bestScore = -Infinity;

    const maxAttempts = Math.min(18, anchors.length);
    for (let a = 0; a < maxAttempts; a++) {
      const anchor = anchors[(a * 7 + Math.floor(this.rand() * anchors.length)) % anchors.length];
      for (const r of [9, 13, 18, 25, 34]) {
        for (let k = 0; k < 8; k++) {
          const ang = (k * Math.PI) / 4 + a * 0.2;
          const pos = { x: anchor.x + Math.cos(ang) * r, z: anchor.z + Math.sin(ang) * r };
          if (this.isTooCloseToVolcano(world, pos.x, pos.z, spec.size * 0.5)) continue;
          const check = world.services.validatePlacement(
            pos,
            type,
            world.roads,
            world.terrain,
            budget,
          );
          if (!check.valid) continue;

          let score = -r * 0.4;
          if (preferAwayFromRes && resPoints.length > 0) {
            let minResD = Infinity;
            for (const rp of resPoints) {
              minResD = Math.min(minResD, Math.hypot(rp.x - pos.x, rp.z - pos.z));
            }
            score += Math.min(60, minResD);
          }
          if (type === 'power_hydro' && world.terrain.isNearWater(pos.x, pos.z, 22)) {
            score += 20;
          }
          if (type === 'ferry_pier') {
            let minPierDist = Infinity;
            for (const existing of world.services.buildings.values()) {
              if (existing.type === 'ferry_pier') {
                minPierDist = Math.min(minPierDist, Math.hypot(existing.x - pos.x, existing.z - pos.z));
              }
            }
            if (minPierDist < 40) continue;
            if (Number.isFinite(minPierDist)) {
              score += Math.min(50, minPierDist * 0.45);
            }
          }

          if (score > bestScore) {
            bestScore = score;
            bestPos = pos;
          }
        }
      }
    }

    if (!bestPos) return false;
    const placed = world.placeService(bestPos, type);
    if (placed.ok) {
      world.queueNatureClear([bestPos], spec.size * 0.72 + 2.0);
      return true;
    }
    return false;
  }

  private tryBuildStarterRoad(
    world: WorldState,
    budget: number,
  ): 'built' | 'no_funds' | 'no_terrain' {
    if (budget < 180 && !world.isUnlimitedMoney()) {
      return 'no_funds';
    }

    const bound = world.terrain.halfSize - 26;
    const centers: Array<{ x: number; z: number; score: number }> = [];
    for (const r of [0, 18, 36, 56, 80, 108, 136]) {
      if (r > bound) break;
      const steps = r === 0 ? 1 : r <= 40 ? 8 : 14;
      for (let k = 0; k < steps; k++) {
        const ang = (k * Math.PI * 2) / steps;
        const cx = Math.cos(ang) * r;
        const cz = Math.sin(ang) * r;
        if (Math.abs(cx) > bound || Math.abs(cz) > bound) continue;
        if (this.isTooCloseToVolcano(world, cx, cz, 12)) continue;
        if (!world.terrain.isBuildable(cx, cz)) continue;
        const slope = world.terrain.getSlopeAt(cx, cz);
        centers.push({ x: cx, z: cz, score: -slope * 120 - r * 0.25 });
      }
    }
    centers.sort((a, b) => b.score - a.score);

    const primaryType: RoadType = budget >= 1600 ? 'road_4lane' : 'road_2lane';
    const lengths = [34, 24, 18];
    const angles = [0, Math.PI / 2, Math.PI / 4, -Math.PI / 4];

    for (let cIdx = 0; cIdx < Math.min(24, centers.length); cIdx++) {
      const center = centers[cIdx];
      for (const roadType of primaryType === 'road_4lane'
        ? (['road_4lane', 'road_2lane'] as RoadType[])
        : (['road_2lane'] as RoadType[])) {
        for (const len of lengths) {
          const half = len * 0.5;
          for (const ang of angles) {
            const start = { x: center.x - Math.cos(ang) * half, z: center.z - Math.sin(ang) * half };
            const end = { x: center.x + Math.cos(ang) * half, z: center.z + Math.sin(ang) * half };
            const control = { x: center.x, z: center.z };
            const res = world.buildRoad(start, control, end, roadType);
            if (res.ok) {
              world.queueNatureClear(res.points, ROAD_SPECS[roadType].totalWidth * 0.5 + 3.0);
              this.pushLog(world, 'road', `開闢城市首條${ROAD_SPECS[roadType].label}`);
              return 'built';
            }
          }
        }
      }
    }

    // Terraform fallback: find driest land point closest to center, flatten, and retry
    if (this.config.allowTerraform && budget >= 260) {
      let bestDry: Vec2 | null = null;
      let bestDist = Infinity;
      for (let z = -bound; z <= bound; z += 14) {
        for (let x = -bound; x <= bound; x += 14) {
          if (world.terrain.getHeightAt(x, z) >= world.terrain.waterLevel + 0.45) {
            if (this.isTooCloseToVolcano(world, x, z, 12)) continue;
            const d = Math.hypot(x, z);
            if (d < bestDist) {
              bestDist = d;
              bestDry = { x, z };
            }
          }
        }
      }
      if (bestDry) {
        const targetH = Math.max(
          world.terrain.waterLevel + 0.8,
          world.terrain.getHeightAt(bestDry.x, bestDry.z),
        );
        world.terraform(bestDry, 18, 'flatten', targetH);
        const start = { x: bestDry.x - 10, z: bestDry.z };
        const end = { x: bestDry.x + 10, z: bestDry.z };
        const res = world.buildRoad(start, bestDry, end, 'road_2lane');
        if (res.ok) {
          world.queueNatureClear(res.points, ROAD_SPECS.road_2lane.totalWidth * 0.5 + 3.0);
          this.pushLog(world, 'road', '整平地基並開闢城市首條雙線道路');
          return 'built';
        }
      }
    }

    return budget < 400 && !world.isUnlimitedMoney() ? 'no_funds' : 'no_terrain';
  }

  private hasNearbyParallelRoad(
    world: WorldState,
    start: Vec2,
    end: Vec2,
    startNodeId: string,
    endNodeId: string | null,
  ): boolean {
    const segLen = Math.hypot(end.x - start.x, end.z - start.z);
    if (segLen < 1) return true;
    const candDirX = (end.x - start.x) / segLen;
    const candDirZ = (end.z - start.z) / segLen;
    const sampleTs = [0.2, 0.4, 0.6, 0.8];

    for (const seg of world.roads.segments.values()) {
      if (!isGroundRoadType(seg.type)) continue;
      if (
        seg.startNodeId === startNodeId ||
        seg.endNodeId === startNodeId ||
        (endNodeId && (seg.startNodeId === endNodeId || seg.endNodeId === endNodeId))
      ) {
        continue;
      }

      const curve = world.roads.getSegmentCurve(seg);
      for (const t of sampleTs) {
        const pt = {
          x: start.x + (end.x - start.x) * t,
          z: start.z + (end.z - start.z) * t,
        };
        const hit = closestPointOnQuadBezier(curve.p0, curve.p1, curve.p2, pt, 12);
        const dist = Math.sqrt(hit.distSq);
        if (dist >= 24) continue;
        const segTan = evalQuadBezierTangent(curve.p0, curve.p1, curve.p2, hit.t);
        const dot = Math.abs(candDirX * segTan.x + candDirZ * segTan.z);
        if (dot > 0.75) {
          return true;
        }
      }

      if (!endNodeId) {
        const endHit = closestPointOnQuadBezier(curve.p0, curve.p1, curve.p2, end, 12);
        if (endHit.distSq < 16 * 16) {
          return true;
        }
      }
    }
    return false;
  }

  private tryUpgradeCongestedRoad(world: WorldState, budget: number): boolean {
    let bestSegId: string | null = null;
    let bestScore = 0;

    for (const seg of world.roads.segments.values()) {
      if (seg.type !== 'road_2lane') continue;
      const cong = world.traffic.getSegmentCongestion(seg.id);
      const n1 = world.roads.nodes.get(seg.startNodeId);
      const n2 = world.roads.nodes.get(seg.endNodeId);
      if (!n1 || !n2) continue;
      const midDist = Math.hypot((n1.x + n2.x) * 0.5, (n1.z + n2.z) * 0.5);

      let score = 0;
      if (cong > 0.52) {
        score = 10 + cong;
      } else if (world.population >= 30 && budget >= 1400 && midDist < 48) {
        score = 2 - midDist * 0.02;
      }
      if (score > bestScore) {
        bestScore = score;
        bestSegId = seg.id;
      }
    }

    if (!bestSegId) return false;
    const res = world.upgradeRoad(bestSegId, 'road_4lane');
    if (res.ok) {
      this.pushLog(world, 'road', '將繁忙雙線道直接升級為四線大道以疏導車流');
      return true;
    }
    return false;
  }

  private pickPlannedRoadType(
    world: WorldState,
    nodeId: string,
    start: Vec2,
    ang: number,
    budget: number,
  ): RoadType {
    if (budget < 1500) return 'road_2lane';
    const dirX = Math.cos(ang);
    const dirZ = Math.sin(ang);

    // 1) Continue existing 4-lane arterials cleanly along the same corridor
    const node = world.roads.nodes.get(nodeId);
    if (node) {
      for (const seg of world.roads.getConnectedSegments(nodeId)) {
        if (seg.type !== 'road_4lane') continue;
        const otherId = seg.startNodeId === nodeId ? seg.endNodeId : seg.startNodeId;
        const other = world.roads.nodes.get(otherId);
        if (!other) continue;
        const len = Math.hypot(node.x - other.x, node.z - other.z) || 1;
        const prevDirX = (node.x - other.x) / len;
        const prevDirZ = (node.z - other.z) / len;
        if (Math.abs(prevDirX * dirX + prevDirZ * dirZ) > 0.85) {
          return 'road_4lane';
        }
      }
    }

    // 2) Primary central X/Z avenues
    if (
      (Math.abs(start.x) < 6 && Math.abs(dirX) < 0.25) ||
      (Math.abs(start.z) < 6 && Math.abs(dirZ) < 0.25)
    ) {
      return 'road_4lane';
    }

    // 3) Major arterial grid lines for transit / industrial strategies
    if (this.config.strategy === 'transit_metro' || this.config.strategy === 'industrial_boom') {
      const onMajorX = Math.abs(Math.round(start.x / 32) % 2) === 0 && Math.abs(dirX) < 0.25;
      const onMajorZ = Math.abs(Math.round(start.z / 32) % 2) === 0 && Math.abs(dirZ) < 0.25;
      if (onMajorX || onMajorZ) {
        return 'road_4lane';
      }
    }

    return 'road_2lane';
  }

  private tryExpandRoadNetwork(world: WorldState, budget: number): boolean {
    const groundNodes = Array.from(world.roads.nodes.values()).filter((n) => {
      const segs = world.roads.getConnectedSegments(n.id);
      return segs.some((s) => isGroundRoadType(s.type));
    });
    if (groundNodes.length === 0) return false;

    // Mix low-degree inner nodes + outer frontier nodes so AI keeps expanding outward into new districts
    const byInner = [...groundNodes].sort((a, b) => {
      const da = world.roads.getConnectedSegments(a.id).length;
      const db = world.roads.getConnectedSegments(b.id).length;
      if (da !== db) return da - db;
      return Math.hypot(a.x, a.z) - Math.hypot(b.x, b.z);
    });
    const byFrontier = [...groundNodes].sort((a, b) => {
      const da = world.roads.getConnectedSegments(a.id).length;
      const db = world.roads.getConnectedSegments(b.id).length;
      if (da !== db) return da - db;
      return Math.hypot(b.x, b.z) - Math.hypot(a.x, a.z);
    });
    const candidateNodes: typeof groundNodes = [];
    const seenIds = new Set<string>();
    for (let i = 0; i < Math.min(10, byInner.length); i++) {
      if (!seenIds.has(byInner[i].id)) {
        seenIds.add(byInner[i].id);
        candidateNodes.push(byInner[i]);
      }
      if (i < byFrontier.length && !seenIds.has(byFrontier[i].id)) {
        seenIds.add(byFrontier[i].id);
        candidateNodes.push(byFrontier[i]);
      }
    }

    const angles = [
      0,
      Math.PI / 2,
      Math.PI,
      -Math.PI / 2,
      Math.PI / 4,
      (Math.PI * 3) / 4,
      -(Math.PI * 3) / 4,
      -Math.PI / 4,
    ];
    const lengths = [32, 24, 18];

    for (let idx = 0; idx < candidateNodes.length; idx++) {
      const node = candidateNodes[idx];
      const start: Vec2 = { x: node.x, z: node.z };
      const connected = world.roads.getConnectedSegments(node.id);
      if (connected.length >= 4) continue;

      for (const len of lengths) {
        for (let a = 0; a < angles.length; a++) {
          const ang = angles[(a + idx) % angles.length];
          const roadType = this.pickPlannedRoadType(world, node.id, start, ang, budget);
          let end: Vec2 = {
            x: start.x + Math.cos(ang) * len,
            z: start.z + Math.sin(ang) * len,
          };

          // Snap endpoint cleanly to nearby grid node to close blocks instead of creating parallel roads
          let endNodeId: string | null = null;
          const snapEnd = world.roads.findSnapTarget(end, { roadType });
          if (
            snapEnd.kind === 'node' &&
            snapEnd.nodeId &&
            snapEnd.nodeId !== node.id &&
            Math.hypot(snapEnd.point.x - end.x, snapEnd.point.z - end.z) <= 6
          ) {
            end = { ...snapEnd.point };
            endNodeId = snapEnd.nodeId;
          }

          if (Math.hypot(end.x - start.x, end.z - start.z) < 18) continue;
          if (this.hasNearbyParallelRoad(world, start, end, node.id, endNodeId)) {
            continue;
          }

          const control: Vec2 = { x: (start.x + end.x) * 0.5, z: (start.z + end.z) * 0.5 };
          if (
            this.isTooCloseToVolcano(world, end.x, end.z, 8) ||
            this.isTooCloseToVolcano(world, control.x, control.z, 8)
          ) {
            continue;
          }

          let check = world.roads.validateDraft(start, control, end, roadType, world.terrain, budget);
          if (
            !check.valid &&
            check.reason === '坡度過陡' &&
            this.config.allowTerraform &&
            budget >= 1200
          ) {
            const targetH = world.terrain.getHeightAt(start.x, start.z);
            const tf = world.terraform(end, 14, 'flatten', targetH);
            if (tf.changed) {
              this.pushLog(world, 'terraform', '整平丘陵坡地以利道路延伸');
            }
            check = world.roads.validateDraft(start, control, end, roadType, world.terrain, world.treasury);
          }

          if (!check.valid) {
            const suggestions = planRoadRouteSuggestions(
              start,
              end,
              roadType,
              world.roads,
              world.terrain,
              budget,
              0,
              check.reason,
            );
            const feasible = suggestions.find((s) => s.affordable);
            if (feasible) {
              const prevLots = world.zones.lots.size;
              const routeRes = world.buildRoadRoute(feasible.segments);
              if (routeRes.ok) {
                world.queueNatureClear(routeRes.points, ROAD_SPECS[roadType].totalWidth * 0.5 + 3.0);
                const gained = world.zones.lots.size - prevLots;
                this.pushLog(
                  world,
                  'road',
                  `採用${feasible.label}延伸路網${gained > 0 ? `（新增 ${gained} 塊開發地）` : ''}`,
                );
                return true;
              }
            }
            continue;
          }

          const prevLots = world.zones.lots.size;
          const res = world.buildRoad(start, control, end, roadType);
          if (res.ok) {
            world.queueNatureClear(res.points, ROAD_SPECS[roadType].totalWidth * 0.5 + 3.0);
            const gained = world.zones.lots.size - prevLots;
            this.pushLog(
              world,
              'road',
              `延伸${ROAD_SPECS[roadType].label}${gained > 0 ? `（新增 ${gained} 塊開發地）` : ''}`,
            );
            return true;
          }
        }
      }
    }
    return false;
  }

  private tryZoneBestCluster(world: WorldState): boolean {
    const d = world.demand;
    let rWeight = d.residential;
    let cWeight = d.commercial;
    let iWeight = d.industrial;

    if (this.config.strategy === 'green_eco') {
      rWeight += 0.25;
      cWeight += 0.15;
      iWeight -= 0.12;
    } else if (this.config.strategy === 'industrial_boom') {
      iWeight += 0.3;
      cWeight += 0.08;
    } else if (this.config.strategy === 'transit_metro') {
      cWeight += 0.22;
      rWeight += 0.18;
    }

    const candidates: Array<{ zone: ActiveZoneType; weight: number }> = [
      { zone: 'residential', weight: rWeight },
      { zone: 'commercial', weight: cWeight },
      { zone: 'industrial', weight: iWeight },
    ];
    candidates.sort((a, b) => b.weight - a.weight);

    const chosenZone = candidates[0].weight > 0.06 ? candidates[0].zone : 'residential';
    const emptyLots = Array.from(world.zones.lots.values()).filter(
      (l) => l.zone === 'none' && !this.isTooCloseToVolcano(world, l.x, l.z, 8),
    );
    if (emptyLots.length === 0) return false;

    // Score lots to separate industrial from residential nicely
    const resLots: Vec2[] = [];
    const indLots: Vec2[] = [];
    for (const l of world.zones.lots.values()) {
      if (l.zone === 'residential') resLots.push({ x: l.x, z: l.z });
      else if (l.zone === 'industrial') indLots.push({ x: l.x, z: l.z });
    }

    let bestLot = emptyLots[0];
    let bestScore = -Infinity;
    for (const lot of emptyLots) {
      let score = 0;
      const distCenter = Math.hypot(lot.x, lot.z);
      if (chosenZone === 'commercial') {
        score -= distCenter * 0.25;
      } else if (chosenZone === 'industrial') {
        score += distCenter * 0.2;
        for (const r of resLots) {
          score += Math.min(35, Math.hypot(lot.x - r.x, lot.z - r.z)) * 0.4;
        }
      } else {
        for (const ind of indLots) {
          score += Math.min(35, Math.hypot(lot.x - ind.x, lot.z - ind.z)) * 0.45;
        }
      }
      if (score > bestScore) {
        bestScore = score;
        bestLot = lot;
      }
    }

    const res = world.paintZone({ x: bestLot.x, z: bestLot.z }, 10.5, chosenZone);
    if (res.changed > 0) {
      if (res.clearedPoints.length > 0) {
        world.queueNatureClear(res.clearedPoints, 6.2);
      }
      const label =
        chosenZone === 'residential' ? '住宅區' : chosenZone === 'commercial' ? '商業區' : '工業區';
      this.pushLog(world, 'zone', `劃設 ${res.changed} 處${label}地塊`);
      return true;
    }
    return false;
  }

  private tryBuildCivicService(world: WorldState, budget: number): boolean {
    const segCount = world.services.segmentCoverage.size;
    if (segCount === 0) return false;

    let parkSum = 0;
    let fireSum = 0;
    let policeSum = 0;
    let clinicSum = 0;
    let eduSum = 0;
    for (const cov of world.services.segmentCoverage.values()) {
      parkSum += cov.park;
      fireSum += cov.fire;
      policeSum += cov.police;
      clinicSum += cov.clinic;
      eduSum += cov.education;
    }

    const parkAvg = parkSum / segCount;
    const fireAvg = fireSum / segCount;
    const policeAvg = policeSum / segCount;
    const clinicAvg = clinicSum / segCount;
    const eduAvg = eduSum / segCount;

    const parkThreshold = this.config.strategy === 'green_eco' ? 0.55 : 0.3;
    const order: Array<{ type: ServiceType; avg: number; threshold: number }> = [
      { type: 'park', avg: parkAvg, threshold: parkThreshold },
      { type: 'fire', avg: fireAvg, threshold: 0.4 },
      { type: 'police', avg: policeAvg, threshold: 0.4 },
      { type: 'clinic', avg: clinicAvg, threshold: 0.35 },
    ];
    if (world.population >= 25) {
      order.push({
        type: world.population >= 95 && budget >= SERVICE_SPECS.university.cost ? 'university' : 'school',
        avg: eduAvg,
        threshold: 0.38,
      });
    }
    if (world.population >= 55 && clinicAvg < 0.65 && budget >= SERVICE_SPECS.hospital.cost) {
      order.push({ type: 'hospital', avg: clinicAvg, threshold: 0.55 });
    }
    if (world.population >= 70 && this.countServices(world, 'city_hall') === 0) {
      order.push({ type: 'city_hall', avg: 0, threshold: 0.5 });
    }
    if (world.population >= 120 && this.countServices(world, 'stadium') === 0) {
      order.push({ type: 'stadium', avg: parkAvg, threshold: 0.7 });
    }
    order.sort((a, b) => a.avg - b.avg);

    for (const item of order) {
      if (item.avg >= item.threshold) continue;
      if (budget < SERVICE_SPECS[item.type].cost) continue;
      if (this.tryPlaceServiceNearCity(world, item.type, budget)) {
        this.pushLog(world, 'civic', `增設${SERVICE_SPECS[item.type].label}提升市民滿意度`);
        return true;
      }
    }
    return false;
  }

  private tryExpandTransit(world: WorldState, budget: number): boolean {
    const busStops = Array.from(world.services.buildings.values()).filter(
      (s) => s.type === 'bus_stop',
    );
    const targetBusStops = Math.min(4, Math.max(2, Math.floor(world.roads.segments.size / 3)));
    if (
      world.population >= 18 &&
      busStops.length < targetBusStops &&
      budget >= SERVICE_SPECS.bus_stop.cost
    ) {
      for (const seg of world.roads.segments.values()) {
        if (!isGroundRoadType(seg.type)) continue;
        const curve = world.roads.getSegmentCurve(seg);
        const mid = evalQuadBezier(curve.p0, curve.p1, curve.p2, 0.5);
        if (busStops.some((b) => Math.hypot(b.x - mid.x, b.z - mid.z) < 30)) continue;
        if (this.tryPlaceServiceNearCity(world, 'bus_stop', budget, false, mid)) {
          this.pushLog(world, 'transit', '增設公車站載運市民通勤');
          return true;
        }
      }
    }

    // Ferry pier along waterfront
    if (
      world.population >= 20 &&
      this.countServices(world, 'ferry_pier') < 2 &&
      budget >= SERVICE_SPECS.ferry_pier.cost
    ) {
      if (this.tryPlaceServiceNearCity(world, 'ferry_pier', budget, false)) {
        this.pushLog(world, 'transit', '興建渡輪碼頭展開水上客運');
        return true;
      }
    }

    // Helipad & Airport for larger cities
    if (
      world.population >= 75 &&
      this.countServices(world, 'helipad') < 1 &&
      budget >= SERVICE_SPECS.helipad.cost
    ) {
      if (this.tryPlaceServiceNearCity(world, 'helipad', budget, false)) {
        this.pushLog(world, 'transit', '興建直升機坪提升空中急救與巡航能力');
        return true;
      }
    }

    if (
      world.population >= 130 &&
      this.countServices(world, 'airport') < 1 &&
      budget >= SERVICE_SPECS.airport.cost
    ) {
      if (this.tryPlaceServiceNearCity(world, 'airport', budget, true)) {
        this.pushLog(world, 'transit', '興建城市機場開啟區域航空幹線');
        return true;
      }
    }

    return false;
  }

  public getSnapshot(): AIAgentSnapshot {
    return {
      config: { ...this.config },
      statusText: this.statusText,
      actionsCount: this.actionsCount,
      recentLogs: [...this.recentLogs],
    };
  }
}
