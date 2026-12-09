import type { WorldState } from '../WorldState';
import { closestPointOnQuadBezier, evalQuadBezier, evalQuadBezierTangent } from '../road/BezierMath';
import { isGroundRoadType } from '../road/RoadElevation';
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
    subtitle: '高產能電廠、重工出口與高架貨運路網',
    accent: 'text-orange-300',
  },
  {
    id: 'transit_metro',
    label: '軌道都會',
    subtitle: '四線大道、高架橋與捷運公車立體路網',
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

    if (this.config.autoTax && tickCount - this.lastTaxTick >= 120) {
      this.lastTaxTick = tickCount;
      this.maybeTuneTaxes(world);
    }

    const interval = PACE_TICKS[this.config.pace];
    if (tickCount % interval !== 0) return false;
    return this.executeStep(world);
  }

  public executeStep(world: WorldState): boolean {
    const spendable = Math.max(0, world.treasury - this.config.reserveBudget);
    const effectiveUtilityBudget = world.isUnlimitedMoney()
      ? 999_999_999
      : Math.max(spendable, world.treasury);
    const effectiveBuildBudget = world.isUnlimitedMoney() ? 999_999_999 : spendable;
    const util = world.services.utilities;

    // 1) Critical power, water, and waste infrastructure (can dip into reserve when needed)
    if (util.powerDemand >= util.powerSupply * 0.85 || util.unpoweredCount > 0) {
      const anchor = this.findFirstShortagePos(world, 'power');
      if (this.tryBuildPowerPlant(world, effectiveUtilityBudget, anchor)) {
        return true;
      }
    }
    if (util.waterDemand >= util.waterSupply * 0.85 || util.unwateredCount > 0) {
      const anchor = this.findFirstShortagePos(world, 'water');
      const preferPlant =
        util.waterDemand > 110 && effectiveUtilityBudget >= SERVICE_SPECS.water_treatment.cost;
      if (
        preferPlant &&
        this.tryPlaceServiceNearCity(world, 'water_treatment', effectiveUtilityBudget, false, anchor)
      ) {
        this.pushLog(world, 'utility', '興建大型淨水場大幅提升全市供水');
        return true;
      }
      if (this.tryPlaceServiceNearCity(world, 'water', effectiveUtilityBudget, false, anchor)) {
        this.pushLog(world, 'utility', '興建水塔以穩定供水負載');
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
      if (this.tryBuildStarterRoad(world, effectiveUtilityBudget)) {
        return true;
      }
      this.statusText = '等待資金以鋪設首條幹道';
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

    // 5) Elevated viaduct for transit_metro / industrial_boom strategies
    if (
      (this.config.strategy === 'transit_metro' || this.config.strategy === 'industrial_boom') &&
      effectiveBuildBudget >= 4200 &&
      world.roads.segments.size >= 8 &&
      !this.hasRoadType(world, 'road_elevated')
    ) {
      if (this.tryBuildElevatedViaduct(world, effectiveBuildBudget)) {
        return true;
      }
    }

    // 6) Public transit (buses & metro lines)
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

    // 8) Fallback: expand roads proactively if budget allows
    if (effectiveBuildBudget >= 900 && world.roads.segments.size < 45) {
      if (this.tryExpandRoadNetwork(world, effectiveBuildBudget)) {
        return true;
      }
    }

    this.statusText =
      effectiveBuildBudget <= 0
        ? `保留資金 $${this.config.reserveBudget.toLocaleString()}，等待稅收累積`
        : '城市運作平穩，持續觀察需求變化';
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

  private hasRoadType(world: WorldState, type: RoadType): boolean {
    for (const seg of world.roads.segments.values()) {
      if (seg.type === type) return true;
    }
    return false;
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
        if (type === 'metro_station' ? seg.type !== 'metro_track' : !isGroundRoadType(seg.type)) {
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

  private tryBuildStarterRoad(world: WorldState, budget: number): boolean {
    const roadType: RoadType = budget >= 1600 ? 'road_4lane' : 'road_2lane';
    const lengths = [32, 28];
    const angles = [0, Math.PI / 2, Math.PI / 4, -Math.PI / 4];

    for (const len of lengths) {
      const half = len * 0.5;
      for (const ang of angles) {
        const start = { x: -Math.cos(ang) * half, z: -Math.sin(ang) * half };
        const end = { x: Math.cos(ang) * half, z: Math.sin(ang) * half };
        const control = { x: 0, z: 0 };
        const res = world.buildRoad(start, control, end, roadType);
        if (res.ok) {
          world.queueNatureClear(res.points, ROAD_SPECS[roadType].totalWidth * 0.5 + 3.0);
          this.pushLog(world, 'road', `開闢城市首條${ROAD_SPECS[roadType].label}`);
          return true;
        }
      }
    }

    // Fallback to 2-lane if 4-lane was too pricey
    if (roadType === 'road_4lane' && budget >= 400) {
      const res = world.buildRoad({ x: -16, z: 0 }, { x: 0, z: 0 }, { x: 16, z: 0 }, 'road_2lane');
      if (res.ok) {
        world.queueNatureClear(res.points, ROAD_SPECS.road_2lane.totalWidth * 0.5 + 3.0);
        this.pushLog(world, 'road', '開闢城市首條雙線道路');
        return true;
      }
    }
    return false;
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

    // Prefer nodes with degree 1 or 2 for clean grid extension
    groundNodes.sort((a, b) => {
      const da = world.roads.getConnectedSegments(a.id).length;
      const db = world.roads.getConnectedSegments(b.id).length;
      if (da !== db) return da - db;
      return Math.hypot(a.x, a.z) - Math.hypot(b.x, b.z);
    });

    const angles = [0, Math.PI / 2, Math.PI, -Math.PI / 2];
    const lengths = [32, 28];

    for (let idx = 0; idx < Math.min(10, groundNodes.length); idx++) {
      const node = groundNodes[idx];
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

          if (!check.valid) continue;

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

  private tryBuildElevatedViaduct(world: WorldState, budget: number): boolean {
    const groundNodes = Array.from(world.roads.nodes.values()).filter((n) =>
      world.roads.getConnectedSegments(n.id).some((s) => isGroundRoadType(s.type)),
    );
    if (groundNodes.length < 2) return false;

    let bestPair: { a: Vec2; b: Vec2; dist: number } | null = null;
    for (let i = 0; i < groundNodes.length; i++) {
      for (let j = i + 1; j < groundNodes.length; j++) {
        const na = groundNodes[i];
        const nb = groundNodes[j];
        const d = Math.hypot(nb.x - na.x, nb.z - na.z);
        if (d < 48 || d > 115) continue;
        if (!bestPair || d > bestPair.dist) {
          bestPair = { a: { x: na.x, z: na.z }, b: { x: nb.x, z: nb.z }, dist: d };
        }
      }
    }
    if (!bestPair) return false;

    const mid = {
      x: (bestPair.a.x + bestPair.b.x) * 0.5,
      z: (bestPair.a.z + bestPair.b.z) * 0.5,
    };
    const check = world.roads.validateDraft(
      bestPair.a,
      mid,
      bestPair.b,
      'road_elevated',
      world.terrain,
      budget,
    );
    if (!check.valid) return false;

    const res = world.buildRoad(bestPair.a, mid, bestPair.b, 'road_elevated');
    if (res.ok) {
      this.pushLog(world, 'road', `興建跨區高架橋（${Math.round(bestPair.dist)}m）疏導車流`);
      return true;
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
    const emptyLots = Array.from(world.zones.lots.values()).filter((l) => l.zone === 'none');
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
    const popForBus =
      this.config.strategy === 'transit_metro' || this.config.strategy === 'green_eco' ? 16 : 28;
    const targetBusStops = Math.min(5, Math.max(2, Math.floor(world.roads.segments.size / 3)));

    if (
      world.population >= popForBus &&
      busStops.length < targetBusStops &&
      budget >= SERVICE_SPECS.bus_stop.cost
    ) {
      // Find a ground road midpoint at least 30m away from existing bus stops
      for (const seg of world.roads.segments.values()) {
        if (!isGroundRoadType(seg.type)) continue;
        const curve = world.roads.getSegmentCurve(seg);
        const mid = evalQuadBezier(curve.p0, curve.p1, curve.p2, 0.5);
        const tooClose = busStops.some((b) => Math.hypot(b.x - mid.x, b.z - mid.z) < 30);
        if (tooClose) continue;
        if (this.tryPlaceServiceNearCity(world, 'bus_stop', budget, false, mid)) {
          this.pushLog(world, 'transit', '增設公車站完善大眾運輸路網');
          return true;
        }
      }
    }

    // Metro line & stations
    const popForMetro = this.config.strategy === 'transit_metro' ? 32 : 68;
    if (world.population < popForMetro) return false;

    const metroSegs = Array.from(world.roads.segments.values()).filter(
      (s) => s.type === 'metro_track',
    );
    if (metroSegs.length === 0 && budget >= 6500) {
      // Build an elevated metro corridor spanning across the city
      const span = Math.min(76, Math.round(world.terrain.halfSize * 0.48));
      const candidates: Array<[Vec2, Vec2]> = [
        [
          { x: -span, z: -12 },
          { x: span, z: -12 },
        ],
        [
          { x: -12, z: -span },
          { x: -12, z: span },
        ],
      ];
      for (const [start, end] of candidates) {
        const mid = { x: (start.x + end.x) * 0.5, z: (start.z + end.z) * 0.5 };
        const check = world.roads.validateDraft(
          start,
          mid,
          end,
          'metro_track',
          world.terrain,
          budget,
        );
        if (!check.valid) continue;
        const res = world.buildRoad(start, mid, end, 'metro_track');
        if (res.ok) {
          this.pushLog(world, 'transit', '鋪設高架捷運幹線軌道');
          return true;
        }
      }
    }

    const metroStations = this.countServices(world, 'metro_station');
    if (metroSegs.length > 0 && metroStations < 2 && budget >= SERVICE_SPECS.metro_station.cost) {
      const seg = metroSegs[metroStations % metroSegs.length];
      const curve = world.roads.getSegmentCurve(seg);
      const anchor = evalQuadBezier(curve.p0, curve.p1, curve.p2, metroStations === 0 ? 0.25 : 0.75);
      if (this.tryPlaceServiceNearCity(world, 'metro_station', budget, false, anchor)) {
        this.pushLog(world, 'transit', '啟用捷運車站串聯城市通勤');
        return true;
      }
    }

    // Ferry pier along waterfront
    if (
      world.population >= 30 &&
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
